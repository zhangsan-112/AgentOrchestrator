import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  ChevronUp,
  FileCode2,
  FolderClock,
  GitCommitHorizontal,
  History,
  Loader2,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Undo2,
  X,
} from 'lucide-react';
import type { GitCommitItem, GitHistorySnapshot } from '../../shared/types';

export interface VersionHistoryTabProps {
  repoPath: string;
  history: GitHistorySnapshot | null;
  isLoading: boolean;
  onRefresh: () => Promise<void>;
  onWorktreesChanged: () => Promise<void>;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

function formatLocalTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function VersionHistoryTab({
  repoPath,
  history,
  isLoading,
  onRefresh,
  onWorktreesChanged,
  onError,
  onSuccess,
}: VersionHistoryTabProps) {
  const [filterMode, setFilterMode] = useState<'all' | 'checkpoints'>('all');
  const [checkpointLabel, setCheckpointLabel] = useState('');
  const [isCreatingCheckpoint, setIsCreatingCheckpoint] = useState(false);
  const [backupsExpanded, setBackupsExpanded] = useState(false);

  const [revertingHash, setRevertingHash] = useState<string | null>(null);
  const [hardResetTarget, setHardResetTarget] = useState<GitCommitItem | null>(
    null,
  );
  const [isHardResetting, setIsHardResetting] = useState(false);

  const [restoreTarget, setRestoreTarget] = useState<GitCommitItem | null>(null);
  const [commitFiles, setCommitFiles] = useState<string[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [manualFilePath, setManualFilePath] = useState('');
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [isRestoringFile, setIsRestoringFile] = useState(false);

  // Close modals on Escape
  useEffect(() => {
    if (!hardResetTarget && !restoreTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!isHardResetting) setHardResetTarget(null);
        if (!isRestoringFile) setRestoreTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hardResetTarget, restoreTarget, isHardResetting, isRestoringFile]);

  // Fetch commit files when restore modal opens
  useEffect(() => {
    const api = window.orchestrator;
    if (!api || !restoreTarget || !repoPath) {
      setCommitFiles([]);
      setIsLoadingFiles(false);
      return;
    }

    let cancelled = false;
    setIsLoadingFiles(true);
    setSelectedFile(null);
    setFileFilter('');
    setManualFilePath('');

    api.git
      .getCommitFiles(repoPath, restoreTarget.hash)
      .then((files) => {
        if (cancelled) return;
        setCommitFiles(files);
        if (files.length === 1) {
          setSelectedFile(files[0]);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setCommitFiles([]);
        onError(`获取提交文件列表失败：${getErrorMessage(err)}`);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingFiles(false);
      });

    return () => {
      cancelled = true;
    };
  }, [restoreTarget, repoPath, onError]);

  const commits = history?.commits ?? [];
  const checkpointCount = useMemo(
    () => commits.filter((c) => c.isCheckpoint).length,
    [commits],
  );
  const visibleCommits = useMemo(
    () =>
      filterMode === 'checkpoints'
        ? commits.filter((c) => c.isCheckpoint)
        : commits,
    [commits, filterMode],
  );
  const backupBranches = history?.backupBranches ?? [];

  const filteredCommitFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return commitFiles;
    return commitFiles.filter((f) => f.toLowerCase().includes(q));
  }, [commitFiles, fileFilter]);

  const handleCreateCheckpoint = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const api = window.orchestrator;
      const trimmed = checkpointLabel.trim();
      if (!api || !repoPath || !trimmed || isCreatingCheckpoint) return;

      setIsCreatingCheckpoint(true);
      try {
        const cp = await api.git.createCheckpoint(repoPath, trimmed);
        setCheckpointLabel('');
        const dirtyHint = cp.hadUncommittedChanges
          ? '（当前存在未提交改动，标签指向 HEAD）'
          : '';
        onSuccess(`已创建快照 ${cp.tagName}${dirtyHint}`);
        await onRefresh();
      } catch (err) {
        onError(`创建快照失败：${getErrorMessage(err)}`);
      } finally {
        setIsCreatingCheckpoint(false);
      }
    },
    [checkpointLabel, repoPath, isCreatingCheckpoint, onError, onSuccess, onRefresh],
  );

  const handleRevert = useCallback(
    async (commit: GitCommitItem) => {
      const api = window.orchestrator;
      if (!api || !repoPath || revertingHash || isHardResetting) return;

      setRevertingHash(commit.hash);
      try {
        const res = await api.git.rollbackToCommit(
          repoPath,
          commit.hash,
          'revert',
        );
        const newShort = res.newHeadCommit
          ? res.newHeadCommit.slice(0, 7)
          : '';
        onSuccess(
          `温和回退完成（目标 ${commit.shortHash}${newShort ? ` -> 新提交 ${newShort}` : ''}）`,
        );
        await onRefresh();
        await onWorktreesChanged();
      } catch (err) {
        onError(`温和回退失败：${getErrorMessage(err)}`);
      } finally {
        setRevertingHash(null);
      }
    },
    [
      repoPath,
      revertingHash,
      isHardResetting,
      onError,
      onSuccess,
      onRefresh,
      onWorktreesChanged,
    ],
  );

  const handleConfirmHardReset = useCallback(async () => {
    const api = window.orchestrator;
    if (!api || !repoPath || !hardResetTarget || isHardResetting) return;

    setIsHardResetting(true);
    try {
      const res = await api.git.rollbackToCommit(
        repoPath,
        hardResetTarget.hash,
        'hard',
      );
      const backupInfo = res.backupBranch
        ? ` · 已自动备份分支 ${res.backupBranch}`
        : '';
      onSuccess(`已彻底回滚至 ${hardResetTarget.shortHash}${backupInfo}`);
      setHardResetTarget(null);
      await onRefresh();
      await onWorktreesChanged();
    } catch (err) {
      onError(`彻底回滚失败：${getErrorMessage(err)}`);
    } finally {
      setIsHardResetting(false);
    }
  }, [
    repoPath,
    hardResetTarget,
    isHardResetting,
    onError,
    onSuccess,
    onRefresh,
    onWorktreesChanged,
  ]);

  const handleRestoreFile = useCallback(async () => {
    const api = window.orchestrator;
    const targetPath = (manualFilePath.trim() || selectedFile || '').trim();
    if (!api || !repoPath || !restoreTarget || !targetPath || isRestoringFile) {
      return;
    }

    setIsRestoringFile(true);
    try {
      const res = await api.git.restoreSingleFile(
        repoPath,
        restoreTarget.hash,
        targetPath,
      );
      onSuccess(
        `已从 ${restoreTarget.shortHash} 还原文件 ${res.filePath}`,
      );
      setRestoreTarget(null);
      await onRefresh();
    } catch (err) {
      onError(`还原文件失败：${getErrorMessage(err)}`);
    } finally {
      setIsRestoringFile(false);
    }
  }, [
    repoPath,
    restoreTarget,
    manualFilePath,
    selectedFile,
    isRestoringFile,
    onError,
    onSuccess,
    onRefresh,
  ]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Toolbar */}
      <div className="shrink-0 space-y-2 border-b border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2.5">
        {/* Filter Toggle */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-md border border-[#E5E7EB] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`rounded px-2 py-0.5 text-[10px] font-medium transition ${
                filterMode === 'all'
                  ? 'bg-[#EFF6FF] text-[#2563EB]'
                  : 'text-[#94A3B8] hover:text-[#0F172A]'
              }`}
            >
              全部提交 ({commits.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('checkpoints')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium transition ${
                filterMode === 'checkpoints'
                  ? 'bg-[#10B981]/25 text-[#059669]'
                  : 'text-[#94A3B8] hover:text-[#0F172A]'
              }`}
            >
              <Bookmark className="h-2.5 w-2.5" />
              仅快照点 ({checkpointCount})
            </button>
          </div>
          {isLoading && (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#3B82F6]" />
          )}
        </div>

        {/* Inline Create Checkpoint Form */}
        <form onSubmit={(e) => void handleCreateCheckpoint(e)} className="flex items-center gap-1.5">
          <input
            type="text"
            value={checkpointLabel}
            onChange={(e) => setCheckpointLabel(e.target.value)}
            placeholder="快照名称，如 pre-refactor"
            className="min-w-0 flex-1 rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1 font-mono text-[11px] text-[#0F172A] placeholder-[#64748B] focus:border-[#10B981]/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!checkpointLabel.trim() || isCreatingCheckpoint}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-[#059669] transition hover:bg-[#10B981]/25 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isCreatingCheckpoint ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Plus className="h-3 w-3" />
            )}
            创建快照
          </button>
        </form>

        {/* Collapsible Safety Backup Branches Bar */}
        {backupBranches.length > 0 && (
          <div className="overflow-hidden rounded-md border border-[#F59E0B]/30 bg-[#F59E0B]/[0.07]">
            <button
              type="button"
              onClick={() => setBackupsExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-1 text-left text-[10px] text-amber-700 transition hover:bg-amber-50"
            >
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3 w-3 shrink-0 text-[#F59E0B]" />
                已有 {backupBranches.length} 个安全备份分支（Hard Reset 前自动创建）
              </span>
              {backupsExpanded ? (
                <ChevronUp className="h-3 w-3 shrink-0 text-amber-700" />
              ) : (
                <ChevronDown className="h-3 w-3 shrink-0 text-amber-700" />
              )}
            </button>
            {backupsExpanded && (
              <div className="flex flex-wrap gap-1 border-t border-[#F59E0B]/20 px-2.5 py-1.5">
                {backupBranches.map((branch) => (
                  <span
                    key={branch}
                    className="rounded border border-[#F59E0B]/30 bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[10px] text-amber-700"
                  >
                    {branch}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Commit Timeline */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {isLoading && commits.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-[#94A3B8]">
            <Loader2 className="h-5 w-5 animate-spin text-[#3B82F6]" />
            正在读取提交历史…
          </div>
        ) : visibleCommits.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
            <History className="mb-2 h-6 w-6 text-[#475569]" />
            <p className="text-xs font-medium text-[#334155]">
              {filterMode === 'checkpoints'
                ? '暂无快照点记录'
                : '暂无可展示的提交记录'}
            </p>
            <p className="mt-1 text-[11px] text-[#64748B]">
              {filterMode === 'checkpoints'
                ? '在上方输入名称点击「创建快照」，或在合并/派发任务时会自动生成快照。'
                : '点击右上角刷新重新读取仓库历史。'}
            </p>
          </div>
        ) : (
          <div className="relative space-y-2.5 pl-5">
            {/* Vertical timeline spine */}
            <div className="absolute bottom-2 left-[7px] top-2 w-px bg-[#1F2937]" />

            {visibleCommits.map((commit) => {
              const isRevertingThis = revertingHash === commit.hash;
              return (
                <div key={commit.hash} className="relative">
                  {/* Timeline Node */}
                  <div
                    className={`absolute -left-5 top-2.5 flex h-[15px] w-[15px] items-center justify-center rounded-full border ${
                      commit.isCheckpoint
                        ? 'border-[#10B981] bg-emerald-50 text-[#059669] ring-2 ring-[#10B981]/20'
                        : commit.isHead
                          ? 'border-[#3B82F6] bg-[#EFF6FF] text-[#2563EB]'
                          : 'border-[#CBD5E1] bg-white text-[#64748B]'
                    }`}
                  >
                    {commit.isCheckpoint ? (
                      <ShieldCheck className="h-2.5 w-2.5" />
                    ) : (
                      <GitCommitHorizontal className="h-2.5 w-2.5" />
                    )}
                  </div>

                  {/* Commit Card */}
                  <div
                    className={`rounded-lg border px-2.5 py-2 transition ${
                      commit.isCheckpoint
                        ? 'border-emerald-200 bg-[#10B981]/[0.05]'
                        : commit.isHead
                          ? 'border-[#BFDBFE] bg-[#F3F5F8]'
                          : 'border-[#E5E7EB] bg-[#F3F5F8] hover:border-[#CBD5E1]'
                    }`}
                  >
                    {/* Header Badges */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1.5 py-0 font-mono text-[10px] font-medium text-[#2563EB]">
                        {commit.shortHash}
                      </span>
                      {commit.isHead && (
                        <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0 font-mono text-[9px] font-semibold text-[#1D4ED8]">
                          HEAD
                        </span>
                      )}
                      {commit.isCheckpoint && (
                        <span className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0 text-[9px] font-medium text-[#059669]">
                          <Bookmark className="h-2.5 w-2.5" />
                          快照点
                        </span>
                      )}
                      <span className="ml-auto font-mono text-[10px] text-[#64748B]">
                        {formatLocalTimestamp(commit.date)}
                      </span>
                    </div>

                    {/* Subject & Author */}
                    <div className="mt-1.5 break-words text-[11px] font-medium leading-snug text-[#0F172A]">
                      {commit.subject}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#94A3B8]">
                      {commit.author}
                    </div>

                    {/* Checkpoint Tag Pills */}
                    {commit.checkpoints.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {commit.checkpoints.map((tag) => (
                          <span
                            key={tag}
                            title={tag}
                            className="inline-flex max-w-full items-center gap-1 truncate rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[9px] text-amber-700"
                          >
                            <Tag className="h-2.5 w-2.5 shrink-0 text-[#F59E0B]" />
                            <span className="truncate">{tag}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Compact Action Row */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[#E5E7EB]/80 pt-1.5">
                      <button
                        type="button"
                        disabled={Boolean(revertingHash) || isHardResetting}
                        onClick={() => void handleRevert(commit)}
                        className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-medium text-[#2563EB] transition hover:bg-[#EFF6FF] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {isRevertingThis ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <Undo2 className="h-2.5 w-2.5" />
                        )}
                        温和回退 (Revert)
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(revertingHash) || isHardResetting}
                        onClick={() => setHardResetTarget(commit)}
                        className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-600 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        彻底回滚 (Hard Reset)
                      </button>

                      <button
                        type="button"
                        onClick={() => setRestoreTarget(commit)}
                        className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-0.5 text-[10px] text-[#334155] transition hover:border-[#475569] hover:text-[#0F172A]"
                      >
                        <FileCode2 className="h-2.5 w-2.5" />
                        还原单个文件
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Hard Reset Two-Step Confirmation Modal */}
      {hardResetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4 backdrop-blur-xs"
          onClick={() => {
            if (!isHardResetting) setHardResetTarget(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="确认彻底回滚"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-rose-200 bg-white p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-200 bg-rose-50">
                  <ShieldAlert className="h-5 w-5 text-rose-400" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    确认彻底回滚 (Hard Reset)
                  </h3>
                  <p className="text-[11px] text-[#94A3B8]">
                    将当前分支与工作区重置到目标提交
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isHardResetting}
                onClick={() => setHardResetTarget(null)}
                aria-label="关闭对话框"
                className="rounded p-1 text-[#64748B] transition hover:bg-[#1F2937] hover:text-[#0F172A] disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#2563EB]">
                  {hardResetTarget.shortHash}
                </span>
                <span className="font-mono text-[10px] text-[#64748B]">
                  {formatLocalTimestamp(hardResetTarget.date)}
                </span>
              </div>
              <p className="mt-1.5 break-words text-xs font-medium text-[#0F172A]">
                {hardResetTarget.subject}
              </p>
              <p className="mt-0.5 text-[10px] text-[#94A3B8]">
                作者: {hardResetTarget.author}
              </p>
            </div>

            <div className="mt-3 space-y-2 text-[11px] leading-relaxed">
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>
                  当前工作区中<strong>所有未提交的修改</strong>将被丢弃，分支指针将强制回退至{' '}
                  <code className="font-mono">{hardResetTarget.shortHash}</code>。
                </span>
              </div>

              <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[#047857]">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                <span>
                  安全保护：执行回滚前系统将<strong>自动创建备份分支</strong>{' '}
                  <code className="font-mono text-[10px] text-[#059669]">
                    backup/before-reset-&lt;timestamp&gt;
                  </code>
                  ，确保这次回滚本身也可以随时撤销恢复。
                </span>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isHardResetting}
                onClick={() => setHardResetTarget(null)}
                className="rounded-lg border border-[#CBD5E1] bg-[#F3F5F8] px-3.5 py-1.5 text-xs font-medium text-[#334155] transition hover:text-[#0F172A] disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={isHardResetting}
                onClick={() => void handleConfirmHardReset()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                {isHardResetting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                {isHardResetting ? '正在备份并回滚…' : '确认备份并回滚'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Single File Modal */}
      {restoreTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4 backdrop-blur-xs"
          onClick={() => {
            if (!isRestoringFile) setRestoreTarget(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="还原单个文件"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-xl border border-[#2D3B55] bg-white p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]">
                  <FolderClock className="h-4 w-4 text-[#2563EB]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    从提交 {restoreTarget.shortHash} 还原单个文件
                  </h3>
                  <p className="truncate text-[11px] text-[#94A3B8]">
                    {restoreTarget.subject}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isRestoringFile}
                onClick={() => setRestoreTarget(null)}
                aria-label="关闭对话框"
                className="rounded p-1 text-[#64748B] transition hover:bg-[#1F2937] hover:text-[#0F172A] disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Filter input */}
            {commitFiles.length > 5 && (
              <input
                type="text"
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder="筛选文件路径…"
                className="mt-3 rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] placeholder-[#64748B] focus:border-[#3B82F6]/60 focus:outline-none"
              />
            )}

            {/* Selectable File List */}
            <div className="mt-3 min-h-[120px] max-h-[240px] flex-1 overflow-y-auto rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-1.5">
              {isLoadingFiles ? (
                <div className="flex h-full min-h-[100px] items-center justify-center gap-2 text-xs text-[#94A3B8]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#3B82F6]" />
                  正在加载该提交涉及的文件…
                </div>
              ) : filteredCommitFiles.length === 0 ? (
                <div className="flex h-full min-h-[100px] items-center justify-center px-4 text-center text-[11px] text-[#64748B]">
                  {commitFiles.length === 0
                    ? '未列出文件，请在下方手动输入相对路径'
                    : '没有匹配的文件'}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {filteredCommitFiles.map((file) => {
                    const isPicked = selectedFile === file && !manualFilePath.trim();
                    return (
                      <button
                        key={file}
                        type="button"
                        onClick={() => {
                          setSelectedFile(file);
                          setManualFilePath('');
                        }}
                        className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left font-mono text-[11px] transition ${
                          isPicked
                            ? 'border border-[#3B82F6]/50 bg-[#EFF6FF] text-white'
                            : 'border border-transparent text-[#334155] hover:bg-[#F3F5F8]'
                        }`}
                      >
                        <FileCode2
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isPicked ? 'text-[#2563EB]' : 'text-[#64748B]'
                          }`}
                        />
                        <span className="truncate">{file}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Manual Relative Path Input Fallback */}
            <div className="mt-3">
              <label className="mb-1 block text-[10px] font-medium text-[#94A3B8]">
                或手动输入仓库内相对路径（优先使用输入框内容）
              </label>
              <input
                type="text"
                value={manualFilePath}
                onChange={(e) => setManualFilePath(e.target.value)}
                placeholder="例如 src/App.tsx"
                className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] placeholder-[#64748B] focus:border-[#3B82F6]/60 focus:outline-none"
              />
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isRestoringFile}
                onClick={() => setRestoreTarget(null)}
                className="rounded-lg border border-[#CBD5E1] bg-[#F3F5F8] px-3.5 py-1.5 text-xs font-medium text-[#334155] transition hover:text-[#0F172A] disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={
                  isRestoringFile ||
                  !(manualFilePath.trim() || selectedFile?.trim())
                }
                onClick={() => void handleRestoreFile()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isRestoringFile ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Undo2 className="h-3.5 w-3.5" />
                )}
                {isRestoringFile ? '正在还原…' : '确认还原文件'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default VersionHistoryTab;
