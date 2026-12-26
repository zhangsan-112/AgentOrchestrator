import { useCallback, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  Bookmark,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitMerge,
  Loader2,
  MessageSquareWarning,
  Network,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  TerminalSquare,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AgentQuotaStatus,
  AgentRegistrySnapshot,
  DetectedTool,
  PlannerSource,
  StartSwarmInput,
  SwarmReviewRound,
  SwarmRunSnapshot,
  SwarmRunStatus,
  SwarmSubtaskNode,
  SwarmSubtaskStatus,
  WorkerRunStatus,
} from '../../shared/types';
import { findDetectedTool } from './AgentStatusSidebar';
import { EmbeddedPtyTerminal } from './EmbeddedPtyTerminal';
import { MarkdownContent } from './MarkdownContent';

export interface SwarmBoardProps {
  registry: AgentRegistrySnapshot | null;
  detectedTools: Record<string, DetectedTool>;
  quotaStatuses: Record<string, AgentQuotaStatus>;
  swarmRun: SwarmRunSnapshot | null;
  workspacePath: string;
  onStartSwarm: (input: StartSwarmInput) => Promise<void>;
  onCancelSwarm: () => Promise<void>;
  onClearSwarm: () => Promise<void>;
  onInspectWorktree: (worktreePath: string) => void;
  onOpenInFullTerminal: (sessionId: string) => void;
}

const EXAMPLE_GOALS = [
  {
    title: '鉴权与日志模块并行重构',
    goal: '重构用户鉴权与日志模块：拆分为后端中间件校验、前端登录态提示与单元测试补充三个互不冲突的子任务，每个子任务在独立 Worktree 中实现并互审。',
  },
  {
    title: '导出工具与监控指标迭代',
    goal: '完善数据导出与性能监控功能：并行实现 CSV 导出工具函数、状态卡片指标展示以及边界错误处理逻辑，确保各子任务改动文件互不重叠。',
  },
];

function isActiveRunStatus(status: SwarmRunStatus | undefined): boolean {
  return status === 'planning' || status === 'running';
}

function mapSubtaskToTerminalStatus(
  status: SwarmSubtaskStatus,
): WorkerRunStatus {
  switch (status) {
    case 'queued':
    case 'staggering':
      return 'queued';
    case 'coding':
    case 'reviewing':
      return 'running';
    case 'needs-human':
      return 'awaiting-confirmation';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

function getPlannerSourceMeta(source: PlannerSource): {
  label: string;
  className: string;
} {
  switch (source) {
    case 'cli':
      return {
        label: '官方 CLI',
        className: 'border-emerald-200 bg-emerald-50 text-[#059669]',
      };
    case 'official-api':
      return {
        label: '官方 API',
        className: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]',
      };
    case 'role-heuristic':
      return {
        label: '角色路由回退',
        className: 'border-amber-200 bg-amber-50 text-[#B45309]',
      };
  }
}

function getRunStatusMeta(status: SwarmRunStatus): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  switch (status) {
    case 'planning':
      return {
        label: '规划中',
        badgeClass: 'border-violet-200 bg-violet-50 text-[#6D28D9]',
        dotClass: 'animate-pulse bg-[#8B5CF6]',
      };
    case 'running':
      return {
        label: '并行执行中',
        badgeClass: 'border-emerald-200 bg-emerald-50 text-[#059669]',
        dotClass: 'animate-pulse bg-[#10B981]',
      };
    case 'completed':
      return {
        label: '已完成',
        badgeClass: 'border-emerald-200 bg-emerald-50 text-[#047857]',
        dotClass: 'bg-[#10B981]',
      };
    case 'needs-human':
      return {
        label: '需人工接管',
        badgeClass: 'border-[#F59E0B]/55 bg-[#F59E0B]/18 text-[#B45309]',
        dotClass: 'animate-pulse bg-[#F59E0B]',
      };
    case 'failed':
      return {
        label: '失败',
        badgeClass: 'border-[#F43F5E]/45 bg-rose-50 text-rose-700',
        dotClass: 'bg-[#F43F5E]',
      };
    case 'cancelled':
      return {
        label: '已取消',
        badgeClass: 'border-[#CBD5E1] bg-[#F1F5F9]/70 text-[#94A3B8]',
        dotClass: 'bg-[#64748B]',
      };
    case 'idle':
    default:
      return {
        label: '待启动',
        badgeClass: 'border-[#CBD5E1] bg-[#F3F5F8] text-[#94A3B8]',
        dotClass: 'bg-[#64748B]',
      };
  }
}

function getSubtaskStatusMeta(subtask: SwarmSubtaskNode): {
  label: string;
  badgeClass: string;
  dotClass: string;
  cardBorderClass: string;
} {
  switch (subtask.status) {
    case 'queued':
      return {
        label: '排队中',
        badgeClass: 'border-[#CBD5E1] bg-[#F3F5F8] text-[#94A3B8]',
        dotClass: 'bg-[#64748B]',
        cardBorderClass: 'border-[#E5E7EB]',
      };
    case 'staggering':
      return {
        label: `错峰等待 ${subtask.staggerDelayMs ?? 0}ms`,
        badgeClass:
          'border-violet-200 bg-violet-50 font-mono text-[#6D28D9]',
        dotClass: 'animate-pulse bg-[#8B5CF6]',
        cardBorderClass: 'border-violet-200',
      };
    case 'coding':
      return {
        label: `编码中 · 第 ${subtask.codingRound} 轮`,
        badgeClass: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]',
        dotClass: 'animate-pulse bg-[#3B82F6]',
        cardBorderClass: 'border-[#BFDBFE]',
      };
    case 'reviewing':
      return {
        label: '审查中',
        badgeClass: 'border-violet-200 bg-[#8B5CF6]/18 text-[#6D28D9]',
        dotClass: 'animate-pulse bg-[#8B5CF6]',
        cardBorderClass: 'border-violet-200',
      };
    case 'completed':
      return {
        label: '已完成',
        badgeClass: 'border-emerald-200 bg-emerald-50 text-[#059669]',
        dotClass: 'bg-[#10B981]',
        cardBorderClass: 'border-emerald-200',
      };
    case 'needs-human':
      return {
        label: '需人工接管',
        badgeClass:
          'border-[#F59E0B]/60 bg-[#F59E0B]/20 text-[#B45309] animate-pulse',
        dotClass: 'animate-pulse bg-[#F59E0B]',
        cardBorderClass:
          'border-[#F59E0B]/65 shadow-[0_0_0_1px_rgba(245,158,11,0.18)]',
      };
    case 'failed':
      return {
        label: '失败',
        badgeClass: 'border-[#F43F5E]/45 bg-rose-50 text-rose-700',
        dotClass: 'bg-[#F43F5E]',
        cardBorderClass: 'border-[#F43F5E]/45',
      };
    case 'cancelled':
      return {
        label: '已取消',
        badgeClass: 'border-[#CBD5E1] bg-[#F1F5F9]/60 text-[#94A3B8]',
        dotClass: 'bg-[#64748B]',
        cardBorderClass: 'border-[#E5E7EB]',
      };
  }
}

function getQuotaDotMeta(quota: AgentQuotaStatus | undefined): {
  className: string;
  title: string;
} | null {
  if (!quota || quota.health === 'normal') return null;
  if (quota.health === 'cooldown') {
    return {
      className: 'bg-[#F43F5E]',
      title: `限流冷却中${quota.cooldownReason ? `：${quota.cooldownReason}` : ''}`,
    };
  }
  return {
    className: 'bg-[#F59E0B]',
    title: '额度接近上限',
  };
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function ReviewRoundItem({ round }: { round: SwarmReviewRound }) {
  const approved = round.verdict === 'approved';
  return (
    <div className="rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-2 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="font-mono text-[10px] text-[#64748B]">
            #{round.round}
          </span>
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0 text-[10px] font-medium ${
              approved
                ? 'border-emerald-200 bg-emerald-50 text-[#059669]'
                : 'border-[#F43F5E]/40 bg-rose-50 text-rose-700'
            }`}
          >
            {approved ? (
              <CheckCircle2 className="h-2.5 w-2.5" />
            ) : (
              <XCircle className="h-2.5 w-2.5" />
            )}
            {approved ? '通过' : '打回'}
          </span>
          <span className="truncate font-medium text-[#334155]">
            {round.reviewerName}
          </span>
        </div>
        <span className="shrink-0 font-mono text-[10px] text-[#64748B]">
          {formatShortTime(round.completedAt)}
        </span>
      </div>
      {round.feedback && (
        <p className="mt-1.5 whitespace-pre-wrap break-words leading-relaxed text-[#94A3B8]">
          {round.feedback}
        </p>
      )}
    </div>
  );
}

interface SubtaskCardProps {
  subtask: SwarmSubtaskNode;
  enableReviewLoop: boolean;
  quotaStatus?: AgentQuotaStatus;
  onInspectWorktree: (worktreePath: string) => void;
  onOpenInFullTerminal: (sessionId: string) => void;
}

function SubtaskCard({
  subtask,
  enableReviewLoop,
  quotaStatus,
  onInspectWorktree,
  onOpenInFullTerminal,
}: SubtaskCardProps) {
  const [terminalExpanded, setTerminalExpanded] = useState(false);
  const [reviewsExpanded, setReviewsExpanded] = useState(
    subtask.status === 'needs-human',
  );

  const statusMeta = getSubtaskStatusMeta(subtask);
  const quotaDot = getQuotaDotMeta(quotaStatus);
  const showReviewSection =
    enableReviewLoop ||
    Boolean(subtask.reviewerWorkerName) ||
    subtask.reviewHistory.length > 0;

  const rejectionBadgeClass =
    subtask.rejectionCount >= subtask.maxReviewRejections &&
    subtask.maxReviewRejections > 0
      ? 'border-[#F43F5E]/45 bg-rose-50 text-rose-700'
      : subtask.rejectionCount > 0
        ? 'border-amber-200 bg-amber-50 text-[#B45309]'
        : 'border-emerald-200 bg-emerald-50 text-[#059669]';

  const handleSendInput = useCallback(
    (_messageId: string, data: string) => {
      if (!subtask.activeSessionId) return;
      void window.orchestrator?.pty
        .write(subtask.activeSessionId, data)
        .catch(() => {});
    },
    [subtask.activeSessionId],
  );

  const previewLines = subtask.outputSummaryLines.slice(-3);

  return (
    <div
      className={`flex min-w-0 flex-col rounded-xl border bg-[#F3F5F8] p-3.5 transition ${statusMeta.cardBorderClass}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-[13px] font-semibold text-[#0F172A]">
            {subtask.title}
          </h4>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1 font-medium text-[#334155]">
              <Bot className="h-3 w-3 text-[#2563EB]" />
              <span>{subtask.workerName}</span>
              {quotaDot && (
                <span
                  className={`h-1.5 w-1.5 rounded-full ${quotaDot.className}`}
                  title={quotaDot.title}
                />
              )}
            </span>
            <span className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0 text-[10px] font-medium text-[#94A3B8]">
              {subtask.role}
            </span>
            {subtask.scopeHint && (
              <span
                className="max-w-[200px] truncate rounded border border-[#DBEAFE] bg-[#EFF6FF] px-1.5 py-0 font-mono text-[10px] text-[#2563EB]"
                title={subtask.scopeHint}
              >
                {subtask.scopeHint}
              </span>
            )}
          </div>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusMeta.badgeClass}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
          {statusMeta.label}
        </span>
      </div>

      {/* Worktree & Changed files row */}
      {(subtask.worktreeBranch ||
        subtask.changedFiles.length > 0 ||
        subtask.dependencies.length > 0) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
          {subtask.worktreeBranch && (
            <span
              className="inline-flex max-w-full items-center gap-1 rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[#059669]"
              title={subtask.worktreePath ?? subtask.worktreeBranch}
            >
              <GitBranch className="h-3 w-3 shrink-0 text-[#10B981]" />
              <span className="truncate">{subtask.worktreeBranch}</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-mono text-[#334155]">
            <FileDiff className="h-2.5 w-2.5 text-[#94A3B8]" />
            {subtask.changedFiles.length} 文件变更
          </span>
          {subtask.dependencies.length > 0 && (
            <span className="rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 font-mono text-[#6D28D9]">
              依赖 {subtask.dependencies.length}
            </span>
          )}
        </div>
      )}

      {/* Rationale / Instruction preview */}
      {(subtask.rationale || subtask.instruction) && (
        <p
          className="mt-2.5 line-clamp-2 text-[11px] leading-relaxed text-[#94A3B8]"
          title={subtask.instruction || subtask.rationale}
        >
          {subtask.rationale || subtask.instruction}
        </p>
      )}

      {/* Prominent needs-human breaker banner */}
      {subtask.status === 'needs-human' && (
        <div className="mt-2.5 rounded-lg border border-[#F59E0B]/55 bg-amber-50 px-3 py-2 text-[11px] text-[#FEF3C7]">
          <div className="flex items-center gap-1.5 font-semibold text-[#B45309]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 animate-pulse text-[#F59E0B]" />
            <span>超限自动熔断 · 需人工接管</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-amber-100/90">
            {subtask.needsHumanReason ||
              '审查打回次数已达上限，已自动暂停闭环，请人工检查分支 Diff 或接管终端。'}
          </p>
        </div>
      )}

      {/* Error banner */}
      {subtask.status === 'failed' && subtask.error && (
        <div className="mt-2.5 rounded-lg border border-[#F43F5E]/40 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
          <div className="flex items-center gap-1.5 font-medium text-rose-600">
            <XCircle className="h-3.5 w-3.5 shrink-0" />
            <span>执行异常</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed">
            {subtask.error}
          </p>
        </div>
      )}

      {/* Review Loop Section */}
      {showReviewSection && (
        <div className="mt-2.5 rounded-lg border border-[#E5E7EB] bg-white p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex min-w-0 items-center gap-1.5 text-[#334155]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#8B5CF6]" />
              <span className="text-[#64748B]">审查:</span>
              <span className="truncate font-medium">
                {subtask.reviewerWorkerName || '待分配'}
              </span>
            </div>

            <span
              className={`shrink-0 rounded-full border px-2 py-0 font-mono text-[10px] font-medium ${rejectionBadgeClass}`}
            >
              打回 {subtask.rejectionCount}/{subtask.maxReviewRejections} 轮
            </span>
          </div>

          {subtask.reviewHistory.length > 0 && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setReviewsExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[10px] font-medium text-[#94A3B8] transition hover:text-[#0F172A]"
              >
                {reviewsExpanded ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
                <span>审查记录 ({subtask.reviewHistory.length} 轮)</span>
              </button>

              {reviewsExpanded && (
                <div className="mt-1.5 space-y-1.5">
                  {subtask.reviewHistory.map((round) => (
                    <ReviewRoundItem
                      key={`${subtask.id}-r${round.round}-${round.completedAt}`}
                      round={round}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Output summary preview when terminal is collapsed */}
      {!terminalExpanded && previewLines.length > 0 && (
        <div className="mt-2.5 rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-[10px] leading-relaxed text-[#94A3B8]">
          {previewLines.map((line, i) => (
            <div key={`${subtask.id}-line-${i}`} className="truncate">
              {line}
            </div>
          ))}
        </div>
      )}

      {/* Action footer */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {subtask.activeSessionId && (
            <>
              <button
                type="button"
                onClick={() => setTerminalExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#3B82F6]/50 hover:text-[#0F172A]"
              >
                {terminalExpanded ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <TerminalSquare className="h-3 w-3 text-[#2563EB]" />
                )}
                {terminalExpanded ? '收起终端' : '展开终端'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (subtask.activeSessionId) {
                    onOpenInFullTerminal(subtask.activeSessionId);
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#3B82F6]/50 hover:text-[#0F172A]"
              >
                <ExternalLink className="h-3 w-3" />
                独立终端
              </button>
            </>
          )}
        </div>

        {subtask.worktreePath && (
          <button
            type="button"
            onClick={() => {
              if (subtask.worktreePath) {
                onInspectWorktree(subtask.worktreePath);
              }
            }}
            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-[#059669] transition hover:bg-emerald-50 hover:text-[#0F172A]"
          >
            <FileDiff className="h-3 w-3" />
            审核 Diff
          </button>
        )}
      </div>

      {/* Expandable Inline PTY Terminal */}
      {terminalExpanded && subtask.activeSessionId && (
        <EmbeddedPtyTerminal
          sessionId={subtask.activeSessionId}
          messageId={subtask.id}
          status={mapSubtaskToTerminalStatus(subtask.status)}
          awaitingConfirmation={subtask.status === 'needs-human'}
          confirmationHint={
            subtask.status === 'needs-human'
              ? subtask.needsHumanReason || '超限自动熔断 · 需人工接管'
              : undefined
          }
          onSendInput={handleSendInput}
          onOpenInFullTerminal={onOpenInFullTerminal}
        />
      )}
    </div>
  );
}

export function SwarmBoard({
  registry,
  detectedTools,
  quotaStatuses,
  swarmRun,
  workspacePath,
  onStartSwarm,
  onCancelSwarm,
  onClearSwarm,
  onInspectWorktree,
  onOpenInFullTerminal,
}: SwarmBoardProps) {
  const [goal, setGoal] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState<number>(3);
  const [enableReviewLoop, setEnableReviewLoop] = useState(true);
  const [maxReviewRejections, setMaxReviewRejections] = useState<number>(2);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isRunning = isActiveRunStatus(swarmRun?.status);

  const activePersonAgent = useMemo(() => {
    if (!registry) return null;
    return (
      registry.personAgents.find(
        (a) => a.id === registry.activePersonAgentId,
      ) ?? null
    );
  }, [registry]);

  const poolSummary = useMemo(() => {
    const workers = registry?.workerAgents ?? [];
    let readyCount = 0;
    let cooldownCount = 0;
    for (const worker of workers) {
      if (worker.enabled && findDetectedTool(worker, detectedTools)?.available) {
        readyCount += 1;
      }
      if (quotaStatuses[worker.id]?.health === 'cooldown') {
        cooldownCount += 1;
      }
    }
    return { readyCount, totalCount: workers.length, cooldownCount };
  }, [registry, detectedTools, quotaStatuses]);

  const subtasksWithWorktrees = useMemo(() => {
    if (!swarmRun) return [];
    return swarmRun.subtasks.filter((s) => Boolean(s.worktreePath));
  }, [swarmRun]);

  const handleLaunch = useCallback(async () => {
    const trimmed = goal.trim();
    if (!trimmed || isRunning || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onStartSwarm({
        goal: trimmed,
        projectPath: workspacePath || undefined,
        maxConcurrency,
        enableReviewLoop,
        maxReviewRejections,
      });
    } catch {
      // Error banner is handled by App.tsx
    } finally {
      setIsSubmitting(false);
    }
  }, [
    goal,
    isRunning,
    isSubmitting,
    onStartSwarm,
    workspacePath,
    maxConcurrency,
    enableReviewLoop,
    maxReviewRejections,
  ]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleLaunch();
    }
  };

  const runStatusMeta = swarmRun ? getRunStatusMeta(swarmRun.status) : null;
  const plannerMeta = swarmRun
    ? getPlannerSourceMeta(swarmRun.plannerSource)
    : null;

  const jitterLabel = swarmRun
    ? `${(swarmRun.jitterRangeMs[0] / 1000).toFixed(swarmRun.jitterRangeMs[0] % 1000 === 0 ? 0 : 1)}~${(swarmRun.jitterRangeMs[1] / 1000).toFixed(swarmRun.jitterRangeMs[1] % 1000 === 0 ? 0 : 1)}s Jitter`
    : '2~5s Jitter';

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Top Launch & Guardrail Controls Bar */}
      <div className="shrink-0 border-b border-[#E5E7EB] bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-violet-200 bg-violet-50">
              <Network className="h-3.5 w-3.5 text-[#7C3AED]" />
            </div>
            <h2 className="text-xs font-semibold tracking-tight text-[#0F172A]">
              轻量蜂群协同看板
            </h2>
            <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0 text-[10px] font-medium text-[#6D28D9]">
              防限流保护已启用
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            {activePersonAgent && (
              <span className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-[#F3F5F8] px-2 py-0.5 text-[#94A3B8]">
                <Bot className="h-3 w-3 text-[#10B981]" />
                总控:
                <span className="font-medium text-[#0F172A]">
                  {activePersonAgent.name}
                </span>
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-[#F3F5F8] px-2 py-0.5 font-mono text-[#94A3B8]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  poolSummary.readyCount > 0 ? 'bg-[#10B981]' : 'bg-[#64748B]'
                }`}
              />
              就绪 {poolSummary.readyCount}/{poolSummary.totalCount}
            </span>
            {poolSummary.cooldownCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded border border-[#F43F5E]/40 bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                <AlertTriangle className="h-2.5 w-2.5" />
                {poolSummary.cooldownCount} 个冷却中
              </span>
            )}
          </div>
        </div>

        <textarea
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          disabled={isRunning}
          placeholder="描述复杂总任务目标，由 MainAgent 自动拆解为 2~3 个互不冲突的子任务并行执行..."
          className="w-full resize-none rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-xs leading-relaxed text-[#0F172A] placeholder-[#64748B] transition focus:border-[#8B5CF6]/70 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        />

        {/* Guardrails & Action Buttons */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Hard concurrency selector */}
            <label className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-2 py-1 text-[11px] text-[#334155]">
              <span className="text-[#94A3B8]">并发上限</span>
              <select
                value={maxConcurrency}
                disabled={isRunning}
                onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A] focus:border-[#8B5CF6] focus:outline-none disabled:opacity-60"
              >
                <option value={1}>1</option>
                <option value={2}>2</option>
                <option value={3}>3</option>
              </select>
              <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0 font-mono text-[9px] font-medium text-[#059669]">
                硬上限 3
              </span>
            </label>

            {/* Read-only Jitter badge */}
            <span className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-[11px] text-[#6D28D9]">
              <Clock className="h-3 w-3 text-[#7C3AED]" />
              <span>错峰延迟</span>
              <span className="font-mono text-[#6D28D9]">2~5s Jitter</span>
            </span>

            {/* Review loop checkbox */}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-2.5 py-1 text-[11px] text-[#334155] transition hover:border-[#CBD5E1]">
              <input
                type="checkbox"
                checked={enableReviewLoop}
                disabled={isRunning}
                onChange={(e) => setEnableReviewLoop(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[#CBD5E1] bg-[#F8FAFC] accent-[#8B5CF6]"
              />
              <span>编码→审查闭环</span>
            </label>

            {/* Max rejections selector */}
            <label
              className={`inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-2 py-1 text-[11px] text-[#334155] ${
                !enableReviewLoop ? 'opacity-50' : ''
              }`}
            >
              <span className="text-[#94A3B8]">最大打回</span>
              <select
                value={maxReviewRejections}
                disabled={isRunning || !enableReviewLoop}
                onChange={(e) =>
                  setMaxReviewRejections(Number(e.target.value))
                }
                className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A] focus:border-[#8B5CF6] focus:outline-none disabled:opacity-60"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} 轮
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {swarmRun && !isRunning && (
              <button
                type="button"
                onClick={() => void onClearSwarm()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-3 py-1.5 text-[11px] font-medium text-[#334155] transition hover:border-[#475569] hover:text-[#0F172A]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空看板
              </button>
            )}

            {isRunning && (
              <button
                type="button"
                onClick={() => void onCancelSwarm()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#F43F5E]/50 bg-[#F43F5E]/20 px-3 py-1.5 text-[11px] font-medium text-rose-100 transition hover:bg-[#F43F5E]/30"
              >
                <Square className="h-3.5 w-3.5" />
                停止蜂群
              </button>
            )}

            <button
              type="button"
              disabled={!goal.trim() || isRunning || isSubmitting}
              onClick={() => void handleLaunch()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#8B5CF6]/60 bg-violet-50 px-3.5 py-1.5 text-[11px] font-semibold text-[#6D28D9] transition hover:bg-[#8B5CF6]/35 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSubmitting || isRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              启动蜂群协同
            </button>
          </div>
        </div>
      </div>

      {/* Topology Board (Center Scrollable Area) */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {!swarmRun ? (
          /* Empty State: Flow Diagram + 2 Example Goals */
          <div className="mx-auto flex max-w-4xl flex-col items-center justify-center py-8">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-violet-200 bg-violet-50">
              <Network className="h-5 w-5 text-[#7C3AED]" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-[#0F172A]">
              轻量蜂群协同调度（防限流拓扑）
            </h3>
            <p className="mt-1.5 max-w-xl text-center text-xs leading-relaxed text-[#94A3B8]">
              通过硬并发上限与随机错峰 Jitter，安全协调 2~3 个隔离 Worktree
              的 Worker 并行编码并交叉审查，超限自动熔断交由人工接管。
            </p>

            {/* 4-Step Visual Flow Diagram */}
            <div className="mt-6 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative rounded-xl border border-violet-200 bg-white p-3">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#6D28D9]">
                    01
                  </span>
                  <Sparkles className="h-4 w-4 text-[#7C3AED]" />
                </div>
                <p className="mt-2 text-xs font-semibold text-[#0F172A]">
                  MainAgent 总控拆单
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                  自动将目标拆分为 2~3 个文件范围互不冲突的子任务并创建安全存档点。
                </p>
              </div>

              <div className="relative rounded-xl border border-[#BFDBFE] bg-white p-3">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#2563EB]">
                    02
                  </span>
                  <GitBranch className="h-4 w-4 text-[#2563EB]" />
                </div>
                <p className="mt-2 text-xs font-semibold text-[#0F172A]">
                  隔离 Worktree + 错峰
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                  2~3 个并行 Worker 在独立分支工作，启动前施加{' '}
                  <span className="font-mono text-[#334155]">2~5s Jitter</span>{' '}
                  错峰防限流。
                </p>
              </div>

              <div className="relative rounded-xl border border-amber-200 bg-white p-3">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-[#F59E0B]/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#B45309]">
                    03
                  </span>
                  <MessageSquareWarning className="h-4 w-4 text-[#FBBF24]" />
                </div>
                <p className="mt-2 text-xs font-semibold text-[#0F172A]">
                  编码→审查闭环 / 熔断
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                  交叉审查打回自动返工；打回达到上限立即触发熔断并标记人工接管。
                </p>
              </div>

              <div className="relative rounded-xl border border-emerald-200 bg-white p-3">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#059669]">
                    04
                  </span>
                  <GitMerge className="h-4 w-4 text-[#059669]" />
                </div>
                <p className="mt-2 text-xs font-semibold text-[#0F172A]">
                  汇总 Diff 审核
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                  所有分支集中呈现，一键在右侧 Git 面板审核差异并安全合并。
                </p>
              </div>
            </div>

            {/* 2 Clickable Example Goal Buttons */}
            <div className="mt-6 w-full">
              <div className="mb-2 text-[11px] font-medium text-[#64748B]">
                快速填入示例任务：
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {EXAMPLE_GOALS.map((example) => (
                  <button
                    key={example.title}
                    type="button"
                    onClick={() => setGoal(example.goal)}
                    className="group rounded-xl border border-[#E5E7EB] bg-[#F3F5F8] p-3 text-left transition hover:border-[#8B5CF6]/55 hover:bg-[#1A2233]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0F172A] group-hover:text-[#6D28D9]">
                        {example.title}
                      </span>
                      <span className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0 text-[10px] text-[#94A3B8] group-hover:border-violet-200 group-hover:text-[#6D28D9]">
                        填入
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#94A3B8]">
                      {example.goal}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* Active / Completed Run Topology */
          <div className="mx-auto flex max-w-[1440px] flex-col items-stretch">
            {/* Coordinator Root Card */}
            <div className="mx-auto w-full max-w-3xl rounded-xl border border-violet-200 bg-white p-4 shadow-[0_4px_24px_rgba(11,14,20,0.45)]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-violet-200 bg-violet-50">
                    <Bot className="h-4 w-4 text-[#7C3AED]" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-[#0F172A]">
                        {swarmRun.coordinatorName}
                      </h3>
                      {plannerMeta && (
                        <span
                          className={`rounded-full border px-2 py-0 text-[10px] font-medium ${plannerMeta.className}`}
                        >
                          {plannerMeta.label}
                        </span>
                      )}
                      {runStatusMeta && (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0 text-[10px] font-medium ${runStatusMeta.badgeClass}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${runStatusMeta.dotClass}`}
                          />
                          {runStatusMeta.label}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#334155]">
                      {swarmRun.goal}
                    </p>
                  </div>
                </div>

                {/* Live Concurrency Meter & Guardrail Pills */}
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <div className="flex items-center gap-2 rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1">
                    <span className="font-mono text-[11px] font-medium text-[#0F172A]">
                      并发 {swarmRun.activeConcurrency}/{swarmRun.maxConcurrency}
                    </span>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: swarmRun.maxConcurrency }).map(
                        (_, idx) => (
                          <span
                            key={idx}
                            className={`h-2 w-2.5 rounded-sm transition ${
                              idx < swarmRun.activeConcurrency
                                ? 'bg-[#10B981]'
                                : 'bg-[#1F2937]'
                            }`}
                          />
                        ),
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5 font-mono text-[10px] text-[#94A3B8]">
                    <span className="rounded border border-[#E5E7EB] bg-[#F3F5F8] px-1.5 py-0.5">
                      {jitterLabel}
                    </span>
                    {swarmRun.checkpointTag && (
                      <span
                        className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[#059669]"
                        title={`Git 安全存档点：${swarmRun.checkpointTag}`}
                      >
                        <Bookmark className="h-2.5 w-2.5" />
                        {swarmRun.checkpointTag}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {swarmRun.planSummary && (
                <div className="mt-3 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-xs leading-relaxed text-[#94A3B8]">
                  {swarmRun.planSummary}
                </div>
              )}

              {swarmRun.fallbackReason && (
                <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-[#B45309]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                  <span>{swarmRun.fallbackReason}</span>
                </div>
              )}
            </div>

            {/* Clean Vertical Connector Line */}
            <div className="flex flex-col items-center">
              <div className="h-5 w-px bg-[#334155]" />
              <ArrowDown className="h-3.5 w-3.5 -mt-1 text-[#64748B]" />
            </div>

            {/* Subtask Topology Grid */}
            {swarmRun.subtasks.length === 0 ? (
              <div className="mx-auto flex w-full max-w-2xl items-center justify-center gap-2.5 rounded-xl border border-dashed border-[#CBD5E1] bg-white px-4 py-8 text-xs text-[#94A3B8]">
                {swarmRun.status === 'planning' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-[#8B5CF6]" />
                    <span>正在由总控规划拆解 2~3 个无冲突子任务并分配隔离 Worktree...</span>
                  </>
                ) : (
                  <span>暂无子任务节点</span>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2 2xl:grid-cols-3">
                {swarmRun.subtasks.map((subtask) => (
                  <SubtaskCard
                    key={subtask.id}
                    subtask={subtask}
                    enableReviewLoop={swarmRun.enableReviewLoop}
                    quotaStatus={quotaStatuses[subtask.workerId]}
                    onInspectWorktree={onInspectWorktree}
                    onOpenInFullTerminal={onOpenInFullTerminal}
                  />
                ))}
              </div>
            )}

            {/* Bottom Aggregated Diff Review & Summary Card */}
            {(subtasksWithWorktrees.length > 0 || swarmRun.summaryMarkdown) && (
              <div className="mt-4 rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2.5">
                  <div className="flex items-center gap-2">
                    <GitMerge className="h-4 w-4 text-[#10B981]" />
                    <h4 className="text-xs font-semibold text-[#0F172A]">
                      汇总 Diff 审核与执行总结
                    </h4>
                  </div>
                  <span className="font-mono text-[10px] text-[#64748B]">
                    {subtasksWithWorktrees.length} 个隔离分支
                  </span>
                </div>

                {subtasksWithWorktrees.length > 0 && (
                  <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {subtasksWithWorktrees.map((subtask) => {
                      const stMeta = getSubtaskStatusMeta(subtask);
                      return (
                        <div
                          key={`agg-${subtask.id}`}
                          className="flex items-center justify-between gap-2.5 rounded-lg border border-[#E5E7EB] bg-[#F3F5F8] px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${stMeta.dotClass}`}
                              />
                              <span className="truncate text-[11px] font-medium text-[#0F172A]">
                                {subtask.title}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span
                                className="inline-flex max-w-[180px] items-center gap-1 truncate font-mono text-[#059669]"
                                title={subtask.worktreeBranch}
                              >
                                <GitBranch className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">
                                  {subtask.worktreeBranch || 'worktree'}
                                </span>
                              </span>
                              <span className="font-mono text-[#94A3B8]">
                                {subtask.changedFiles.length} 文件
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              if (subtask.worktreePath) {
                                onInspectWorktree(subtask.worktreePath);
                              }
                            }}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-[#059669] transition hover:bg-[#10B981]/25 hover:text-[#0F172A]"
                          >
                            <FileDiff className="h-3 w-3" />
                            审核 Diff
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {swarmRun.summaryMarkdown && (
                  <div className="mt-3 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3.5 py-3">
                    <MarkdownContent content={swarmRun.summaryMarkdown} />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default SwarmBoard;
