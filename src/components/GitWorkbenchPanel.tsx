import { useEffect, useState } from 'react';
import {
  ExternalLink,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Link2,
  Loader2,
  Lock,
  PanelRightClose,
  RefreshCw,
} from 'lucide-react';
import type {
  GitHistorySnapshot,
  GitHubCliStatus,
  GitHubRepoItem,
  GitRemoteInfo,
  GitRepoStatus,
  WorktreeInfo,
} from '../../shared/types';
import { DiffReviewTab } from './DiffReviewTab';
import { VersionHistoryTab } from './VersionHistoryTab';
import type { WebBridgeProvider } from './WebBridgePanel';

export interface GitWorkbenchPanelProps {
  repoPath: string;
  repoStatus: GitRepoStatus | null;
  worktrees: WorktreeInfo[];
  selectedWorktreePath: string | null;
  gitHistory: GitHistorySnapshot | null;
  isGitLoading: boolean;
  activeTab: 'diff' | 'history' | 'bridge';
  onTabChange: (tab: 'diff' | 'history' | 'bridge') => void;
  onSelectWorktree: (path: string) => void;
  onSelectRepoDirectory: () => void;
  onRefreshGit: () => Promise<void>;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
  onCollapse?: () => void;
  webBridgeProvider: WebBridgeProvider;
  onWebBridgeProviderChange: (provider: WebBridgeProvider) => void;
  clipboardWatchEnabled: boolean;
  onToggleClipboardWatch: (enabled: boolean) => void;
  isBridgeBusy: boolean;
  onCopyBridgeContext: (goalHint?: string) => Promise<boolean>;
  onPasteBridgeClipboard: (sourceLabel: string, goalHint?: string) => Promise<boolean>;
  onSubmitBridgeText: (replyText: string, sourceLabel: string, goalHint?: string) => Promise<void>;
  onOpenExternal: (url: string) => void;
  gitRemote?: GitRemoteInfo | null;
  onCloneGitHubRepo?: (githubUrl: string) => Promise<boolean>;
  onBindGitHubRemote?: (githubUrl: string) => Promise<boolean>;
}

export function GitWorkbenchPanel({
  repoPath,
  repoStatus,
  worktrees,
  selectedWorktreePath,
  gitHistory,
  isGitLoading,
  activeTab,
  onTabChange,
  onSelectWorktree,
  onSelectRepoDirectory,
  onRefreshGit,
  onError,
  onSuccess,
  onCollapse,
  webBridgeProvider,
  onWebBridgeProviderChange,
  clipboardWatchEnabled,
  onToggleClipboardWatch,
  isBridgeBusy,
  onCopyBridgeContext,
  onPasteBridgeClipboard,
  onSubmitBridgeText,
  onOpenExternal,
  gitRemote,
  onCloneGitHubRepo,
  onBindGitHubRemote,
}: GitWorkbenchPanelProps) {
  const [githubUrlDraft, setGithubUrlDraft] = useState('');
  const [isGitHubBusy, setIsGitHubBusy] = useState(false);
  const [showBindEditor, setShowBindEditor] = useState(false);
  const [ghStatus, setGhStatus] = useState<GitHubCliStatus | null>(null);
  const [ghRepos, setGhRepos] = useState<GitHubRepoItem[]>([]);
  const [isLoadingGhRepos, setIsLoadingGhRepos] = useState(false);

  const isReadyRepo = Boolean(repoStatus?.isGitRepo && repoStatus.hasCommits);

  const loadGitHubCliRepos = async () => {
    const gitApi = window.orchestrator?.git;
    if (!gitApi) return;
    setIsLoadingGhRepos(true);
    try {
      const status = await gitApi.getGitHubCliStatus();
      setGhStatus(status);
      if (status.loggedIn) {
        const list = await gitApi.listGitHubRepos(20);
        setGhRepos(list);
      } else {
        setGhRepos([]);
      }
    } catch {
      // Keep UI calm; user can still paste URL manually.
    } finally {
      setIsLoadingGhRepos(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'bridge' || isReadyRepo) return;
    void loadGitHubCliRepos();
  }, [activeTab, isReadyRepo]);
  const tabs: Array<{ id: 'diff' | 'history'; label: string }> = [
    { id: 'diff', label: 'Diff 审核' },
    { id: 'history', label: '版本历史' },
  ];

  const widthClass = 'w-[316px] xl:w-[352px] max-w-[34vw]';

  const handleClone = async () => {
    if (!onCloneGitHubRepo) return;
    const url = githubUrlDraft.trim();
    if (!url) {
      onError('请输入 GitHub 仓库地址（如 https://github.com/owner/repo 或 owner/repo）');
      return;
    }
    setIsGitHubBusy(true);
    try {
      const ok = await onCloneGitHubRepo(url);
      if (ok) {
        setGithubUrlDraft('');
        setShowBindEditor(false);
      }
    } finally {
      setIsGitHubBusy(false);
    }
  };

  const handleBind = async () => {
    if (!onBindGitHubRemote) return;
    const url = githubUrlDraft.trim();
    if (!url) {
      onError('请输入 GitHub 仓库地址（如 https://github.com/owner/repo 或 owner/repo）');
      return;
    }
    setIsGitHubBusy(true);
    try {
      const ok = await onBindGitHubRemote(url);
      if (ok) {
        setGithubUrlDraft('');
        setShowBindEditor(false);
      }
    } finally {
      setIsGitHubBusy(false);
    }
  };

  const renderGitHubStrip = () => {
    if (!isReadyRepo) return null;
    const label = gitRemote?.browserUrl
      ? gitRemote.browserUrl.replace(/^https:\/\/github\.com\//i, '')
      : gitRemote?.originUrl || null;

    return (
      <div className="shrink-0 border-b border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          {label ? (
            <button
              type="button"
              onClick={() => {
                if (gitRemote?.browserUrl) {
                  onOpenExternal(gitRemote.browserUrl);
                }
              }}
              title={gitRemote?.originUrl ?? ''}
              className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[10px] font-medium text-[#2563EB] hover:underline"
            >
              <GitBranch className="h-3 w-3 shrink-0 text-[#10B981]" />
              <span className="truncate">{label}</span>
              {gitRemote?.browserUrl && (
                <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
              )}
            </button>
          ) : (
            <span className="text-[10px] text-[#64748B]">未关联 GitHub 远程</span>
          )}
          <button
            type="button"
            onClick={() => setShowBindEditor((v) => !v)}
            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-[#475569] transition hover:bg-white hover:text-[#2563EB]"
          >
            {showBindEditor ? '收起' : label ? '更换' : '关联 GitHub'}
          </button>
        </div>
        {showBindEditor && (
          <div className="mt-1.5 flex items-center gap-1.5">
            <input
              value={githubUrlDraft}
              onChange={(e) => setGithubUrlDraft(e.target.value)}
              placeholder="owner/repo 或 https://github.com/..."
              className="min-w-0 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 font-mono text-[10px] text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#60A5FA] focus:outline-none"
            />
            <button
              type="button"
              disabled={isGitHubBusy || !githubUrlDraft.trim()}
              onClick={() => void handleBind()}
              className="shrink-0 rounded-lg bg-[#2563EB] px-2.5 py-1 text-[10px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-45"
            >
              {isGitHubBusy ? '绑定中…' : '绑定'}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className={`flex h-full min-h-0 shrink-0 flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-[width] duration-150 ${widthClass}`}
    >
      {/* Minimalist Underline Tabs Header (44px) */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-4">
        <div className="flex h-full items-center gap-5">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`relative flex h-full shrink-0 items-center whitespace-nowrap text-[13px] transition ${
                  active
                    ? 'font-semibold text-[#0F172A]'
                    : 'font-medium text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[#2563EB]" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {activeTab !== 'bridge' && (
            <button
              type="button"
              disabled={isGitLoading}
              onClick={() => void onRefreshGit()}
              title="刷新 Git 状态、Worktree 与提交历史"
              aria-label="刷新 Git 工作台"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#64748B] transition hover:bg-[#F3F5F8] hover:text-[#0F172A] disabled:opacity-40"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isGitLoading ? 'animate-spin text-[#2563EB]' : ''}`}
              />
            </button>
          )}
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="收起右侧面板"
              aria-label="收起右侧面板"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#64748B] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
            >
              <PanelRightClose className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Tab Body */}
      {isGitLoading && !repoStatus ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-[#64748B]">
          <Loader2 className="h-5 w-5 animate-spin text-[#2563EB]" />
          正在检测 Git 仓库状态…
        </div>
      ) : !isReadyRepo ? (
        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-5 py-8 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E5E7EB] bg-[#F8FAFC]">
            <FolderGit2 className="h-6 w-6 text-[#64748B]" />
          </div>
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            {repoStatus?.isGitRepo
              ? '当前 Git 仓库暂无提交'
              : '直连 GitHub 或选择本地仓库'}
          </h3>
          <p className="mt-1.5 max-w-xs text-[12px] leading-relaxed text-[#64748B]">
            {repoStatus?.isGitRepo
              ? 'Git Worktree 隔离、快照与版本回退至少需要 1 个初始提交（commit）。也可直接克隆或关联 GitHub 仓库。'
              : '粘贴 GitHub 仓库地址一键克隆并打开，或选择本地已有 Git 仓库目录。'}
          </p>

          {repoPath && (
            <div
              className="mt-3 max-w-full truncate rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1 font-mono text-[10px] text-[#64748B]"
              title={repoPath}
            >
              {repoPath}
            </div>
          )}

          {/* Direct GitHub Clone / Bind Card */}
          <div className="mt-4 w-full space-y-2 rounded-2xl border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-left">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0F172A]">
                <Link2 className="h-3.5 w-3.5 text-[#2563EB]" />
                GitHub CLI 直连
              </div>
              <div className="flex items-center gap-1">
                {ghStatus?.loggedIn ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[9px] font-medium text-[#059669]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                    gh · {ghStatus.account || '已登录'}
                  </span>
                ) : ghStatus?.installed ? (
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[9px] font-medium text-amber-700">
                    gh 未登录
                  </span>
                ) : null}
                <button
                  type="button"
                  disabled={isLoadingGhRepos}
                  onClick={() => void loadGitHubCliRepos()}
                  title="刷新我的 GitHub 仓库列表"
                  className="rounded p-0.5 text-[#64748B] hover:bg-white hover:text-[#2563EB] disabled:opacity-40"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${isLoadingGhRepos ? 'animate-spin text-[#2563EB]' : ''}`}
                  />
                </button>
              </div>
            </div>

            {ghRepos.length > 0 && (
              <div className="max-h-[168px] space-y-1 overflow-y-auto pr-0.5">
                {ghRepos.map((repo) => (
                  <div
                    key={repo.nameWithOwner}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-white px-2.5 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="truncate font-mono text-[10.5px] font-medium text-[#0F172A]">
                          {repo.nameWithOwner}
                        </span>
                        {repo.isPrivate && (
                          <Lock className="h-2.5 w-2.5 shrink-0 text-[#94A3B8]" />
                        )}
                      </div>
                      {repo.description && (
                        <div className="truncate text-[9.5px] text-[#64748B]">
                          {repo.description}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={isGitHubBusy || !onCloneGitHubRepo}
                      onClick={() => {
                        setIsGitHubBusy(true);
                        void onCloneGitHubRepo?.(repo.nameWithOwner).finally(() =>
                          setIsGitHubBusy(false),
                        );
                      }}
                      className="shrink-0 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-medium text-[#2563EB] transition hover:bg-[#DBEAFE] disabled:opacity-45"
                    >
                      克隆
                    </button>
                  </div>
                ))}
              </div>
            )}

            <input
              value={githubUrlDraft}
              onChange={(e) => setGithubUrlDraft(e.target.value)}
              placeholder="或粘贴 owner/repo / https://github.com/..."
              className="w-full rounded-xl border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#60A5FA] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/15"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isGitHubBusy || !githubUrlDraft.trim() || !onCloneGitHubRepo}
                onClick={() => void handleClone()}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-[#2563EB] px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-[#1D4ED8] disabled:opacity-45"
              >
                {isGitHubBusy ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <GitBranch className="h-3 w-3" />
                )}
                克隆并打开
              </button>
              <button
                type="button"
                disabled={isGitHubBusy || !githubUrlDraft.trim() || !onBindGitHubRemote}
                onClick={() => void handleBind()}
                className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#334155] transition hover:border-[#BFDBFE] hover:text-[#2563EB] disabled:opacity-45"
              >
                关联当前目录
              </button>
            </div>
            <p className="text-[10px] leading-snug text-[#94A3B8]">
              直接调用本机官方 <code className="font-mono">gh</code> CLI（自动兼容公/私有仓库），零令牌文件读取。
            </p>
          </div>

          <button
            type="button"
            onClick={onSelectRepoDirectory}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-4 py-2 text-[12px] font-medium text-[#334155] transition hover:bg-[#F3F5F8]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            选择本地 Git 仓库目录
          </button>
        </div>
      ) : activeTab === 'diff' ? (
        <>
          {renderGitHubStrip()}
          <DiffReviewTab
            repoPath={repoStatus?.repoRoot ?? repoPath}
            repoStatus={repoStatus}
            worktrees={worktrees}
            selectedWorktreePath={selectedWorktreePath}
            onSelectWorktree={onSelectWorktree}
            onRefresh={onRefreshGit}
            onHistoryChanged={onRefreshGit}
            onError={onError}
            onSuccess={onSuccess}
          />
        </>
      ) : (
        <>
          {renderGitHubStrip()}
          <VersionHistoryTab
            repoPath={repoStatus?.repoRoot ?? repoPath}
            history={gitHistory}
            isLoading={isGitLoading}
            onRefresh={onRefreshGit}
            onWorktreesChanged={onRefreshGit}
            onError={onError}
            onSuccess={onSuccess}
          />
        </>
      )}
    </aside>
  );
}
