import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Filter,
  Loader2,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import type {
  AgentQuotaStatus,
  AuditLogCategory,
  AuditLogEntry,
  AuditLogSeverity,
} from '../../shared/types';

export interface AuditLogModalProps {
  isOpen: boolean;
  quotaStatuses: AgentQuotaStatus[];
  probingAgentId: string | null;
  onProbeQuota: (agentId: string) => Promise<void>;
  onClearCooldown: (agentId: string) => Promise<void>;
  onOpenExternal: (url: string) => Promise<void>;
  onClose: () => void;
}

type CategoryFilter = 'all' | AuditLogCategory;

const CATEGORY_OPTIONS: Array<{ value: CategoryFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'pty', label: 'PTY' },
  { value: 'dispatch', label: '派单' },
  { value: 'quota', label: '额度' },
  { value: 'circuit-breaker', label: '熔断' },
  { value: 'git', label: 'Git' },
  { value: 'handoff', label: '接力' },
  { value: 'safety', label: '安全' },
];

const CATEGORY_LABELS: Record<AuditLogCategory, string> = {
  pty: 'PTY',
  dispatch: '派单',
  quota: '额度',
  'circuit-breaker': '熔断',
  git: 'Git',
  handoff: '接力',
  safety: '安全',
};

const CATEGORY_STYLES: Record<AuditLogCategory, string> = {
  pty: 'border-[#CBD5E1] bg-[#F3F5F8] text-[#334155]',
  dispatch: 'border-violet-200 bg-violet-50 text-[#6D28D9]',
  quota: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]',
  'circuit-breaker': 'border-[#F43F5E]/40 bg-rose-50 text-rose-600',
  git: 'border-emerald-200 bg-emerald-50 text-[#059669]',
  handoff: 'border-violet-200 bg-violet-50 text-[#7C3AED]',
  safety: 'border-amber-200 bg-amber-50 text-[#B45309]',
};

const SEVERITY_STYLES: Record<
  AuditLogSeverity,
  { badge: string; label: string }
> = {
  info: {
    badge: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]',
    label: 'INFO',
  },
  warn: {
    badge: 'border-amber-200 bg-amber-50 text-[#B45309]',
    label: 'WARN',
  },
  error: {
    badge: 'border-[#F43F5E]/45 bg-rose-50 text-rose-600',
    label: 'ERROR',
  },
};

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds < 10 ? totalSeconds.toFixed(1) : Math.round(totalSeconds)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (minutes < 60) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

function formatCountdown(
  cooldownUntil: string | null,
  nowMs: number,
): string | null {
  if (!cooldownUntil) return null;
  const target = Date.parse(cooldownUntil);
  if (Number.isNaN(target)) return null;
  const diffSec = Math.max(0, Math.ceil((target - nowMs) / 1000));
  if (diffSec <= 0) return null;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 60) {
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${String(hours).padStart(2, '0')}:${String(remMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDateTime(raw: string): string {
  try {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return raw;
  }
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function AuditLogModal({
  isOpen,
  quotaStatuses,
  probingAgentId,
  onProbeQuota,
  onClearCooldown,
  onOpenExternal,
  onClose,
}: AuditLogModalProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [clearingAgentId, setClearingAgentId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const reqSeqRef = useRef(0);

  const hasFutureCooldown = useMemo(() => {
    const current = Date.now();
    return quotaStatuses.some((status) => {
      if (!status.cooldownUntil) return false;
      const target = Date.parse(status.cooldownUntil);
      return !Number.isNaN(target) && target > current;
    });
  }, [quotaStatuses]);

  useEffect(() => {
    if (!isOpen || !hasFutureCooldown) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, hasFutureCooldown]);

  const loadLogs = useCallback(async () => {
    const api = window.orchestrator;
    if (!api) return;
    const reqId = ++reqSeqRef.current;
    setIsLoadingLogs(true);
    setLogError(null);
    try {
      const items = await api.audit.listLogs({
        limit: 150,
        category: categoryFilter === 'all' ? undefined : categoryFilter,
        agentId: agentFilter === 'all' ? undefined : agentFilter,
      });
      if (reqId !== reqSeqRef.current) return;
      setLogs(items);
    } catch (err) {
      if (reqId !== reqSeqRef.current) return;
      setLogError(`读取审计日志失败：${getErrorMessage(err)}`);
    } finally {
      if (reqId === reqSeqRef.current) {
        setIsLoadingLogs(false);
      }
    }
  }, [categoryFilter, agentFilter]);

  useEffect(() => {
    if (!isOpen) return;
    void loadLogs();
  }, [isOpen, loadLogs]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const agentOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const status of quotaStatuses) {
      map.set(status.agentId, status.agentName);
    }
    for (const entry of logs) {
      if (entry.agentId && !map.has(entry.agentId)) {
        map.set(entry.agentId, entry.agentName || entry.agentId);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [quotaStatuses, logs]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleClear = async (agentId: string) => {
    setClearingAgentId(agentId);
    try {
      await onClearCooldown(agentId);
    } finally {
      setClearingAgentId((prev) => (prev === agentId ? null : prev));
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-log-modal-title"
      onClick={onClose}
    >
      <div
        className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#E5E7EB] bg-[#F8FAFC] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]">
              <ScrollText className="h-4 w-4 text-[#2563EB]" />
            </div>
            <div className="min-w-0">
              <h2
                id="audit-log-modal-title"
                className="truncate text-sm font-semibold text-[#0F172A]"
              >
                本地审计日志与额度概览
              </h2>
              <p className="mt-0.5 text-[11px] text-[#64748B]">
                仅采集本地调用计数、被动状态与按需手动命令结果；零后台轮询，零 Token / 密钥落盘。
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭审计日志窗口"
            className="rounded-lg border border-transparent p-1.5 text-[#94A3B8] transition hover:border-[#E5E7EB] hover:bg-[#F3F5F8] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Top Quota Summary Strip */}
        <div className="shrink-0 border-b border-[#E5E7EB] bg-[#F8FAFC]/45 px-5 py-3.5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#334155]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#10B981]" />
              <span>Agent 额度与合规状态</span>
              <span className="rounded-full border border-[#E5E7EB] bg-[#F3F5F8] px-1.5 py-0 font-mono text-[10px] text-[#94A3B8]">
                {quotaStatuses.length}
              </span>
            </div>
            <span className="text-[10px] text-[#64748B]">
              点击「刷新」仅在按需时执行官方命令
            </span>
          </div>

          {quotaStatuses.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#E5E7EB] bg-[#F8FAFC] px-4 py-3 text-center text-xs text-[#64748B]">
              暂无可展示的 Agent 额度记录
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
              {quotaStatuses.map((status) => {
                const countdown =
                  status.health === 'cooldown'
                    ? formatCountdown(status.cooldownUntil, nowMs)
                    : null;
                const isProbing = probingAgentId === status.agentId;
                const isClearing = clearingAgentId === status.agentId;
                const weekTotal = status.weekSuccess + status.weekFailed;
                const todayTotal = status.todaySuccess + status.todayFailed;
                const successRate =
                  weekTotal > 0
                    ? Math.round((status.weekSuccess / weekTotal) * 100)
                    : todayTotal > 0
                      ? Math.round((status.todaySuccess / todayTotal) * 100)
                      : null;

                return (
                  <div
                    key={status.agentId}
                    className={`flex flex-col gap-2 rounded-lg border p-3 transition ${
                      status.health === 'cooldown'
                        ? 'border-[#F43F5E]/45 bg-[#F43F5E]/[0.06]'
                        : status.health === 'near-limit'
                          ? 'border-amber-200 bg-[#F59E0B]/[0.05]'
                          : 'border-[#E5E7EB] bg-[#F3F5F8]'
                    }`}
                  >
                    {/* Card Top Row */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              status.health === 'cooldown'
                                ? 'animate-pulse bg-[#F43F5E]'
                                : status.health === 'near-limit'
                                  ? 'bg-[#F59E0B]'
                                  : 'bg-[#10B981]'
                            }`}
                          />
                          <span className="truncate text-xs font-semibold text-[#0F172A]">
                            {status.agentName}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                          {status.health === 'cooldown' ? (
                            <span className="font-mono font-medium text-rose-600">
                              限流冷却
                              {countdown ? ` · ${countdown}` : ''}
                            </span>
                          ) : status.health === 'near-limit' ? (
                            <span className="font-medium text-[#B45309]">
                              接近上限
                            </span>
                          ) : (
                            <span className="font-medium text-[#059669]">
                              正常
                            </span>
                          )}
                          <span className="font-mono text-[#64748B]">
                            ({status.agentId})
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {status.health === 'cooldown' && (
                          <button
                            type="button"
                            disabled={isClearing}
                            onClick={() => void handleClear(status.agentId)}
                            title="手动解除限流冷却状态"
                            className="inline-flex items-center gap-1 rounded border border-[#F43F5E]/40 bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 transition hover:bg-[#F43F5E]/25 hover:text-[#0F172A] disabled:opacity-50"
                          >
                            {isClearing ? (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            ) : (
                              <Unlock className="h-2.5 w-2.5" />
                            )}
                            解除
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={!status.quotaCommand || isProbing}
                          onClick={() => void onProbeQuota(status.agentId)}
                          title={
                            status.quotaCommand
                              ? `按需手动执行官方命令: ${status.quotaCommand}`
                              : '未配置 quotaCommand（按需手动执行官方命令）'
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1.5 py-0.5 text-[10px] font-medium text-[#334155] transition hover:border-[#3B82F6]/50 hover:text-[#0F172A] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <RefreshCw
                            className={`h-2.5 w-2.5 ${isProbing ? 'animate-spin text-[#2563EB]' : ''}`}
                          />
                          刷新
                        </button>

                        {status.billingUrl && (
                          <button
                            type="button"
                            onClick={() => void onOpenExternal(status.billingUrl!)}
                            title={`打开官方用量页面: ${status.billingUrl}`}
                            className="inline-flex items-center gap-0.5 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-medium text-[#2563EB] transition hover:bg-[#EFF6FF] hover:text-[#0F172A]"
                          >
                            <ExternalLink className="h-2.5 w-2.5" />
                            额度页
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Metrics Row */}
                    <div className="grid grid-cols-3 gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2 py-1.5 font-mono text-[10px]">
                      <div className="min-w-0">
                        <div className="text-[9px] text-[#64748B]">调用</div>
                        <div className="truncate text-[#0F172A]">
                          今日 <span className="text-[#2563EB]">{status.todayCalls}</span> 次
                        </div>
                        <div className="truncate text-[9px] text-[#94A3B8]">
                          本周 {status.weekCalls} 次
                        </div>
                      </div>
                      <div
                        className="min-w-0 border-l border-[#E5E7EB] pl-2"
                        title={`今日耗时 ${formatDuration(status.todayDurationMs)} / 本周累计 ${formatDuration(status.weekDurationMs)}`}
                      >
                        <div className="text-[9px] text-[#64748B]">累计时长</div>
                        <div className="truncate text-[#0F172A]">
                          {formatDuration(status.weekDurationMs)}
                        </div>
                        <div className="truncate text-[9px] text-[#94A3B8]">
                          今日 {formatDuration(status.todayDurationMs)}
                        </div>
                      </div>
                      <div
                        className="min-w-0 border-l border-[#E5E7EB] pl-2"
                        title={`今日 成功 ${status.todaySuccess} / 失败 ${status.todayFailed}；本周 成功 ${status.weekSuccess} / 失败 ${status.weekFailed}`}
                      >
                        <div className="text-[9px] text-[#64748B]">成功/失败</div>
                        <div className="truncate text-[#0F172A]">
                          <span className="text-[#059669]">
                            {status.weekSuccess}
                          </span>
                          /
                          <span className="text-rose-600">
                            {status.weekFailed}
                          </span>
                        </div>
                        <div className="truncate text-[9px] text-[#94A3B8]">
                          {successRate !== null ? `成功率 ${successRate}%` : '暂无样本'}
                        </div>
                      </div>
                    </div>

                    {/* Latest Usage Summary */}
                    {status.lastUsageSummary && (
                      <div
                        className="flex items-center gap-1.5 rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2 py-1"
                        title={status.lastUsageSummary}
                      >
                        <span
                          className={`shrink-0 rounded border px-1 py-0 text-[9px] font-medium ${
                            status.lastUsageSource === 'manual-command'
                              ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]'
                              : 'border-[#CBD5E1] bg-[#F3F5F8] text-[#94A3B8]'
                          }`}
                        >
                          {status.lastUsageSource === 'manual-command'
                            ? '手动'
                            : '被动'}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[#334155]">
                          {status.lastUsageSummary}
                        </span>
                      </div>
                    )}

                    {status.health === 'cooldown' && status.cooldownReason && (
                      <div
                        className="truncate text-[10px] text-rose-600"
                        title={status.cooldownReason}
                      >
                        原因：{status.cooldownReason}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Filter Toolbar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#E5E7EB] bg-white px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Filter className="mr-0.5 h-3.5 w-3.5 text-[#64748B]" />
            {CATEGORY_OPTIONS.map((option) => {
              const active = categoryFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setCategoryFilter(option.value)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? 'border-[#3B82F6]/50 bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#E5E7EB] bg-[#F8FAFC] text-[#94A3B8] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              aria-label="按 Agent 筛选日志"
              className="rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1 text-[11px] text-[#0F172A] focus:border-[#3B82F6] focus:outline-none"
            >
              <option value="all">全部 Agent</option>
              {agentOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.id})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={isLoadingLogs}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#3B82F6]/50 hover:text-[#0F172A] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${isLoadingLogs ? 'animate-spin text-[#2563EB]' : ''}`}
              />
              刷新日志
            </button>
          </div>
        </div>

        {/* Audit Log Table */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-[#F8FAFC] px-5 py-3">
          {logError && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-[#F43F5E]/40 bg-rose-50 px-3 py-2 text-xs text-rose-600">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{logError}</span>
            </div>
          )}

          {isLoadingLogs && logs.length === 0 ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-[#94A3B8]">
              <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" />
              <span>正在加载本地审计日志...</span>
            </div>
          ) : logs.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-[#64748B]">
              <ScrollText className="h-7 w-7 opacity-40" />
              <p className="text-xs">当前筛选条件下暂无审计日志</p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
              <div className="grid grid-cols-[72px_138px_68px_124px_1fr_28px] items-center gap-2 border-b border-[#E5E7EB] bg-[#F3F5F8] px-3 py-2 text-[10px] font-semibold tracking-wide text-[#94A3B8]">
                <span>级别</span>
                <span>时间</span>
                <span>分类</span>
                <span>Agent</span>
                <span>摘要</span>
                <span />
              </div>

              <div className="divide-y divide-[#E5E7EB]/80">
                {logs.map((entry) => {
                  const hasDetails = Boolean(entry.details);
                  const isExpanded = Boolean(expandedIds[entry.id]);
                  const sevStyle = SEVERITY_STYLES[entry.severity];
                  const catStyle =
                    CATEGORY_STYLES[entry.category] ??
                    'border-[#CBD5E1] bg-[#F3F5F8] text-[#334155]';
                  const catLabel =
                    CATEGORY_LABELS[entry.category] ?? entry.category;

                  return (
                    <div key={entry.id} className="transition hover:bg-[#F8FAFC]">
                      <div
                        className={`grid grid-cols-[72px_138px_68px_124px_1fr_28px] items-center gap-2 px-3 py-2 text-[11px] ${
                          hasDetails ? 'cursor-pointer' : ''
                        }`}
                        onClick={() => {
                          if (hasDetails) toggleExpand(entry.id);
                        }}
                      >
                        <div>
                          <span
                            className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${sevStyle.badge}`}
                          >
                            {sevStyle.label}
                          </span>
                        </div>

                        <div className="flex items-center gap-1 font-mono text-[10px] text-[#94A3B8]">
                          <Clock className="h-2.5 w-2.5 shrink-0 text-[#64748B]" />
                          <span className="truncate">
                            {formatDateTime(entry.timestamp)}
                          </span>
                        </div>

                        <div>
                          <span
                            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${catStyle}`}
                          >
                            {catLabel}
                          </span>
                        </div>

                        <div
                          className="truncate text-[11px] text-[#334155]"
                          title={
                            entry.agentId
                              ? `${entry.agentName || entry.agentId} (${entry.agentId})`
                              : '系统'
                          }
                        >
                          {entry.agentName || entry.agentId || '系统'}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="truncate text-[#0F172A]"
                              title={entry.summary}
                            >
                              {entry.summary}
                            </span>
                            <span className="hidden shrink-0 rounded bg-[#F8FAFC] px-1 py-0 font-mono text-[9px] text-[#64748B] sm:inline">
                              {entry.action}
                            </span>
                          </div>
                        </div>

                        <div className="flex justify-end">
                          {hasDetails && (
                            <button
                              type="button"
                              aria-label={isExpanded ? '收起详情' : '展开详情'}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpand(entry.id);
                              }}
                              className="rounded p-0.5 text-[#94A3B8] hover:bg-[#1F2937] hover:text-[#0F172A]"
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {hasDetails && isExpanded && (
                        <div className="border-t border-[#E5E7EB] bg-[#F8FAFC] px-4 py-2.5">
                          <div className="mb-1 flex items-center justify-between text-[10px] text-[#64748B]">
                            <span>详细信息（已脱敏）</span>
                            <span className="font-mono">{entry.action}</span>
                          </div>
                          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[#E5E7EB] bg-white p-2.5 font-mono text-[10px] leading-relaxed text-[#334155]">
                            {entry.details}
                          </pre>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex shrink-0 items-center justify-between border-t border-[#E5E7EB] bg-[#F8FAFC] px-5 py-2.5 text-[11px] text-[#64748B]">
          <span>
            已加载 <span className="font-mono text-[#334155]">{logs.length}</span>{' '}
            条记录（最多 150 条）
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-3 py-1 text-xs font-medium text-[#0F172A] transition hover:border-[#CBD5E1] hover:bg-[#1F2937]"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

export default AuditLogModal;
