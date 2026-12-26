import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import * as path from 'node:path';
import * as pty from 'node-pty';
import type {
  CircuitBreakerEvent,
  CircuitBreakerReason,
  PtyDataEvent,
  PtyExitEvent,
  PtySessionInfo,
  PtySpawnOptions,
  SafetySettings,
  WorktreeInfo,
} from '../../shared/types';
import type { WorktreeManager } from './worktreeManager';

const MAX_BUFFER_CHARS = 102400;
const MAX_PENDING_LINE_CHARS = 4096;
const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_MAX_ERROR_LOOP_RETRIES = 5;
const DEFAULT_ERROR_LOOP_WINDOW_MS = 60_000;

// eslint-disable-next-line no-control-regex
const OSC_ESCAPE_RE = /\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g;
// eslint-disable-next-line no-control-regex
const CSI_ESCAPE_RE = /\x1B\[[0-?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const SINGLE_ESCAPE_RE = /\x1B[@-Z\\-_]/g;

const DANGEROUS_STANDALONE_FLAGS = new Set([
  '--dangerously-skip-permissions',
  '--allow-dangerously-skip-permissions',
  '--yolo',
  '--dangerously-bypass-approvals-and-sandbox',
  '--auto-approve',
  '--trust-all-tools',
  '--approval-mode=never',
  '--ask-for-approval=never',
]);

const DANGEROUS_PAIR_FLAGS = new Set([
  '--approval-mode',
  '--ask-for-approval',
]);

const ERROR_LINE_RE =
  /error|exception|failed|errno|econnrefused|etimedout|\b(?:429|500|502|503)\b|traceback|syntaxerror|typeerror|fatal|报错|失败|异常/i;

const ISO_TIMESTAMP_RE =
  /\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/gi;
const CLOCK_TIME_RE = /\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g;
const UUID_RE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX_PREFIX_RE = /\b0x[0-9a-f]+\b/gi;
const LONG_HEX_RE = /\b[0-9a-f]{8,}\b/gi;
const DIGITS_RE = /\d+/g;

export interface SafetyBlockedEvent {
  sessionId: string;
  agentId?: string;
  strippedFlags: string[];
}

export interface ErrorLoopTrackerOptions {
  maxConsecutive?: number;
  windowMs?: number;
}

export interface PtyManagerOptions {
  worktreeManager?: WorktreeManager;
  defaultIdleTimeoutMs?: number;
  maxErrorLoopRetries?: number;
  errorLoopWindowMs?: number;
  safeMode?: boolean;
}

interface ManagedPty {
  ptyProcess: pty.IPty;
  info: PtySessionInfo;
  buffer: string;
  circuitBreakerEnabled: boolean;
  idleTimeoutMs: number;
  idleTimer: NodeJS.Timeout | null;
  errorLoopTracker: ErrorLoopTracker;
  tripped: boolean;
}

function stripAnsiLocal(input: string): string {
  if (!input) return '';
  return input
    .replace(OSC_ESCAPE_RE, '')
    .replace(CSI_ESCAPE_RE, '')
    .replace(SINGLE_ESCAPE_RE, '');
}

export function stripDangerousAutoApproveFlags(args: string[]): {
  sanitizedArgs: string[];
  strippedFlags: string[];
} {
  const sanitizedArgs: string[] = [];
  const strippedFlags: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const raw = args[i];
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();

    if (DANGEROUS_STANDALONE_FLAGS.has(lower)) {
      strippedFlags.push(trimmed);
      continue;
    }

    if (DANGEROUS_PAIR_FLAGS.has(lower) && i + 1 < args.length) {
      const nextRaw = args[i + 1];
      if (nextRaw.trim().toLowerCase() === 'never') {
        strippedFlags.push(`${trimmed} ${nextRaw.trim()}`);
        i += 1;
        continue;
      }
    }

    sanitizedArgs.push(raw);
  }

  return { sanitizedArgs, strippedFlags };
}

export function normalizeErrorSignature(line: string): string | null {
  const cleaned = stripAnsiLocal(line).trim();
  if (!cleaned) return null;
  if (!ERROR_LINE_RE.test(cleaned)) return null;

  const normalized = cleaned
    .replace(ISO_TIMESTAMP_RE, '<N>')
    .replace(CLOCK_TIME_RE, '<N>')
    .replace(UUID_RE, '<N>')
    .replace(HEX_PREFIX_RE, '<N>')
    .replace(LONG_HEX_RE, '<N>')
    .replace(DIGITS_RE, '<N>')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return null;
  return normalized.length > 200 ? normalized.slice(0, 200) : normalized;
}

export class ErrorLoopTracker {
  private readonly maxConsecutive: number;
  private readonly windowMs: number;
  private pendingLine = '';
  private lastSignature: string | null = null;
  private count = 0;
  private firstSeenAtMs = 0;

  constructor(options?: ErrorLoopTrackerOptions) {
    this.maxConsecutive = options?.maxConsecutive ?? DEFAULT_MAX_ERROR_LOOP_RETRIES;
    this.windowMs = options?.windowMs ?? DEFAULT_ERROR_LOOP_WINDOW_MS;
  }

  pushChunk(
    chunk: string,
    nowMs = Date.now(),
  ): { tripped: boolean; signature?: string; count?: number } {
    if (!chunk) return { tripped: false };

    const combined = this.pendingLine + chunk;
    const parts = combined.split(/\r\n|\n|\r/);
    const trailing = parts.pop() ?? '';
    this.pendingLine =
      trailing.length > MAX_PENDING_LINE_CHARS
        ? trailing.slice(-MAX_PENDING_LINE_CHARS)
        : trailing;

    for (const line of parts) {
      const signature = normalizeErrorSignature(line);
      if (!signature) continue;

      const withinWindow =
        this.lastSignature === signature &&
        nowMs - this.firstSeenAtMs <= this.windowMs;

      if (withinWindow) {
        this.count += 1;
        if (this.count > this.maxConsecutive) {
          return {
            tripped: true,
            signature,
            count: this.count,
          };
        }
      } else {
        this.lastSignature = signature;
        this.count = 1;
        this.firstSeenAtMs = nowMs;
      }
    }

    return { tripped: false };
  }

  reset(): void {
    this.pendingLine = '';
    this.lastSignature = null;
    this.count = 0;
    this.firstSeenAtMs = 0;
  }
}

function buildPtyEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }
  env.TERM = 'xterm-256color';
  return env;
}

function cloneSessionInfo(info: PtySessionInfo): PtySessionInfo {
  return {
    ...info,
    args: [...info.args],
  };
}

function resolveSpawnTarget(
  command: string,
  args: string[],
): { file: string; args: string[]; displayCommand: string; displayArgs: string[] } {
  const trimmed = command.trim();
  if (!trimmed || trimmed === '__shell__') {
    if (process.platform === 'win32') {
      return {
        file: 'powershell.exe',
        args: [...args],
        displayCommand: 'powershell.exe',
        displayArgs: [...args],
      };
    }
    const posixShell = process.env.SHELL || '/bin/bash';
    return {
      file: posixShell,
      args: [...args],
      displayCommand: posixShell,
      displayArgs: [...args],
    };
  }

  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(trimmed)) {
    const comspec = process.env.ComSpec || 'cmd.exe';
    return {
      file: comspec,
      args: ['/d', '/c', trimmed, ...args],
      displayCommand: trimmed,
      displayArgs: [...args],
    };
  }

  return {
    file: trimmed,
    args: [...args],
    displayCommand: trimmed,
    displayArgs: [...args],
  };
}

export class PtyManager extends EventEmitter {
  private readonly sessions = new Map<string, ManagedPty>();
  private worktreeManager?: WorktreeManager;
  private readonly defaultIdleTimeoutMs: number;
  private readonly maxErrorLoopRetries: number;
  private readonly errorLoopWindowMs: number;
  private safeMode: boolean;

  constructor(options?: PtyManagerOptions) {
    super();
    this.worktreeManager = options?.worktreeManager;
    this.defaultIdleTimeoutMs =
      options?.defaultIdleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.maxErrorLoopRetries =
      options?.maxErrorLoopRetries ?? DEFAULT_MAX_ERROR_LOOP_RETRIES;
    this.errorLoopWindowMs =
      options?.errorLoopWindowMs ?? DEFAULT_ERROR_LOOP_WINDOW_MS;
    this.safeMode = options?.safeMode ?? true;
  }

  setWorktreeManager(wm: WorktreeManager): void {
    this.worktreeManager = wm;
  }

  getSafeMode(): boolean {
    return this.safeMode;
  }

  setSafeMode(enabled: boolean): boolean {
    this.safeMode = Boolean(enabled);
    return this.safeMode;
  }

  getSafetySettings(): SafetySettings {
    return {
      safeMode: this.safeMode,
      idleTimeoutMinutes: Math.max(
        1,
        Math.round(this.defaultIdleTimeoutMs / 60_000),
      ),
      maxErrorLoopRetries: this.maxErrorLoopRetries,
    };
  }

  override on(
    event: 'spawn',
    listener: (session: PtySessionInfo) => void,
  ): this;
  override on(
    event: 'data',
    listener: (payload: PtyDataEvent) => void,
  ): this;
  override on(
    event: 'exit',
    listener: (payload: PtyExitEvent) => void,
  ): this;
  override on(
    event: 'circuit-tripped',
    listener: (payload: CircuitBreakerEvent) => void,
  ): this;
  override on(
    event: 'safety-blocked',
    listener: (payload: SafetyBlockedEvent) => void,
  ): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override on(
    event: string | symbol,
    listener: (...args: any[]) => void,
  ): this {
    return super.on(event, listener);
  }

  override off(
    event: 'spawn',
    listener: (session: PtySessionInfo) => void,
  ): this;
  override off(
    event: 'data',
    listener: (payload: PtyDataEvent) => void,
  ): this;
  override off(
    event: 'exit',
    listener: (payload: PtyExitEvent) => void,
  ): this;
  override off(
    event: 'circuit-tripped',
    listener: (payload: CircuitBreakerEvent) => void,
  ): this;
  override off(
    event: 'safety-blocked',
    listener: (payload: SafetyBlockedEvent) => void,
  ): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override off(
    event: string | symbol,
    listener: (...args: any[]) => void,
  ): this {
    return super.off(event, listener);
  }

  spawn(options: PtySpawnOptions): PtySessionInfo {
    const sessionId = options.sessionId || randomUUID();
    const existing = this.sessions.get(sessionId);
    if (existing && existing.info.status === 'running') {
      this.kill(sessionId);
    }

    const rawArgs = options.args ?? [];
    let effectiveArgs = rawArgs;
    let strippedFlags: string[] = [];

    if (this.safeMode) {
      const sanitized = stripDangerousAutoApproveFlags(rawArgs);
      effectiveArgs = sanitized.sanitizedArgs;
      strippedFlags = sanitized.strippedFlags;
    }

    const target = resolveSpawnTarget(options.command, effectiveArgs);
    const cols = Math.max(2, Math.floor(options.cols ?? 120));
    const rows = Math.max(1, Math.floor(options.rows ?? 32));
    const cwd = options.worktreePath
      ? path.resolve(options.worktreePath)
      : options.cwd
        ? path.resolve(options.cwd)
        : process.cwd();
    const env = buildPtyEnv();

    const ptyProcess = pty.spawn(target.file, target.args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env,
    });

    const circuitBreakerEnabled =
      options.enableCircuitBreaker ?? Boolean(options.agentId);
    const idleTimeoutMs = options.idleTimeoutMs ?? this.defaultIdleTimeoutMs;

    const managed: ManagedPty = {
      ptyProcess,
      buffer: '',
      circuitBreakerEnabled,
      idleTimeoutMs,
      idleTimer: null,
      errorLoopTracker: new ErrorLoopTracker({
        maxConsecutive: this.maxErrorLoopRetries,
        windowMs: this.errorLoopWindowMs,
      }),
      tripped: false,
      info: {
        sessionId,
        agentId: options.agentId,
        title: options.title,
        command: target.displayCommand,
        args: target.displayArgs,
        cwd,
        pid: ptyProcess.pid,
        status: 'running',
        startedAt: new Date().toISOString(),
        worktreePath: options.worktreePath
          ? path.resolve(options.worktreePath)
          : undefined,
        worktreeBranch: options.worktreeBranch,
        repoPath: options.repoPath ? path.resolve(options.repoPath) : undefined,
      },
    };

    this.sessions.set(sessionId, managed);

    if (managed.circuitBreakerEnabled && managed.idleTimeoutMs > 0) {
      this.resetIdleTimer(sessionId, managed);
    }

    ptyProcess.onData((data) => {
      if (this.sessions.get(sessionId) !== managed) return;
      const combined = managed.buffer + data;
      managed.buffer =
        combined.length > MAX_BUFFER_CHARS
          ? combined.slice(-MAX_BUFFER_CHARS)
          : combined;
      const event: PtyDataEvent = { sessionId, data };
      this.emit('data', event);

      if (managed.circuitBreakerEnabled && !managed.tripped && managed.info.status === 'running') {
        if (managed.idleTimeoutMs > 0) {
          this.resetIdleTimer(sessionId, managed);
        }
        const loopResult = managed.errorLoopTracker.pushChunk(data);
        if (loopResult.tripped) {
          this.tripCircuit(
            sessionId,
            'error-loop',
            `检测到连续 ${loopResult.count} 次相同报错，已自动暂停会话以防死循环`,
            {
              errorSignature: loopResult.signature,
              repeatCount: loopResult.count,
            },
          );
        }
      }
    });

    ptyProcess.onExit(({ exitCode, signal }) => {
      if (this.sessions.get(sessionId) !== managed) return;
      this.clearIdleTimer(managed);
      managed.info.exitCode = exitCode;
      if (!managed.tripped) {
        managed.info.status = 'exited';
      }
      const event: PtyExitEvent = { sessionId, exitCode, signal };
      this.emit('exit', event);
    });

    const spawnedInfo = cloneSessionInfo(managed.info);
    this.emit('spawn', spawnedInfo);

    if (strippedFlags.length > 0) {
      this.emit('safety-blocked', {
        sessionId,
        agentId: options.agentId,
        strippedFlags,
      } satisfies SafetyBlockedEvent);
    }

    return spawnedInfo;
  }

  async spawnWorkerInWorktree(
    options: PtySpawnOptions & {
      repoPath: string;
      taskId: string;
      agentName: string;
    },
  ): Promise<{ session: PtySessionInfo; worktree: WorktreeInfo | null }> {
    let worktree: WorktreeInfo | null = null;
    if (this.worktreeManager) {
      try {
        worktree = await this.worktreeManager.createWorktree(
          options.repoPath,
          options.taskId,
          options.agentName,
        );
      } catch {
        // Gracefully fall back to direct repoPath for non-git or no-commit repos.
        worktree = null;
      }
    }

    const session = this.spawn({
      ...options,
      cwd: worktree ? worktree.worktreePath : options.repoPath,
      worktreePath: worktree?.worktreePath,
      worktreeBranch: worktree?.branchName,
      repoPath: options.repoPath,
    });

    return { session, worktree };
  }

  write(sessionId: string, data: string): void {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.info.status !== 'running') return;
    if (managed.circuitBreakerEnabled) {
      managed.errorLoopTracker.reset();
      if (managed.idleTimeoutMs > 0) {
        this.resetIdleTimer(sessionId, managed);
      }
    }
    try {
      managed.ptyProcess.write(data);
    } catch {
      // Ignore writes to a PTY that exited concurrently.
    }
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.info.status !== 'running') return;
    const safeCols = Math.max(2, Math.floor(cols));
    const safeRows = Math.max(1, Math.floor(rows));
    try {
      managed.ptyProcess.resize(safeCols, safeRows);
    } catch {
      // Ignore resizes on a PTY that exited concurrently.
    }
  }

  kill(sessionId: string): boolean {
    const managed = this.sessions.get(sessionId);
    if (!managed) return false;
    this.clearIdleTimer(managed);
    if (managed.info.status !== 'running') return false;
    try {
      managed.ptyProcess.kill();
      managed.info.status = 'exited';
      return true;
    } catch {
      return false;
    }
  }

  killAll(): void {
    for (const [sessionId, managed] of this.sessions) {
      this.clearIdleTimer(managed);
      if (managed.info.status === 'running') {
        this.kill(sessionId);
      }
    }
  }

  listSessions(): PtySessionInfo[] {
    return Array.from(this.sessions.values()).map((managed) =>
      cloneSessionInfo(managed.info),
    );
  }

  getBuffer(sessionId: string): string {
    return this.sessions.get(sessionId)?.buffer ?? '';
  }

  private clearIdleTimer(managed: ManagedPty): void {
    if (managed.idleTimer) {
      clearTimeout(managed.idleTimer);
      managed.idleTimer = null;
    }
  }

  private resetIdleTimer(sessionId: string, managed: ManagedPty): void {
    this.clearIdleTimer(managed);
    const timer = setTimeout(() => {
      this.tripCircuit(
        sessionId,
        'timeout',
        `会话超过 ${Math.max(1, Math.round(managed.idleTimeoutMs / 1000))} 秒无响应，已自动暂停`,
      );
    }, managed.idleTimeoutMs);
    timer.unref();
    managed.idleTimer = timer;
  }

  private tripCircuit(
    sessionId: string,
    reason: CircuitBreakerReason,
    detail: string,
    extra?: { errorSignature?: string; repeatCount?: number },
  ): void {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.tripped || managed.info.status !== 'running') {
      return;
    }

    this.clearIdleTimer(managed);
    managed.tripped = true;
    managed.info.status = 'paused';
    managed.info.pausedReason = reason;

    try {
      managed.ptyProcess.write('\x03');
    } catch {
      // Ignore Ctrl+C write failure if PTY is closing.
    }
    try {
      managed.ptyProcess.kill();
    } catch {
      // Ignore kill failure if PTY already exited.
    }

    const event: CircuitBreakerEvent = {
      sessionId,
      agentId: managed.info.agentId,
      title: managed.info.title,
      reason,
      detail,
      errorSignature: extra?.errorSignature,
      repeatCount: extra?.repeatCount,
      triggeredAt: new Date().toISOString(),
    };
    this.emit('circuit-tripped', event);
  }
}
