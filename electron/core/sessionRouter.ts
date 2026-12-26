import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  ApproveDispatchInput,
  ChatConversationSummary,
  ChatMessage,
  ChatSessionState,
  ChatStreamEvent,
  HandoffContextSummary,
  ManualBridgePacket,
  ManualHandoffInput,
  PersonAgentConfig,
  PlannedWorkerTask,
  PtyDataEvent,
  PtyExitEvent,
  RoutingMode,
  SendChatMessageInput,
  SubmitManualBridgeReplyInput,
  WorkerAgentConfig,
} from '../../shared/types';
import type { AgentRegistry } from './agentRegistry';
import type { EnvDetector } from './envDetector';
import type { GitVersionManager } from './gitVersionManager';
import type { MemoryStore } from './memoryStore';
import {
  buildAcceptanceFeedbackPacket,
  buildWorkerCliInvocation,
  collectGitDiffStat,
  detectConfirmationPrompt,
  extractDialogOutputLines,
  extractKeyOutputLines,
  parseCoordinatorPlanJson,
  stripAnsi,
  type CoordinatorPlan,
  type PersonAgentCoordinator,
  type WorkerExecutionResult,
} from './personAgentCoordinator';
import type { PtyManager } from './ptyManager';
import type { QuotaMonitor } from './quotaMonitor';
import type { WorktreeManager } from './worktreeManager';
import { WarmAgyRunner } from './warmAgyRunner';

const ROLLING_TAIL_CHARS = 8192;
const MAX_CHANGED_FILES = 30;
const GIT_STATUS_TIMEOUT_MS = 4000;

const MENTION_PATTERN = /(^|\s)(@([a-zA-Z0-9._-]+))/g;
const OUTPUT_FILE_PATH_RE =
  /(?:^|[\s"'`([{:;])((?:[A-Za-z0-9_.-]+[/\\])+[A-Za-z0-9_.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|css|scss|less|html|md|py|go|rs|java|kt|sql|yaml|yml|toml|sh|ps1))/g;

const MENTION_ALIASES: Readonly<Record<string, string>> = {
  agy: 'antigravity',
  antigravity: 'antigravity',
  codex: 'codex',
  claude: 'claude',
  'claude-code': 'claude',
};

interface LastExecutorRecord {
  agentId: string;
  agentName: string;
  command: string;
  sessionId: string;
  summaryLines: string[];
  changedFiles: string[];
  completedAt: string;
}

const DEFAULT_MAX_RELAY_ROUNDS = 2;
const MAX_PERSISTED_MESSAGES = 200;

export interface SessionRouterOptions {
  envDetector: EnvDetector;
  agentRegistry: AgentRegistry;
  ptyManager: PtyManager;
  coordinator: PersonAgentCoordinator;
  defaultCwd: string;
  gitVersionManager?: GitVersionManager;
  worktreeManager?: WorktreeManager;
  memoryStore?: MemoryStore;
  quotaMonitor?: QuotaMonitor;
  defaultRequireDispatchApproval?: boolean;
  defaultMaxRelayRounds?: number;
  sessionStorePath?: string;
}

interface PersistedChatSessionV1 {
  version?: 1;
  routingMode: RoutingMode;
  messages: ChatMessage[];
  lastExecutor: LastExecutorRecord | null;
  pendingApprovals: PendingDispatchRecord[];
  activeManualBridgePacket: ManualBridgePacket | null;
}

interface StoredConversation {
  id: string;
  title: string;
  workspacePath: string;
  routingMode: RoutingMode;
  messages: ChatMessage[];
  lastExecutor: LastExecutorRecord | null;
  pendingApprovals: PendingDispatchRecord[];
  activeManualBridgePacket: ManualBridgePacket | null;
  createdAt: string;
  updatedAt: string;
}

interface PersistedChatStoreV2 {
  version: 2;
  activeConversationId: string;
  conversations: StoredConversation[];
}

const DEFAULT_CONVERSATION_TITLE = '新会话';
const MAX_CONVERSATIONS = 40;

function deriveConversationTitle(content: string): string {
  const cleaned = content
    .replace(/^@[a-zA-Z0-9_-]+\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return DEFAULT_CONVERSATION_TITLE;
  return cleaned.length > 18 ? `${cleaned.slice(0, 18)}…` : cleaned;
}

interface PendingDispatchRecord {
  messageId: string;
  turnId: string;
  userPrompt: string;
  cwd: string;
  plan: CoordinatorPlan;
  activePersonAgent: PersonAgentConfig;
  relayRound: number;
  maxRelayRounds: number;
}

const IMAGE_PROMPT_RE =
  /生图|生成.{0,8}(图|图片|插画|海报|头像|壁纸|图标|logo)|画(一|个|张|幅)|绘(制|画)|海报|插画|头像|壁纸|宝可梦|皮卡丘|配图|照片|像素风|cartoon|pokemon|pikachu|logo|icon|draw\s|paint\s|generate.{0,12}(image|picture|photo|art)|illustration|wallpaper|avatar/i;

const DISPATCH_CODE_RE =
  /代码|重构|修复|报错|bug|接口|后端|前端|测试|数据库|组件|页面|派单|拆解|审查|项目|仓库|目录|文件|函数|类|编译|打包|部署|git|worktree|typescript|javascript|react|node|python|api|endpoint|refactor|implement|fix|build|test|debug|review/i;

function isDirectBridgePrompt(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (IMAGE_PROMPT_RE.test(trimmed)) return true;
  if (!DISPATCH_CODE_RE.test(trimmed)) return true;
  return false;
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

function matchWorkerByMentionToken(
  rawToken: string,
  workers: WorkerAgentConfig[],
): WorkerAgentConfig | null {
  const normalized = rawToken.toLowerCase();
  const enabledPool = workers.filter((w) => w.enabled);

  const exactId = enabledPool.find((w) => w.id.toLowerCase() === normalized);
  if (exactId) return exactId;

  const byCommand = enabledPool.find(
    (w) => getCommandBasename(w.command) === normalized,
  );
  if (byCommand) return byCommand;

  const aliasTarget = MENTION_ALIASES[normalized];
  if (aliasTarget) {
    const byAlias = enabledPool.find(
      (w) =>
        w.id.toLowerCase() === aliasTarget ||
        getCommandBasename(w.command) === aliasTarget ||
        (aliasTarget === 'antigravity' &&
          getCommandBasename(w.command) === 'agy'),
    );
    if (byAlias) return byAlias;
  }

  return null;
}

export function parseMention(
  content: string,
  workers: WorkerAgentConfig[],
): {
  worker: WorkerAgentConfig | null;
  mentionToken: string | null;
  strippedPrompt: string;
} {
  if (!content) {
    return { worker: null, mentionToken: null, strippedPrompt: '' };
  }

  MENTION_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_PATTERN.exec(content)) !== null) {
    const fullToken = match[2];
    const tokenName = match[3];
    const matchedWorker = matchWorkerByMentionToken(tokenName, workers);
    if (!matchedWorker) continue;

    const leading = match[1];
    const tokenStart = match.index + leading.length;
    const tokenEnd = tokenStart + fullToken.length;
    const before = content.slice(0, tokenStart);
    const after = content.slice(tokenEnd);
    const strippedPrompt = `${before}${after}`
      .replace(/[ \t]{2,}/g, ' ')
      .trim();

    return {
      worker: matchedWorker,
      mentionToken: fullToken,
      strippedPrompt,
    };
  }

  return {
    worker: null,
    mentionToken: null,
    strippedPrompt: content.trim(),
  };
}

function parseGitPorcelainPaths(stdout: string): string[] {
  const seen = new Set<string>();
  const files: string[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    let filePart = rawLine.slice(3).trim();
    if (!filePart) continue;

    if (filePart.includes(' -> ')) {
      const segments = filePart.split(' -> ');
      filePart = segments[segments.length - 1].trim();
    }

    if (
      filePart.length >= 2 &&
      filePart.startsWith('"') &&
      filePart.endsWith('"')
    ) {
      filePart = filePart.slice(1, -1);
    }

    if (!filePart || seen.has(filePart)) continue;
    seen.add(filePart);
    files.push(filePart);
    if (files.length >= MAX_CHANGED_FILES) break;
  }

  return files;
}

function extractOutputFilePaths(rawOutput: string): string[] {
  const cleaned = stripAnsi(rawOutput);
  const seen = new Set<string>();
  const files: string[] = [];

  OUTPUT_FILE_PATH_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = OUTPUT_FILE_PATH_RE.exec(cleaned)) !== null) {
    const candidate = match[1]?.replace(/\\/g, '/').trim();
    if (!candidate || candidate.startsWith('http://') || candidate.startsWith('https://')) {
      continue;
    }
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    files.push(candidate);
    if (files.length >= MAX_CHANGED_FILES) break;
  }

  return files;
}

export async function collectChangedFiles(
  cwd: string,
  rawOutput: string,
): Promise<string[]> {
  const gitPaths = await new Promise<string[]>((resolve) => {
    execFile(
      'git',
      ['status', '--porcelain'],
      {
        cwd,
        timeout: GIT_STATUS_TIMEOUT_MS,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 512 * 1024,
      },
      (error, stdout) => {
        if (error || typeof stdout !== 'string' || !stdout.trim()) {
          resolve([]);
          return;
        }
        resolve(parseGitPorcelainPaths(stdout));
      },
    );
  });

  if (gitPaths.length > 0) {
    return gitPaths;
  }

  return extractOutputFilePaths(rawOutput);
}

export function buildHandoffPrompt(
  prompt: string,
  handoff: HandoffContextSummary,
): string {
  const filesLine =
    handoff.changedFiles.length > 0
      ? handoff.changedFiles.join(', ')
      : '无';
  const snippetLines = handoff.recentLines.slice(-20);
  const lines = [
    '[跨 Agent 自动接力上下文]',
    `上一执行代理: ${handoff.fromAgentName}`,
    `变更文件: ${filesLine}`,
    `最近关键输出 (${snippetLines.length} 行):`,
    ...snippetLines,
    '[/跨 Agent 自动接力上下文]',
    '',
    prompt.trim(),
  ];
  return lines.join('\n');
}

function cloneMessage(message: ChatMessage): ChatMessage {
  return {
    ...message,
    plannedTasks: message.plannedTasks?.map((t) => ({ ...t })),
    workerRoles: message.workerRoles ? [...message.workerRoles] : undefined,
    outputSummaryLines: message.outputSummaryLines
      ? [...message.outputSummaryLines]
      : undefined,
    changedFiles: message.changedFiles ? [...message.changedFiles] : undefined,
    handoffFrom: message.handoffFrom
      ? {
          ...message.handoffFrom,
          recentLines: [...message.handoffFrom.recentLines],
          changedFiles: [...message.handoffFrom.changedFiles],
        }
      : undefined,
    manualBridgePacket: message.manualBridgePacket
      ? { ...message.manualBridgePacket }
      : undefined,
    images: message.images?.map((img) => ({ ...img })),
  };
}

export class SessionRouter extends EventEmitter {
  private readonly envDetector: EnvDetector;
  private readonly agentRegistry: AgentRegistry;
  private readonly ptyManager: PtyManager;
  private readonly coordinator: PersonAgentCoordinator;
  private readonly defaultCwd: string;
  private readonly gitVersionManager?: GitVersionManager;
  private readonly worktreeManager?: WorktreeManager;
  private readonly memoryStore?: MemoryStore;
  private readonly quotaMonitor?: QuotaMonitor;
  private readonly defaultRequireDispatchApproval: boolean;
  private readonly defaultMaxRelayRounds: number;
  private readonly sessionStorePath?: string;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  private messages: ChatMessage[] = [];
  private routingMode: RoutingMode = 'auto';
  private isBusy = false;
  private activeTurnId: string | null = null;
  private lastExecutor: LastExecutorRecord | null = null;
  private readonly turnPromises = new Map<string, Promise<void>>();
  private activeWorkerSessionId: string | null = null;
  private readonly warmAgyRunner = new WarmAgyRunner();
  private activeConfirmationReset: {
    messageId: string;
    reset: () => void;
  } | null = null;
  private cancelRequested = false;
  private pendingApprovals = new Map<string, PendingDispatchRecord>();
  private activeManualBridgePacket: ManualBridgePacket | null = null;
  private conversations: StoredConversation[] = [];
  private activeConversationId: string;
  private currentWorkspacePath: string;

  constructor(options: SessionRouterOptions) {
    super();
    this.envDetector = options.envDetector;
    this.agentRegistry = options.agentRegistry;
    this.ptyManager = options.ptyManager;
    this.coordinator = options.coordinator;
    this.defaultCwd = options.defaultCwd;
    this.currentWorkspacePath = options.defaultCwd;
    this.gitVersionManager = options.gitVersionManager;
    this.worktreeManager = options.worktreeManager;
    this.memoryStore = options.memoryStore;
    this.quotaMonitor = options.quotaMonitor;
    this.defaultRequireDispatchApproval =
      options.defaultRequireDispatchApproval ?? true;
    this.defaultMaxRelayRounds = Math.max(
      1,
      Math.floor(options.defaultMaxRelayRounds ?? DEFAULT_MAX_RELAY_ROUNDS),
    );
    this.sessionStorePath = options.sessionStorePath;
    const initial = this.createEmptyConversation(options.defaultCwd, DEFAULT_CONVERSATION_TITLE);
    this.conversations = [initial];
    this.activeConversationId = initial.id;
    this.loadPersistedSession();
  }

  override on(
    event: 'event',
    listener: (payload: ChatStreamEvent) => void,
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
    listener: (payload: ChatStreamEvent) => void,
  ): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override off(
    event: string | symbol,
    listener: (...args: any[]) => void,
  ): this {
    return super.off(event, listener);
  }

  getState(): ChatSessionState {
    const pendingIds = Array.from(this.pendingApprovals.keys());
    const pendingApprovalMessageId =
      pendingIds.length > 0 ? pendingIds[pendingIds.length - 1] : null;
    this.syncActiveConversationSnapshot();
    const conversations: ChatConversationSummary[] = this.conversations.map(
      (c) => ({
        id: c.id,
        title: c.title,
        workspacePath: c.workspacePath,
        messageCount: c.messages.length,
        routingMode: c.routingMode,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        isActive: c.id === this.activeConversationId,
      }),
    );
    return {
      routingMode: this.routingMode,
      isBusy: this.isBusy,
      activeTurnId: this.activeTurnId,
      lastExecutor: this.lastExecutor
        ? {
            agentId: this.lastExecutor.agentId,
            agentName: this.lastExecutor.agentName,
            completedAt: this.lastExecutor.completedAt,
          }
        : null,
      messages: this.messages.map(cloneMessage),
      pendingApprovalMessageId,
      activeManualBridgePacket: this.activeManualBridgePacket
        ? { ...this.activeManualBridgePacket }
        : null,
      activeConversationId: this.activeConversationId,
      conversations,
      workspacePath: this.currentWorkspacePath,
    };
  }

  createConversation(workspacePath?: string, title?: string): ChatSessionState {
    if (this.isBusy) {
      throw new Error('当前任务正在执行中，请先停止后再新建会话');
    }
    this.syncActiveConversationSnapshot();
    const nextWorkspace =
      workspacePath?.trim() || this.currentWorkspacePath || this.defaultCwd;
    const created = this.createEmptyConversation(
      nextWorkspace,
      title?.trim() || DEFAULT_CONVERSATION_TITLE,
    );
    this.conversations = [created, ...this.conversations].slice(
      0,
      MAX_CONVERSATIONS,
    );
    this.applyConversation(created);
    this.persistSessionNow();
    this.emitStateUpdate();
    return this.getState();
  }

  switchConversation(conversationId: string): ChatSessionState {
    if (this.isBusy) {
      throw new Error('当前任务正在执行中，请先停止后再切换会话');
    }
    const target = this.conversations.find((c) => c.id === conversationId);
    if (!target) {
      throw new Error('未找到指定的会话');
    }
    if (target.id === this.activeConversationId) {
      return this.getState();
    }
    this.syncActiveConversationSnapshot();
    this.applyConversation(target);
    this.persistSessionNow();
    this.emitStateUpdate();
    return this.getState();
  }

  renameConversation(conversationId: string, title: string): ChatSessionState {
    const trimmed = title?.trim();
    if (!trimmed) {
      throw new Error('会话名称不能为空');
    }
    const target = this.conversations.find((c) => c.id === conversationId);
    if (!target) {
      throw new Error('未找到指定的会话');
    }
    target.title = trimmed.slice(0, 40);
    target.updatedAt = new Date().toISOString();
    this.persistSessionNow();
    this.emitStateUpdate();
    return this.getState();
  }

  deleteConversation(conversationId: string): ChatSessionState {
    if (this.isBusy) {
      throw new Error('当前任务正在执行中，请先停止后再删除会话');
    }
    const idx = this.conversations.findIndex((c) => c.id === conversationId);
    if (idx === -1) {
      throw new Error('未找到指定的会话');
    }
    this.syncActiveConversationSnapshot();
    const remaining = this.conversations.filter((c) => c.id !== conversationId);
    if (remaining.length === 0) {
      const fresh = this.createEmptyConversation(
        this.currentWorkspacePath || this.defaultCwd,
        DEFAULT_CONVERSATION_TITLE,
      );
      this.conversations = [fresh];
      this.applyConversation(fresh);
    } else {
      this.conversations = remaining;
      if (conversationId === this.activeConversationId) {
        const next = remaining[Math.min(idx, remaining.length - 1)];
        this.applyConversation(next);
      }
    }
    this.persistSessionNow();
    this.emitStateUpdate();
    return this.getState();
  }

  setConversationWorkspace(
    workspacePath: string,
    conversationId?: string,
  ): ChatSessionState {
    const trimmed = workspacePath?.trim();
    if (!trimmed) return this.getState();
    const targetId = conversationId?.trim() || this.activeConversationId;
    const target = this.conversations.find((c) => c.id === targetId);
    if (!target) {
      throw new Error('未找到指定的会话');
    }
    target.workspacePath = trimmed;
    target.updatedAt = new Date().toISOString();
    if (target.id === this.activeConversationId) {
      this.currentWorkspacePath = trimmed;
    }
    this.persistSessionNow();
    this.emitStateUpdate();
    return this.getState();
  }

  setRoutingMode(mode: RoutingMode): ChatSessionState {
    this.routingMode = mode === 'manual' ? 'manual' : 'auto';
    this.emitStateUpdate();
    return this.getState();
  }

  async sendMessage(
    input: SendChatMessageInput,
  ): Promise<{ turnId: string; accepted: boolean }> {
    const content = input.content?.trim() ?? '';
    const hasImages = Array.isArray(input.images) && input.images.length > 0;
    if (!content && !hasImages) {
      throw new Error('请输入指令内容或粘贴图片后再发送');
    }
    if (this.isBusy) {
      throw new Error('当前已有任务正在执行，请等待完成或先取消任务');
    }

    const turnId = randomUUID();
    const now = new Date().toISOString();

    this.isBusy = true;
    this.activeTurnId = turnId;
    this.cancelRequested = false;

    const userMessage: ChatMessage = {
      id: randomUUID(),
      turnId,
      kind: 'user',
      senderId: 'user',
      senderName: '我',
      senderRole: 'user',
      content: content || '（发送了一张图片）',
      createdAt: now,
      updatedAt: now,
      ...(hasImages ? { images: input.images!.map((img) => ({ ...img })) } : {}),
    };
    const activeConv = this.conversations.find(
      (c) => c.id === this.activeConversationId,
    );
    if (activeConv) {
      if (input.cwd?.trim()) {
        this.currentWorkspacePath = input.cwd.trim();
        activeConv.workspacePath = input.cwd.trim();
      }
      if (
        (activeConv.title === DEFAULT_CONVERSATION_TITLE ||
          activeConv.title === '默认会话') &&
        this.messages.length === 0
      ) {
        activeConv.title = deriveConversationTitle(content || '图片对话');
      }
      activeConv.updatedAt = now;
    }
    this.upsertMessage(userMessage);
    this.emitStateUpdate();

    const turnPromise = this.runTurn(turnId, {
      ...input,
      content: content || '请查看附带的图片并回复。',
    });
    this.turnPromises.set(turnId, turnPromise);

    return { turnId, accepted: true };
  }

  async manualHandoff(
    input: ManualHandoffInput,
  ): Promise<{ turnId: string; accepted: boolean }> {
    if (this.isBusy) {
      throw new Error('当前已有任务正在执行，请等待完成或先取消任务');
    }

    const targetWorkerId = input.targetWorkerId?.trim() ?? '';
    if (!targetWorkerId) {
      throw new Error('请先选择目标 Worker Agent');
    }

    const snapshot = this.agentRegistry.getSnapshot();
    const targetWorker = snapshot.workerAgents.find(
      (w) => w.id === targetWorkerId && w.enabled,
    );
    if (!targetWorker) {
      throw new Error(`未找到已启用的目标 Worker Agent：${targetWorkerId}`);
    }

    const projectPath = input.projectPath?.trim() || this.defaultCwd;
    const handoffFrom = this.resolveManualHandoffSource(input.sourceMessageId);

    let memoryExcerpt = '';
    if (input.includeSharedMemory !== false && this.memoryStore) {
      try {
        memoryExcerpt = this.memoryStore.buildMemorySummaryExcerpt(
          projectPath,
          2400,
        );
      } catch {
        memoryExcerpt = '';
      }
    }

    const noteText =
      input.note?.trim() ||
      '请接手当前任务并基于以下上下文与项目共享记忆继续推进。';

    const promptSections: string[] = [];
    if (handoffFrom) {
      const filesLine =
        handoffFrom.changedFiles.length > 0
          ? handoffFrom.changedFiles.join(', ')
          : '无';
      const snippetLines = handoffFrom.recentLines.slice(-20);
      promptSections.push(
        [
          '[跨 Agent 手动交接上下文]',
          `来源代理: ${handoffFrom.fromAgentName}`,
          `变更文件: ${filesLine}`,
          `最近关键输出 (${snippetLines.length} 行):`,
          ...snippetLines,
          '[/跨 Agent 手动交接上下文]',
        ].join('\n'),
      );
    }

    if (memoryExcerpt) {
      promptSections.push(
        [
          '[本地共享记忆摘要 (.orchestrator/SHARED_MEMORY.md)]',
          memoryExcerpt,
          '[/本地共享记忆摘要 (.orchestrator/SHARED_MEMORY.md)]',
        ].join('\n'),
      );
    }

    promptSections.push(noteText);
    const effectivePrompt = promptSections.join('\n\n');

    if (this.memoryStore) {
      try {
        const fromLabel = handoffFrom?.fromAgentName || '用户';
        this.memoryStore.recordTaskSummary({
          projectPath,
          agentName: targetWorker.name,
          role: 'handoff',
          taskSummary: `手动交接（自 ${fromLabel}）：${noteText.slice(0, 180)}`,
        });
      } catch {
        // Non-fatal: continue handoff even if SQLite persistence fails.
      }
    }

    const turnId = randomUUID();
    this.isBusy = true;
    this.activeTurnId = turnId;
    this.cancelRequested = false;

    const fromSummary = handoffFrom
      ? `（来源：${handoffFrom.fromAgentName}）`
      : '';
    const memoryBadge = memoryExcerpt ? '，已注入本地共享记忆摘要' : '';
    this.emitSystemMessage(
      turnId,
      `已手动交接给 ${targetWorker.name}${fromSummary}${memoryBadge}：${noteText}`,
    );
    this.quotaMonitor?.logAudit({
      category: 'handoff',
      action: 'manual_handoff',
      severity: 'info',
      agentId: targetWorker.id,
      agentName: targetWorker.name,
      summary: `手动交接任务给 ${targetWorker.name}${fromSummary}`,
      details: noteText.slice(0, 200),
    });
    this.emitStateUpdate();

    const task: PlannedWorkerTask = {
      taskId: randomUUID(),
      workerId: targetWorker.id,
      workerName: targetWorker.name,
      role: targetWorker.roles[0] || 'handoff',
      instruction: noteText,
      rationale: '用户手动交接执行',
    };

    const turnPromise = (async () => {
      try {
        await this.executeWorkerTask(turnId, targetWorker, task, projectPath, {
          explicitHandoffFrom: handoffFrom,
          promptOverride: effectivePrompt,
          skipAutoHandoff: true,
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.emitSystemMessage(turnId, `手动交接执行发生异常：${msg}`);
      } finally {
        this.isBusy = false;
        this.activeTurnId = null;
        this.activeWorkerSessionId = null;
        this.activeConfirmationReset = null;
        this.cancelRequested = false;
        this.emitStateUpdate();
        this.turnPromises.delete(turnId);
      }
    })();
    this.turnPromises.set(turnId, turnPromise);

    return { turnId, accepted: true };
  }

  sendWorkerInput(messageId: string, data: string): void {
    const target = this.messages.find((m) => m.id === messageId);
    if (!target || !target.ptySessionId) {
      throw new Error(`未找到可交互的 Worker 消息: ${messageId}`);
    }

    this.ptyManager.write(target.ptySessionId, data);

    if (target.awaitingConfirmation) {
      if (this.activeConfirmationReset?.messageId === messageId) {
        this.activeConfirmationReset.reset();
      }
      target.awaitingConfirmation = false;
      target.confirmationHint = undefined;
      if (target.status === 'awaiting-confirmation') {
        target.status = 'running';
      }
      target.updatedAt = new Date().toISOString();
      this.upsertMessage(target);
    }
  }

  cancelRun(): boolean {
    if (!this.isBusy) return false;
    this.cancelRequested = true;
    this.warmAgyRunner.cancelActiveTurn();
    if (this.activeWorkerSessionId) {
      this.ptyManager.kill(this.activeWorkerSessionId);
    }
    return true;
  }

  clearSession(): ChatSessionState {
    if (this.isBusy) {
      throw new Error('任务执行中无法清空会话，请先停止任务');
    }
    this.messages = [];
    this.lastExecutor = null;
    this.pendingApprovals.clear();
    this.activeManualBridgePacket = null;
    this.persistSessionNow();
    this.emit('event', { type: 'session:cleared' });
    this.emitStateUpdate();
    return this.getState();
  }

  async approveDispatch(
    input: ApproveDispatchInput,
  ): Promise<{ turnId: string; accepted: boolean }> {
    if (this.isBusy) {
      throw new Error('当前已有任务正在执行，请等待完成或先取消任务');
    }
    const pending = this.pendingApprovals.get(input.messageId);
    if (!pending) {
      throw new Error('未找到对应的待批准派单卡片');
    }

    const planMsg = this.messages.find((m) => m.id === input.messageId);
    const snapshot = this.agentRegistry.getSnapshot();
    const enabledWorkers = snapshot.workerAgents.filter((w) => w.enabled);

    let approvedTasks: PlannedWorkerTask[] = pending.plan.tasks;
    if (Array.isArray(input.tasks) && input.tasks.length > 0) {
      const rebuilt: PlannedWorkerTask[] = [];
      for (const t of input.tasks) {
        const w = enabledWorkers.find((x) => x.id === t.workerId);
        if (!w || !t.instruction?.trim()) continue;
        rebuilt.push({
          taskId: t.taskId || randomUUID(),
          ...(t.step !== undefined ? { step: t.step } : {}),
          ...(t.title?.trim() ? { title: t.title.trim() } : {}),
          workerId: w.id,
          workerName: w.name,
          role: t.role?.trim() || w.roles[0] || 'general',
          instruction: t.instruction.trim(),
          rationale: t.rationale?.trim() || '用户审批修改后的派单任务',
        });
      }
      if (rebuilt.length === 0) {
        throw new Error('修改后的派单任务列表为空，请至少保留一个有效任务');
      }
      approvedTasks = rebuilt;
    }

    this.pendingApprovals.delete(input.messageId);
    const updatedPlan: CoordinatorPlan = {
      ...pending.plan,
      tasks: approvedTasks,
    };

    if (planMsg) {
      planMsg.approvalStatus = 'approved';
      planMsg.plannedTasks = approvedTasks.map((t) => ({ ...t }));
      planMsg.updatedAt = new Date().toISOString();
      this.upsertMessage(planMsg);
    }

    this.isBusy = true;
    this.activeTurnId = pending.turnId;
    this.cancelRequested = false;
    this.quotaMonitor?.logAudit({
      category: 'dispatch',
      action: 'dispatch_approved',
      severity: 'info',
      agentId: pending.activePersonAgent.id,
      agentName: pending.activePersonAgent.name,
      summary: `用户已批准派发 ${approvedTasks.length} 个任务（第 ${pending.relayRound}/${pending.maxRelayRounds} 轮）`,
      details: approvedTasks.map((t) => `${t.workerName}(${t.role})`).join(' -> '),
    });
    this.emitStateUpdate();

    const turnPromise = this.executeApprovedPlan(
      pending.turnId,
      pending.userPrompt,
      updatedPlan,
      pending.activePersonAgent,
      pending.cwd,
      pending.relayRound,
      pending.maxRelayRounds,
    );
    this.turnPromises.set(pending.turnId, turnPromise);
    return { turnId: pending.turnId, accepted: true };
  }

  rejectDispatch(messageId: string, reason?: string): boolean {
    const pending = this.pendingApprovals.get(messageId);
    const planMsg = this.messages.find((m) => m.id === messageId);
    if (!pending && !planMsg) return false;

    this.pendingApprovals.delete(messageId);
    if (planMsg) {
      planMsg.approvalStatus = 'rejected';
      planMsg.updatedAt = new Date().toISOString();
      this.upsertMessage(planMsg);
    }

    const turnId = pending?.turnId || planMsg?.turnId || randomUUID();
    const note = reason?.trim() ? `（原因：${reason.trim()}）` : '';
    this.emitSystemMessage(turnId, `已拒绝本次派单建议${note}，未执行任何 Worker。`);
    this.quotaMonitor?.logAudit({
      category: 'dispatch',
      action: 'dispatch_rejected',
      severity: 'info',
      agentId: pending?.activePersonAgent.id,
      agentName: pending?.activePersonAgent.name,
      summary: `用户已拒绝派单建议${note}`,
    });
    this.emitStateUpdate();
    return true;
  }

  async buildManualBridgePacket(
    goal: string,
    cwd?: string,
  ): Promise<ManualBridgePacket> {
    const snapshot = this.agentRegistry.getSnapshot();
    const enabledWorkers = snapshot.workerAgents.filter((w) => w.enabled);
    const activePersonAgent =
      snapshot.personAgents.find((p) => p.id === snapshot.activePersonAgentId) ??
      snapshot.personAgents[0];
    if (!activePersonAgent) {
      throw new Error('未配置可用的总控 PersonAgent');
    }

    const detectedTools = await this.envDetector.detectAll(
      this.agentRegistry.getCustomPathMap(),
    );
    const cooldownAgentIds = this.quotaMonitor
      ? new Set(
          this.quotaMonitor
            .getAllStatuses()
            .filter((s) => s.health === 'cooldown')
            .map((s) => s.agentId),
        )
      : undefined;
    const projectPath = cwd?.trim() || this.defaultCwd;
    const sharedMemoryExcerpt = this.memoryStore
      ? this.memoryStore.buildMemorySummaryExcerpt(projectPath, 1800)
      : '';
    const handoffContext = this.lastExecutor
      ? this.buildHandoffSummary(this.lastExecutor)
      : null;

    const packet = this.coordinator.buildManualBridgePacket({
      userPrompt: goal.trim() || '请根据当前项目上下文拆解下一步执行计划。',
      activePersonAgent,
      workers: enabledWorkers,
      detectedTools,
      handoffContext,
      cooldownAgentIds,
      sharedMemoryExcerpt,
    });
    this.activeManualBridgePacket = packet;
    this.emitStateUpdate();
    return packet;
  }

  submitManualBridgeReply(input: SubmitManualBridgeReplyInput): {
    messageId: string;
    hasDispatch: boolean;
    taskCount: number;
  } {
    const replyText = input.replyText?.trim() ?? '';
    const images = Array.isArray(input.images) && input.images.length > 0
      ? input.images.map((img) => ({ ...img }))
      : undefined;
    if (!replyText && !images) {
      throw new Error('请先复制或粘贴官方对话的文本或图片回复');
    }
    const snapshot = this.agentRegistry.getSnapshot();
    const enabledWorkers = snapshot.workerAgents.filter((w) => w.enabled);
    const activePersonAgent =
      snapshot.personAgents.find((p) => p.id === snapshot.activePersonAgentId) ??
      snapshot.personAgents[0];
    const cwd = input.cwd?.trim() || this.defaultCwd;
    const turnId = randomUUID();
    const now = new Date().toISOString();
    const parsed = replyText
      ? parseCoordinatorPlanJson(replyText, enabledWorkers)
      : null;

    const sourceDesc = input.sourceLabel?.trim() || '手工桥接（manual-bridge）';

    if (parsed && parsed.tasks.length > 0 && activePersonAgent) {
      const messageId = randomUUID();
      const maxRelayRounds = this.defaultMaxRelayRounds;
      const plan: CoordinatorPlan = {
        planSummary: parsed.planSummary,
        tasks: parsed.tasks,
        plannerSource: 'official-api',
        fallbackReason: `来自${sourceDesc}粘贴解析`,
      };
      this.pendingApprovals.set(messageId, {
        messageId,
        turnId,
        userPrompt: input.goalHint?.trim() || parsed.planSummary,
        cwd,
        plan,
        activePersonAgent,
        relayRound: 1,
        maxRelayRounds,
      });
      this.upsertMessage({
        id: messageId,
        turnId,
        kind: 'coordinator-plan',
        senderId: activePersonAgent.id,
        senderName: activePersonAgent.name,
        senderRole: 'person-agent',
        content: parsed.planSummary,
        createdAt: now,
        updatedAt: now,
        plannerSource: 'official-api',
        fallbackReason: `${sourceDesc}解析生成的待批准派单`,
        plannedTasks: parsed.tasks,
        approvalStatus: 'pending',
        relayRound: 1,
        maxRelayRounds,
        ...(images ? { images } : {}),
      });
      this.emitStateUpdate();
      return {
        messageId,
        hasDispatch: true,
        taskCount: parsed.tasks.length,
      };
    }

    const messageId = randomUUID();
    const isGemini = sourceDesc.toLowerCase().includes('gemini');
    const isChatGpt = sourceDesc.toLowerCase().includes('chatgpt');
    const displaySenderId = isGemini
      ? 'gemini-web-bridge'
      : isChatGpt
        ? 'chatgpt-web-bridge'
        : activePersonAgent?.id || 'manual-bridge';
    const displaySenderName = isGemini
      ? 'Gemini (网页桥接)'
      : isChatGpt
        ? 'ChatGPT (网页桥接)'
        : activePersonAgent?.name || '手工桥接总控';
    this.upsertMessage({
      id: messageId,
      turnId,
      kind: 'coordinator-summary',
      senderId: displaySenderId,
      senderName: displaySenderName,
      senderRole: 'person-agent',
      content:
        replyText ||
        `已从 ${sourceDesc} 回流图片回复（已本地持久化，可点击放大、复制或打开所在目录）。`,
      createdAt: now,
      updatedAt: now,
      plannerSource: 'role-heuristic',
      fallbackReason: images
        ? `${sourceDesc} · 已回流图片`
        : `${sourceDesc} · 文本回复`,
      ...(images ? { images } : {}),
    });
    this.emitStateUpdate();
    return { messageId, hasDispatch: false, taskCount: 0 };
  }

  async waitForTurn(turnId: string): Promise<void> {
    const pending = this.turnPromises.get(turnId);
    if (pending) {
      await pending;
    }
  }

  dispose(): void {
    if (this.isBusy) {
      this.cancelRun();
    }
    this.persistSessionNow();
    this.warmAgyRunner.dispose();
    this.removeAllListeners();
  }

  private async runTurn(
    turnId: string,
    input: SendChatMessageInput,
  ): Promise<void> {
    try {
      const effectiveMode = input.mode ?? this.routingMode;
      const cwd = input.cwd?.trim() || this.defaultCwd;
      const snapshot = this.agentRegistry.getSnapshot();
      const enabledWorkers = snapshot.workerAgents.filter((w) => w.enabled);

      let directWorker: WorkerAgentConfig | null = null;
      let directPrompt = input.content;

      if (!input.privateMainChat) {
        const webBridgeMention = /^@(gemini|chatgpt)(?:\s+([\s\S]*))?$/i.exec(
          input.content.trim(),
        );
        if (webBridgeMention) {
          const providerKey = webBridgeMention[1].toLowerCase();
          const goalText = (webBridgeMention[2] ?? '').trim() || input.content;
          const bridgeAgent =
            snapshot.personAgents.find(
              (p) =>
                p.providerType === 'manual-bridge' &&
                p.id.toLowerCase().includes(providerKey),
            ) ?? {
              id: `${providerKey}-web-bridge`,
              name: providerKey === 'gemini' ? 'Gemini (网页桥接)' : 'ChatGPT (网页桥接)',
              description: '官方网页端纯手工零脚本桥接（防封号）',
              providerType: 'manual-bridge' as const,
              command: '',
              defaultArgs: [],
              builtIn: true,
            };
          const isDirect = isDirectBridgePrompt(goalText);
          const providerLabel = providerKey === 'gemini' ? 'Gemini' : 'ChatGPT';
          const packet: ManualBridgePacket = isDirect
            ? {
                packetId: randomUUID(),
                agentId: bridgeAgent.id,
                agentName: bridgeAgent.name,
                promptText: goalText,
                createdAt: new Date().toISOString(),
                mode: 'direct',
              }
            : {
                ...(await (async () => {
                  const detectedToolsForBridge = await this.envDetector.detectAll(
                    this.agentRegistry.getCustomPathMap(),
                  );
                  const sharedMemoryExcerpt = this.memoryStore
                    ? this.memoryStore.buildMemorySummaryExcerpt(cwd, 1800)
                    : '';
                  const handoffForBridge = this.lastExecutor
                    ? this.buildHandoffSummary(this.lastExecutor)
                    : null;
                  return this.coordinator.buildManualBridgePacket({
                    userPrompt: goalText,
                    activePersonAgent: bridgeAgent,
                    workers: enabledWorkers,
                    detectedTools: detectedToolsForBridge,
                    handoffContext: handoffForBridge,
                    sharedMemoryExcerpt,
                  });
                })()),
                mode: 'dispatch',
              };
          this.activeManualBridgePacket = packet;
          const nowIso = new Date().toISOString();
          this.upsertMessage({
            id: randomUUID(),
            turnId,
            kind: 'coordinator-plan',
            senderId: bridgeAgent.id,
            senderName: bridgeAgent.name,
            senderRole: 'person-agent',
            content: isDirect
              ? `已为你准备好精简提问并自动写入剪贴板（不附加派单 JSON，不干扰生图/问答）。直接切到 **${providerLabel}** 按 \`Ctrl+V\` 发送；复制回复文本或图片后，切回本窗口即可一键插回当前对话。`
              : `已生成纯手工项目拆单请求包并自动写入剪贴板（零脚本防封号）。切到 **${providerLabel}** 按 \`Ctrl+V\` 发送；复制回复后切回本窗口即可自动识别派单。`,
            createdAt: nowIso,
            updatedAt: nowIso,
            plannerSource: 'role-heuristic',
            fallbackReason: isDirect
              ? '精简直发模式 · 纯手工零脚本防封号'
              : '派单协议模式 · 纯手工零脚本防封号',
            plannedTasks: [],
            manualBridgePacket: packet,
          });
          return;
        }

        if (input.targetWorkerId?.trim()) {
          const requestedId = input.targetWorkerId.trim();
          directWorker =
            enabledWorkers.find((w) => w.id === requestedId) ?? null;
          if (!directWorker) {
            this.emitSystemMessage(
              turnId,
              `未找到已启用的目标 Worker Agent：${requestedId}`,
            );
            return;
          }
        } else {
          const parsedMention = parseMention(input.content, enabledWorkers);
          if (parsedMention.worker) {
            directWorker = parsedMention.worker;
            directPrompt = parsedMention.strippedPrompt || input.content;
          }
        }
      }

      if (directWorker) {
        const task: PlannedWorkerTask = {
          taskId: randomUUID(),
          workerId: directWorker.id,
          workerName: directWorker.name,
          role: directWorker.roles[0] || 'general',
          instruction: directPrompt,
          rationale: '用户显式指定直接调度执行',
        };
        this.quotaMonitor?.logAudit({
          category: 'dispatch',
          action: 'direct_dispatch',
          severity: 'info',
          agentId: directWorker.id,
          agentName: directWorker.name,
          summary: `直接调度 ${directWorker.name} 执行任务`,
          details: directPrompt.slice(0, 200),
        });
        await this.executeWorkerTask(turnId, directWorker, task, cwd);
        return;
      }

      if (effectiveMode === 'manual') {
        this.emitSystemMessage(
          turnId,
          '当前为手动指定模式，请在消息中通过 @agy、@codex 或 @claude 指定执行代理，或切换为「自动调度」模式由总控规划。',
        );
        return;
      }

      const detectedTools = await this.envDetector.detectAll(
        this.agentRegistry.getCustomPathMap(),
      );
      const activePersonAgent =
        snapshot.personAgents.find(
          (p) => p.id === snapshot.activePersonAgentId,
        ) ?? snapshot.personAgents[0];

      if (!activePersonAgent) {
        this.emitSystemMessage(
          turnId,
          '未配置可用的总控 PersonAgent，请先在设置中配置。',
        );
        return;
      }

      const handoffContext = this.lastExecutor
        ? this.buildHandoffSummary(this.lastExecutor)
        : null;

      const cooldownAgentIds = this.quotaMonitor
        ? new Set(
            this.quotaMonitor
              .getAllStatuses()
              .filter((s) => s.health === 'cooldown')
              .map((s) => s.agentId),
          )
        : undefined;

      const conversationHistory: Array<{
        role: 'user' | 'assistant';
        content: string;
      }> = this.messages
        .filter(
          (m) =>
            m.kind === 'user' ||
            m.kind === 'coordinator-summary' ||
            m.kind === 'coordinator-plan',
        )
        .slice(-7, -1)
        .map((m) => ({
          role: m.kind === 'user' ? ('user' as const) : ('assistant' as const),
          content: m.content,
        }));

      const plan = await this.coordinator.planTasks({
        userPrompt: input.content,
        activePersonAgent,
        workers: enabledWorkers,
        detectedTools,
        handoffContext,
        cooldownAgentIds,
        cwd,
        allowConversationalReply: Boolean(input.privateMainChat),
        forceMainAgent: Boolean(input.privateMainChat),
        conversationHistory,
      });

      this.quotaMonitor?.logAudit({
        category: 'dispatch',
        action: plan.isDirectReply ? 'main_agent_reply' : 'auto_dispatch_plan',
        severity: 'info',
        agentId: activePersonAgent.id,
        agentName: activePersonAgent.name,
        summary: plan.isDirectReply
          ? `MainAgent 私聊回复（来源：${plan.plannerSource}）`
          : `总控生成 ${plan.tasks.length} 个任务（来源：${plan.plannerSource}）`,
        details: plan.isDirectReply
          ? plan.planSummary.slice(0, 120)
          : plan.tasks.map((t) => `${t.workerName}(${t.role})`).join(' -> '),
      });

      if (plan.isDirectReply && plan.tasks.length === 0) {
        const replyNow = new Date().toISOString();
        this.upsertMessage({
          id: randomUUID(),
          turnId,
          kind: 'coordinator-summary',
          senderId: activePersonAgent.id,
          senderName: activePersonAgent.name,
          senderRole: 'person-agent',
          content: plan.planSummary,
          createdAt: replyNow,
          updatedAt: replyNow,
          plannerSource: plan.plannerSource,
        });
        return;
      }

      if (plan.manualBridgePacket) {
        this.activeManualBridgePacket = plan.manualBridgePacket;
        const planNow = new Date().toISOString();
        this.upsertMessage({
          id: randomUUID(),
          turnId,
          kind: 'coordinator-plan',
          senderId: activePersonAgent.id,
          senderName: activePersonAgent.name,
          senderRole: 'person-agent',
          content: plan.planSummary,
          createdAt: planNow,
          updatedAt: planNow,
          plannerSource: plan.plannerSource,
          fallbackReason: plan.fallbackReason,
          plannedTasks: [],
          manualBridgePacket: plan.manualBridgePacket,
        });
        return;
      }

      const requireApproval =
        input.requireDispatchApproval ?? this.defaultRequireDispatchApproval;
      const maxRelayRounds = Math.max(
        1,
        Math.floor(input.maxRelayRounds ?? this.defaultMaxRelayRounds),
      );

      if (requireApproval && plan.tasks.length > 0) {
        const messageId = randomUUID();
        const planNow = new Date().toISOString();
        this.pendingApprovals.set(messageId, {
          messageId,
          turnId,
          userPrompt: input.content,
          cwd,
          plan,
          activePersonAgent,
          relayRound: 1,
          maxRelayRounds,
        });
        this.upsertMessage({
          id: messageId,
          turnId,
          kind: 'coordinator-plan',
          senderId: activePersonAgent.id,
          senderName: activePersonAgent.name,
          senderRole: 'person-agent',
          content: plan.planSummary,
          createdAt: planNow,
          updatedAt: planNow,
          plannerSource: plan.plannerSource,
          fallbackReason: plan.fallbackReason,
          plannedTasks: plan.tasks,
          approvalStatus: 'pending',
          relayRound: 1,
          maxRelayRounds,
        });
        return;
      }

      const planNow = new Date().toISOString();
      this.upsertMessage({
        id: randomUUID(),
        turnId,
        kind: 'coordinator-plan',
        senderId: activePersonAgent.id,
        senderName: activePersonAgent.name,
        senderRole: 'person-agent',
        content: plan.planSummary,
        createdAt: planNow,
        updatedAt: planNow,
        plannerSource: plan.plannerSource,
        fallbackReason: plan.fallbackReason,
        plannedTasks: plan.tasks,
      });

      await this.runPlanTasksAndSummarize(
        turnId,
        input.content,
        plan,
        activePersonAgent,
        cwd,
        1,
        maxRelayRounds,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.emitSystemMessage(turnId, `执行流程发生异常：${msg}`);
    } finally {
      this.isBusy = false;
      this.activeTurnId = null;
      this.activeWorkerSessionId = null;
      this.activeConfirmationReset = null;
      this.cancelRequested = false;
      this.emitStateUpdate();
      this.turnPromises.delete(turnId);
    }
  }

  private async executeApprovedPlan(
    turnId: string,
    userPrompt: string,
    plan: CoordinatorPlan,
    activePersonAgent: PersonAgentConfig,
    cwd: string,
    relayRound: number,
    maxRelayRounds: number,
  ): Promise<void> {
    try {
      await this.runPlanTasksAndSummarize(
        turnId,
        userPrompt,
        plan,
        activePersonAgent,
        cwd,
        relayRound,
        maxRelayRounds,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.emitSystemMessage(turnId, `批准派单执行发生异常：${msg}`);
    } finally {
      this.isBusy = false;
      this.activeTurnId = null;
      this.activeWorkerSessionId = null;
      this.activeConfirmationReset = null;
      this.cancelRequested = false;
      this.emitStateUpdate();
      this.turnPromises.delete(turnId);
    }
  }

  private async runPlanTasksAndSummarize(
    turnId: string,
    userPrompt: string,
    plan: CoordinatorPlan,
    activePersonAgent: PersonAgentConfig,
    cwd: string,
    relayRound: number,
    maxRelayRounds: number,
  ): Promise<void> {
    const enabledWorkers = this.agentRegistry
      .getSnapshot()
      .workerAgents.filter((w) => w.enabled);

    const results: WorkerExecutionResult[] = [];
    for (const task of plan.tasks) {
      if (this.cancelRequested) {
        results.push({
          task,
          status: 'cancelled',
          outputSummaryLines: [],
          changedFiles: [],
          error: '任务已取消',
        });
        continue;
      }

      const worker = enabledWorkers.find((w) => w.id === task.workerId);
      if (!worker) {
        results.push({
          task,
          status: 'failed',
          outputSummaryLines: [],
          changedFiles: [],
          error: `Worker ${task.workerId} 不存在或已禁用`,
        });
        continue;
      }

      const result = await this.executeWorkerTask(turnId, worker, task, cwd);
      results.push(result);
    }

    const { summary, plannerSource } = await this.coordinator.summarizeResults({
      userPrompt,
      plan,
      results,
      activePersonAgent,
      cwd,
    });
    const acceptancePacket =
      results.length > 0
        ? buildAcceptanceFeedbackPacket(userPrompt, plan, results)
        : undefined;

    const summaryNow = new Date().toISOString();
    this.upsertMessage({
      id: randomUUID(),
      turnId,
      kind: 'coordinator-summary',
      senderId: activePersonAgent.id,
      senderName: activePersonAgent.name,
      senderRole: 'person-agent',
      content: summary,
      createdAt: summaryNow,
      updatedAt: summaryNow,
      plannerSource,
      fallbackReason: plan.fallbackReason,
      ...(acceptancePacket ? { acceptancePacket } : {}),
    });

    if (this.cancelRequested || plannerSource === 'role-heuristic') {
      return;
    }

    const followUp = parseCoordinatorPlanJson(summary, enabledWorkers);
    if (!followUp || followUp.tasks.length === 0) {
      return;
    }

    if (relayRound >= maxRelayRounds) {
      this.emitSystemMessage(
        turnId,
        `已达到单次需求自动接力上限（${maxRelayRounds} 轮），已强制暂停后续派单，交由人工审核接管。`,
      );
      this.quotaMonitor?.logAudit({
        category: 'circuit-breaker',
        action: 'relay_round_limit',
        severity: 'warn',
        agentId: activePersonAgent.id,
        agentName: activePersonAgent.name,
        summary: `单次需求自动接力达到上限（${maxRelayRounds} 轮），已强制暂停`,
      });
      return;
    }

    const nextMessageId = randomUUID();
    const nextPlan: CoordinatorPlan = {
      planSummary: followUp.planSummary,
      tasks: followUp.tasks,
      plannerSource,
    };
    const nextRound = relayRound + 1;
    const nextNow = new Date().toISOString();
    this.pendingApprovals.set(nextMessageId, {
      messageId: nextMessageId,
      turnId,
      userPrompt,
      cwd,
      plan: nextPlan,
      activePersonAgent,
      relayRound: nextRound,
      maxRelayRounds,
    });
    this.upsertMessage({
      id: nextMessageId,
      turnId,
      kind: 'coordinator-plan',
      senderId: activePersonAgent.id,
      senderName: activePersonAgent.name,
      senderRole: 'person-agent',
      content: followUp.planSummary,
      createdAt: nextNow,
      updatedAt: nextNow,
      plannerSource,
      plannedTasks: followUp.tasks,
      approvalStatus: 'pending',
      relayRound: nextRound,
      maxRelayRounds,
    });
  }

  private async executeWorkerTask(
    turnId: string,
    worker: WorkerAgentConfig,
    task: PlannedWorkerTask,
    cwd: string,
    options?: {
      explicitHandoffFrom?: HandoffContextSummary;
      promptOverride?: string;
      skipAutoHandoff?: boolean;
    },
  ): Promise<WorkerExecutionResult> {
    const handoffFrom = options?.skipAutoHandoff
      ? options.explicitHandoffFrom
      : this.lastExecutor && this.lastExecutor.agentId !== worker.id
        ? this.buildHandoffSummary(this.lastExecutor)
        : undefined;

    const effectivePrompt = options?.promptOverride
      ? options.promptOverride
      : handoffFrom
        ? buildHandoffPrompt(task.instruction, handoffFrom)
        : task.instruction;

    const messageId = randomUUID();
    const createdAt = new Date().toISOString();
    let execCwd = cwd;
    let worktreePath: string | undefined;
    let worktreeBranch: string | undefined;
    let checkpointTag: string | undefined;

    if (this.cancelRequested) {
      const cancelledMessage: ChatMessage = {
        id: messageId,
        turnId,
        kind: 'worker-execution',
        senderId: worker.id,
        senderName: worker.name,
        senderRole: 'worker',
        content: `任务在启动前已取消：${task.instruction}`,
        createdAt,
        updatedAt: createdAt,
        workerId: worker.id,
        workerRoles: [...worker.roles],
        assignedRole: task.role,
        status: 'cancelled',
        handoffFrom,
        worktreePath,
        worktreeBranch,
        checkpointTag,
      };
      this.upsertMessage(cancelledMessage);
      return {
        task,
        status: 'cancelled',
        outputSummaryLines: [],
        changedFiles: [],
        error: '任务已取消',
      };
    }

    const cooldownCheck = this.quotaMonitor?.isAgentInCooldown(worker.id);
    if (cooldownCheck?.inCooldown) {
      const resetAtRaw = cooldownCheck.status?.cooldownUntil;
      const resetLabel = resetAtRaw
        ? new Date(resetAtRaw).toLocaleTimeString('zh-CN', { hour12: false })
        : '稍后';
      const altText =
        cooldownCheck.alternatives.length > 0
          ? cooldownCheck.alternatives
              .map((a) => `${a.name} (@${a.command})`)
              .join('、')
          : '暂无其他可用代理';
      const warning = `${worker.name} 当前处于限流冷却中（预计 ${resetLabel} 恢复），已阻止本次启动。建议改用：${altText}`;

      this.emitSystemMessage(turnId, warning);
      this.quotaMonitor?.logAudit({
        category: 'quota',
        action: 'dispatch_blocked_cooldown',
        severity: 'warn',
        agentId: worker.id,
        agentName: worker.name,
        summary: `已阻止调度冷却中的 ${worker.name}（预计 ${resetLabel} 恢复）`,
        details: `alternatives=${altText}`,
      });

      this.upsertMessage({
        id: messageId,
        turnId,
        kind: 'worker-execution',
        senderId: worker.id,
        senderName: worker.name,
        senderRole: 'worker',
        content: warning,
        createdAt,
        updatedAt: createdAt,
        workerId: worker.id,
        workerRoles: [...worker.roles],
        assignedRole: task.role,
        status: 'failed',
        handoffFrom,
        outputSummaryLines: [warning],
        changedFiles: [],
      });

      return {
        task,
        status: 'failed',
        outputSummaryLines: [warning],
        changedFiles: [],
        error: warning,
      };
    }

    const executableTarget = worker.customPath?.trim() || worker.command;
    const resolved = await this.envDetector.resolveExecutable(executableTarget);
    if (!resolved) {
      const errorText = `未找到 ${worker.name} 可执行文件（${executableTarget}）。请安装官方 CLI 或在设置中配置正确的自定义路径。`;
      const failedMessage: ChatMessage = {
        id: messageId,
        turnId,
        kind: 'worker-execution',
        senderId: worker.id,
        senderName: worker.name,
        senderRole: 'worker',
        content: errorText,
        createdAt,
        updatedAt: createdAt,
        workerId: worker.id,
        workerRoles: [...worker.roles],
        assignedRole: task.role,
        status: 'failed',
        handoffFrom,
        outputSummaryLines: [],
        changedFiles: [],
        worktreePath,
        worktreeBranch,
        checkpointTag,
      };
      this.upsertMessage(failedMessage);
      return {
        task,
        status: 'failed',
        outputSummaryLines: [],
        changedFiles: [],
        error: errorText,
      };
    }

    if (this.gitVersionManager && this.worktreeManager) {
      try {
        const repoStatus = await this.gitVersionManager.getRepoStatus(cwd);
        if (repoStatus.isGitRepo && repoStatus.hasCommits) {
          try {
            const cp = await this.gitVersionManager.createCheckpoint(
              cwd,
              `dispatch-${worker.id}`,
            );
            checkpointTag = cp.tagName;
          } catch {
            // Non-fatal: continue dispatching even if checkpoint creation fails.
          }

          try {
            const wt = await this.worktreeManager.createWorktree(
              cwd,
              task.taskId.slice(0, 8),
              worker.id,
            );
            execCwd = wt.worktreePath;
            worktreePath = wt.worktreePath;
            worktreeBranch = wt.branchName;
          } catch {
            // Non-fatal: fall back to direct cwd if worktree isolation fails.
          }
        }
      } catch {
        // Non-fatal: proceed with original cwd.
      }
    }

    const resolvedBase = path
      .basename(resolved.path, path.extname(resolved.path))
      .toLowerCase();
    const isWarmAgyEligible =
      (resolvedBase === 'agy' || worker.id === 'antigravity') &&
      worker.defaultArgs.length === 0;

    if (isWarmAgyEligible) {
      const warmMessage: ChatMessage = {
        id: messageId,
        turnId,
        kind: 'worker-execution',
        senderId: worker.id,
        senderName: worker.name,
        senderRole: 'worker',
        content: task.instruction,
        createdAt,
        updatedAt: createdAt,
        workerId: worker.id,
        workerRoles: [...worker.roles],
        assignedRole: task.role,
        status: 'running',
        awaitingConfirmation: false,
        handoffFrom,
        outputSummaryLines: [],
        changedFiles: [],
        worktreePath,
        worktreeBranch,
        checkpointTag,
      };
      this.upsertMessage(warmMessage);

      let streamed = '';
      let lastPushAt = 0;
      const warmRes = await this.warmAgyRunner.runTurn({
        agyPath: resolved.path,
        cwd: execCwd,
        prompt: effectivePrompt,
        onDelta: (delta) => {
          streamed += delta;
          const now = Date.now();
          if (now - lastPushAt >= 120) {
            lastPushAt = now;
            warmMessage.outputSummaryLines = streamed.split(/\r?\n/);
            warmMessage.updatedAt = new Date().toISOString();
            this.upsertMessage(warmMessage);
          }
        },
      });

      const finalStatus = this.cancelRequested
        ? 'cancelled'
        : warmRes.ok
          ? 'completed'
          : 'failed';
      const finalText = warmRes.response || streamed.trim();
      const summaryLines = finalText ? finalText.split(/\r?\n/) : [];
      const changedFiles = await collectChangedFiles(execCwd, finalText);
      const gitDiffStat = await collectGitDiffStat(execCwd);

      warmMessage.status = finalStatus;
      warmMessage.exitCode = warmRes.exitCode;
      warmMessage.outputSummaryLines = summaryLines;
      warmMessage.changedFiles = changedFiles;
      warmMessage.updatedAt = new Date().toISOString();
      this.upsertMessage(warmMessage);

      this.lastExecutor = {
        agentId: worker.id,
        agentName: worker.name,
        command: resolved.path,
        sessionId: messageId,
        summaryLines: summaryLines.slice(-20),
        changedFiles,
        completedAt: warmMessage.updatedAt,
      };

      return {
        task,
        status: finalStatus,
        exitCode: warmRes.exitCode,
        outputSummaryLines: summaryLines,
        changedFiles,
        gitDiffStat,
        error: warmRes.error,
      };
    }

    const invocation = buildWorkerCliInvocation(
      worker,
      resolved.path,
      effectivePrompt,
    );
    const sessionId = randomUUID();

    const message: ChatMessage = {
      id: messageId,
      turnId,
      kind: 'worker-execution',
      senderId: worker.id,
      senderName: worker.name,
      senderRole: 'worker',
      content: task.instruction,
      createdAt,
      updatedAt: createdAt,
      workerId: worker.id,
      workerRoles: [...worker.roles],
      assignedRole: task.role,
      ptySessionId: sessionId,
      status: 'running',
      awaitingConfirmation: false,
      handoffFrom,
      outputSummaryLines: [],
      changedFiles: [],
      worktreePath,
      worktreeBranch,
      checkpointTag,
    };
    this.upsertMessage(message);

    return new Promise<WorkerExecutionResult>((resolve) => {
      let rawOutput = '';
      let rollingTail = '';
      let settled = false;

      const cleanupListeners = (): void => {
        this.ptyManager.off('data', onData);
        this.ptyManager.off('exit', onExit);
        if (this.activeConfirmationReset?.messageId === messageId) {
          this.activeConfirmationReset = null;
        }
      };

      this.activeConfirmationReset = {
        messageId,
        reset: () => {
          message.awaitingConfirmation = false;
          message.confirmationHint = undefined;
          if (message.status === 'awaiting-confirmation') {
            message.status = 'running';
          }
          rollingTail = '';
        },
      };

      const onData = (event: PtyDataEvent): void => {
        if (event.sessionId !== sessionId || settled) return;
        rawOutput += event.data;
        const nextTail = rollingTail + event.data;
        rollingTail =
          nextTail.length > ROLLING_TAIL_CHARS
            ? nextTail.slice(-ROLLING_TAIL_CHARS)
            : nextTail;

        const detection = detectConfirmationPrompt(rollingTail);
        if (detection.waiting && !message.awaitingConfirmation) {
          message.status = 'awaiting-confirmation';
          message.awaitingConfirmation = true;
          message.confirmationHint = detection.hint;
          message.updatedAt = new Date().toISOString();
          this.upsertMessage(message);
        }
      };

      const onExit = (event: PtyExitEvent): void => {
        if (event.sessionId !== sessionId || settled) return;
        settled = true;
        cleanupListeners();

        void (async () => {
          const outputSummaryLines = extractKeyOutputLines(rawOutput, 20);
          const dialogLines = extractDialogOutputLines(rawOutput, 400);
          const changedFiles = await collectChangedFiles(execCwd, rawOutput);
          const gitDiffStat = await collectGitDiffStat(execCwd);
          const finalStatus = this.cancelRequested
            ? 'cancelled'
            : event.exitCode === 0
              ? 'completed'
              : 'failed';
          const completedAt = new Date().toISOString();

          message.status = finalStatus;
          message.exitCode = event.exitCode;
          message.awaitingConfirmation = false;
          message.confirmationHint = undefined;
          message.outputSummaryLines = dialogLines;
          message.changedFiles = changedFiles;
          message.updatedAt = completedAt;
          this.upsertMessage(message);

          if (this.activeWorkerSessionId === sessionId) {
            this.activeWorkerSessionId = null;
          }

          this.lastExecutor = {
            agentId: worker.id,
            agentName: worker.name,
            command: worker.command,
            sessionId,
            summaryLines: outputSummaryLines,
            changedFiles,
            completedAt,
          };

          if (this.memoryStore && finalStatus !== 'cancelled') {
            const firstSummaryLine = outputSummaryLines[0] ?? '';
            const taskSummary = firstSummaryLine
              ? `${task.instruction.slice(0, 120)} -> ${firstSummaryLine.slice(0, 180)}`
              : `${task.instruction.slice(0, 180)} (${finalStatus})`;
            try {
              this.memoryStore.recordTaskSummary({
                projectPath: cwd,
                agentName: worker.name,
                role: task.role,
                taskSummary,
                createdAt: completedAt,
              });
            } catch {
              // Non-fatal: keep worker execution result even if DB logging fails.
            }

            if (changedFiles.length > 0) {
              try {
                this.memoryStore.appendSharedMemory({
                  projectPath: cwd,
                  section: 'handoff_log',
                  entry: `${task.instruction.slice(0, 160)} (${finalStatus})`,
                  agentName: worker.name,
                  role: task.role,
                  changedFiles,
                  recordToDb: false,
                });
              } catch {
                // Non-fatal: ignore shared memory append failure.
              }
            }
          }

          this.emitStateUpdate();

          resolve({
            task,
            status: finalStatus,
            exitCode: event.exitCode,
            outputSummaryLines,
            changedFiles,
            gitDiffStat,
            error:
              finalStatus === 'failed'
                ? `进程异常退出（exitCode=${event.exitCode}）`
                : finalStatus === 'cancelled'
                  ? '任务已取消'
                  : undefined,
          });
        })();
      };

      // Subscribe before spawn so ultra-fast commands cannot miss their exit event.
      this.ptyManager.on('data', onData);
      this.ptyManager.on('exit', onExit);
      this.activeWorkerSessionId = sessionId;

      try {
        this.ptyManager.spawn({
          sessionId,
          agentId: worker.id,
          title: `${worker.name} · ${task.role}`,
          command: invocation.command,
          args: invocation.args,
          cwd: execCwd,
          worktreePath,
          worktreeBranch,
          repoPath: worktreePath ? cwd : undefined,
        });
      } catch (error) {
        if (!settled) {
          settled = true;
          cleanupListeners();
          if (this.activeWorkerSessionId === sessionId) {
            this.activeWorkerSessionId = null;
          }
          const errText =
            error instanceof Error ? error.message : String(error);
          message.status = 'failed';
          message.content = `启动 ${worker.name} 会话失败：${errText}`;
          message.updatedAt = new Date().toISOString();
          this.upsertMessage(message);
          resolve({
            task,
            status: 'failed',
            outputSummaryLines: [],
            changedFiles: [],
            error: errText,
          });
        }
      }
    });
  }

  private resolveManualHandoffSource(
    sourceMessageId?: string,
  ): HandoffContextSummary | undefined {
    const trimmedId = sourceMessageId?.trim();
    if (trimmedId) {
      const src = this.messages.find((m) => m.id === trimmedId);
      if (src) {
        const recentLines = (
          src.outputSummaryLines && src.outputSummaryLines.length > 0
            ? src.outputSummaryLines
            : src.content.split(/\r?\n/).filter((line) => line.trim().length > 0)
        ).slice(-20);
        return {
          fromAgentId: src.senderId,
          fromAgentName: src.senderName,
          lineCount: recentLines.length,
          recentLines,
          changedFiles: src.changedFiles ? [...src.changedFiles] : [],
          generatedAt: src.updatedAt || src.createdAt,
        };
      }
    }

    if (this.lastExecutor) {
      return this.buildHandoffSummary(this.lastExecutor);
    }

    const latestNonSystem = [...this.messages]
      .reverse()
      .find((m) => m.senderRole !== 'system');
    if (latestNonSystem) {
      const recentLines = (
        latestNonSystem.outputSummaryLines &&
        latestNonSystem.outputSummaryLines.length > 0
          ? latestNonSystem.outputSummaryLines
          : latestNonSystem.content
              .split(/\r?\n/)
              .filter((line) => line.trim().length > 0)
      ).slice(-20);
      return {
        fromAgentId: latestNonSystem.senderId,
        fromAgentName: latestNonSystem.senderName,
        lineCount: recentLines.length,
        recentLines,
        changedFiles: latestNonSystem.changedFiles
          ? [...latestNonSystem.changedFiles]
          : [],
        generatedAt: latestNonSystem.updatedAt || latestNonSystem.createdAt,
      };
    }

    return undefined;
  }

  private buildHandoffSummary(
    executor: LastExecutorRecord,
  ): HandoffContextSummary {
    const recentLines = executor.summaryLines.slice(-20);
    return {
      fromAgentId: executor.agentId,
      fromAgentName: executor.agentName,
      lineCount: recentLines.length,
      recentLines,
      changedFiles: [...executor.changedFiles],
      generatedAt: executor.completedAt,
    };
  }

  private emitSystemMessage(turnId: string, content: string): void {
    const now = new Date().toISOString();
    this.upsertMessage({
      id: randomUUID(),
      turnId,
      kind: 'system',
      senderId: 'system',
      senderName: '系统',
      senderRole: 'system',
      content,
      createdAt: now,
      updatedAt: now,
    });
  }

  private upsertMessage(message: ChatMessage): void {
    const idx = this.messages.findIndex((m) => m.id === message.id);
    const cloned = cloneMessage(message);
    if (idx >= 0) {
      this.messages[idx] = cloned;
    } else {
      this.messages.push(cloned);
    }
    this.schedulePersist();
    this.emit('event', { type: 'message:upsert', message: cloneMessage(cloned) });
  }

  private emitStateUpdate(): void {
    this.schedulePersist();
    const full = this.getState();
    this.emit('event', {
      type: 'state:update',
      state: {
        routingMode: full.routingMode,
        isBusy: full.isBusy,
        activeTurnId: full.activeTurnId,
        lastExecutor: full.lastExecutor,
        pendingApprovalMessageId: full.pendingApprovalMessageId,
        activeManualBridgePacket: full.activeManualBridgePacket,
        activeConversationId: full.activeConversationId,
        conversations: full.conversations,
        workspacePath: full.workspacePath,
      },
    });
  }

  private createEmptyConversation(
    workspacePath: string,
    title: string,
  ): StoredConversation {
    const now = new Date().toISOString();
    return {
      id: randomUUID(),
      title,
      workspacePath: workspacePath || this.defaultCwd,
      routingMode: 'auto',
      messages: [],
      lastExecutor: null,
      pendingApprovals: [],
      activeManualBridgePacket: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  private syncActiveConversationSnapshot(): void {
    const active = this.conversations.find(
      (c) => c.id === this.activeConversationId,
    );
    if (!active) return;
    active.routingMode = this.routingMode;
    active.workspacePath = this.currentWorkspacePath || active.workspacePath || this.defaultCwd;
    active.messages = this.messages.slice(-MAX_PERSISTED_MESSAGES).map(cloneMessage);
    active.lastExecutor = this.lastExecutor;
    active.pendingApprovals = Array.from(this.pendingApprovals.values());
    active.activeManualBridgePacket = this.activeManualBridgePacket;
  }

  private sanitizeConversation(raw: Partial<StoredConversation>): StoredConversation {
    const now = new Date().toISOString();
    const messages = Array.isArray(raw.messages)
      ? raw.messages
          .filter((m): m is ChatMessage => Boolean(m && typeof m.id === 'string'))
          .slice(-MAX_PERSISTED_MESSAGES)
          .map((m) => {
            const cloned = cloneMessage(m);
            if (
              cloned.status === 'queued' ||
              cloned.status === 'running' ||
              cloned.status === 'awaiting-confirmation'
            ) {
              cloned.status = 'cancelled';
              cloned.awaitingConfirmation = false;
              if (!cloned.confirmationHint) {
                cloned.confirmationHint = '应用重启，上一轮未完成的执行已停止';
              }
            }
            return cloned;
          })
      : [];
    const pendingMsgIds = new Set(
      messages.filter((m) => m.approvalStatus === 'pending').map((m) => m.id),
    );
    const pendingApprovals = Array.isArray(raw.pendingApprovals)
      ? raw.pendingApprovals.filter(
          (rec) =>
            rec &&
            typeof rec.messageId === 'string' &&
            pendingMsgIds.has(rec.messageId),
        )
      : [];
    const rawWorkspace = typeof raw.workspacePath === 'string' ? raw.workspacePath.trim() : '';
    const workspacePath =
      rawWorkspace && fs.existsSync(rawWorkspace) ? rawWorkspace : this.defaultCwd;

    return {
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : randomUUID(),
      title:
        typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim().slice(0, 40)
          : DEFAULT_CONVERSATION_TITLE,
      workspacePath,
      routingMode: raw.routingMode === 'manual' ? 'manual' : 'auto',
      messages,
      lastExecutor:
        raw.lastExecutor && typeof raw.lastExecutor.agentId === 'string'
          ? raw.lastExecutor
          : null,
      pendingApprovals,
      activeManualBridgePacket:
        raw.activeManualBridgePacket &&
        typeof raw.activeManualBridgePacket.promptText === 'string'
          ? raw.activeManualBridgePacket
          : null,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
    };
  }

  private applyConversation(conv: StoredConversation): void {
    this.activeConversationId = conv.id;
    this.routingMode = conv.routingMode;
    this.currentWorkspacePath =
      conv.workspacePath && fs.existsSync(conv.workspacePath)
        ? conv.workspacePath
        : this.defaultCwd;
    this.messages = conv.messages.map(cloneMessage);
    this.lastExecutor = conv.lastExecutor;
    this.pendingApprovals.clear();
    for (const rec of conv.pendingApprovals) {
      this.pendingApprovals.set(rec.messageId, rec);
    }
    this.activeManualBridgePacket = conv.activeManualBridgePacket
      ? { ...conv.activeManualBridgePacket }
      : null;
  }

  private loadPersistedSession(): void {
    if (!this.sessionStorePath) return;
    try {
      if (!fs.existsSync(this.sessionStorePath)) return;
      const raw = fs.readFileSync(this.sessionStorePath, 'utf8');
      const parsed = JSON.parse(raw) as
        | Partial<PersistedChatStoreV2>
        | Partial<PersistedChatSessionV1>;
      if (!parsed || typeof parsed !== 'object') return;

      if (
        'version' in parsed &&
        parsed.version === 2 &&
        Array.isArray((parsed as PersistedChatStoreV2).conversations)
      ) {
        const v2 = parsed as PersistedChatStoreV2;
        const loaded = v2.conversations
          .slice(0, MAX_CONVERSATIONS)
          .map((c) => this.sanitizeConversation(c));
        if (loaded.length > 0) {
          this.conversations = loaded;
          const active =
            loaded.find((c) => c.id === v2.activeConversationId) ?? loaded[0];
          this.applyConversation(active);
        }
        return;
      }

      // Seamless v1 -> v2 single-session migration
      const v1 = parsed as Partial<PersistedChatSessionV1>;
      const firstUserMsg = Array.isArray(v1.messages)
        ? v1.messages.find((m) => m && m.kind === 'user' && typeof m.content === 'string')
        : undefined;
      const migrated = this.sanitizeConversation({
        id: randomUUID(),
        title: firstUserMsg
          ? deriveConversationTitle(firstUserMsg.content)
          : DEFAULT_CONVERSATION_TITLE,
        workspacePath: this.defaultCwd,
        routingMode: v1.routingMode,
        messages: v1.messages,
        lastExecutor: v1.lastExecutor,
        pendingApprovals: v1.pendingApprovals,
        activeManualBridgePacket: v1.activeManualBridgePacket,
      });
      this.conversations = [migrated];
      this.applyConversation(migrated);
    } catch {
      // Corrupted or unreadable session file must never block app startup.
    }
  }

  private schedulePersist(): void {
    if (!this.sessionStorePath) return;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistSessionNow();
    }, 120);
  }

  private persistSessionNow(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!this.sessionStorePath) return;
    try {
      this.syncActiveConversationSnapshot();
      const dir = path.dirname(this.sessionStorePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedChatStoreV2 = {
        version: 2,
        activeConversationId: this.activeConversationId,
        conversations: this.conversations.slice(0, MAX_CONVERSATIONS),
      };
      const tmpPath = `${this.sessionStorePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmpPath, this.sessionStorePath);
    } catch {
      // Non-fatal: keep runtime chat operational even if disk persistence fails.
    }
  }
}
