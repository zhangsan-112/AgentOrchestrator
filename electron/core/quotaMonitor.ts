import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import type {
  AgentQuotaStatus,
  AuditLogCategory,
  AuditLogEntry,
  AuditLogQueryOptions,
  AuditLogSeverity,
  CircuitBreakerEvent,
  PtyDataEvent,
  PtyExitEvent,
  PtySessionInfo,
  QuotaHealthStatus,
  SafetySettings,
  WorkerAgentConfig,
} from '../../shared/types';
import type { AgentRegistry } from './agentRegistry';
import type { EnvDetector } from './envDetector';
import type { PtyManager, SafetyBlockedEvent } from './ptyManager';

const DEFAULT_NEAR_LIMIT_DAILY_CALLS = 25;
const DEFAULT_RETRY_AFTER_SECONDS = 300;
const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;
const PROBE_TIMEOUT_MS = 10_000;
const MAX_SUMMARY_CHARS = 240;
const MAX_SESSION_BUFFER_CHARS = 2048;

// eslint-disable-next-line no-control-regex
const OSC_ESCAPE_RE = /\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g;
// eslint-disable-next-line no-control-regex
const CSI_ESCAPE_RE = /\x1B\[[0-?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const SINGLE_ESCAPE_RE = /\x1B[@-Z\\-_]/g;

const USAGE_INDICATOR_RE =
  /(?:\btokens?\b|\binput\b.*\btokens?\b|\boutput\b.*\btokens?\b|\bcost\s*:\s*\$|\busage\s*:\s*\d+(?:\.\d+)?%|\bremaining\s*:\s*\d+(?:\.\d+)?%|\bquota\b|\bcontext\s+window\b|已用\s*\d+(?:\.\d+)?%|\d+(?:\.\d+)?%\s*used|剩余\s*\d+(?:\.\d+)?%|额度)/i;

const NEAR_LIMIT_TEXT_RE =
  /approaching\s+limit|near\s+limit|low\s+quota|接近上限|即将达到上限|额度不足/i;

const USAGE_PERCENT_RE =
  /(?:usage\s*:\s*(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%\s*used|已用\s*(\d+(?:\.\d+)?)\s*%)/i;

const REMAINING_PERCENT_RE =
  /(?:remaining\s*:\s*(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%\s*remaining|剩余\s*(\d+(?:\.\d+)?)\s*%)/i;

const RATE_LIMIT_RE =
  /\b429\b|too many requests|rate[ _-]?limit(?:_exceeded)?|quota exceeded|usage limit reached|limit reached|overloaded|达到上限|额度已用尽|频率限制/i;

const COMPOUND_DURATION_RE =
  /(?:(\d+)\s*(?:h|hr|hrs|hour|hours|小时))?\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes|分钟|分))?\s*(?:(\d+)\s*(?:s|sec|secs|second|seconds|秒))?/gi;

export interface QuotaMonitorOptions {
  dbPath: string;
  agentRegistry: AgentRegistry;
  envDetector: EnvDetector;
  nearLimitDailyCalls?: number;
}

interface AgentUsageSnapshot {
  summary: string;
  source: 'passive' | 'manual-command';
  updatedAt: string;
  nearLimit: boolean;
}

interface AgentCooldownState {
  until: string;
  reason: string;
}

interface TrackedSession {
  agentId: string;
  agentName: string;
  invocationId: string;
  startedAtMs: number;
  tripped: boolean;
  rateLimitLogged: boolean;
}

interface StatsRow {
  calls: number;
  duration_ms: number;
  success: number;
  failed: number;
}

interface AuditLogRow {
  id: string;
  timestamp: string;
  category: AuditLogCategory;
  action: string;
  agent_id: string | null;
  agent_name: string | null;
  severity: AuditLogSeverity;
  summary: string;
  details: string | null;
}

function stripAnsiLocal(input: string): string {
  if (!input) return '';
  return input
    .replace(OSC_ESCAPE_RE, '')
    .replace(CSI_ESCAPE_RE, '')
    .replace(SINGLE_ESCAPE_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

export function parseUsageSummary(
  chunk: string,
): { summary: string; nearLimit: boolean } | null {
  if (!chunk) return null;
  const cleaned = stripAnsiLocal(chunk);
  const lines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  let matchedLine: string | null = null;
  let nearLimit = false;

  for (const line of lines) {
    if (!USAGE_INDICATOR_RE.test(line)) continue;
    matchedLine = line;

    if (NEAR_LIMIT_TEXT_RE.test(line)) {
      nearLimit = true;
    }

    const usedMatch = USAGE_PERCENT_RE.exec(line);
    if (usedMatch) {
      const pct = Number(usedMatch[1] ?? usedMatch[2] ?? usedMatch[3]);
      if (Number.isFinite(pct) && pct >= 80) {
        nearLimit = true;
      }
    }

    const remMatch = REMAINING_PERCENT_RE.exec(line);
    if (remMatch) {
      const pct = Number(remMatch[1] ?? remMatch[2] ?? remMatch[3]);
      if (Number.isFinite(pct) && pct <= 15) {
        nearLimit = true;
      }
    }
  }

  if (!matchedLine) return null;
  return {
    summary: matchedLine.slice(0, MAX_SUMMARY_CHARS),
    nearLimit,
  };
}

function extractRetryAfterSeconds(text: string): number {
  const hintMatch =
    /(?:retry[\s_-]*after|try\s+again\s+in|resets?\s+in|wait(?:\s+for)?|请等待|约)\s*[:=]?\s*([^\n.;,。；，]{1,40})/i.exec(
      text,
    );
  const target = hintMatch ? hintMatch[1] : text;

  let bestSeconds = 0;
  COMPOUND_DURATION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMPOUND_DURATION_RE.exec(target)) !== null) {
    const [full, hStr, mStr, sStr] = match;
    if (!full.trim() || (!hStr && !mStr && !sStr)) {
      if (match.index === COMPOUND_DURATION_RE.lastIndex) {
        COMPOUND_DURATION_RE.lastIndex += 1;
      }
      continue;
    }
    const total =
      (hStr ? Number(hStr) * 3600 : 0) +
      (mStr ? Number(mStr) * 60 : 0) +
      (sStr ? Number(sStr) : 0);
    if (total > bestSeconds) {
      bestSeconds = total;
    }
  }

  if (bestSeconds > 0) {
    return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Math.round(bestSeconds)));
  }

  return DEFAULT_RETRY_AFTER_SECONDS;
}

export function parseRateLimitEvent(
  chunk: string,
  now = new Date(),
): { reason: string; retryAfterSeconds: number; cooldownUntil: string } | null {
  if (!chunk) return null;
  const cleaned = stripAnsiLocal(chunk);
  const lines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const matchedLine = lines.find((line) => RATE_LIMIT_RE.test(line));
  if (!matchedLine) return null;

  const retryAfterSeconds = extractRetryAfterSeconds(cleaned);
  const cooldownUntil = new Date(
    now.getTime() + retryAfterSeconds * 1000,
  ).toISOString();

  return {
    reason: matchedLine.slice(0, 200),
    retryAfterSeconds,
    cooldownUntil,
  };
}

export function splitCommandString(
  rawCommand: string,
): { command: string; args: string[] } | null {
  const input = rawCommand.trim();
  if (!input) return null;

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let tokenStarted = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        const next = input[i + 1];
        if (next === '"' || next === '\\') {
          current += next;
          i += 1;
          continue;
        }
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      tokenStarted = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (tokenStarted) {
        tokens.push(current);
        current = '';
        tokenStarted = false;
      }
      continue;
    }

    current += ch;
    tokenStarted = true;
  }

  if (tokenStarted) {
    tokens.push(current);
  }

  if (tokens.length === 0) return null;
  return { command: tokens[0], args: tokens.slice(1) };
}

function isWindowsScript(filePath: string): boolean {
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(filePath);
}

export class QuotaMonitor extends EventEmitter {
  private readonly dbPath: string;
  private db: Database.Database | null;
  private readonly agentRegistry: AgentRegistry;
  private readonly envDetector: EnvDetector;
  private readonly nearLimitDailyCalls: number;

  private readonly cooldowns = new Map<string, AgentCooldownState>();
  private readonly usageSnapshots = new Map<string, AgentUsageSnapshot>();
  private readonly sessionBuffers = new Map<string, string>();
  private readonly trackedSessions = new Map<string, TrackedSession>();

  constructor(options: QuotaMonitorOptions) {
    super();
    this.dbPath = path.resolve(options.dbPath);
    this.agentRegistry = options.agentRegistry;
    this.envDetector = options.envDetector;
    this.nearLimitDailyCalls =
      options.nearLimitDailyCalls ?? DEFAULT_NEAR_LIMIT_DAILY_CALLS;

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_invocations (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        command TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_ms INTEGER,
        exit_code INTEGER,
        usage_summary TEXT,
        rate_limited INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_agent_invocations_agent_started
        ON agent_invocations (agent_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_invocations_session
        ON agent_invocations (session_id);

      CREATE TABLE IF NOT EXISTS operation_audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        category TEXT NOT NULL,
        action TEXT NOT NULL,
        agent_id TEXT,
        agent_name TEXT,
        severity TEXT NOT NULL,
        summary TEXT NOT NULL,
        details TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp
        ON operation_audit_logs (timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_category_timestamp
        ON operation_audit_logs (category, timestamp DESC);

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('safe_mode', 'true')`,
      )
      .run();
  }

  override on(
    event: 'updated',
    listener: (statuses: AgentQuotaStatus[]) => void,
  ): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override on(
    event: string | symbol,
    listener: (...args: any[]) => void,
  ): this {
    return super.on(event, listener);
  }

  override off(
    event: 'updated',
    listener: (statuses: AgentQuotaStatus[]) => void,
  ): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override off(
    event: string | symbol,
    listener: (...args: any[]) => void,
  ): this {
    return super.off(event, listener);
  }

  attachToPtyManager(ptyManager: PtyManager): () => void {
    ptyManager.setSafeMode(this.getSafeMode());

    const onSpawn = (session: PtySessionInfo): void => {
      if (!this.db) return;
      const agentId = session.agentId;
      if (!agentId) return;

      const agentName = this.resolveAgentName(agentId, session.title);
      const invocationId = randomUUID();
      const startedAt = session.startedAt || new Date().toISOString();
      const startedAtMs = Date.parse(startedAt) || Date.now();

      this.trackedSessions.set(session.sessionId, {
        agentId,
        agentName,
        invocationId,
        startedAtMs,
        tripped: false,
        rateLimitLogged: false,
      });

      this.db
        .prepare(
          `INSERT INTO agent_invocations
           (id, session_id, agent_id, agent_name, command, status, started_at, rate_limited)
           VALUES (?, ?, ?, ?, ?, 'running', ?, 0)`,
        )
        .run(
          invocationId,
          session.sessionId,
          agentId,
          agentName,
          [session.command, ...session.args].join(' ').slice(0, 500),
          startedAt,
        );

      this.logAudit({
        category: 'pty',
        action: 'session_spawn',
        severity: 'info',
        agentId,
        agentName,
        summary: `启动 ${agentName} PTY 会话：${session.title}`,
        details: `session=${session.sessionId} cwd=${session.cwd}`,
      });

      this.emitUpdated();
    };

    const onData = (payload: PtyDataEvent): void => {
      if (!this.db) return;
      const tracked = this.trackedSessions.get(payload.sessionId);
      if (!tracked) return;

      const combined = (this.sessionBuffers.get(payload.sessionId) ?? '') + payload.data;
      const rolling =
        combined.length > MAX_SESSION_BUFFER_CHARS
          ? combined.slice(-MAX_SESSION_BUFFER_CHARS)
          : combined;
      this.sessionBuffers.set(payload.sessionId, rolling);

      let changed = false;

      const usage = parseUsageSummary(payload.data) ?? parseUsageSummary(rolling);
      if (usage) {
        const prev = this.usageSnapshots.get(tracked.agentId);
        if (!prev || prev.summary !== usage.summary || prev.nearLimit !== usage.nearLimit) {
          const updatedAt = new Date().toISOString();
          this.usageSnapshots.set(tracked.agentId, {
            summary: usage.summary,
            source: 'passive',
            updatedAt,
            nearLimit: usage.nearLimit,
          });
          this.db
            .prepare(`UPDATE agent_invocations SET usage_summary = ? WHERE id = ?`)
            .run(usage.summary, tracked.invocationId);
          changed = true;
        }
      }

      const rateLimit = parseRateLimitEvent(payload.data) ?? parseRateLimitEvent(rolling);
      if (rateLimit && !tracked.rateLimitLogged) {
        tracked.rateLimitLogged = true;
        this.cooldowns.set(tracked.agentId, {
          until: rateLimit.cooldownUntil,
          reason: rateLimit.reason,
        });
        this.db
          .prepare(`UPDATE agent_invocations SET rate_limited = 1 WHERE id = ?`)
          .run(tracked.invocationId);
        this.logAudit({
          category: 'quota',
          action: 'rate_limit_detected',
          severity: 'warn',
          agentId: tracked.agentId,
          agentName: tracked.agentName,
          summary: `检测到 ${tracked.agentName} 触发限流/配额上限，已进入冷却`,
          details: `reason=${rateLimit.reason}; retryAfter=${rateLimit.retryAfterSeconds}s; until=${rateLimit.cooldownUntil}`,
        });
        changed = true;
      }

      if (changed) {
        this.emitUpdated();
      }
    };

    const onCircuitTripped = (event: CircuitBreakerEvent): void => {
      if (!this.db) return;
      const tracked = this.trackedSessions.get(event.sessionId);
      const agentId = event.agentId ?? tracked?.agentId;
      const agentName = agentId
        ? this.resolveAgentName(agentId, event.title)
        : undefined;

      if (tracked) {
        tracked.tripped = true;
        this.db
          .prepare(`UPDATE agent_invocations SET status = 'tripped' WHERE id = ?`)
          .run(tracked.invocationId);
      }

      this.logAudit({
        category: 'circuit-breaker',
        action: event.reason === 'timeout' ? 'timeout_tripped' : 'error_loop_tripped',
        severity: 'error',
        agentId,
        agentName,
        summary: `熔断暂停 ${agentName ?? event.title}：${event.detail}`,
        details: event.errorSignature
          ? `signature=${event.errorSignature} repeatCount=${event.repeatCount ?? 0}`
          : `session=${event.sessionId}`,
      });

      this.emitUpdated();
    };

    const onSafetyBlocked = (event: SafetyBlockedEvent): void => {
      if (!this.db) return;
      const agentName = event.agentId
        ? this.resolveAgentName(event.agentId, event.agentId)
        : undefined;
      this.logAudit({
        category: 'safety',
        action: 'dangerous_flags_stripped',
        severity: 'warn',
        agentId: event.agentId,
        agentName,
        summary: `安全模式已拦截危险自动确认参数：${event.strippedFlags.join(', ')}`,
        details: `session=${event.sessionId}`,
      });
    };

    const onExit = (payload: PtyExitEvent): void => {
      if (!this.db) return;
      const tracked = this.trackedSessions.get(payload.sessionId);
      this.sessionBuffers.delete(payload.sessionId);
      if (!tracked) return;

      const endedAtMs = Date.now();
      const endedAt = new Date(endedAtMs).toISOString();
      const durationMs = Math.max(0, endedAtMs - tracked.startedAtMs);
      const finalStatus = tracked.tripped
        ? 'tripped'
        : payload.exitCode === 0
          ? 'completed'
          : 'failed';

      this.db
        .prepare(
          `UPDATE agent_invocations
           SET ended_at = ?, duration_ms = ?, exit_code = ?, status = ?
           WHERE id = ?`,
        )
        .run(endedAt, durationMs, payload.exitCode, finalStatus, tracked.invocationId);

      this.logAudit({
        category: 'pty',
        action: 'session_exit',
        severity: finalStatus === 'completed' ? 'info' : 'warn',
        agentId: tracked.agentId,
        agentName: tracked.agentName,
        summary: `${tracked.agentName} 会话结束（${finalStatus}，exitCode=${payload.exitCode}）`,
        details: `session=${payload.sessionId} durationMs=${durationMs}`,
      });

      this.trackedSessions.delete(payload.sessionId);
      this.emitUpdated();
    };

    ptyManager.on('spawn', onSpawn);
    ptyManager.on('data', onData);
    ptyManager.on('circuit-tripped', onCircuitTripped);
    ptyManager.on('safety-blocked', onSafetyBlocked);
    ptyManager.on('exit', onExit);

    let detached = false;
    return () => {
      if (detached) return;
      detached = true;
      ptyManager.off('spawn', onSpawn);
      ptyManager.off('data', onData);
      ptyManager.off('circuit-tripped', onCircuitTripped);
      ptyManager.off('safety-blocked', onSafetyBlocked);
      ptyManager.off('exit', onExit);
      this.sessionBuffers.clear();
    };
  }

  getAllStatuses(): AgentQuotaStatus[] {
    const now = new Date();
    const nowMs = now.getTime();
    const startOfTodayIso = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    ).toISOString();
    const startOfWeekIso = new Date(
      nowMs - 7 * 24 * 60 * 60 * 1000,
    ).toISOString();

    const agents = this.listTrackedAgents();
    return agents.map((agent) =>
      this.buildAgentStatus(agent, nowMs, startOfTodayIso, startOfWeekIso),
    );
  }

  getAgentStatus(agentId: string): AgentQuotaStatus | null {
    const target = this.listTrackedAgents().find((a) => a.id === agentId);
    if (!target) return null;

    const now = new Date();
    const nowMs = now.getTime();
    const startOfTodayIso = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    ).toISOString();
    const startOfWeekIso = new Date(
      nowMs - 7 * 24 * 60 * 60 * 1000,
    ).toISOString();

    return this.buildAgentStatus(target, nowMs, startOfTodayIso, startOfWeekIso);
  }

  isAgentInCooldown(agentId: string): {
    inCooldown: boolean;
    status?: AgentQuotaStatus;
    alternatives: WorkerAgentConfig[];
  } {
    const status = this.getAgentStatus(agentId) ?? undefined;
    const inCooldown = status?.health === 'cooldown';

    const snapshot = this.agentRegistry.getSnapshot();
    const alternatives = snapshot.workerAgents.filter((worker) => {
      if (!worker.enabled || worker.id === agentId) return false;
      const workerStatus = this.getAgentStatus(worker.id);
      return workerStatus?.health !== 'cooldown';
    });

    return { inCooldown, status, alternatives };
  }

  clearCooldown(agentId: string): AgentQuotaStatus {
    const tracked = this.listTrackedAgents().find((a) => a.id === agentId);
    if (!tracked) {
      throw new Error(`未找到代理：${agentId}`);
    }

    this.cooldowns.delete(agentId);
    this.logAudit({
      category: 'quota',
      action: 'cooldown_cleared',
      severity: 'info',
      agentId: tracked.id,
      agentName: tracked.name,
      summary: `已手动解除 ${tracked.name} 的限流冷却状态`,
    });

    const updated = this.getAgentStatus(agentId)!;
    this.emitUpdated();
    return updated;
  }

  async probeQuotaCommand(agentId: string): Promise<AgentQuotaStatus> {
    const tracked = this.listTrackedAgents().find((a) => a.id === agentId);
    if (!tracked) {
      throw new Error(`未找到代理：${agentId}`);
    }
    const rawCommand = tracked.quotaCommand?.trim();
    if (!rawCommand) {
      throw new Error(`${tracked.name} 未配置只读用量查询命令（quotaCommand）`);
    }

    const parsed = splitCommandString(rawCommand);
    if (!parsed) {
      throw new Error(`无法解析用量查询命令：${rawCommand}`);
    }

    const resolved = await this.envDetector.resolveExecutable(parsed.command);
    if (!resolved) {
      throw new Error(`未找到可执行文件：${parsed.command}`);
    }

    const execFilePath = isWindowsScript(resolved.path)
      ? process.env.ComSpec || 'cmd.exe'
      : resolved.path;
    const execArgs = isWindowsScript(resolved.path)
      ? ['/d', '/c', resolved.path, ...parsed.args]
      : parsed.args;

    const result = await new Promise<{
      stdout: string;
      stderr: string;
      error: Error | null;
    }>((resolve) => {
      execFile(
        execFilePath,
        execArgs,
        {
          timeout: PROBE_TIMEOUT_MS,
          windowsHide: true,
          shell: false,
          encoding: 'utf8',
          maxBuffer: 512 * 1024,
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

    const combined = stripAnsiLocal(
      `${result.stdout}\n${result.stderr}`.trim(),
    );
    const conciseLines = combined
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(0, 4);
    const summaryText =
      conciseLines.join(' | ').slice(0, MAX_SUMMARY_CHARS) ||
      (result.error ? result.error.message.slice(0, MAX_SUMMARY_CHARS) : '无输出');

    const parsedUsage = parseUsageSummary(combined);
    const rateLimit = parseRateLimitEvent(combined);
    const updatedAt = new Date().toISOString();

    this.usageSnapshots.set(tracked.id, {
      summary: summaryText,
      source: 'manual-command',
      updatedAt,
      nearLimit: Boolean(parsedUsage?.nearLimit),
    });

    if (rateLimit) {
      this.cooldowns.set(tracked.id, {
        until: rateLimit.cooldownUntil,
        reason: rateLimit.reason,
      });
    }

    this.logAudit({
      category: 'quota',
      action: 'manual_quota_probe',
      severity: rateLimit || result.error ? 'warn' : 'info',
      agentId: tracked.id,
      agentName: tracked.name,
      summary: `手动查询 ${tracked.name} 配额：${summaryText}`,
      details: `command=${rawCommand}${rateLimit ? `; cooldownUntil=${rateLimit.cooldownUntil}` : ''}`,
    });

    const updated = this.getAgentStatus(agentId)!;
    this.emitUpdated();
    return updated;
  }

  getSafeMode(): boolean {
    if (!this.db) return true;
    const row = this.db
      .prepare(`SELECT value FROM app_settings WHERE key = 'safe_mode'`)
      .get() as { value: string } | undefined;
    if (!row) return true;
    return row.value !== 'false';
  }

  setSafeMode(enabled: boolean, ptyManager?: PtyManager): SafetySettings {
    const next = Boolean(enabled);
    if (this.db) {
      this.db
        .prepare(
          `INSERT INTO app_settings (key, value) VALUES ('safe_mode', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        )
        .run(next ? 'true' : 'false');
    }

    if (ptyManager) {
      ptyManager.setSafeMode(next);
    }

    this.logAudit({
      category: 'safety',
      action: next ? 'safe_mode_enabled' : 'safe_mode_disabled',
      severity: next ? 'info' : 'warn',
      summary: next
        ? '已开启全局安全模式（自动拦截跳过确认/危险参数）'
        : '已关闭全局安全模式（请谨慎使用自动确认参数）',
    });

    return ptyManager
      ? ptyManager.getSafetySettings()
      : {
          safeMode: next,
          idleTimeoutMinutes: 15,
          maxErrorLoopRetries: 5,
        };
  }

  logAudit(input: {
    category: AuditLogCategory;
    action: string;
    severity?: AuditLogSeverity;
    agentId?: string;
    agentName?: string;
    summary: string;
    details?: string;
  }): AuditLogEntry {
    const entry: AuditLogEntry = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      category: input.category,
      action: input.action,
      agentId: input.agentId ?? null,
      agentName: input.agentName ?? null,
      severity: input.severity ?? 'info',
      summary: input.summary,
      details: input.details ?? null,
    };

    if (this.db) {
      this.db
        .prepare(
          `INSERT INTO operation_audit_logs
           (id, timestamp, category, action, agent_id, agent_name, severity, summary, details)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          entry.id,
          entry.timestamp,
          entry.category,
          entry.action,
          entry.agentId,
          entry.agentName,
          entry.severity,
          entry.summary,
          entry.details,
        );
    }

    return entry;
  }

  listAuditLogs(options?: AuditLogQueryOptions): AuditLogEntry[] {
    if (!this.db) return [];

    const rawLimit = options?.limit ?? 100;
    const limit = Math.min(500, Math.max(1, Math.floor(rawLimit)));

    const whereClauses: string[] = [];
    const params: unknown[] = [];

    if (options?.category) {
      whereClauses.push('category = ?');
      params.push(options.category);
    }
    if (options?.agentId) {
      whereClauses.push('agent_id = ?');
      params.push(options.agentId);
    }

    const whereSql =
      whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT id, timestamp, category, action, agent_id, agent_name, severity, summary, details
         FROM operation_audit_logs
         ${whereSql}
         ORDER BY timestamp DESC
         LIMIT ?`,
      )
      .all(...params) as AuditLogRow[];

    return rows.map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      category: row.category,
      action: row.action,
      agentId: row.agent_id,
      agentName: row.agent_name,
      severity: row.severity,
      summary: row.summary,
      details: row.details,
    }));
  }

  close(): void {
    if (!this.db) return;
    this.db.close();
    this.db = null;
  }

  private emitUpdated(): void {
    if (this.listenerCount('updated') === 0) return;
    this.emit('updated', this.getAllStatuses());
  }

  private listTrackedAgents(): Array<{
    id: string;
    name: string;
    quotaCommand?: string;
    billingUrl?: string;
  }> {
    const snapshot = this.agentRegistry.getSnapshot();
    const map = new Map<
      string,
      { id: string; name: string; quotaCommand?: string; billingUrl?: string }
    >();

    for (const worker of snapshot.workerAgents) {
      map.set(worker.id, {
        id: worker.id,
        name: worker.name,
        quotaCommand: worker.quotaCommand,
        billingUrl: worker.billingUrl,
      });
    }

    for (const person of snapshot.personAgents) {
      if (person.providerType !== 'cli') continue;
      if (!map.has(person.id)) {
        map.set(person.id, {
          id: person.id,
          name: person.name,
        });
      }
    }

    return Array.from(map.values());
  }

  private resolveAgentName(agentId: string, fallback: string): string {
    const worker = this.agentRegistry.getWorkerAgent(agentId);
    if (worker) return worker.name;
    const person = this.agentRegistry.getPersonAgent(agentId);
    if (person) return person.name;
    return fallback || agentId;
  }

  private queryStats(agentId: string, sinceIso: string): StatsRow {
    if (!this.db) {
      return { calls: 0, duration_ms: 0, success: 0, failed: 0 };
    }
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS calls,
           COALESCE(SUM(duration_ms), 0) AS duration_ms,
           COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS success,
           COALESCE(SUM(CASE WHEN status IN ('failed', 'tripped') THEN 1 ELSE 0 END), 0) AS failed
         FROM agent_invocations
         WHERE agent_id = ? AND started_at >= ?`,
      )
      .get(agentId, sinceIso) as StatsRow | undefined;

    return row ?? { calls: 0, duration_ms: 0, success: 0, failed: 0 };
  }

  private buildAgentStatus(
    agent: {
      id: string;
      name: string;
      quotaCommand?: string;
      billingUrl?: string;
    },
    nowMs: number,
    startOfTodayIso: string,
    startOfWeekIso: string,
  ): AgentQuotaStatus {
    const cooldown = this.cooldowns.get(agent.id);
    let activeCooldown: AgentCooldownState | null = null;
    if (cooldown) {
      const untilMs = Date.parse(cooldown.until);
      if (Number.isFinite(untilMs) && nowMs < untilMs) {
        activeCooldown = cooldown;
      } else {
        this.cooldowns.delete(agent.id);
      }
    }

    const today = this.queryStats(agent.id, startOfTodayIso);
    const week = this.queryStats(agent.id, startOfWeekIso);
    const usage = this.usageSnapshots.get(agent.id) ?? null;

    let health: QuotaHealthStatus = 'normal';
    if (activeCooldown) {
      health = 'cooldown';
    } else if (usage?.nearLimit || today.calls >= this.nearLimitDailyCalls) {
      health = 'near-limit';
    }

    return {
      agentId: agent.id,
      agentName: agent.name,
      health,
      todayCalls: today.calls,
      todayDurationMs: today.duration_ms,
      todaySuccess: today.success,
      todayFailed: today.failed,
      weekCalls: week.calls,
      weekDurationMs: week.duration_ms,
      weekSuccess: week.success,
      weekFailed: week.failed,
      cooldownUntil: activeCooldown?.until ?? null,
      cooldownReason: activeCooldown?.reason ?? null,
      lastUsageSummary: usage?.summary ?? null,
      lastUsageSource: usage?.source ?? null,
      lastUsageUpdatedAt: usage?.updatedAt ?? null,
      quotaCommand: agent.quotaCommand,
      billingUrl: agent.billingUrl,
    };
  }
}
