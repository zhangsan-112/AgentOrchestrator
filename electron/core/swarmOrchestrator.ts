import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import * as path from 'node:path';
import type {
  DetectedTool,
  PlannedWorkerTask,
  StartSwarmInput,
  SwarmReviewRound,
  SwarmRunSnapshot,
  SwarmRunStatus,
  SwarmStreamEvent,
  SwarmSubtaskNode,
  WorkerAgentConfig,
} from '../../shared/types';
import type { AgentRegistry } from './agentRegistry';
import type { EnvDetector } from './envDetector';
import type { GitVersionManager } from './gitVersionManager';
import type { MemoryStore } from './memoryStore';
import {
  buildWorkerCliInvocation,
  extractKeyOutputLines,
  stripAnsi,
  type PersonAgentCoordinator,
} from './personAgentCoordinator';
import type { PtyManager } from './ptyManager';
import type { QuotaMonitor } from './quotaMonitor';
import { collectChangedFiles } from './sessionRouter';
import type { WorktreeManager } from './worktreeManager';

export const HARD_MAX_CONCURRENCY = 3;
export const DEFAULT_JITTER_MIN_MS = 2000;
export const DEFAULT_JITTER_MAX_MS = 5000;
export const DEFAULT_MAX_REVIEW_REJECTIONS = 2;

const MIN_REVIEW_REJECTIONS = 1;
const MAX_REVIEW_REJECTIONS = 5;
const MAX_REVIEW_DIFF_CHARS = 6000;

const REVIEW_ROLES = new Set(['review', 'test', 'architecture']);

const REJECTED_VERDICT_PATTERNS: readonly RegExp[] = [
  /VERDICT:\s*REJECTED/i,
  /\[REJECTED\]/i,
  /\bREQUEST_CHANGES\b/i,
  /\bNEEDS_CHANGES\b/i,
  /审查打回/,
  /打回修改/,
];

const APPROVED_VERDICT_PATTERNS: readonly RegExp[] = [
  /VERDICT:\s*APPROVED/i,
  /\[APPROVED\]/i,
  /\bLGTM\b/i,
  /审查通过/,
];

export interface SwarmOrchestratorOptions {
  envDetector: EnvDetector;
  agentRegistry: AgentRegistry;
  ptyManager: PtyManager;
  coordinator: PersonAgentCoordinator;
  defaultCwd: string;
  gitVersionManager?: GitVersionManager;
  worktreeManager?: WorktreeManager;
  memoryStore?: MemoryStore;
  quotaMonitor?: QuotaMonitor;
  jitterRangeMs?: [number, number];
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function getCommandBasename(commandOrPath: string): string {
  const base = path.basename(commandOrPath.trim());
  const ext = path.extname(base);
  const withoutExt =
    ext && /^\.(exe|cmd|bat|ps1|sh)$/i.test(ext)
      ? base.slice(0, -ext.length)
      : base;
  return withoutExt.toLowerCase();
}

function isWorkerAvailable(
  worker: WorkerAgentConfig,
  detectedTools: DetectedTool[],
): boolean {
  const workerIdLower = worker.id.toLowerCase();
  const cmdBase = getCommandBasename(worker.command);
  return detectedTools.some((tool) => {
    if (!tool.available) return false;
    const toolIdLower = tool.id.toLowerCase();
    const toolCmdBase = getCommandBasename(tool.command);
    return (
      toolIdLower === workerIdLower ||
      toolIdLower === cmdBase ||
      toolCmdBase === cmdBase
    );
  });
}

function clampMaxReviewRejections(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested)) {
    return DEFAULT_MAX_REVIEW_REJECTIONS;
  }
  return Math.min(
    MAX_REVIEW_REJECTIONS,
    Math.max(MIN_REVIEW_REJECTIONS, Math.floor(requested)),
  );
}

function normalizeJitterRange(range?: [number, number]): [number, number] {
  if (!range || range.length !== 2) {
    return [DEFAULT_JITTER_MIN_MS, DEFAULT_JITTER_MAX_MS];
  }
  const rawMin = Number.isFinite(range[0]) ? Math.max(0, Math.floor(range[0])) : DEFAULT_JITTER_MIN_MS;
  const rawMax = Number.isFinite(range[1]) ? Math.max(0, Math.floor(range[1])) : DEFAULT_JITTER_MAX_MS;
  return rawMin <= rawMax ? [rawMin, rawMax] : [rawMax, rawMin];
}

export function clampSwarmConcurrency(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested)) {
    return HARD_MAX_CONCURRENCY;
  }
  return Math.min(HARD_MAX_CONCURRENCY, Math.max(1, Math.floor(requested)));
}

export function computeRandomJitterMs(
  minMs = DEFAULT_JITTER_MIN_MS,
  maxMs = DEFAULT_JITTER_MAX_MS,
  rng: () => number = Math.random,
): number {
  const [safeMin, safeMax] = normalizeJitterRange([minMs, maxMs]);
  if (safeMax === safeMin) {
    return safeMin;
  }
  const sample = rng();
  const normalized = Number.isFinite(sample)
    ? Math.min(1 - Number.EPSILON, Math.max(0, sample))
    : 0;
  return safeMin + Math.floor(normalized * (safeMax - safeMin + 1));
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function parseReviewVerdict(
  rawOutput: string,
  exitCode: number,
): { verdict: 'approved' | 'rejected'; feedback: string } {
  const cleaned = stripAnsi(rawOutput);
  const feedback = extractKeyOutputLines(rawOutput, 12).join('\n');

  if (REJECTED_VERDICT_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return { verdict: 'rejected', feedback };
  }
  if (APPROVED_VERDICT_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return { verdict: 'approved', feedback };
  }
  return {
    verdict: exitCode === 0 ? 'approved' : 'rejected',
    feedback,
  };
}

export function pickReviewerWorker(
  coderWorker: WorkerAgentConfig,
  enabledWorkers: WorkerAgentConfig[],
  cooldownIds?: ReadonlySet<string>,
): WorkerAgentConfig | null {
  const pool = enabledWorkers.filter((w) => w.enabled);
  if (pool.length === 0) return null;

  const isNotCooldown = (w: WorkerAgentConfig): boolean =>
    !cooldownIds?.has(w.id);

  const hasReviewRole = (w: WorkerAgentConfig): boolean =>
    w.roles.some((r) => REVIEW_ROLES.has(r.toLowerCase()));

  const preferredReviewer = pool.find(
    (w) => w.id !== coderWorker.id && isNotCooldown(w) && hasReviewRole(w),
  );
  if (preferredReviewer) return preferredReviewer;

  const fallbackDifferent = pool.find(
    (w) => w.id !== coderWorker.id && isNotCooldown(w),
  );
  if (fallbackDifferent) return fallbackDifferent;

  return pool.find((w) => w.id === coderWorker.id) ?? pool[0];
}

function defaultScopeHintForRole(role: string, index: number): string {
  const lower = role.toLowerCase();
  if (/(backend|api|server|db|refactor)/.test(lower)) {
    return '后端与核心逻辑模块';
  }
  if (/(frontend|ui|ux|component|page)/.test(lower)) {
    return '前端界面与交互组件';
  }
  if (/(test|spec|qa)/.test(lower)) {
    return '测试验证与边界用例';
  }
  if (/(review|audit)/.test(lower)) {
    return '代码审查与质量校验';
  }
  if (/(architecture|design|plan)/.test(lower)) {
    return '架构设计与接口契约';
  }
  if (/(debug|fix)/.test(lower)) {
    return '问题排查与缺陷修复';
  }
  return `子任务模块 ${index + 1}`;
}

function ensureUniqueScopeHint(
  baseHint: string,
  usedHints: Set<string>,
): string {
  const trimmed = baseHint.trim() || '通用子模块';
  if (!usedHints.has(trimmed)) {
    usedHints.add(trimmed);
    return trimmed;
  }
  let counter = 2;
  while (usedHints.has(`${trimmed} #${counter}`)) {
    counter += 1;
  }
  const unique = `${trimmed} #${counter}`;
  usedHints.add(unique);
  return unique;
}

function pickBestFallbackWorker(
  enabledWorkers: WorkerAgentConfig[],
  detectedTools: DetectedTool[],
  cooldownIds: ReadonlySet<string>,
  excludeIds?: ReadonlySet<string>,
): WorkerAgentConfig | null {
  const candidates = excludeIds
    ? enabledWorkers.filter((w) => !excludeIds.has(w.id))
    : enabledWorkers;
  if (candidates.length === 0) return null;

  return (
    candidates.find(
      (w) => !cooldownIds.has(w.id) && isWorkerAvailable(w, detectedTools),
    ) ??
    candidates.find((w) => !cooldownIds.has(w.id)) ??
    candidates.find((w) => isWorkerAvailable(w, detectedTools)) ??
    candidates[0]
  );
}

function createSubtaskNode(params: {
  id: string;
  title: string;
  role: string;
  scopeHint: string;
  instruction: string;
  rationale: string;
  worker: WorkerAgentConfig;
  enabledWorkers: WorkerAgentConfig[];
  cooldownIds: ReadonlySet<string>;
  enableReviewLoop: boolean;
  maxReviewRejections: number;
}): SwarmSubtaskNode {
  const reviewer = params.enableReviewLoop
    ? pickReviewerWorker(params.worker, params.enabledWorkers, params.cooldownIds)
    : null;

  return {
    id: params.id,
    title: params.title,
    role: params.role,
    scopeHint: params.scopeHint,
    instruction: params.instruction,
    rationale: params.rationale,
    workerId: params.worker.id,
    workerName: params.worker.name,
    reviewerWorkerId: reviewer?.id,
    reviewerWorkerName: reviewer?.name,
    dependencies: [],
    status: 'queued',
    codingRound: 1,
    rejectionCount: 0,
    maxReviewRejections: params.maxReviewRejections,
    changedFiles: [],
    outputSummaryLines: [],
    reviewHistory: [],
  };
}

export function buildSwarmSubtasksFromPlan(
  goal: string,
  plannedTasks: PlannedWorkerTask[],
  enabledWorkers: WorkerAgentConfig[],
  detectedTools: DetectedTool[],
  cooldownIds: ReadonlySet<string>,
  enableReviewLoop: boolean,
  maxReviewRejections: number,
): SwarmSubtaskNode[] {
  const activePool = enabledWorkers.filter((w) => w.enabled);
  if (activePool.length === 0) {
    return [];
  }

  const safeMaxRejections = clampMaxReviewRejections(maxReviewRejections);
  const usedScopes = new Set<string>();
  const trimmedGoal = goal.trim();

  if (plannedTasks.length >= 2) {
    const capped = plannedTasks.slice(0, HARD_MAX_CONCURRENCY);
    const nodes: SwarmSubtaskNode[] = [];

    for (let i = 0; i < capped.length; i++) {
      const task = capped[i];
      const matchedWorker =
        activePool.find((w) => w.id === task.workerId) ??
        pickBestFallbackWorker(activePool, detectedTools, cooldownIds);
      if (!matchedWorker) continue;

      const role = task.role?.trim() || matchedWorker.roles[0] || 'general';
      const scopeHint = ensureUniqueScopeHint(
        defaultScopeHintForRole(role, i),
        usedScopes,
      );

      nodes.push(
        createSubtaskNode({
          id: task.taskId?.trim() || `subtask-${i + 1}`,
          title: `子任务 ${i + 1} · ${scopeHint}`,
          role,
          scopeHint,
          instruction: task.instruction.trim() || trimmedGoal,
          rationale:
            task.rationale?.trim() ||
            `分配给 ${matchedWorker.name}（${role}）独立推进`,
          worker: matchedWorker,
          enabledWorkers: activePool,
          cooldownIds,
          enableReviewLoop,
          maxReviewRejections: safeMaxRejections,
        }),
      );
    }

    return nodes.slice(0, HARD_MAX_CONCURRENCY);
  }

  if (plannedTasks.length === 1) {
    const primaryTask = plannedTasks[0];
    const primaryWorker =
      activePool.find((w) => w.id === primaryTask.workerId) ??
      pickBestFallbackWorker(activePool, detectedTools, cooldownIds);
    if (!primaryWorker) return [];

    const healthyWorkers = activePool.filter((w) => !cooldownIds.has(w.id));
    if (healthyWorkers.length >= 2) {
      const secondaryWorker =
        pickBestFallbackWorker(
          healthyWorkers,
          detectedTools,
          cooldownIds,
          new Set([primaryWorker.id]),
        ) ?? healthyWorkers.find((w) => w.id !== primaryWorker.id)!;

      const primaryRole =
        primaryTask.role?.trim() || primaryWorker.roles[0] || 'backend';
      const secondaryRole =
        secondaryWorker.roles.find((r) =>
          /^(frontend|test|review|ui|qa)$/i.test(r),
        ) ??
        secondaryWorker.roles[0] ??
        'test';

      const scope1 = ensureUniqueScopeHint('核心/后端实现', usedScopes);
      const scope2 = ensureUniqueScopeHint('前端/测试与验证', usedScopes);
      const baseInstruction = primaryTask.instruction.trim() || trimmedGoal;

      return [
        createSubtaskNode({
          id: primaryTask.taskId?.trim() || `subtask-1`,
          title: '子任务 1 · 核心/后端实现',
          role: primaryRole,
          scopeHint: scope1,
          instruction: `围绕以下总目标完成【${scope1}】部分，注意避免修改与前端/测试子任务重叠的文件：\n${baseInstruction}`,
          rationale:
            primaryTask.rationale?.trim() ||
            `由 ${primaryWorker.name} 负责核心逻辑与服务端实现`,
          worker: primaryWorker,
          enabledWorkers: activePool,
          cooldownIds,
          enableReviewLoop,
          maxReviewRejections: safeMaxRejections,
        }),
        createSubtaskNode({
          id: `subtask-2-${randomUUID().slice(0, 8)}`,
          title: '子任务 2 · 前端/测试与验证',
          role: secondaryRole,
          scopeHint: scope2,
          instruction: `围绕以下总目标完成【${scope2}】部分（界面交互、回归测试或边界校验），注意避免修改与核心/后端子任务重叠的文件：\n${baseInstruction}`,
          rationale: `自动拆分为无冲突的第二个并行子任务，由 ${secondaryWorker.name}（${secondaryRole}）独立推进`,
          worker: secondaryWorker,
          enabledWorkers: activePool,
          cooldownIds,
          enableReviewLoop,
          maxReviewRejections: safeMaxRejections,
        }),
      ];
    }

    const role = primaryTask.role?.trim() || primaryWorker.roles[0] || 'general';
    const scopeHint = ensureUniqueScopeHint(
      defaultScopeHintForRole(role, 0),
      usedScopes,
    );
    return [
      createSubtaskNode({
        id: primaryTask.taskId?.trim() || 'subtask-1',
        title: `子任务 1 · ${scopeHint}`,
        role,
        scopeHint,
        instruction: primaryTask.instruction.trim() || trimmedGoal,
        rationale:
          primaryTask.rationale?.trim() ||
          `由 ${primaryWorker.name}（${role}）执行`,
        worker: primaryWorker,
        enabledWorkers: activePool,
        cooldownIds,
        enableReviewLoop,
        maxReviewRejections: safeMaxRejections,
      }),
    ];
  }

  const fallbackWorker = pickBestFallbackWorker(
    activePool,
    detectedTools,
    cooldownIds,
  );
  if (!fallbackWorker) return [];

  const role = fallbackWorker.roles[0] || 'general';
  const scopeHint = ensureUniqueScopeHint(
    defaultScopeHintForRole(role, 0),
    usedScopes,
  );
  return [
    createSubtaskNode({
      id: `subtask-1-${randomUUID().slice(0, 8)}`,
      title: `子任务 1 · ${scopeHint}`,
      role,
      scopeHint,
      instruction: trimmedGoal,
      rationale: `未收到明确子任务拆分，默认指派当前最佳可用代理 ${fallbackWorker.name} 执行`,
      worker: fallbackWorker,
      enabledWorkers: activePool,
      cooldownIds,
      enableReviewLoop,
      maxReviewRejections: safeMaxRejections,
    }),
  ];
}

function cloneSubtask(node: SwarmSubtaskNode): SwarmSubtaskNode {
  return {
    ...node,
    dependencies: [...node.dependencies],
    changedFiles: [...node.changedFiles],
    outputSummaryLines: [...node.outputSummaryLines],
    reviewHistory: node.reviewHistory.map((r) => ({ ...r })),
  };
}

function cloneRunSnapshot(run: SwarmRunSnapshot): SwarmRunSnapshot {
  return {
    ...run,
    jitterRangeMs: [run.jitterRangeMs[0], run.jitterRangeMs[1]],
    subtasks: run.subtasks.map(cloneSubtask),
  };
}

function subtaskStatusLabel(status: SwarmSubtaskNode['status']): string {
  switch (status) {
    case 'completed':
      return '已完成';
    case 'needs-human':
      return '待人工接管';
    case 'failed':
      return '失败';
    case 'cancelled':
      return '已取消';
    case 'reviewing':
      return '审查中';
    case 'coding':
      return '编码中';
    case 'staggering':
      return '错峰等待';
    default:
      return '排队中';
  }
}

function runStatusLabel(status: SwarmRunStatus): string {
  switch (status) {
    case 'completed':
      return '已完成';
    case 'needs-human':
      return '已熔断待人工接管';
    case 'failed':
      return '存在失败任务';
    case 'cancelled':
      return '已取消';
    case 'running':
      return '执行中';
    case 'planning':
      return '规划中';
    default:
      return '空闲';
  }
}

function buildCodingPrompt(
  run: SwarmRunSnapshot,
  subtask: SwarmSubtaskNode,
  lastReviewFeedback: string | null,
): string {
  const siblingScopes = run.subtasks
    .filter((s) => s.id !== subtask.id)
    .map((s) => `- ${s.title}：${s.scopeHint}（${s.workerName}）`);

  const sections: string[] = [
    `[Swarm 并行子任务 · ${subtask.title} · 第 ${subtask.codingRound} 轮]`,
    `整体目标：${run.goal}`,
    `你的负责范围：${subtask.scopeHint}（角色：${subtask.role}）`,
  ];

  if (siblingScopes.length > 0) {
    sections.push(
      '其他并行子任务范围（请避免修改重叠文件）：',
      ...siblingScopes,
    );
  }

  sections.push('', '具体执行指令：', subtask.instruction);

  if (lastReviewFeedback) {
    sections.push(
      '',
      `[上一轮审查打回意见（当前累计打回 ${subtask.rejectionCount}/${subtask.maxReviewRejections} 轮，请针对性修复）]`,
      lastReviewFeedback,
      '[/上一轮审查打回意见]',
    );
  }

  return sections.join('\n');
}

function buildReviewPrompt(
  subtask: SwarmSubtaskNode,
  diffText: string,
  coderSummaryLines: string[],
): string {
  const trimmedDiff =
    diffText.length > MAX_REVIEW_DIFF_CHARS
      ? `${diffText.slice(0, MAX_REVIEW_DIFF_CHARS)}\n...(diff 已截断)`
      : diffText;

  return [
    `[Swarm 审查任务 · ${subtask.title} · 第 ${subtask.codingRound} 轮]`,
    `请严格依据子任务指令审查当前 Worktree 中的代码改动：`,
    `子任务指令：${subtask.instruction}`,
    `负责范围：${subtask.scopeHint}`,
    `变更文件：${subtask.changedFiles.length > 0 ? subtask.changedFiles.join(', ') : '无明显变更'}`,
    '',
    '编码输出摘要：',
    coderSummaryLines.slice(-10).join('\n') || '（无输出）',
    '',
    '代码 Diff：',
    trimmedDiff || '（未能读取统一 diff，请结合工作区当前文件直接检查）',
    '',
    '请在回答最后一行严格输出以下结论之一：',
    '- 若实现满足要求且无严重问题：VERDICT: APPROVED',
    '- 若存在缺陷或未满足要求：VERDICT: REJECTED: <简洁具体的打回原因>',
  ].join('\n');
}

function buildSwarmSummaryMarkdown(run: SwarmRunSnapshot): string {
  const lines: string[] = [
    `### Swarm 协同执行总结（${runStatusLabel(run.status)}）`,
    '',
    `- **目标**：${run.goal}`,
    `- **并发上限**：${run.maxConcurrency}（硬上限 ${HARD_MAX_CONCURRENCY}）`,
    `- **错峰抖动区间**：${run.jitterRangeMs[0]}–${run.jitterRangeMs[1]} ms`,
    `- **审查回环**：${run.enableReviewLoop ? `已启用（最多打回 ${run.maxReviewRejections} 轮）` : '已关闭'}`,
  ];

  if (run.checkpointTag) {
    lines.push(`- **前置安全快照**：\`${run.checkpointTag}\``);
  }
  if (run.fallbackReason) {
    lines.push(`- **规划回退说明**：${run.fallbackReason}`);
  }

  for (let i = 0; i < run.subtasks.length; i++) {
    const s = run.subtasks[i];
    lines.push('');
    lines.push(
      `#### ${i + 1}. ${s.title} — ${subtaskStatusLabel(s.status)}`,
    );
    lines.push(
      `- **执行者**：${s.workerName}（${s.role}）${s.reviewerWorkerName ? ` · **审查者**：${s.reviewerWorkerName}` : ''}`,
    );
    if (s.worktreeBranch) {
      lines.push(`- **隔离分支**：\`${s.worktreeBranch}\``);
    }
    if (s.staggerDelayMs !== undefined) {
      lines.push(`- **错峰等待**：${s.staggerDelayMs} ms`);
    }
    lines.push(
      `- **编码轮次**：${s.codingRound} · **打回次数**：${s.rejectionCount}/${s.maxReviewRejections}`,
    );
    if (s.changedFiles.length > 0) {
      lines.push(
        `- **变更文件**：${s.changedFiles.map((f) => `\`${f}\``).join('、')}`,
      );
    }
    if (s.needsHumanReason) {
      lines.push(`- **熔断原因**：${s.needsHumanReason}`);
    }
    if (s.error) {
      lines.push(`- **错误**：${s.error}`);
    }
  }

  return lines.join('\n');
}

export class SwarmOrchestrator extends EventEmitter {
  private readonly envDetector: EnvDetector;
  private readonly agentRegistry: AgentRegistry;
  private readonly ptyManager: PtyManager;
  private readonly coordinator: PersonAgentCoordinator;
  private readonly defaultCwd: string;
  private readonly gitVersionManager?: GitVersionManager;
  private readonly worktreeManager?: WorktreeManager;
  private readonly memoryStore?: MemoryStore;
  private readonly quotaMonitor?: QuotaMonitor;
  private readonly jitterRangeMs: [number, number];
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;

  private currentRun: SwarmRunSnapshot | null = null;
  private activeAbortController: AbortController | null = null;
  private readonly runningSessionIds = new Set<string>();
  private readonly activeRunPromises = new Map<string, Promise<SwarmRunSnapshot>>();
  private spawnGate: Promise<void> = Promise.resolve();

  constructor(options: SwarmOrchestratorOptions) {
    super();
    this.envDetector = options.envDetector;
    this.agentRegistry = options.agentRegistry;
    this.ptyManager = options.ptyManager;
    this.coordinator = options.coordinator;
    this.defaultCwd = options.defaultCwd;
    this.gitVersionManager = options.gitVersionManager;
    this.worktreeManager = options.worktreeManager;
    this.memoryStore = options.memoryStore;
    this.quotaMonitor = options.quotaMonitor;
    this.jitterRangeMs = normalizeJitterRange(options.jitterRangeMs);
    this.sleepFn = options.sleepFn ?? defaultSleep;
  }

  override on(
    event: 'event',
    listener: (payload: SwarmStreamEvent) => void,
  ): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override on(
    event: string | symbol,
    listener: (...args: any[]) => void,
  ): this {
    return super.on(event, listener);
  }

  override off(
    event: 'event',
    listener: (payload: SwarmStreamEvent) => void,
  ): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override off(
    event: string | symbol,
    listener: (...args: any[]) => void,
  ): this {
    return super.off(event, listener);
  }

  getState(): SwarmRunSnapshot | null {
    return this.currentRun ? cloneRunSnapshot(this.currentRun) : null;
  }

  async startSwarm(input: StartSwarmInput): Promise<SwarmRunSnapshot> {
    const goal = input.goal?.trim() ?? '';
    if (!goal) {
      throw new Error('请输入 Swarm 协同目标后再启动');
    }
    if (
      this.currentRun &&
      (this.currentRun.status === 'planning' ||
        this.currentRun.status === 'running')
    ) {
      throw new Error('当前已有 Swarm 任务正在运行，请等待完成或先取消');
    }

    const maxConcurrency = clampSwarmConcurrency(input.maxConcurrency);
    const enableReviewLoop = input.enableReviewLoop ?? true;
    const maxReviewRejections = clampMaxReviewRejections(
      input.maxReviewRejections,
    );
    const projectPath = input.projectPath?.trim() || this.defaultCwd;

    const registrySnapshot = this.agentRegistry.getSnapshot();
    const activePersonAgent =
      registrySnapshot.personAgents.find(
        (p) => p.id === registrySnapshot.activePersonAgentId,
      ) ?? registrySnapshot.personAgents[0];

    const now = new Date().toISOString();
    const run: SwarmRunSnapshot = {
      runId: randomUUID(),
      goal,
      projectPath,
      coordinatorId: activePersonAgent?.id ?? 'coordinator',
      coordinatorName: activePersonAgent?.name ?? '总控',
      plannerSource: 'role-heuristic',
      planSummary: '正在规划无冲突并行子任务...',
      status: 'planning',
      maxConcurrency,
      activeConcurrency: 0,
      jitterRangeMs: [this.jitterRangeMs[0], this.jitterRangeMs[1]],
      enableReviewLoop,
      maxReviewRejections,
      subtasks: [],
      createdAt: now,
      updatedAt: now,
    };

    const abortController = new AbortController();
    this.currentRun = run;
    this.activeAbortController = abortController;
    this.runningSessionIds.clear();
    this.emitRunUpdated(run);

    const runPromise = this.executeRun(run, abortController.signal);
    this.activeRunPromises.set(run.runId, runPromise);

    return cloneRunSnapshot(run);
  }

  cancelSwarm(): boolean {
    if (
      !this.currentRun ||
      (this.currentRun.status !== 'planning' &&
        this.currentRun.status !== 'running')
    ) {
      return false;
    }

    this.activeAbortController?.abort();
    for (const sessionId of Array.from(this.runningSessionIds)) {
      try {
        this.ptyManager.kill(sessionId);
      } catch {
        // Ignore kill failures on already-exited sessions.
      }
    }
    return true;
  }

  clearState(): void {
    if (
      this.currentRun &&
      (this.currentRun.status === 'planning' ||
        this.currentRun.status === 'running')
    ) {
      throw new Error('Swarm 任务正在运行中，请先取消后再清空状态');
    }
    this.currentRun = null;
    this.activeAbortController = null;
    this.emit('event', { type: 'run:cleared' });
  }

  async waitForRun(runId: string): Promise<SwarmRunSnapshot | null> {
    const pending = this.activeRunPromises.get(runId);
    if (pending) {
      return pending;
    }
    if (this.currentRun?.runId === runId) {
      return this.getState();
    }
    return null;
  }

  dispose(): void {
    this.cancelSwarm();
    this.removeAllListeners();
  }

  private emitRunUpdated(run: SwarmRunSnapshot): void {
    run.updatedAt = new Date().toISOString();
    this.emit('event', {
      type: 'run:updated',
      run: cloneRunSnapshot(run),
    });
  }

  private async runInSpawnGate<T>(fn: () => Promise<T>): Promise<T> {
    let releaseGate!: () => void;
    const nextGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const prevGate = this.spawnGate;
    this.spawnGate = prevGate.then(() => nextGate, () => nextGate);
    await prevGate;
    try {
      return await fn();
    } finally {
      releaseGate();
    }
  }

  private async executeRun(
    run: SwarmRunSnapshot,
    signal: AbortSignal,
  ): Promise<SwarmRunSnapshot> {
    const spawnCounter = { count: 0 };

    try {
      const snapshot = this.agentRegistry.getSnapshot();
      const enabledWorkers = snapshot.workerAgents.filter((w) => w.enabled);
      const activePersonAgent =
        snapshot.personAgents.find(
          (p) => p.id === snapshot.activePersonAgentId,
        ) ?? snapshot.personAgents[0];

      const detectedTools = await this.envDetector.detectAll(
        this.agentRegistry.getCustomPathMap(),
      );
      const cooldownIds = new Set(
        (this.quotaMonitor?.getAllStatuses() ?? [])
          .filter((s) => s.health === 'cooldown')
          .map((s) => s.agentId),
      );

      if (signal.aborted) {
        return this.finalizeRun(run, 'cancelled');
      }

      if (!activePersonAgent) {
        run.planSummary = '未配置可用的总控 PersonAgent，无法启动 Swarm 规划。';
        return this.finalizeRun(run, 'failed');
      }

      let canUseWorktree = false;
      if (this.gitVersionManager) {
        try {
          const repoStatus = await this.gitVersionManager.getRepoStatus(
            run.projectPath,
          );
          if (repoStatus.isGitRepo && repoStatus.hasCommits) {
            canUseWorktree = Boolean(this.worktreeManager);
            try {
              const cp = await this.gitVersionManager.createCheckpoint(
                run.projectPath,
                `swarm-${run.runId.slice(0, 8)}`,
              );
              run.checkpointTag = cp.tagName;
            } catch {
              // Non-fatal: continue even if checkpoint tag creation fails.
            }
          }
        } catch {
          canUseWorktree = false;
        }
      }

      if (signal.aborted) {
        return this.finalizeRun(run, 'cancelled');
      }

      const plan = await this.coordinator.planTasks({
        userPrompt: run.goal,
        activePersonAgent,
        workers: enabledWorkers,
        detectedTools,
        cooldownAgentIds: cooldownIds,
        cwd: run.projectPath,
      });

      if (signal.aborted) {
        return this.finalizeRun(run, 'cancelled');
      }

      run.coordinatorId = activePersonAgent.id;
      run.coordinatorName = activePersonAgent.name;
      run.plannerSource = plan.plannerSource;
      run.planSummary = plan.planSummary;
      run.fallbackReason = plan.fallbackReason;

      const subtasks = buildSwarmSubtasksFromPlan(
        run.goal,
        plan.tasks,
        enabledWorkers,
        detectedTools,
        cooldownIds,
        run.enableReviewLoop,
        run.maxReviewRejections,
      );

      if (subtasks.length === 0) {
        run.planSummary = '当前没有已启用的 Worker Agent，无法执行 Swarm 任务。';
        return this.finalizeRun(run, 'failed');
      }

      run.subtasks = subtasks;
      run.status = 'running';
      this.emitRunUpdated(run);

      await this.scheduleSubtasks(
        run,
        enabledWorkers,
        canUseWorktree,
        spawnCounter,
        signal,
      );

      const finalStatus = this.computeFinalStatus(run, signal);
      return this.finalizeRun(run, finalStatus);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      run.planSummary = `${run.planSummary}\n执行异常：${msg}`;
      return this.finalizeRun(run, signal.aborted ? 'cancelled' : 'failed');
    } finally {
      if (this.currentRun?.runId === run.runId) {
        this.activeAbortController = null;
      }
      this.activeRunPromises.delete(run.runId);
    }
  }

  private async scheduleSubtasks(
    run: SwarmRunSnapshot,
    enabledWorkers: WorkerAgentConfig[],
    canUseWorktree: boolean,
    spawnCounter: { count: number },
    signal: AbortSignal,
  ): Promise<void> {
    const subtaskMap = new Map(run.subtasks.map((s) => [s.id, s]));
    const pendingIds = new Set(run.subtasks.map((s) => s.id));
    const finishedIds = new Set<string>();
    const inFlight = new Map<string, Promise<void>>();

    while (pendingIds.size > 0 || inFlight.size > 0) {
      if (signal.aborted) {
        for (const id of Array.from(pendingIds)) {
          const node = subtaskMap.get(id);
          if (node) {
            node.status = 'cancelled';
            node.completedAt = new Date().toISOString();
          }
          pendingIds.delete(id);
          finishedIds.add(id);
        }
        this.emitRunUpdated(run);
        if (inFlight.size > 0) {
          await Promise.all(inFlight.values());
        }
        break;
      }

      while (inFlight.size < run.maxConcurrency) {
        const nextReadyId = Array.from(pendingIds).find((id) => {
          const node = subtaskMap.get(id);
          if (!node) return false;
          return node.dependencies.every(
            (depId) => !subtaskMap.has(depId) || finishedIds.has(depId),
          );
        });
        if (!nextReadyId) break;

        pendingIds.delete(nextReadyId);
        const node = subtaskMap.get(nextReadyId)!;
        run.activeConcurrency += 1;
        this.emitRunUpdated(run);

        const taskPromise = this.executeSubtaskLoop(
          run,
          node,
          enabledWorkers,
          canUseWorktree,
          spawnCounter,
          signal,
        ).finally(() => {
          inFlight.delete(nextReadyId);
          finishedIds.add(nextReadyId);
          run.activeConcurrency = Math.max(0, run.activeConcurrency - 1);
          this.emitRunUpdated(run);
        });

        inFlight.set(nextReadyId, taskPromise);
      }

      if (inFlight.size > 0) {
        await Promise.race(inFlight.values());
      } else if (pendingIds.size > 0) {
        // Unresolvable dependency cycle — fail remaining subtasks cleanly.
        for (const id of Array.from(pendingIds)) {
          const node = subtaskMap.get(id);
          if (node) {
            node.status = 'failed';
            node.error = '子任务依赖存在循环或无法满足';
            node.completedAt = new Date().toISOString();
          }
          pendingIds.delete(id);
          finishedIds.add(id);
        }
        this.emitRunUpdated(run);
        break;
      }
    }
  }

  private async executeSubtaskLoop(
    run: SwarmRunSnapshot,
    subtask: SwarmSubtaskNode,
    enabledWorkers: WorkerAgentConfig[],
    canUseWorktree: boolean,
    spawnCounter: { count: number },
    signal: AbortSignal,
  ): Promise<void> {
    subtask.startedAt = new Date().toISOString();
    const coderWorker = enabledWorkers.find((w) => w.id === subtask.workerId);
    if (!coderWorker) {
      subtask.status = 'failed';
      subtask.error = `未找到已启用的编码 Worker：${subtask.workerId}`;
      subtask.completedAt = new Date().toISOString();
      this.emitRunUpdated(run);
      return;
    }

    let lastReviewFeedback: string | null = null;

    while (true) {
      if (signal.aborted) {
        subtask.status = 'cancelled';
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      const codingPrompt = buildCodingPrompt(run, subtask, lastReviewFeedback);
      const coderRun = await this.launchWithGateAndRun({
        run,
        subtask,
        worker: coderWorker,
        roleLabel: `coding-r${subtask.codingRound}`,
        prompt: codingPrompt,
        phaseStatus: 'coding',
        canUseWorktree,
        spawnCounter,
        signal,
      });

      if (coderRun.aborted) {
        subtask.status = 'cancelled';
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      if (coderRun.blockedReason) {
        subtask.status = 'failed';
        subtask.error = coderRun.blockedReason;
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      const execCwd = subtask.worktreePath || run.projectPath;
      const coderSummaryLines = extractKeyOutputLines(coderRun.rawOutput, 20);
      const changedFiles = await collectChangedFiles(execCwd, coderRun.rawOutput);
      subtask.outputSummaryLines = coderSummaryLines;
      subtask.changedFiles = changedFiles;

      if (coderRun.exitCode !== 0) {
        subtask.status = 'failed';
        subtask.error =
          coderRun.spawnError ??
          `编码 Worker 异常退出（exitCode=${coderRun.exitCode}）`;
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      if (!run.enableReviewLoop || !subtask.reviewerWorkerId) {
        subtask.status = 'completed';
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      const reviewerWorker = enabledWorkers.find(
        (w) => w.id === subtask.reviewerWorkerId,
      );
      if (!reviewerWorker) {
        subtask.status = 'completed';
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      let diffText = '';
      if (subtask.worktreePath && this.worktreeManager) {
        try {
          const diffResult = await this.worktreeManager.getDiff(
            subtask.worktreePath,
          );
          diffText = diffResult.diffText;
        } catch {
          diffText = '';
        }
      }

      if (signal.aborted) {
        subtask.status = 'cancelled';
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      const reviewPrompt = buildReviewPrompt(
        subtask,
        diffText,
        coderSummaryLines,
      );
      const reviewRun = await this.launchWithGateAndRun({
        run,
        subtask,
        worker: reviewerWorker,
        roleLabel: `review-r${subtask.codingRound}`,
        prompt: reviewPrompt,
        phaseStatus: 'reviewing',
        canUseWorktree: false,
        spawnCounter,
        signal,
      });

      if (reviewRun.aborted) {
        subtask.status = 'cancelled';
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      if (reviewRun.blockedReason) {
        subtask.status = 'failed';
        subtask.error = reviewRun.blockedReason;
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      const parsed = parseReviewVerdict(
        reviewRun.rawOutput,
        reviewRun.exitCode,
      );
      const roundEntry: SwarmReviewRound = {
        round: subtask.codingRound,
        reviewerId: reviewerWorker.id,
        reviewerName: reviewerWorker.name,
        sessionId: reviewRun.sessionId,
        verdict: parsed.verdict,
        feedback: parsed.feedback,
        completedAt: new Date().toISOString(),
      };
      subtask.reviewHistory.push(roundEntry);

      if (parsed.verdict === 'approved') {
        subtask.status = 'completed';
        subtask.completedAt = new Date().toISOString();
        this.emitRunUpdated(run);
        return;
      }

      subtask.rejectionCount += 1;
      if (subtask.rejectionCount > subtask.maxReviewRejections) {
        const reason = `审查打回已超过最大轮次（${subtask.maxReviewRejections} 轮），已自动熔断交由人工接管`;
        subtask.status = 'needs-human';
        subtask.needsHumanReason = reason;
        subtask.completedAt = new Date().toISOString();
        this.quotaMonitor?.logAudit({
          category: 'circuit-breaker',
          action: 'swarm_review_limit',
          severity: 'warn',
          agentId: subtask.workerId,
          agentName: subtask.workerName,
          summary: `${subtask.title}：${reason}`,
          details: `reviewer=${reviewerWorker.name} rejections=${subtask.rejectionCount}/${subtask.maxReviewRejections}`,
        });
        this.emitRunUpdated(run);
        return;
      }

      lastReviewFeedback = parsed.feedback || '审查未通过，请重新检查需求并修复问题。';
      subtask.codingRound += 1;
      this.emitRunUpdated(run);
    }
  }

  private async launchWithGateAndRun(params: {
    run: SwarmRunSnapshot;
    subtask: SwarmSubtaskNode;
    worker: WorkerAgentConfig;
    roleLabel: string;
    prompt: string;
    phaseStatus: 'coding' | 'reviewing';
    canUseWorktree: boolean;
    spawnCounter: { count: number };
    signal: AbortSignal;
  }): Promise<{
    aborted: boolean;
    blockedReason?: string;
    spawnError?: string;
    sessionId?: string;
    rawOutput: string;
    exitCode: number;
  }> {
    const {
      run,
      subtask,
      worker,
      roleLabel,
      prompt,
      phaseStatus,
      canUseWorktree,
      spawnCounter,
      signal,
    } = params;

    let sessionId: string | undefined;
    let completionPromise: Promise<{ rawOutput: string; exitCode: number }> | null =
      null;

    const gateOutcome = await this.runInSpawnGate<{
      aborted: boolean;
      blockedReason?: string;
      spawnError?: string;
    }>(async () => {
      if (signal.aborted) {
        return { aborted: true };
      }

      if (spawnCounter.count > 0) {
        const delayMs = computeRandomJitterMs(
          run.jitterRangeMs[0],
          run.jitterRangeMs[1],
        );
        subtask.status = 'staggering';
        subtask.staggerDelayMs = delayMs;
        this.emitRunUpdated(run);
        await this.sleepFn(delayMs, signal);
        if (signal.aborted) {
          return { aborted: true };
        }
      }

      const cooldownCheck = this.quotaMonitor?.isAgentInCooldown(worker.id);
      if (cooldownCheck?.inCooldown) {
        const resetAtRaw = cooldownCheck.status?.cooldownUntil;
        const resetLabel = resetAtRaw
          ? new Date(resetAtRaw).toLocaleTimeString('zh-CN', { hour12: false })
          : '稍后';
        const reason = `${worker.name} 当前处于限流冷却中（预计 ${resetLabel} 恢复），已阻止 Swarm 启动`;
        this.quotaMonitor?.logAudit({
          category: 'quota',
          action: 'swarm_dispatch_blocked_cooldown',
          severity: 'warn',
          agentId: worker.id,
          agentName: worker.name,
          summary: reason,
          details: `subtask=${subtask.id} phase=${phaseStatus}`,
        });
        return { aborted: false, blockedReason: reason };
      }

      const executableTarget = worker.customPath?.trim() || worker.command;
      const resolved = await this.envDetector.resolveExecutable(executableTarget);
      if (!resolved) {
        return {
          aborted: false,
          blockedReason: `未找到 ${worker.name} 可执行文件（${executableTarget}）`,
        };
      }

      if (signal.aborted) {
        return { aborted: true };
      }

      if (canUseWorktree && this.worktreeManager && !subtask.worktreePath) {
        try {
          const wt = await this.worktreeManager.createWorktree(
            run.projectPath,
            `sw-${subtask.id.slice(0, 8)}`,
            worker.id,
          );
          subtask.worktreePath = wt.worktreePath;
          subtask.worktreeBranch = wt.branchName;
          this.emitRunUpdated(run);
        } catch {
          // Non-fatal: fall back to projectPath if worktree creation fails.
        }
      }

      if (signal.aborted) {
        return { aborted: true };
      }

      const execCwd = subtask.worktreePath || run.projectPath;
      const invocation = buildWorkerCliInvocation(worker, resolved.path, prompt);
      const nextSessionId = randomUUID();
      sessionId = nextSessionId;

      subtask.status = phaseStatus;
      subtask.activeSessionId = nextSessionId;
      this.runningSessionIds.add(nextSessionId);
      this.emitRunUpdated(run);

      let resolveCompletion!: (value: {
        rawOutput: string;
        exitCode: number;
      }) => void;
      completionPromise = new Promise<{ rawOutput: string; exitCode: number }>(
        (resolve) => {
          resolveCompletion = resolve;
        },
      );

      let rawOutput = '';
      let settled = false;

      const cleanup = (): void => {
        this.ptyManager.off('data', onData);
        this.ptyManager.off('exit', onExit);
        this.runningSessionIds.delete(nextSessionId);
        if (subtask.activeSessionId === nextSessionId) {
          subtask.activeSessionId = undefined;
        }
      };

      const onData = (event: { sessionId: string; data: string }): void => {
        if (event.sessionId !== nextSessionId || settled) return;
        rawOutput += event.data;
      };

      const onExit = (event: {
        sessionId: string;
        exitCode: number;
      }): void => {
        if (event.sessionId !== nextSessionId || settled) return;
        settled = true;
        cleanup();
        resolveCompletion({ rawOutput, exitCode: event.exitCode });
      };

      // Subscribe before spawn so ultra-fast processes cannot miss their exit event.
      this.ptyManager.on('data', onData);
      this.ptyManager.on('exit', onExit);

      try {
        this.ptyManager.spawn({
          sessionId: nextSessionId,
          agentId: worker.id,
          title: `Swarm · ${worker.name} · ${roleLabel}`,
          command: invocation.command,
          args: invocation.args,
          cwd: execCwd,
          worktreePath: subtask.worktreePath,
          worktreeBranch: subtask.worktreeBranch,
          repoPath: subtask.worktreePath ? run.projectPath : undefined,
        });
        spawnCounter.count += 1;
        return { aborted: false };
      } catch (error) {
        if (!settled) {
          settled = true;
          cleanup();
          const errText =
            error instanceof Error ? error.message : String(error);
          resolveCompletion({ rawOutput: '', exitCode: 1 });
          return { aborted: false, spawnError: errText };
        }
        return { aborted: false };
      }
    });

    if (gateOutcome.aborted) {
      return { aborted: true, rawOutput: '', exitCode: 1 };
    }
    if (gateOutcome.blockedReason) {
      return {
        aborted: false,
        blockedReason: gateOutcome.blockedReason,
        rawOutput: '',
        exitCode: 1,
      };
    }
    if (gateOutcome.spawnError) {
      return {
        aborted: false,
        spawnError: gateOutcome.spawnError,
        rawOutput: '',
        exitCode: 1,
      };
    }

    const result = await completionPromise!;
    if (signal.aborted) {
      return {
        aborted: true,
        sessionId,
        rawOutput: result.rawOutput,
        exitCode: result.exitCode,
      };
    }

    return {
      aborted: false,
      sessionId,
      rawOutput: result.rawOutput,
      exitCode: result.exitCode,
    };
  }

  private computeFinalStatus(
    run: SwarmRunSnapshot,
    signal: AbortSignal,
  ): SwarmRunStatus {
    if (signal.aborted) {
      return 'cancelled';
    }
    if (run.subtasks.some((s) => s.status === 'needs-human')) {
      return 'needs-human';
    }
    if (run.subtasks.some((s) => s.status === 'failed')) {
      return 'failed';
    }
    return 'completed';
  }

  private finalizeRun(
    run: SwarmRunSnapshot,
    status: SwarmRunStatus,
  ): SwarmRunSnapshot {
    run.status = status;
    run.activeConcurrency = 0;
    run.completedAt = new Date().toISOString();
    run.summaryMarkdown = buildSwarmSummaryMarkdown(run);

    try {
      const completedCount = run.subtasks.filter(
        (s) => s.status === 'completed',
      ).length;
      this.memoryStore?.recordTaskSummary({
        projectPath: run.projectPath,
        agentName: run.coordinatorName,
        role: 'swarm',
        taskSummary: `Swarm [${runStatusLabel(status)}] (${completedCount}/${run.subtasks.length} 完成)：${run.goal.slice(0, 140)}`,
        createdAt: run.completedAt,
      });
    } catch {
      // Non-fatal: ignore memory persistence errors.
    }

    try {
      this.quotaMonitor?.logAudit({
        category: 'dispatch',
        action: 'swarm_finished',
        severity:
          status === 'failed'
            ? 'error'
            : status === 'needs-human'
              ? 'warn'
              : 'info',
        agentId: run.coordinatorId,
        agentName: run.coordinatorName,
        summary: `Swarm 任务结束（${runStatusLabel(status)}，${run.subtasks.length} 个子任务）`,
        details: `runId=${run.runId} maxConcurrency=${run.maxConcurrency}`,
      });
    } catch {
      // Non-fatal: ignore audit logging errors.
    }

    this.emitRunUpdated(run);
    return cloneRunSnapshot(run);
  }
}
