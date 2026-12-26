import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  FileDiff,
  FileText,
  GitBranch,
  GitMerge,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  DiffFileStatus,
  GitRepoStatus,
  WorktreeDiffResult,
  WorktreeInfo,
} from '../../shared/types';

export interface DiffReviewTabProps {
  repoPath: string;
  repoStatus: GitRepoStatus | null;
  worktrees: WorktreeInfo[];
  selectedWorktreePath: string | null;
  onSelectWorktree: (path: string) => void;
  onRefresh: () => Promise<void>;
  onHistoryChanged: () => Promise<void>;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

interface ParsedDiffSection {
  header: string;
  oldPath: string | null;
  newPath: string | null;
  text: string;
}

interface DiffLineItem {
  kind: 'file-header' | 'hunk' | 'add' | 'del' | 'context' | 'meta';
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

const STATUS_BADGE_MAP: Record<
  DiffFileStatus,
  { label: string; className: string; title: string }
> = {
  added: {
    label: 'A',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    title: '新增',
  },
  modified: {
    label: 'M',
    className: 'border-amber-200 bg-amber-50 text-amber-700',
    title: '修改',
  },
  deleted: {
    label: 'D',
    className: 'border-rose-200 bg-rose-50 text-rose-700',
    title: '删除',
  },
  renamed: {
    label: 'R',
    className: 'border-blue-200 bg-blue-50 text-blue-700',
    title: '重命名',
  },
  untracked: {
    label: '?',
    className: 'border-slate-200 bg-slate-100 text-slate-600',
    title: '未跟踪',
  },
};

function renderLightCodeLine(rawLine: string, kind: DiffLineItem['kind']) {
  const content = kind === 'add' || kind === 'del' || kind === 'context' ? rawLine.slice(1) : rawLine;
  if (kind === 'add') {
    return <span className="text-[#166534]">{content || ' '}</span>;
  }
  if (kind === 'del') {
    return <span className="text-[#991B1B]">{content || ' '}</span>;
  }
  // Light syntax tinting for unchanged context lines
  const trimmed = content.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
    return <span className="text-[#94A3B8]">{content || ' '}</span>;
  }
  const tokens = content.split(/(\b(?:export|import|from|class|extends|implements|interface|type|const|let|var|function|async|await|return|if|else|for|while|new|private|public|protected|readonly|try|catch|finally|true|false|null|undefined)\b|"[^"]*"|'[^']*'|`[^`]*`|\b\d+\b)/g);
  return (
    <span className="text-[#1E293B]">
      {tokens.map((tok, i) => {
        if (!tok) return null;
        if (/^(export|import|from|class|extends|implements|interface|type|const|let|var|function|async|await|return|if|else|for|while|new|private|public|protected|readonly|try|catch|finally|true|false|null|undefined)$/.test(tok)) {
          return <span key={i} className="text-[#2563EB]">{tok}</span>;
        }
        if (/^["'`]/.test(tok)) {
          return <span key={i} className="text-[#059669]">{tok}</span>;
        }
        if (/^\d+$/.test(tok)) {
          return <span key={i} className="text-[#B45309]">{tok}</span>;
        }
        return <span key={i}>{tok}</span>;
      })}
    </span>
  );
}

function toPosix(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+/g, '/');
}

function stripQuotes(token: string): string {
  if (token.startsWith('"') && token.endsWith('"') && token.length >= 2) {
    return token.slice(1, -1);
  }
  return token;
}

function formatShortWorktreePath(fullPath: string, repoPath: string): string {
  const normFull = toPosix(fullPath);
  const wtMarker = '/.worktrees/';
  const wtIdx = normFull.toLowerCase().indexOf(wtMarker);
  if (wtIdx !== -1) {
    return normFull.slice(wtIdx + 1);
  }
  const normRepo = toPosix(repoPath).replace(/\/$/, '');
  if (
    normRepo &&
    normFull.toLowerCase().startsWith(`${normRepo.toLowerCase()}/`)
  ) {
    return normFull.slice(normRepo.length + 1);
  }
  const parts = normFull.split('/').filter(Boolean);
  if (parts.length <= 2) return normFull;
  return `…/${parts.slice(-2).join('/')}`;
}

function parseDiffHeaderPaths(headerLine: string): {
  oldPath: string | null;
  newPath: string | null;
} {
  // Handle: diff --git a/foo b/bar (including quoted paths)
  const quotedMatch = /^diff --git ("a\/.+?"|a\/.+?) ("b\/.+?"|b\/.+)$/.exec(
    headerLine,
  );
  if (!quotedMatch) return { oldPath: null, newPath: null };
  const rawOld = stripQuotes(quotedMatch[1]);
  const rawNew = stripQuotes(quotedMatch[2]);
  return {
    oldPath: rawOld.startsWith('a/') ? rawOld.slice(2) : rawOld,
    newPath: rawNew.startsWith('b/') ? rawNew.slice(2) : rawNew,
  };
}

function splitDiffIntoSections(diffText: string): ParsedDiffSection[] {
  if (!diffText.trim()) return [];
  const lines = diffText.split(/\r?\n/);
  const sections: ParsedDiffSection[] = [];
  let currentLines: string[] = [];

  const flush = () => {
    if (currentLines.length === 0) return;
    const header = currentLines[0] ?? '';
    const { oldPath, newPath } = header.startsWith('diff --git ')
      ? parseDiffHeaderPaths(header)
      : { oldPath: null, newPath: null };
    sections.push({
      header,
      oldPath,
      newPath,
      text: currentLines.join('\n'),
    });
    currentLines = [];
  };

  for (const line of lines) {
    if (line.startsWith('diff --git ') && currentLines.length > 0) {
      flush();
    }
    currentLines.push(line);
  }
  flush();
  return sections;
}

function sectionMatchesFile(
  section: ParsedDiffSection,
  targetFilePath: string,
): boolean {
  const normTarget = toPosix(targetFilePath).replace(/^\.\//, '');
  const arrowParts = normTarget.split(' -> ');
  const candidates =
    arrowParts.length === 2 ? [arrowParts[1], arrowParts[0]] : [normTarget];

  for (const candidate of candidates) {
    if (section.newPath && toPosix(section.newPath) === candidate) return true;
    if (section.oldPath && toPosix(section.oldPath) === candidate) return true;
  }

  // Fallback for headers that might contain the path directly
  return candidates.some((c) => section.header.includes(c));
}

function parseDiffLines(text: string): DiffLineItem[] {
  const rawLines = text.split(/\r?\n/);
  const result: DiffLineItem[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;

  for (const line of rawLines) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
      result.push({ kind: 'file-header', text: line, oldLine: null, newLine: null });
      continue;
    }

    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldNo = Number.parseInt(m[1], 10);
        newNo = Number.parseInt(m[2], 10);
      }
      inHunk = true;
      result.push({ kind: 'hunk', text: line, oldLine: null, newLine: null });
      continue;
    }

    if (
      !inHunk &&
      (line.startsWith('index ') ||
        line.startsWith('--- ') ||
        line.startsWith('+++ ') ||
        line.startsWith('new file mode ') ||
        line.startsWith('deleted file mode ') ||
        line.startsWith('similarity index ') ||
        line.startsWith('rename from ') ||
        line.startsWith('rename to ') ||
        line.startsWith('old mode ') ||
        line.startsWith('new mode ') ||
        line.startsWith('Binary files '))
    ) {
      result.push({ kind: 'meta', text: line, oldLine: null, newLine: null });
      continue;
    }

    if (inHunk && line.startsWith('+')) {
      result.push({ kind: 'add', text: line, oldLine: null, newLine: newNo });
      newNo += 1;
      continue;
    }

    if (inHunk && line.startsWith('-')) {
      result.push({ kind: 'del', text: line, oldLine: oldNo, newLine: null });
      oldNo += 1;
      continue;
    }

    if (inHunk && line.startsWith('\\')) {
      result.push({ kind: 'meta', text: line, oldLine: null, newLine: null });
      continue;
    }

    if (inHunk) {
      result.push({ kind: 'context', text: line, oldLine: oldNo, newLine: newNo });
      oldNo += 1;
      newNo += 1;
      continue;
    }

    result.push({ kind: 'meta', text: line, oldLine: null, newLine: null });
  }

  return result;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function DiffReviewTab({
  repoPath,
  repoStatus,
  worktrees,
  selectedWorktreePath,
  onSelectWorktree,
  onRefresh,
  onHistoryChanged,
  onError,
  onSuccess,
}: DiffReviewTabProps) {
  const [diffResult, setDiffResult] = useState<WorktreeDiffResult | null>(null);
  const [isDiffLoading, setIsDiffLoading] = useState(false);
  const [isRefreshingList, setIsRefreshingList] = useState(false);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [isMerging, setIsMerging] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const selectedWorktree = useMemo(
    () => worktrees.find((w) => w.worktreePath === selectedWorktreePath) ?? null,
    [worktrees, selectedWorktreePath],
  );

  // Reset per-worktree ephemeral states on selection change
  useEffect(() => {
    setSelectedFilePath(null);
    setConfirmDiscard(false);
  }, [selectedWorktreePath]);

  // Fetch diff automatically whenever selectedWorktreePath changes or manual refresh runs
  useEffect(() => {
    const api = window.orchestrator;
    if (!api || !selectedWorktreePath) {
      setDiffResult(null);
      setIsDiffLoading(false);
      return;
    }

    let cancelled = false;
    setIsDiffLoading(true);

    api.worktree
      .getDiff(selectedWorktreePath)
      .then((result) => {
        if (cancelled) return;
        setDiffResult(result);
      })
      .catch((err) => {
        if (cancelled) return;
        setDiffResult(null);
        onError(`获取 Worktree Diff 失败：${getErrorMessage(err)}`);
      })
      .finally(() => {
        if (!cancelled) setIsDiffLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedWorktreePath, refreshTick, onError]);

  const handleManualRefresh = useCallback(async () => {
    setIsRefreshingList(true);
    try {
      await onRefresh();
      setRefreshTick((t) => t + 1);
    } finally {
      setIsRefreshingList(false);
    }
  }, [onRefresh]);

  const handleMerge = useCallback(async () => {
    const api = window.orchestrator;
    if (!api || !selectedWorktreePath || isMerging || isCleaning) return;

    setIsMerging(true);
    try {
      const result = await api.worktree.merge(selectedWorktreePath);
      if (result.conflict) {
        onError(
          `合并冲突（已保留 Worktree）：${result.message || '请手动解决冲突后重试。'}`,
        );
        return;
      }
      if (!result.merged) {
        onError(`合并未完成：${result.message || '未知原因'}`);
        return;
      }
      const commitPart = result.mergedCommit
        ? ` · 提交 ${result.mergedCommit.slice(0, 7)}`
        : '';
      const cpPart = result.checkpoint?.tagName
        ? ` · 自动快照 ${result.checkpoint.tagName}`
        : '';
      onSuccess(
        `已合并到 ${result.targetBranch}${commitPart}${cpPart}`,
      );
      setConfirmDiscard(false);
      await onRefresh();
      await onHistoryChanged();
    } catch (err) {
      onError(`合并 Worktree 失败：${getErrorMessage(err)}`);
    } finally {
      setIsMerging(false);
    }
  }, [
    selectedWorktreePath,
    isMerging,
    isCleaning,
    onError,
    onSuccess,
    onRefresh,
    onHistoryChanged,
  ]);

  const handleCleanup = useCallback(async () => {
    const api = window.orchestrator;
    if (!api || !selectedWorktreePath || isMerging || isCleaning) return;

    setIsCleaning(true);
    try {
      const result = await api.worktree.cleanup(selectedWorktreePath);
      const branchInfo = result.deletedBranch
        ? `（已删除分支 ${result.deletedBranch}）`
        : '';
      onSuccess(`已丢弃并清理 Worktree${branchInfo}`);
      setConfirmDiscard(false);
      await onRefresh();
    } catch (err) {
      onError(`清理 Worktree 失败：${getErrorMessage(err)}`);
    } finally {
      setIsCleaning(false);
    }
  }, [selectedWorktreePath, isMerging, isCleaning, onError, onSuccess, onRefresh]);

  const diffSections = useMemo(
    () => splitDiffIntoSections(diffResult?.diffText ?? ''),
    [diffResult?.diffText],
  );

  const visibleDiffText = useMemo(() => {
    if (!diffResult?.diffText) return '';
    if (!selectedFilePath) return diffResult.diffText;
    const matched = diffSections.filter((s) =>
      sectionMatchesFile(s, selectedFilePath),
    );
    return matched.map((s) => s.text).join('\n');
  }, [diffResult?.diffText, diffSections, selectedFilePath]);

  const parsedLines = useMemo(
    () => (visibleDiffText ? parseDiffLines(visibleDiffText) : []),
    [visibleDiffText],
  );

  if (worktrees.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E5E7EB] bg-[#F8FAFC]">
          <GitBranch className="h-5 w-5 text-[#64748B]" />
        </div>
        <h3 className="text-[13px] font-semibold text-[#0F172A]">
          暂无活跃的隔离 Worktree
        </h3>
        <p className="mt-1.5 max-w-xs text-[12px] leading-relaxed text-[#64748B]">
          派发 Worker 任务时，系统会自动在{' '}
          <code className="rounded bg-[#F3F5F8] px-1.5 py-0.5 font-mono text-[10px] text-[#2563EB]">
            .worktrees/
          </code>{' '}
          中创建独立工作树，避免直接污染主分支{' '}
          <span className="font-mono text-[#334155]">
            {repoStatus?.currentBranch ?? 'main'}
          </span>
          。
        </p>
        <button
          type="button"
          disabled={isRefreshingList}
          onClick={() => void handleManualRefresh()}
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#334155] transition hover:bg-[#F3F5F8] disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshingList ? 'animate-spin text-[#2563EB]' : ''}`}
          />
          刷新 Worktree 列表
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
      {/* Worktree Selector List */}
      <div className="shrink-0 border-b border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#64748B]">
            活跃 Worktrees ({worktrees.length})
          </span>
          <button
            type="button"
            disabled={isRefreshingList || isDiffLoading}
            onClick={() => void handleManualRefresh()}
            title="刷新 Worktree 列表与 Diff"
            className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#475569] transition hover:bg-[#F3F5F8] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${isRefreshingList || isDiffLoading ? 'animate-spin text-[#2563EB]' : ''}`}
            />
            刷新
          </button>
        </div>

        <div className="max-h-[120px] space-y-1.5 overflow-y-auto pr-0.5">
          {worktrees.map((wt) => {
            const isSelected = wt.worktreePath === selectedWorktreePath;
            const shortPath = formatShortWorktreePath(wt.worktreePath, repoPath);
            return (
              <button
                key={wt.id || wt.worktreePath}
                type="button"
                onClick={() => onSelectWorktree(wt.worktreePath)}
                className={`w-full rounded-xl border px-2.5 py-2 text-left transition ${
                  isSelected
                    ? 'border-[#BFDBFE] bg-[#EFF6FF]'
                    : 'border-[#E5E7EB] bg-white hover:bg-[#F3F5F8]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[11px] font-medium text-[#0F172A]">
                    <GitBranch className="h-3 w-3 shrink-0 text-[#10B981]" />
                    <span className="truncate">{wt.branchName}</span>
                  </span>
                  <span className="shrink-0 rounded-full border border-[#E5E7EB] bg-white px-1.5 py-0 font-mono text-[10px] text-[#64748B]">
                    {wt.changedFileCount} 文件
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-[#94A3B8]">
                  <span className="truncate font-mono" title={wt.worktreePath}>
                    {shortPath}
                  </span>
                  {wt.agentName && (
                    <span className="shrink-0 text-[#64748B]">
                      {wt.agentName}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Diff Accordion File Cards */}
      {!selectedWorktreePath ? (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-[#94A3B8]">
          请选择一个 Worktree 查看变更 Diff
        </div>
      ) : isDiffLoading && !diffResult ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-[#64748B]">
          <Loader2 className="h-5 w-5 animate-spin text-[#2563EB]" />
          正在计算工作树差异…
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Compact Branch Meta Row */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-white px-3.5 py-2 text-[10px] text-[#64748B]">
            <span className="inline-flex min-w-0 items-center gap-1 font-mono">
              <span className="truncate text-[#059669]">
                {diffResult?.branchName ?? selectedWorktree?.branchName ?? 'agent'}
              </span>
              <ArrowRight className="h-3 w-3 shrink-0 text-[#94A3B8]" />
              <span className="truncate text-[#2563EB]">
                {diffResult?.baseBranch ?? selectedWorktree?.baseBranch ?? 'main'}
              </span>
            </span>
            <span className="font-mono text-[#64748B]">
              {diffResult?.files.length ?? 0} 文件 · +{diffResult?.files.reduce((s, f) => s + f.additions, 0) ?? 0} / -{diffResult?.files.reduce((s, f) => s + f.deletions, 0) ?? 0}
            </span>
          </div>

          {diffResult?.truncated && (
            <div className="mx-3 mt-2 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10px] text-amber-700">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-500" />
              <span>差异内容过大，已自动截断展示。完整变更仍会在合并时一并处理。</span>
            </div>
          )}

          {/* Accordion File Cards matching Light Mode Design */}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            {isDiffLoading && (
              <div className="flex items-center gap-1.5 px-1 text-[10px] text-[#2563EB]">
                <Loader2 className="h-3 w-3 animate-spin" />
                正在更新 Diff…
              </div>
            )}

            {diffResult && diffResult.files.length > 0 ? (
              diffResult.files.map((file, fileIdx) => {
                const badge = STATUS_BADGE_MAP[file.status] ?? STATUS_BADGE_MAP.modified;
                const isExpanded =
                  selectedFilePath === file.path ||
                  (selectedFilePath === null && fileIdx === 0);
                const matched = diffSections.filter((s) =>
                  sectionMatchesFile(s, file.path),
                );
                const fileLines = parseDiffLines(
                  matched.map((s) => s.text).join('\n'),
                ).filter((l) => l.kind !== 'file-header' && l.kind !== 'meta' && l.kind !== 'hunk');

                return (
                  <div
                    key={`${file.status}:${file.path}`}
                    className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedFilePath((prev) =>
                          prev === file.path ? '__none__' : file.path,
                        )
                      }
                      className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-[#F8FAFC]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
                        <span
                          className="truncate font-mono text-[12px] font-medium text-[#0F172A]"
                          title={file.path}
                        >
                          {file.path}
                        </span>
                        <span
                          title={badge.title}
                          className={`hidden h-4 w-4 shrink-0 items-center justify-center rounded border font-mono text-[9px] font-semibold sm:inline-flex ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="flex items-center gap-1.5 font-mono text-[11px] font-semibold tabular-nums">
                          <span className="text-[#16A34A]">+{file.additions}</span>
                          <span className="text-[#DC2626]">-{file.deletions}</span>
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5 text-[#94A3B8]" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-[#94A3B8]" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="overflow-x-auto border-t border-[#E5E7EB] bg-white">
                        {fileLines.length > 0 ? (
                          <div className="min-w-max py-1.5 font-mono text-[11.5px] leading-[1.65]">
                            {fileLines.map((item, idx) => {
                              const rowBg =
                                item.kind === 'del'
                                  ? 'bg-[#FEE2E2]/80'
                                  : item.kind === 'add'
                                    ? 'bg-[#DCFCE7]/85'
                                    : '';
                              const lineNum = item.kind === 'del' ? item.oldLine : item.newLine ?? item.oldLine;
                              return (
                                <div key={idx} className={`flex whitespace-pre ${rowBg}`}>
                                  <span className="w-9 shrink-0 select-none pr-2 text-right text-[10px] text-[#94A3B8] tabular-nums">
                                    {lineNum ?? ''}
                                  </span>
                                  <span
                                    className={`w-4 shrink-0 select-none text-center text-[11px] font-semibold ${
                                      item.kind === 'del'
                                        ? 'text-[#DC2626]'
                                        : item.kind === 'add'
                                          ? 'text-[#16A34A]'
                                          : 'text-transparent'
                                    }`}
                                  >
                                    {item.kind === 'del' ? '-' : item.kind === 'add' ? '+' : ' '}
                                  </span>
                                  <span className="pr-3">
                                    {renderLightCodeLine(item.text, item.kind)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="px-3 py-4 text-center text-[11px] text-[#94A3B8]">
                            二进制文件、空文件或未包含文本差异
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="flex h-full min-h-[120px] flex-col items-center justify-center px-4 py-8 text-center">
                <FileDiff className="mb-2 h-5 w-5 text-[#94A3B8]" />
                <p className="text-[12px] text-[#64748B]">
                  当前 Worktree 暂无代码差异
                </p>
              </div>
            )}
          </div>

          {/* Bottom Action Bar */}
          <div className="shrink-0 border-t border-[#E5E7EB] bg-white px-3 py-2.5">
            {confirmDiscard ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2">
                <span className="text-[11px] font-medium text-rose-700">
                  确认丢弃该 Worktree 及未合并改动？
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isCleaning}
                    onClick={() => void handleCleanup()}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
                  >
                    {isCleaning ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Check className="h-3 w-3" />
                    )}
                    确认丢弃
                  </button>
                  <button
                    type="button"
                    disabled={isCleaning}
                    onClick={() => setConfirmDiscard(false)}
                    className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] text-[#475569] transition hover:bg-[#F3F5F8] disabled:opacity-50"
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isMerging || isCleaning}
                  onClick={() => void handleMerge()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#2563EB] px-3 py-2 text-[12px] font-medium text-white transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isMerging ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <GitMerge className="h-3.5 w-3.5" />
                  )}
                  {isMerging ? '正在合并…' : '合并到主分支'}
                </button>
                <button
                  type="button"
                  disabled={isMerging || isCleaning}
                  onClick={() => setConfirmDiscard(true)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-600 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  丢弃
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default DiffReviewTab;
