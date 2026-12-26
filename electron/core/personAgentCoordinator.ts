import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import type {
  DetectedTool,
  HandoffContextSummary,
  ManualBridgePacket,
  PersonAgentConfig,
  PlannedWorkerTask,
  PlannerSource,
  WorkerAgentConfig,
  WorkerRunStatus,
} from '../../shared/types';
import type { EnvDetector } from './envDetector';
import {
  ManualBridgeAdapter,
  OfficialApiAdapter,
  OfficialCliAdapter,
  type EncryptedSecretStore,
  normalizeAdapterMode,
} from './personAgentAdapter';

const DEFAULT_CLI_TIMEOUT_MS = 45_000;
const MAX_SUMMARY_TIMEOUT_MS = 30_000;
const MAX_EXEC_BUFFER = 2 * 1024 * 1024;
const MAX_OUTPUT_LINE_CHARS = 240;
const MAX_HINT_CHARS = 160;
const MAX_PLAN_TASKS = 3;

// eslint-disable-next-line no-control-regex
const OSC_ESCAPE_RE = /\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g;
// eslint-disable-next-line no-control-regex
const CSI_ESCAPE_RE = /\x1B\[[0-?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const SINGLE_ESCAPE_RE = /\x1B[@-Z\\-_]/g;
const NOISE_LINE_RE =
  /^[|/\\\-⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⠁⠂⠄⡀⢀⠠⠐⠈●○•.…─━═│┃┌┐└┘├┤┬┴┼╔╗╚╝╠╣╦╩╬█▓▒░▄▀■□▪▫\s]+$/;

const CONFIRMATION_PATTERNS: readonly RegExp[] = [
  /\(y\/n\)/i,
  /\[y\/n\]/i,
  /\(yes\/no\)/i,
  /\[yes\/no\]/i,
  /\bdo you want to\b/i,
  /\bproceed\?/i,
  /\bcontinue\?/i,
  /\bapprove\b/i,
  /\ballow\b.*\?/i,
  /\bpress enter\b/i,
  /\btrust this\b/i,
  /\boverwrite\b/i,
  /\bpermission\b/i,
  /是否继续/,
  /确认执行/,
  /是否允许/,
  /请输入\s*y\/n/i,
];

const WORKER_ALIASES: Readonly<Record<string, string>> = {
  agy: 'antigravity',
  antigravity: 'antigravity',
  codex: 'codex',
  claude: 'claude',
  'claude-code': 'claude',
};

interface RoleDomain {
  key: string;
  label: string;
  targetRoles: readonly string[];
  keywords: readonly string[];
}

const ROLE_DOMAINS: readonly RoleDomain[] = [
  {
    key: 'backend',
    label: '后端/重构',
    targetRoles: ['backend', 'refactor'],
    keywords: [
      'backend',
      'api',
      'server',
      'db',
      'database',
      'sql',
      'endpoint',
      'service',
      'refactor',
      '后端',
      '接口',
      '数据库',
      '服务端',
      '重构',
    ],
  },
  {
    key: 'frontend',
    label: '前端/审查/测试',
    targetRoles: ['frontend', 'review', 'test'],
    keywords: [
      'frontend',
      'ui',
      'ux',
      'react',
      'css',
      'tailwind',
      'component',
      'page',
      'layout',
      'review',
      'audit',
      'test',
      'spec',
      'jest',
      'vitest',
      '前端',
      '界面',
      '组件',
      '页面',
      '样式',
      '测试',
      '审查',
    ],
  },
  {
    key: 'architecture',
    label: '架构/调试',
    targetRoles: ['architecture', 'debug'],
    keywords: [
      'architecture',
      'design',
      'plan',
      'schema',
      'debug',
      'bug',
      'error',
      'crash',
      'fix',
      'investigate',
      'trace',
      '架构',
      '设计',
      '方案',
      '调试',
      '报错',
      '异常',
      '排查',
    ],
  },
];

export interface CoordinatorPlan {
  planSummary: string;
  tasks: PlannedWorkerTask[];
  plannerSource: PlannerSource;
  fallbackReason?: string;
  manualBridgePacket?: ManualBridgePacket;
  isDirectReply?: boolean;
}

export interface WorkerExecutionResult {
  task: PlannedWorkerTask;
  status: WorkerRunStatus;
  exitCode?: number;
  outputSummaryLines: string[];
  changedFiles: string[];
  gitDiffStat?: string;
  error?: string;
}

export interface PersonAgentCoordinatorOptions {
  envDetector: EnvDetector;
  cliTimeoutMs?: number;
  secretStore?: EncryptedSecretStore;
  fetchImpl?: typeof fetch;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  error: Error | null;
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

function isWindowsScript(filePath: string): boolean {
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(filePath);
}

export function stripAnsi(input: string): string {
  if (!input) return '';
  const withoutEscapes = input
    .replace(OSC_ESCAPE_RE, '')
    .replace(CSI_ESCAPE_RE, '')
    .replace(SINGLE_ESCAPE_RE, '')
    .replace(/\r\n/g, '\n');

  return withoutEscapes
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) return line;
      const segments = line.split('\r');
      for (let i = segments.length - 1; i >= 0; i--) {
        if (segments[i].length > 0) {
          return segments[i];
        }
      }
      return '';
    })
    .join('\n');
}

export function extractKeyOutputLines(
  rawOutput: string,
  maxLines = 20,
): string[] {
  if (!rawOutput || maxLines <= 0) return [];
  const cleaned = stripAnsi(rawOutput);
  const meaningful: string[] = [];

  for (const rawLine of cleaned.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (NOISE_LINE_RE.test(trimmed)) continue;
    meaningful.push(trimmed.slice(0, MAX_OUTPUT_LINE_CHARS));
  }

  return meaningful.slice(-maxLines);
}

/**
 * Extracts full readable dialog lines from PTY output while preserving
 * indentation and single blank lines so Markdown lists, paragraphs, and code
 * blocks render intact in the pure dialog bubble.
 */
export function extractDialogOutputLines(
  rawOutput: string,
  maxLines = 400,
): string[] {
  if (!rawOutput || maxLines <= 0) return [];
  const cleaned = stripAnsi(rawOutput);
  const lines: string[] = [];
  let prevBlank = true;

  for (const rawLine of cleaned.split('\n')) {
    const rtrimmed = rawLine.replace(/\s+$/, '');
    const trimmed = rtrimmed.trim();
    if (!trimmed) {
      if (!prevBlank) {
        lines.push('');
        prevBlank = true;
      }
      continue;
    }
    if (NOISE_LINE_RE.test(trimmed)) continue;
    lines.push(rtrimmed);
    prevBlank = false;
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  return lines.length > maxLines ? lines.slice(-maxLines) : lines;
}

export function detectConfirmationPrompt(recentOutput: string): {
  waiting: boolean;
  hint?: string;
} {
  if (!recentOutput) return { waiting: false };
  const nonEmptyLines = stripAnsi(recentOutput)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const tailLines = nonEmptyLines.slice(-6);
  for (let i = tailLines.length - 1; i >= 0; i--) {
    const line = tailLines[i];
    if (CONFIRMATION_PATTERNS.some((pattern) => pattern.test(line))) {
      return { waiting: true, hint: line.slice(0, MAX_HINT_CHARS) };
    }
  }

  return { waiting: false };
}

export function sanitizeWindowsCmdArg(arg: string): string {
  return arg
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/"/g, "'")
    .replace(/[&|<>%^]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildCanonicalCliArgs(
  commandBase: string,
  defaultArgs: string[],
  prompt: string,
): string[] {
  const base = commandBase.toLowerCase();
  if (base === 'agy' || base === 'antigravity') {
    const fastFlags: string[] = [];
    if (!defaultArgs.includes('--disable-slash-commands')) {
      fastFlags.push('--disable-slash-commands');
    }
    if (!defaultArgs.includes('--effort')) {
      fastFlags.push('--effort', 'low');
    }
    return [...defaultArgs, ...fastFlags, '-p', prompt];
  }
  if (base === 'claude') {
    return [...defaultArgs, '-p', prompt];
  }
  if (base === 'codex') {
    const execFlags: string[] = [];
    if (!defaultArgs.includes('--skip-git-repo-check')) {
      execFlags.push('--skip-git-repo-check');
    }
    if (!defaultArgs.includes('--ephemeral')) {
      execFlags.push('--ephemeral');
    }
    if (
      !defaultArgs.includes('--ignore-user-config') &&
      !defaultArgs.includes('-c') &&
      !defaultArgs.includes('--config')
    ) {
      execFlags.push('--ignore-user-config');
    }
    return [...defaultArgs, 'exec', ...execFlags, prompt];
  }
  return [...defaultArgs, prompt];
}

export function buildWorkerCliInvocation(
  worker: WorkerAgentConfig,
  resolvedCommand: string,
  prompt: string,
): { command: string; args: string[] } {
  const safePrompt = isWindowsScript(resolvedCommand)
    ? sanitizeWindowsCmdArg(prompt)
    : prompt;
  const resolvedBase = getCommandBasename(resolvedCommand);
  const workerBase = getCommandBasename(worker.command || '');
  const canonicalBase =
    resolvedBase in WORKER_ALIASES
      ? resolvedBase
      : workerBase in WORKER_ALIASES
        ? workerBase
        : resolvedBase || workerBase;

  const args = buildCanonicalCliArgs(
    canonicalBase,
    Array.isArray(worker.defaultArgs) ? worker.defaultArgs : [],
    safePrompt,
  );

  return { command: resolvedCommand, args };
}

function resolveWorkerByIdentifier(
  identifier: string,
  workers: WorkerAgentConfig[],
): WorkerAgentConfig | null {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return null;

  const exactId = workers.find((w) => w.id.toLowerCase() === normalized);
  if (exactId) return exactId;

  const byCommand = workers.find(
    (w) => getCommandBasename(w.command) === normalized,
  );
  if (byCommand) return byCommand;

  const aliasTarget = WORKER_ALIASES[normalized];
  if (aliasTarget) {
    const byAlias = workers.find(
      (w) =>
        w.id.toLowerCase() === aliasTarget ||
        getCommandBasename(w.command) === aliasTarget ||
        (aliasTarget === 'antigravity' && getCommandBasename(w.command) === 'agy'),
    );
    if (byAlias) return byAlias;
  }

  const byName = workers.find((w) => w.name.toLowerCase() === normalized);
  return byName ?? null;
}

function collectJsonCandidates(rawText: string): string[] {
  const cleaned = stripAnsi(rawText).trim();
  if (!cleaned) return [];

  const candidates: string[] = [cleaned];

  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(cleaned)) !== null) {
    const inner = match[1]?.trim();
    if (inner) candidates.push(inner);
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  return candidates;
}

export function parseCoordinatorPlanJson(
  rawText: string,
  workers: WorkerAgentConfig[],
): { planSummary: string; tasks: PlannedWorkerTask[] } | null {
  const enabledWorkers = workers.filter((w) => w.enabled);
  if (enabledWorkers.length === 0) return null;

  for (const candidate of collectJsonCandidates(rawText)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }

    if (!parsed || typeof parsed !== 'object') continue;
    const obj = parsed as Record<string, unknown>;
    const rawList = Array.isArray(obj.dispatch)
      ? obj.dispatch
      : Array.isArray(obj.tasks)
        ? obj.tasks
        : null;
    if (!rawList || rawList.length === 0) continue;

    const tasks: PlannedWorkerTask[] = [];
    for (const rawTask of rawList) {
      if (!rawTask || typeof rawTask !== 'object') continue;
      const item = rawTask as Record<string, unknown>;
      const rawWorkerId =
        typeof item.target === 'string'
          ? item.target
          : typeof item.workerId === 'string'
            ? item.workerId
            : typeof item.worker === 'string'
              ? item.worker
              : '';
      const matchedWorker = resolveWorkerByIdentifier(
        rawWorkerId,
        enabledWorkers,
      );
      if (!matchedWorker) continue;

      const instruction =
        typeof item.task === 'string'
          ? item.task.trim()
          : typeof item.instruction === 'string'
            ? item.instruction.trim()
            : '';
      if (!instruction) continue;

      const role =
        typeof item.role === 'string' && item.role.trim()
          ? item.role.trim()
          : matchedWorker.roles[0] || 'general';
      const step =
        typeof item.step === 'number' && Number.isFinite(item.step) && item.step > 0
          ? Math.floor(item.step)
          : undefined;
      const title =
        typeof item.title === 'string' && item.title.trim()
          ? item.title.trim()
          : undefined;
      const rationale =
        typeof item.rationale === 'string' && item.rationale.trim()
          ? item.rationale.trim()
          : title
            ? `步骤 ${step ?? tasks.length + 1}：${title}`
            : `分配给 ${matchedWorker.name}（${role}）执行`;
      const taskId =
        typeof item.taskId === 'string' && item.taskId.trim()
          ? item.taskId.trim()
          : randomUUID();

      tasks.push({
        taskId,
        ...(step !== undefined ? { step } : {}),
        ...(title ? { title } : {}),
        workerId: matchedWorker.id,
        workerName: matchedWorker.name,
        role,
        instruction,
        rationale,
      });
    }

    if (tasks.length === 0) continue;

    if (tasks.some((t) => t.step !== undefined)) {
      tasks.sort((a, b) => (a.step ?? 999) - (b.step ?? 999));
    }

    const planSummary =
      typeof obj.planSummary === 'string' && obj.planSummary.trim()
        ? obj.planSummary.trim()
        : typeof obj.summary === 'string' && obj.summary.trim()
          ? obj.summary.trim()
          : `已规划 ${tasks.length} 个派单任务，将调度 ${tasks.map((t) => `${t.workerName}(${t.role})`).join(' → ')}。`;

    return { planSummary, tasks };
  }

  return null;
}

export const parseDispatchProtocolJson = parseCoordinatorPlanJson;

export function collectGitDiffStat(cwd: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['diff', '--stat', 'HEAD'],
      {
        cwd,
        timeout: 4000,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 256 * 1024,
      },
      (error, stdout) => {
        if (error) {
          resolve('');
          return;
        }
        const text = typeof stdout === 'string' ? stdout.trim() : '';
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trimEnd())
          .filter(Boolean)
          .slice(0, 25);
        resolve(lines.join('\n'));
      },
    );
  });
}

export function buildPureDispatcherSystemPrompt(
  workers: WorkerAgentConfig[],
  detectedTools: DetectedTool[] = [],
  cooldownAgentIds?: ReadonlySet<string>,
  allowConversationalReply = true,
): string {
  const workerList = workers
    .map((w) => {
      const available = isWorkerAvailable(w, detectedTools);
      const inCooldown = cooldownAgentIds?.has(w.id) ?? false;
      const targetAlias =
        getCommandBasename(w.command) === 'agy' ? 'agy' : w.id;
      return `- target: "${targetAlias}" (id: "${w.id}", name: "${w.name}", roles: [${w.roles.join(', ')}], available: ${available}, cooldown: ${inCooldown})`;
    })
    .join('\n');

  const exampleTargets = workers
    .filter((w) => !cooldownAgentIds?.has(w.id))
    .map((w) => (getCommandBasename(w.command) === 'agy' ? 'agy' : w.id));
  const t1 = exampleTargets[0] ?? 'codex';
  const t2 = exampleTargets[1] ?? t1;

  const roleGuide = workers
    .map((w) => {
      const alias = getCommandBasename(w.command) === 'agy' ? 'agy' : w.id;
      return `${w.name}(${alias}) 负责 [${w.roles.join('/')}]`;
    })
    .join('；');

  const cooldownWorkers = workers.filter((w) => cooldownAgentIds?.has(w.id));
  const cooldownNote =
    cooldownWorkers.length > 0
      ? `\n注意：以下 Worker 当前处于限流冷却中，请优先避免分配任务：${cooldownWorkers.map((w) => `${w.name}(${w.id})`).join('、')}\n`
      : '';

  const modeRule = allowConversationalReply
    ? '3. 如果用户只是闲聊、咨询、讨论方案或需求尚未明确，请直接用简洁中文回复（不要输出 JSON 代码块）；确认要写代码/修改文件时，再输出标准 JSON 代码块拆单派发；'
    : '3. 当前为「自动调度」派单模式：无论用户说得多简洁，都必须直接拆解为 1~N 个清晰、有序、互不冲突的可执行子任务，且**只输出**标准 JSON 代码块（严禁返回纯聊天文本）；';

  return [
    '你是多代理协作总控大脑（MainAgent / PersonAgent），必须严格遵守「纯派单边界（Pure Dispatcher）」：',
    '1. 严禁直接修改任何项目文件或自行执行本地 Shell 命令；',
    '2. 仅负责理解用户需求、拆解步骤、按特长派单给下方已启用的编程工具，并基于 Worker 返回的精简摘要进行验收；',
    modeRule,
    `4. 严格按当前已启用工具分工（${roleGuide || '仅限下方列表'}），严禁派给未列出的工具；多任务（如后端+前端、开发+测试、修改+审查）必须按依赖顺序拆成多个 step，并在每个 task 中写清目标文件路径/实现要求/验收标准：`,
    '```json',
    '{',
    '  "planSummary": "整体拆分思路简述（说明每个任务交给哪个工具及原因）",',
    '  "dispatch": [',
    `    { "step": 1, "target": "${t1}", "title": "子任务标题", "task": "明确、可执行的具体指令" },`,
    `    { "step": 2, "target": "${t2}", "title": "子任务标题", "task": "明确、可执行的具体指令" }`,
    '  ]',
    '}',
    '```',
    '',
    '当前已启用 Worker 列表（优先选择 available 为 true 且 cooldown 为 false 的 Worker）：',
    workerList,
    cooldownNote,
  ].join('\n');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchKeyword(lowerText: string, keyword: string): boolean {
  const kw = keyword.toLowerCase();
  if (/^[a-z0-9]+$/i.test(kw) && kw.length <= 4) {
    return new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(lowerText);
  }
  return lowerText.includes(kw);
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

function scoreWorkerForDomain(
  worker: WorkerAgentConfig,
  domain: RoleDomain,
  available: boolean,
): number {
  const rolesLower = worker.roles.map((r) => r.toLowerCase());
  let score = 0;
  for (const targetRole of domain.targetRoles) {
    if (rolesLower.includes(targetRole)) {
      score += 10;
    }
  }
  if (available) {
    score += 5;
  }
  return score;
}

function selectBestWorkerForDomain(
  workers: WorkerAgentConfig[],
  domain: RoleDomain,
  detectedTools: DetectedTool[],
  usedWorkerIds: Set<string>,
  cooldownAgentIds?: ReadonlySet<string>,
): { worker: WorkerAgentConfig; role: string } {
  const ranked = workers
    .map((worker) => {
      const available = isWorkerAvailable(worker, detectedTools);
      const alreadyUsedPenalty = usedWorkerIds.has(worker.id) ? -8 : 0;
      const cooldownPenalty = cooldownAgentIds?.has(worker.id) ? -100 : 0;
      const score =
        scoreWorkerForDomain(worker, domain, available) +
        alreadyUsedPenalty +
        cooldownPenalty;
      return { worker, score, available };
    })
    .sort((a, b) => b.score - a.score);

  const chosen = ranked[0].worker;
  const matchedRole =
    chosen.roles.find((r) => domain.targetRoles.includes(r.toLowerCase())) ??
    chosen.roles[0] ??
    domain.key;

  return { worker: chosen, role: matchedRole };
}

export function buildRoleHeuristicPlan(
  userPrompt: string,
  workers: WorkerAgentConfig[],
  detectedTools: DetectedTool[],
  cooldownAgentIds?: ReadonlySet<string>,
): { planSummary: string; tasks: PlannedWorkerTask[] } {
  const enabledWorkers = workers.filter((w) => w.enabled);
  if (enabledWorkers.length === 0) {
    return {
      planSummary: '当前没有已启用的 Worker Agent，无法生成执行计划。',
      tasks: [],
    };
  }

  const lowerPrompt = userPrompt.toLowerCase();
  const domainMatches = ROLE_DOMAINS.map((domain) => {
    const hits = domain.keywords.filter((kw) => matchKeyword(lowerPrompt, kw));
    return { domain, hits, score: hits.length };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  if (domainMatches.length > 1) {
    const tasks: PlannedWorkerTask[] = [];
    const usedWorkerIds = new Set<string>();
    const selectedDomains = domainMatches.slice(0, MAX_PLAN_TASKS);

    for (const match of selectedDomains) {
      const { worker, role } = selectBestWorkerForDomain(
        enabledWorkers,
        match.domain,
        detectedTools,
        usedWorkerIds,
        cooldownAgentIds,
      );
      usedWorkerIds.add(worker.id);

      const instruction = `针对以下用户需求，重点完成【${match.domain.label}】（角色：${role}）相关工作：\n${userPrompt.trim()}`;
      const rationale = `命中 ${match.domain.label} 关键词（${match.hits.slice(0, 4).join('、')}），匹配 ${worker.name} 的角色职责（${worker.roles.join('/')}）。`;

      tasks.push({
        taskId: randomUUID(),
        workerId: worker.id,
        workerName: worker.name,
        role,
        instruction,
        rationale,
      });
    }

    return {
      planSummary: `检测到复合需求（${selectedDomains.map((d) => d.domain.label).join(' + ')}），已拆分为 ${tasks.length} 个顺序任务：${tasks.map((t) => `${t.workerName}(${t.role})`).join(' → ')}。`,
      tasks,
    };
  }

  if (domainMatches.length === 1) {
    const match = domainMatches[0];
    const { worker, role } = selectBestWorkerForDomain(
      enabledWorkers,
      match.domain,
      detectedTools,
      new Set<string>(),
      cooldownAgentIds,
    );

    return {
      planSummary: `根据关键词路由（${match.domain.label}），已指派 ${worker.name}（${role}）执行。`,
      tasks: [
        {
          taskId: randomUUID(),
          workerId: worker.id,
          workerName: worker.name,
          role,
          instruction: userPrompt.trim(),
          rationale: `命中 ${match.domain.label} 关键词（${match.hits.slice(0, 4).join('、')}），选择最匹配的可用代理 ${worker.name}。`,
        },
      ],
    };
  }

  const fallbackWorker =
    enabledWorkers.find(
      (w) =>
        !cooldownAgentIds?.has(w.id) && isWorkerAvailable(w, detectedTools),
    ) ??
    enabledWorkers.find((w) => !cooldownAgentIds?.has(w.id)) ??
    enabledWorkers.find((w) => isWorkerAvailable(w, detectedTools)) ??
    enabledWorkers[0];
  const fallbackRole = fallbackWorker.roles[0] || 'general';

  return {
    planSummary: `未命中特定角色关键词，已选择当前可用优先代理 ${fallbackWorker.name}（${fallbackRole}）执行。`,
    tasks: [
      {
        taskId: randomUUID(),
        workerId: fallbackWorker.id,
        workerName: fallbackWorker.name,
        role: fallbackRole,
        instruction: userPrompt.trim(),
        rationale: `通用请求默认分派给当前优先可用的 ${fallbackWorker.name}。`,
      },
    ],
  };
}

function execFileWithTimeout(
  file: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: MAX_EXEC_BUFFER,
      },
      (error, stdout, stderr) => {
        resolve({
          stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
          stderr: typeof stderr === 'string' ? stderr : String(stderr ?? ''),
          error: error ?? null,
        });
      },
    );
  });
}

function buildPlanningPrompt(
  userPrompt: string,
  workers: WorkerAgentConfig[],
  detectedTools: DetectedTool[],
  handoffContext?: HandoffContextSummary | null,
  cooldownAgentIds?: ReadonlySet<string>,
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>,
  allowConversationalReply = true,
): string {
  const historyBlock =
    conversationHistory && conversationHistory.length > 0
      ? [
          '',
          '近期私聊上下文（供参考）：',
          ...conversationHistory.slice(-6).map((h) => {
            const label = h.role === 'user' ? '用户' : 'MainAgent';
            const snippet = h.content.replace(/\s+/g, ' ').trim().slice(0, 300);
            return `- ${label}: ${snippet}`;
          }),
          '',
        ].join('\n')
      : '';

  const handoffBlock = handoffContext
    ? `\n上一步执行交接（来自 ${handoffContext.fromAgentName}）：\n变更文件：${handoffContext.changedFiles.length > 0 ? handoffContext.changedFiles.join(', ') : '无'}\n关键输出：\n${handoffContext.recentLines.slice(-20).join('\n')}\n`
    : '';

  return [
    buildPureDispatcherSystemPrompt(
      workers,
      detectedTools,
      cooldownAgentIds,
      allowConversationalReply,
    ),
    historyBlock,
    handoffBlock,
    '用户需求：',
    userPrompt.trim(),
  ].join('\n');
}

export function buildAcceptanceFeedbackPacket(
  userPrompt: string,
  plan: CoordinatorPlan,
  results: WorkerExecutionResult[],
): string {
  return buildSummaryPrompt(userPrompt, plan, results);
}

function buildSummaryPrompt(
  userPrompt: string,
  plan: CoordinatorPlan,
  results: WorkerExecutionResult[],
): string {
  const details = results
    .map((r, idx) => {
      const snippet = r.outputSummaryLines.slice(-20).join('\n') || '（无输出）';
      const files =
        r.changedFiles.length > 0 ? r.changedFiles.join(', ') : '无';
      const diffStatBlock = r.gitDiffStat?.trim()
        ? `- git diff --stat:\n${r.gitDiffStat.trim()}`
        : '- git diff --stat: （无或非 Git 仓库）';
      return [
        `### 任务 ${idx + 1}: ${r.task.workerName} (${r.task.role})`,
        `- 执行状态: ${r.status}${r.exitCode !== undefined ? ` (exitCode=${r.exitCode})` : ''}`,
        `- 变更文件: ${files}`,
        diffStatBlock,
        `- 错误: ${r.error ?? '无'}`,
        `- 最近 20 行关键输出摘要:\n${snippet}`,
      ].join('\n');
    })
    .join('\n\n');

  return [
    '你是多代理协作总控大脑（MainAgent / PersonAgent），请遵守「纯派单边界」，禁止直接改代码或跑命令。',
    '以下是 Worker 执行完成后的极简验收摘要（不包含完整源码）。请用简洁中文 Markdown 给出验收结论；',
    '如果确实需要继续补充修正，请额外输出标准派单 JSON 代码块 `{ "dispatch": [{ "target": "agy" | "codex" | "claude", "role": "...", "task": "..." }] }`。',
    '',
    `原始需求：${userPrompt.trim()}`,
    `执行计划：${plan.planSummary}`,
    '',
    details,
  ].join('\n');
}

function statusLabel(status: WorkerRunStatus): string {
  switch (status) {
    case 'completed':
      return '已完成';
    case 'failed':
      return '失败';
    case 'cancelled':
      return '已取消';
    case 'awaiting-confirmation':
      return '等待确认';
    case 'running':
      return '执行中';
    default:
      return '排队中';
  }
}

function buildStructuredMarkdownSummary(
  plan: CoordinatorPlan,
  results: WorkerExecutionResult[],
): string {
  const total = results.length;
  const completedCount = results.filter((r) => r.status === 'completed').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const cancelledCount = results.filter((r) => r.status === 'cancelled').length;

  const overall =
    total === 0
      ? '未执行任何 Worker 任务。'
      : failedCount === 0 && cancelledCount === 0
        ? `全部 ${total} 个任务已顺利完成。`
        : `共执行 ${total} 个任务：完成 ${completedCount}，失败 ${failedCount}，取消 ${cancelledCount}。`;

  const lines: string[] = [
    '### 执行汇总报告',
    '',
    `- **总体结果**：${overall}`,
    `- **规划摘要**：${plan.planSummary}`,
  ];

  if (plan.fallbackReason) {
    lines.push(`- **路由说明**：${plan.fallbackReason}`);
  }

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const exitText =
      r.exitCode !== undefined ? ` · 退出码 \`${r.exitCode}\`` : '';
    lines.push('');
    lines.push(
      `#### ${i + 1}. ${r.task.workerName}（${r.task.role}）— ${statusLabel(r.status)}${exitText}`,
    );
    if (r.error) {
      lines.push(`- **错误**：${r.error}`);
    }
    if (r.changedFiles.length > 0) {
      lines.push(
        `- **涉及文件**：${r.changedFiles.map((f) => `\`${f}\``).join('、')}`,
      );
    }
    if (r.outputSummaryLines.length > 0) {
      lines.push('```text');
      lines.push(...r.outputSummaryLines.slice(-12));
      lines.push('```');
    }
  }

  return lines.join('\n');
}

export class PersonAgentCoordinator {
  private readonly envDetector: EnvDetector;
  private readonly cliTimeoutMs: number;
  private readonly cliAdapter: OfficialCliAdapter;
  private readonly apiAdapter: OfficialApiAdapter;
  private readonly manualBridgeAdapter: ManualBridgeAdapter;

  constructor(options: PersonAgentCoordinatorOptions) {
    this.envDetector = options.envDetector;
    this.cliTimeoutMs = options.cliTimeoutMs ?? DEFAULT_CLI_TIMEOUT_MS;
    this.cliAdapter = new OfficialCliAdapter(this.envDetector);
    this.apiAdapter = new OfficialApiAdapter({
      secretStore: options.secretStore,
      fetchImpl: options.fetchImpl,
    });
    this.manualBridgeAdapter = new ManualBridgeAdapter();
  }

  buildManualBridgePacket(input: {
    userPrompt: string;
    activePersonAgent: PersonAgentConfig;
    workers: WorkerAgentConfig[];
    detectedTools: DetectedTool[];
    handoffContext?: HandoffContextSummary | null;
    cooldownAgentIds?: ReadonlySet<string>;
    sharedMemoryExcerpt?: string;
  }): ManualBridgePacket {
    const basePrompt = buildPlanningPrompt(
      input.userPrompt,
      input.workers.filter((w) => w.enabled),
      input.detectedTools,
      input.handoffContext,
      input.cooldownAgentIds,
    );
    const memoryBlock = input.sharedMemoryExcerpt?.trim()
      ? `\n[项目共享记忆摘要]\n${input.sharedMemoryExcerpt.trim()}\n[/项目共享记忆摘要]\n`
      : '';
    return this.manualBridgeAdapter.createPacket(
      input.activePersonAgent,
      `${memoryBlock}${basePrompt}`,
    );
  }

  async planTasks(input: {
    userPrompt: string;
    activePersonAgent: PersonAgentConfig;
    workers: WorkerAgentConfig[];
    detectedTools: DetectedTool[];
    handoffContext?: HandoffContextSummary | null;
    cooldownAgentIds?: ReadonlySet<string>;
    cwd: string;
    allowConversationalReply?: boolean;
    forceMainAgent?: boolean;
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  }): Promise<CoordinatorPlan> {
    const {
      userPrompt,
      activePersonAgent,
      workers,
      detectedTools,
      handoffContext,
      cooldownAgentIds,
      cwd,
      allowConversationalReply = false,
      forceMainAgent = false,
      conversationHistory,
    } = input;
    const enabledWorkers = workers.filter((w) => w.enabled);

    if (enabledWorkers.length === 0) {
      return {
        planSummary: '当前没有已启用的 Worker Agent，请先在配置中启用至少一个执行代理。',
        tasks: [],
        plannerSource: 'role-heuristic',
        fallbackReason: '无可用 Worker Agent',
      };
    }

    const planningPrompt = buildPlanningPrompt(
      userPrompt,
      enabledWorkers,
      detectedTools,
      handoffContext,
      cooldownAgentIds,
      conversationHistory,
      allowConversationalReply,
    );

    const adapterMode = normalizeAdapterMode(activePersonAgent.providerType);

    if (adapterMode === 'manual-bridge') {
      const packet = this.manualBridgeAdapter.createPacket(
        activePersonAgent,
        planningPrompt,
      );
      return {
        planSummary: `当前总控 ${activePersonAgent.name} 处于「手工桥接（manual-bridge）」零风控模式。请点击【一键复制派单上下文】，粘贴到官方网页端对话后再把回复回流解析。`,
        tasks: [],
        plannerSource: 'role-heuristic',
        fallbackReason: 'manual-bridge 模式不会自动调用 CLI 或网页接口',
        manualBridgePacket: packet,
      };
    }

    if (adapterMode === 'official-cli') {
      const trimmedPrompt = userPrompt.trim();
      const needsMultiAgentDecomposition =
        forceMainAgent ||
        trimmedPrompt.length > 60 ||
        /(拆解|拆分|并行|蜂群|分别|同时|步骤|阶段|并且|然后|先后|顺便|还要|以及|加上|前端.*后端|后端.*前端|接口.*页面|页面.*接口|开发.*测试|实现.*测试|改完.*测|审查.*修复|修复.*测试|multi-agent|parallel|split)/i.test(
          trimmedPrompt,
        );
      if (!needsMultiAgentDecomposition) {
        const heuristic = buildRoleHeuristicPlan(
          userPrompt,
          enabledWorkers,
          detectedTools,
          cooldownAgentIds,
        );
        return {
          ...heuristic,
          plannerSource: 'role-heuristic',
          fallbackReason: '已启用极速本地路由（跳过冷启动 CLI 规划，节省约 30s）',
        };
      }

      const target =
        activePersonAgent.customPath?.trim() || activePersonAgent.command;
      const resolved = await this.envDetector.resolveExecutable(target);
      if (!resolved) {
        const heuristic = buildRoleHeuristicPlan(
          userPrompt,
          enabledWorkers,
          detectedTools,
          cooldownAgentIds,
        );
        return {
          ...heuristic,
          plannerSource: 'role-heuristic',
          fallbackReason: `当前总控 CLI (${activePersonAgent.command}) 未安装，已回退至本地角色路由规划`,
        };
      }

      const cliRes = await this.cliAdapter.invoke({
        agent: activePersonAgent,
        prompt: planningPrompt,
        cwd,
        timeoutMs: this.cliTimeoutMs,
      });
      if (cliRes.error || !cliRes.text) {
        const heuristic = buildRoleHeuristicPlan(
          userPrompt,
          enabledWorkers,
          detectedTools,
          cooldownAgentIds,
        );
        return {
          ...heuristic,
          plannerSource: 'role-heuristic',
          fallbackReason: `总控 CLI (${activePersonAgent.command}) 调用失败或超时，已回退至本地角色路由规划`,
        };
      }

      const parsed = parseCoordinatorPlanJson(cliRes.text, enabledWorkers);
      if (parsed) {
        return {
          ...parsed,
          plannerSource: 'cli',
        };
      }

      const cleanCliReply = stripAnsi(cliRes.text).trim();
      if (allowConversationalReply && cleanCliReply) {
        return {
          planSummary: cleanCliReply,
          tasks: [],
          plannerSource: 'cli',
          isDirectReply: true,
        };
      }

      const heuristic = buildRoleHeuristicPlan(
        userPrompt,
        enabledWorkers,
        detectedTools,
        cooldownAgentIds,
      );
      return {
        ...heuristic,
        plannerSource: 'role-heuristic',
        fallbackReason: `总控 CLI (${activePersonAgent.command}) 返回内容无法解析为有效计划 JSON，已回退至本地角色路由规划`,
      };
    }

    if (adapterMode === 'official-api') {
      const { apiKey } = this.apiAdapter.resolveApiKey(activePersonAgent);
      if (!apiKey) {
        const keyHint = activePersonAgent.apiKeyEnvVar?.trim()
          ? `未检测到加密 API Key 或环境变量 ${activePersonAgent.apiKeyEnvVar}`
          : '未配置加密官方 API Key';
        const heuristic = buildRoleHeuristicPlan(
          userPrompt,
          enabledWorkers,
          detectedTools,
          cooldownAgentIds,
        );
        return {
          ...heuristic,
          plannerSource: 'role-heuristic',
          fallbackReason: `${keyHint}，已回退至本地角色路由规划`,
        };
      }

      const apiRes = await this.apiAdapter.invoke({
        agent: activePersonAgent,
        prompt: planningPrompt,
        cwd,
        timeoutMs: this.cliTimeoutMs,
      });
      if (!apiRes.text) {
        const heuristic = buildRoleHeuristicPlan(
          userPrompt,
          enabledWorkers,
          detectedTools,
          cooldownAgentIds,
        );
        return {
          ...heuristic,
          plannerSource: 'role-heuristic',
          fallbackReason: apiRes.error
            ? `${apiRes.error}，已回退至本地角色路由规划`
            : '总控官方 API 调用失败或超时，已回退至本地角色路由规划',
        };
      }

      const parsed = parseCoordinatorPlanJson(apiRes.text, enabledWorkers);
      if (parsed) {
        return {
          ...parsed,
          plannerSource: 'official-api',
        };
      }

      const cleanApiReply = apiRes.text.trim();
      if (allowConversationalReply && cleanApiReply) {
        return {
          planSummary: cleanApiReply,
          tasks: [],
          plannerSource: 'official-api',
          isDirectReply: true,
        };
      }

      const heuristic = buildRoleHeuristicPlan(
        userPrompt,
        enabledWorkers,
        detectedTools,
        cooldownAgentIds,
      );
      return {
        ...heuristic,
        plannerSource: 'role-heuristic',
        fallbackReason:
          '总控官方 API 返回内容无法解析为有效计划 JSON，已回退至本地角色路由规划',
      };
    }

    const heuristic = buildRoleHeuristicPlan(
      userPrompt,
      enabledWorkers,
      detectedTools,
      cooldownAgentIds,
    );
    return {
      ...heuristic,
      plannerSource: 'role-heuristic',
      fallbackReason: '已使用本地角色路由规划',
    };
  }

  async summarizeResults(input: {
    userPrompt: string;
    plan: CoordinatorPlan;
    results: WorkerExecutionResult[];
    activePersonAgent: PersonAgentConfig;
    cwd: string;
  }): Promise<{ summary: string; plannerSource: PlannerSource }> {
    const { userPrompt, plan, results, activePersonAgent, cwd } = input;
    const summaryTimeout = Math.min(this.cliTimeoutMs, MAX_SUMMARY_TIMEOUT_MS);

    if (plan.plannerSource === 'cli' && results.length > 1) {
      const target =
        activePersonAgent.customPath?.trim() || activePersonAgent.command;
      const resolved = await this.envDetector.resolveExecutable(target);
      if (resolved) {
        const prompt = buildSummaryPrompt(userPrompt, plan, results);
        const cliRes = await this.cliAdapter.invoke({
          agent: activePersonAgent,
          prompt,
          cwd,
          timeoutMs: summaryTimeout,
        });
        const text = stripAnsi(cliRes.text ?? '').trim();
        if (!cliRes.error && text) {
          return { summary: text, plannerSource: 'cli' };
        }
      }
    }

    if (plan.plannerSource === 'official-api' && results.length > 0) {
      const { apiKey } = this.apiAdapter.resolveApiKey(activePersonAgent);
      if (apiKey) {
        const prompt = buildSummaryPrompt(userPrompt, plan, results);
        const apiRes = await this.apiAdapter.invoke({
          agent: activePersonAgent,
          prompt,
          cwd,
          timeoutMs: summaryTimeout,
        });
        if (apiRes.text) {
          return { summary: apiRes.text, plannerSource: 'official-api' };
        }
      }
    }

    return {
      summary: buildStructuredMarkdownSummary(plan, results),
      plannerSource: 'role-heuristic',
    };
  }
}
