import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  LayoutGrid,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import type {
  AgentQuotaStatus,
  AgentRegistrySnapshot,
  ApproveDispatchInput,
  ChatMessage,
  ChatSessionState,
  CircuitBreakerEvent,
  ClipboardSnapshot,
  DetectedTool,
  GitHistorySnapshot,
  GitRemoteInfo,
  GitRepoStatus,
  ManualBridgePacket,
  ManualHandoffInput,
  PersonAgentConfig,
  PtySessionInfo,
  RoutingMode,
  SendChatMessageInput,
  StartSwarmInput,
  SubmitManualBridgeReplyInput,
  SwarmRunSnapshot,
  WorkerAgentConfig,
  WorktreeInfo,
} from '../shared/types';
import {
  AgentStatusSidebar,
  findDetectedTool,
} from './components/AgentStatusSidebar';
import { OrchestratorLogo } from './components/AgentBrandIcon';
import { AuditLogModal } from './components/AuditLogModal';
import { CircuitBreakerModal } from './components/CircuitBreakerModal';
import { GitWorkbenchPanel } from './components/GitWorkbenchPanel';
import {
  WEB_BRIDGE_URLS,
  type WebBridgeProvider,
} from './components/WebBridgePanel';
import { PersonAgentConfigModal } from './components/PersonAgentConfigModal';
import { ManualHandoffModal } from './components/ManualHandoffModal';
import { MemoryAndMcpModal } from './components/MemoryAndMcpModal';
import { SwarmBoard } from './components/SwarmBoard';
import { TerminalView } from './components/TerminalView';
import { UnifiedChat } from './components/UnifiedChat';

const EMPTY_CHAT_STATE: ChatSessionState = {
  routingMode: 'auto',
  isBusy: false,
  activeTurnId: null,
  lastExecutor: null,
  messages: [],
};

function mapDetectedTools(tools: DetectedTool[]): Record<string, DetectedTool> {
  const map: Record<string, DetectedTool> = {};
  for (const tool of tools) {
    map[tool.id] = tool;
  }
  for (const tool of tools) {
    if (!(tool.command in map)) {
      map[tool.command] = tool;
    }
  }
  return map;
}

function getErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
}

export default function App() {
  const hasBridge = typeof window !== 'undefined' && Boolean(window.orchestrator);

  const [activeView, setActiveView] = useState<'chat' | 'swarm' | 'terminal'>(
    'chat',
  );
  const [registry, setRegistry] = useState<AgentRegistrySnapshot | null>(null);
  const [detectedTools, setDetectedTools] = useState<
    Record<string, DetectedTool>
  >({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [sessions, setSessions] = useState<PtySessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [chatState, setChatState] = useState<ChatSessionState>(EMPTY_CHAT_STATE);
  const [workspacePath, setWorkspacePath] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Phase 3 Git & Worktree state
  const [repoStatus, setRepoStatus] = useState<GitRepoStatus | null>(null);
  const [gitRemote, setGitRemote] = useState<GitRemoteInfo | null>(null);
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  const [selectedWorktreePath, setSelectedWorktreePath] = useState<
    string | null
  >(null);
  const [gitHistory, setGitHistory] = useState<GitHistorySnapshot | null>(null);
  const [isGitLoading, setIsGitLoading] = useState(false);
  const [activeGitTab, setActiveGitTab] = useState<'diff' | 'history' | 'bridge'>('diff');
  const [showGitPanel, setShowGitPanel] = useState(true);
  const [showPersonAgentConfig, setShowPersonAgentConfig] = useState(false);

  // Phase 4 Shared Memory, MCP & Manual Handoff modal state
  const [showMemoryModal, setShowMemoryModal] = useState(false);
  const [handoffModalState, setHandoffModalState] = useState<{
    isOpen: boolean;
    sourceMessage: ChatMessage | null;
    initialTargetWorkerId?: string;
  }>({
    isOpen: false,
    sourceMessage: null,
    initialTargetWorkerId: undefined,
  });

  // Phase 5 Quota, Safety Mode, Audit Log & Circuit Breaker state
  const [quotaStatuses, setQuotaStatuses] = useState<AgentQuotaStatus[]>([]);
  const [probingAgentId, setProbingAgentId] = useState<string | null>(null);
  const [safeMode, setSafeMode] = useState(true);
  const [isUpdatingSafeMode, setIsUpdatingSafeMode] = useState(false);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [circuitAlertEvent, setCircuitAlertEvent] =
    useState<CircuitBreakerEvent | null>(null);

  // Phase 6 Swarm state
  const [swarmRun, setSwarmRun] = useState<SwarmRunSnapshot | null>(null);

  // Zero-script Web Bridge & Clipboard Auto-Reflow state (OFF by default)
  const [webBridgeProvider, setWebBridgeProvider] =
    useState<WebBridgeProvider>('gemini');
  const [clipboardWatchEnabled, setClipboardWatchEnabled] = useState(false);
  const [isBridgeBusy, setIsBridgeBusy] = useState(false);
  const [clipboardSuggestion, setClipboardSuggestion] =
    useState<ClipboardSnapshot | null>(null);
  const lastClipboardRef = useRef<string>('');
  const lastClipboardHashRef = useRef<string>('');
  const dismissedClipboardHashRef = useRef<string>('');
  const autoCopiedPacketsRef = useRef<Set<string>>(new Set());
  const bridgeIngestingRef = useRef(false);

  const sessionsRef = useRef<PtySessionInfo[]>(sessions);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const workspacePathRef = useRef<string>(workspacePath);
  const gitReqSeqRef = useRef(0);
  const seenRunningWorktreesRef = useRef<Set<string>>(new Set());
  const seenFinishedMessagesRef = useRef<Set<string>>(new Set());
  const seenSwarmWorktreesRef = useRef<Set<string>>(new Set());
  const seenFinishedSwarmRunsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    workspacePathRef.current = workspacePath;
  }, [workspacePath]);

  useEffect(() => {
    if (!successBanner) return;
    const timer = window.setTimeout(() => {
      setSuccessBanner(null);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [successBanner]);

  const showError = useCallback((msg: string) => {
    setErrorBanner(msg);
  }, []);

  const showSuccess = useCallback((msg: string) => {
    setSuccessBanner(msg);
  }, []);

  const refreshGitData = useCallback(async (targetRepoPath?: string) => {
    const api = window.orchestrator;
    const repoPath = (targetRepoPath ?? workspacePathRef.current).trim();
    if (!api || !repoPath) return;

    const reqId = ++gitReqSeqRef.current;
    setIsGitLoading(true);
    try {
      const status = await api.git.getRepoStatus(repoPath);
      if (reqId !== gitReqSeqRef.current) return;
      setRepoStatus(status);

      if (status.isGitRepo) {
        const effectiveRoot = status.repoRoot || repoPath;
        const remoteInfo = await api.git.getRemoteInfo(effectiveRoot);
        if (reqId !== gitReqSeqRef.current) return;
        setGitRemote(remoteInfo);
      } else {
        setGitRemote(null);
      }

      if (status.isGitRepo && status.hasCommits) {
        const effectiveRoot = status.repoRoot || repoPath;
        const [wtList, historySnapshot] = await Promise.all([
          api.worktree.list(effectiveRoot),
          api.git.getCommitHistory(effectiveRoot, 40),
        ]);
        if (reqId !== gitReqSeqRef.current) return;
        const activeWts = wtList.filter((w) => w.status === 'active');
        setWorktrees(activeWts);
        setGitHistory(historySnapshot);
        setSelectedWorktreePath((prev) => {
          if (prev && activeWts.some((w) => w.worktreePath === prev)) {
            return prev;
          }
          return activeWts[0]?.worktreePath ?? null;
        });
      } else {
        setWorktrees([]);
        setSelectedWorktreePath(null);
        setGitHistory(null);
      }
    } catch (err) {
      if (reqId !== gitReqSeqRef.current) return;
      setErrorBanner(`刷新 Git 状态失败：${getErrorMessage(err)}`);
    } finally {
      if (reqId === gitReqSeqRef.current) {
        setIsGitLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const api = window.orchestrator;
    if (!api) return;

    let cancelled = false;
    setIsRefreshing(true);

    Promise.all([
      api.agents.getRegistry(),
      api.env.detectAll(),
      api.system.getDefaultCwd(),
      api.pty.list(),
      api.chat.getState(),
      api.quota.getAllStatuses(),
      api.safety.getSettings(),
      api.swarm.getState(),
    ])
      .then(
        ([
          nextRegistry,
          tools,
          cwd,
          existingSessions,
          initialChatState,
          initialQuotas,
          initialSafety,
          initialSwarmRun,
        ]) => {
          if (cancelled) return;
          const toolMap = mapDetectedTools(tools);
          let resolvedRegistry = nextRegistry;
          const currentActive = nextRegistry.personAgents.find(
            (a) => a.id === nextRegistry.activePersonAgentId,
          );
          const isCurrentCli =
            currentActive &&
            currentActive.providerType !== 'official-api' &&
            currentActive.providerType !== 'manual-bridge';
          const currentTool = currentActive
            ? toolMap[currentActive.id] ?? toolMap[currentActive.command]
            : undefined;
          if (isCurrentCli && !currentTool?.available) {
            const readyFallback =
              nextRegistry.personAgents.find(
                (a) =>
                  a.id === 'antigravity-coordinator' &&
                  a.providerType !== 'official-api' &&
                  a.providerType !== 'manual-bridge' &&
                  Boolean((toolMap[a.id] ?? toolMap[a.command])?.available),
              ) ??
              nextRegistry.personAgents.find(
                (a) =>
                  a.providerType !== 'official-api' &&
                  a.providerType !== 'manual-bridge' &&
                  Boolean((toolMap[a.id] ?? toolMap[a.command])?.available),
              );
            if (readyFallback && readyFallback.id !== currentActive.id) {
              resolvedRegistry = {
                ...nextRegistry,
                activePersonAgentId: readyFallback.id,
              };
              void api.agents
                .setActivePersonAgent(readyFallback.id)
                .then((updated) => {
                  if (!cancelled) setRegistry(updated);
                })
                .catch(() => {
                  // Ignore silent fallback persistence failure; UI already switched.
                });
            }
          }
          setRegistry(resolvedRegistry);
          setDetectedTools(toolMap);
          setWorkspacePath(initialChatState.workspacePath || cwd);
          setSessions(existingSessions);
          setChatState(initialChatState);
          setQuotaStatuses(initialQuotas);
          setSafeMode(initialSafety.safeMode);
          setSwarmRun(initialSwarmRun);
          if (existingSessions.length > 0) {
            setActiveSessionId((prev) => prev ?? existingSessions[0].sessionId);
          }
        },
      )
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(`初始化失败：${getErrorMessage(err)}`);
      })
      .finally(() => {
        if (!cancelled) setIsRefreshing(false);
      });

    const unsubscribeExit = api.pty.onExit((event) => {
      setSessions((prev) =>
        prev.map((session) =>
          session.sessionId === event.sessionId
            ? { ...session, status: 'exited', exitCode: event.exitCode }
            : session,
        ),
      );
    });

    const unsubscribeQuota = api.quota.onUpdated((statuses) => {
      setQuotaStatuses(statuses);
    });

    const unsubscribeCircuit = api.pty.onCircuitTripped((event) => {
      setCircuitAlertEvent(event);
      setSessions((prev) =>
        prev.map((session) =>
          session.sessionId === event.sessionId
            ? { ...session, status: 'paused', pausedReason: event.reason }
            : session,
        ),
      );
    });

    const unsubscribeChat = api.chat.onEvent((event) => {
      if (event.type === 'message:upsert') {
        const msg = event.message;
        setChatState((prev) => {
          const idx = prev.messages.findIndex((m) => m.id === msg.id);
          if (idx === -1) {
            return { ...prev, messages: [...prev.messages, msg] };
          }
          const nextMessages = prev.messages.slice();
          nextMessages[idx] = msg;
          return { ...prev, messages: nextMessages };
        });

        // Auto-copy outbound @chatgpt / @gemini bridge prompts immediately on creation
        // and switch right-hand WebBridge tab to match, so user just hits Ctrl+V.
        if (
          msg.manualBridgePacket &&
          !autoCopiedPacketsRef.current.has(msg.manualBridgePacket.packetId)
        ) {
          autoCopiedPacketsRef.current.add(msg.manualBridgePacket.packetId);
          const promptText = msg.manualBridgePacket.promptText;
          lastClipboardRef.current = promptText.trim();
          const targetProvider: WebBridgeProvider | null = msg.senderId
            .toLowerCase()
            .includes('gemini')
            ? 'gemini'
            : msg.senderId.toLowerCase().includes('chatgpt')
              ? 'chatgpt'
              : null;
          if (targetProvider) {
            setWebBridgeProvider(targetProvider);
          }
          const writeNative = window.orchestrator?.system.writeClipboardText;
          void (writeNative
            ? writeNative(promptText)
            : navigator.clipboard.writeText(promptText).then(() => true)
          )
            .then(async () => {
              const snap =
                await window.orchestrator?.system.readClipboardContent?.();
              if (snap?.hash) {
                lastClipboardHashRef.current = snap.hash;
                dismissedClipboardHashRef.current = snap.hash;
              }
              setSuccessBanner(
                `已自动复制${msg.manualBridgePacket?.mode === 'direct' ? '精简提问' : '派单上下文'}，切到 ${targetProvider === 'gemini' ? 'Gemini' : 'ChatGPT'} 直接 Ctrl+V 发送`,
              );
            })
            .catch(() => {
              // Ignore clipboard write errors if window lacks focus
            });
        }

        if (msg.kind === 'worker-execution') {
          if (
            msg.status === 'running' &&
            msg.worktreePath &&
            !seenRunningWorktreesRef.current.has(msg.id)
          ) {
            seenRunningWorktreesRef.current.add(msg.id);
            void refreshGitData(workspacePathRef.current);
          } else if (
            (msg.status === 'completed' ||
              msg.status === 'failed' ||
              msg.status === 'cancelled') &&
            !seenFinishedMessagesRef.current.has(msg.id)
          ) {
            seenFinishedMessagesRef.current.add(msg.id);
            void refreshGitData(workspacePathRef.current);
          }
        }
        return;
      }
      if (event.type === 'state:update') {
        setChatState((prev) => ({
          ...prev,
          routingMode: event.state.routingMode,
          isBusy: event.state.isBusy,
          activeTurnId: event.state.activeTurnId,
          lastExecutor: event.state.lastExecutor,
          pendingApprovalMessageId: event.state.pendingApprovalMessageId,
          activeManualBridgePacket: event.state.activeManualBridgePacket,
          activeConversationId:
            event.state.activeConversationId ?? prev.activeConversationId,
          conversations: event.state.conversations ?? prev.conversations,
          workspacePath: event.state.workspacePath ?? prev.workspacePath,
        }));
        return;
      }
      if (event.type === 'session:cleared') {
        setChatState((prev) => ({
          ...prev,
          messages: [],
          lastExecutor: null,
          activeTurnId: null,
          isBusy: false,
        }));
      }
    });

    const unsubscribeSwarm = api.swarm.onEvent((event) => {
      if (event.type === 'run:cleared') {
        setSwarmRun(null);
        seenSwarmWorktreesRef.current.clear();
        seenFinishedSwarmRunsRef.current.clear();
        return;
      }
      if (event.type === 'run:updated') {
        const nextRun = event.run;
        setSwarmRun(nextRun);

        let shouldRefreshGit = false;
        for (const subtask of nextRun.subtasks) {
          if (
            subtask.worktreePath &&
            !seenSwarmWorktreesRef.current.has(subtask.worktreePath)
          ) {
            seenSwarmWorktreesRef.current.add(subtask.worktreePath);
            shouldRefreshGit = true;
          }
        }

        const isTerminal =
          nextRun.status === 'completed' ||
          nextRun.status === 'needs-human' ||
          nextRun.status === 'failed' ||
          nextRun.status === 'cancelled';
        if (isTerminal) {
          const terminalKey = `${nextRun.runId}:${nextRun.status}`;
          if (!seenFinishedSwarmRunsRef.current.has(terminalKey)) {
            seenFinishedSwarmRunsRef.current.add(terminalKey);
            shouldRefreshGit = true;
          }
        }

        if (shouldRefreshGit) {
          void refreshGitData(workspacePathRef.current);
        }
      }
    });

    return () => {
      cancelled = true;
      unsubscribeExit();
      unsubscribeQuota();
      unsubscribeCircuit();
      unsubscribeChat();
      unsubscribeSwarm();
    };
  }, [refreshGitData]);

  useEffect(() => {
    if (!workspacePath) return;
    void refreshGitData(workspacePath);
  }, [workspacePath, refreshGitData]);

  const handleCloneGitHubRepo = useCallback(
    async (githubUrl: string): Promise<boolean> => {
      const api = window.orchestrator;
      if (!api) return false;
      try {
        const parentDir = await api.system.selectRepoDirectory();
        if (!parentDir) return false;
        setIsGitLoading(true);
        const res = await api.git.cloneGitHubRepo(githubUrl, parentDir);
        setWorkspacePath(res.repoPath);
        if (api.chat.setConversationWorkspace) {
          void api.chat
            .setConversationWorkspace(res.repoPath)
            .then((nextState) => setChatState(nextState))
            .catch(() => {});
        }
        await refreshGitData(res.repoPath);
        setSuccessBanner(
          res.alreadyExisted
            ? `已切换到本地已有 GitHub 仓库：${res.repoPath}`
            : `已克隆并打开 GitHub 仓库：${res.repoPath}`,
        );
        return true;
      } catch (err) {
        setErrorBanner(`克隆 GitHub 仓库失败：${getErrorMessage(err)}`);
        return false;
      } finally {
        setIsGitLoading(false);
      }
    },
    [refreshGitData],
  );

  const handleBindGitHubRemote = useCallback(
    async (githubUrl: string): Promise<boolean> => {
      const api = window.orchestrator;
      const targetDir = workspacePathRef.current.trim();
      if (!api || !targetDir) return false;
      try {
        setIsGitLoading(true);
        const info = await api.git.bindGitHubRemote(targetDir, githubUrl);
        setGitRemote(info);
        await refreshGitData(targetDir);
        setSuccessBanner(
          `已将当前目录关联至 GitHub：${info.browserUrl || info.originUrl}`,
        );
        return true;
      } catch (err) {
        setErrorBanner(`关联 GitHub 仓库失败：${getErrorMessage(err)}`);
        return false;
      } finally {
        setIsGitLoading(false);
      }
    },
    [refreshGitData],
  );

  const handleSelectRepoDirectory = useCallback(async () => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      const picked = await api.system.selectRepoDirectory();
      if (!picked) return;
      setWorkspacePath(picked);
      setSelectedWorktreePath(null);
      if (api.chat.setConversationWorkspace) {
        void api.chat
          .setConversationWorkspace(picked)
          .then((nextState) => setChatState(nextState))
          .catch(() => {});
      }
      setSuccessBanner(`已切换工作仓库：${picked}`);
    } catch (err) {
      setErrorBanner(`选择仓库目录失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleInspectWorktree = useCallback(
    (worktreePath: string) => {
      setSelectedWorktreePath(worktreePath);
      setActiveGitTab('diff');
      setShowGitPanel(true);
      void refreshGitData(workspacePathRef.current);
    },
    [refreshGitData],
  );

  const upsertSessionAndFocus = useCallback((session: PtySessionInfo) => {
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.sessionId === session.sessionId);
      if (idx === -1) return [...prev, session];
      const next = prev.slice();
      next[idx] = session;
      return next;
    });
    setActiveSessionId(session.sessionId);
    setActiveView('terminal');
  }, []);

  const handleRefreshEnv = useCallback(async () => {
    const api = window.orchestrator;
    if (!api) return;
    setIsRefreshing(true);
    try {
      const tools = await api.env.detectAll();
      setDetectedTools(mapDetectedTools(tools));
    } catch (err) {
      setErrorBanner(`环境检测失败：${getErrorMessage(err)}`);
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  const handleSetActivePersonAgent = useCallback(async (id: string) => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      const nextRegistry = await api.agents.setActivePersonAgent(id);
      setRegistry(nextRegistry);
    } catch (err) {
      setErrorBanner(`切换总控失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleUpdateAgentPath = useCallback(
    async (kind: 'person' | 'worker', id: string, customPath: string) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        const { registry: nextRegistry, detected } =
          await api.agents.updateAgentPath(kind, id, customPath);
        setRegistry(nextRegistry);
        setDetectedTools((prev) => ({
          ...prev,
          [id]: detected,
          [detected.id]: detected,
          ...(detected.id === detected.command
            ? { [detected.command]: detected }
            : {}),
        }));
      } catch (err) {
        setErrorBanner(`更新路径失败：${getErrorMessage(err)}`);
      }
    },
    [],
  );

  const handleUpsertPersonAgent = useCallback(
    async (agent: PersonAgentConfig) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        const nextRegistry = await api.agents.upsertPersonAgent(agent);
        setRegistry(nextRegistry);
      } catch (err) {
        setErrorBanner(`保存总控配置失败：${getErrorMessage(err)}`);
      }
    },
    [],
  );

  const handleDeletePersonAgent = useCallback(async (id: string) => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      const nextRegistry = await api.agents.deletePersonAgent(id);
      setRegistry(nextRegistry);
    } catch (err) {
      setErrorBanner(`删除总控失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleUpsertWorkerAgent = useCallback(
    async (agent: WorkerAgentConfig) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        const nextRegistry = await api.agents.upsertWorkerAgent(agent);
        setRegistry(nextRegistry);
      } catch (err) {
        setErrorBanner(`保存 Worker 配置失败：${getErrorMessage(err)}`);
      }
    },
    [],
  );

  const handleDeleteWorkerAgent = useCallback(async (id: string) => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      const nextRegistry = await api.agents.deleteWorkerAgent(id);
      setRegistry(nextRegistry);
    } catch (err) {
      setErrorBanner(`删除 Worker 失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleLaunchAgent = useCallback(
    async (
      kind: 'person' | 'worker',
      agentId: string,
      mode: 'interactive' | 'login',
    ) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        const session = await api.pty.spawnAgentSession(
          kind,
          agentId,
          mode,
          workspacePath || undefined,
        );
        upsertSessionAndFocus(session);
      } catch (err) {
        setErrorBanner(`启动 Agent 失败：${getErrorMessage(err)}`);
      }
    },
    [workspacePath, upsertSessionAndFocus],
  );

  const handleOpenShell = useCallback(async () => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      const session = await api.pty.spawn({
        title: 'Local Shell',
        command: '__shell__',
        cwd: workspacePath || undefined,
      });
      upsertSessionAndFocus(session);
    } catch (err) {
      setErrorBanner(`启动本地终端失败：${getErrorMessage(err)}`);
    }
  }, [workspacePath, upsertSessionAndFocus]);

  const handleKillSession = useCallback(async (sessionId: string) => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      await api.pty.kill(sessionId);
      setSessions((prev) =>
        prev.map((session) =>
          session.sessionId === sessionId
            ? { ...session, status: 'exited' }
            : session,
        ),
      );
    } catch (err) {
      setErrorBanner(`终止进程失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleCloseTab = useCallback(async (sessionId: string) => {
    const api = window.orchestrator;
    const target = sessionsRef.current.find((s) => s.sessionId === sessionId);
    if (api && target?.status === 'running') {
      try {
        await api.pty.kill(sessionId);
      } catch {
        // Proceed closing tab even if process already exited
      }
    }

    const currentSessions = sessionsRef.current;
    const idx = currentSessions.findIndex((s) => s.sessionId === sessionId);
    if (idx === -1) return;

    const nextSessions = currentSessions.filter(
      (s) => s.sessionId !== sessionId,
    );
    const nextActiveId =
      activeSessionIdRef.current !== sessionId
        ? activeSessionIdRef.current
        : nextSessions.length === 0
          ? null
          : (nextSessions[idx] ?? nextSessions[idx - 1]).sessionId;

    setSessions(nextSessions);
    setActiveSessionId(nextActiveId);
  }, []);

  const handleSetRoutingMode = useCallback(async (mode: RoutingMode) => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      const nextState = await api.chat.setRoutingMode(mode);
      setChatState(nextState);
    } catch (err) {
      setErrorBanner(`切换调度模式失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleSendChatMessage = useCallback(
    async (input: SendChatMessageInput) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        await api.chat.sendMessage(input);
      } catch (err) {
        setErrorBanner(`发送消息失败：${getErrorMessage(err)}`);
        throw err;
      }
    },
    [],
  );

  const handleSendWorkerInput = useCallback(
    async (messageId: string, data: string) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        await api.chat.sendWorkerInput(messageId, data);
      } catch (err) {
        setErrorBanner(`发送终端输入失败：${getErrorMessage(err)}`);
      }
    },
    [],
  );

  const handleCancelChatRun = useCallback(async () => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      await api.chat.cancelRun();
    } catch (err) {
      setErrorBanner(`停止任务失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleClearChatSession = useCallback(async () => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      const nextState = await api.chat.clearSession();
      setChatState(nextState);
    } catch (err) {
      setErrorBanner(`清空会话失败：${getErrorMessage(err)}`);
    }
  }, []);

  const applyConversationState = useCallback(
    async (nextState: ChatSessionState) => {
      setChatState(nextState);
      setSelectedWorktreePath(null);
      if (
        nextState.workspacePath &&
        nextState.workspacePath !== workspacePathRef.current
      ) {
        setWorkspacePath(nextState.workspacePath);
        await refreshGitData(nextState.workspacePath);
      }
    },
    [refreshGitData],
  );

  const handleCreateConversation = useCallback(
    async (pickFolderFirst = false) => {
      const api = window.orchestrator;
      if (!api?.chat.createConversation) return;
      try {
        let targetDir = workspacePathRef.current || undefined;
        if (pickFolderFirst) {
          const picked = await api.system.selectRepoDirectory();
          if (!picked) return;
          targetDir = picked;
        }
        const nextState = await api.chat.createConversation(targetDir);
        await applyConversationState(nextState);
        if (pickFolderFirst && targetDir) {
          setSuccessBanner(`已新建独立会话并绑定文件夹：${targetDir}`);
        }
      } catch (err) {
        setErrorBanner(`新建会话失败：${getErrorMessage(err)}`);
      }
    },
    [applyConversationState],
  );

  const handlePickConversationWorkspace = useCallback(
    async (conversationId: string) => {
      const api = window.orchestrator;
      if (!api?.chat.setConversationWorkspace) return;
      try {
        const picked = await api.system.selectRepoDirectory();
        if (!picked) return;
        const nextState = await api.chat.setConversationWorkspace(
          picked,
          conversationId,
        );
        await applyConversationState(nextState);
        setSuccessBanner(`已为该会话绑定独立文件夹：${picked}`);
      } catch (err) {
        setErrorBanner(`设置会话文件夹失败：${getErrorMessage(err)}`);
      }
    },
    [applyConversationState],
  );

  const handleSwitchConversation = useCallback(
    async (conversationId: string) => {
      const api = window.orchestrator;
      if (!api?.chat.switchConversation) return;
      try {
        const nextState = await api.chat.switchConversation(conversationId);
        await applyConversationState(nextState);
      } catch (err) {
        setErrorBanner(`切换会话失败：${getErrorMessage(err)}`);
      }
    },
    [applyConversationState],
  );

  const handleRenameConversation = useCallback(
    async (conversationId: string, title: string) => {
      const api = window.orchestrator;
      if (!api?.chat.renameConversation) return;
      try {
        const nextState = await api.chat.renameConversation(
          conversationId,
          title,
        );
        setChatState(nextState);
      } catch (err) {
        setErrorBanner(`重命名会话失败：${getErrorMessage(err)}`);
      }
    },
    [],
  );

  const handleDeleteConversation = useCallback(
    async (conversationId: string) => {
      const api = window.orchestrator;
      if (!api?.chat.deleteConversation) return;
      try {
        const nextState = await api.chat.deleteConversation(conversationId);
        await applyConversationState(nextState);
      } catch (err) {
        setErrorBanner(`删除会话失败：${getErrorMessage(err)}`);
      }
    },
    [applyConversationState],
  );

  const handleStartSwarm = useCallback(
    async (input: StartSwarmInput) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        const run = await api.swarm.start({
          ...input,
          projectPath: input.projectPath || workspacePath || undefined,
        });
        setSwarmRun(run);
        setSuccessBanner(`已启动蜂群协同任务（上限 ${run.maxConcurrency} 并发）`);
      } catch (err) {
        setErrorBanner(`启动蜂群协同失败：${getErrorMessage(err)}`);
        throw err;
      }
    },
    [workspacePath],
  );

  const handleCancelSwarm = useCallback(async () => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      await api.swarm.cancel();
    } catch (err) {
      setErrorBanner(`停止蜂群失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleClearSwarm = useCallback(async () => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      await api.swarm.clear();
      setSwarmRun(null);
      seenSwarmWorktreesRef.current.clear();
      seenFinishedSwarmRunsRef.current.clear();
    } catch (err) {
      setErrorBanner(`清空蜂群看板失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleOpenInFullTerminal = useCallback(async (sessionId: string) => {
    const api = window.orchestrator;
    if (api) {
      try {
        const latestSessions = await api.pty.list();
        setSessions(latestSessions);
      } catch (err) {
        setErrorBanner(`同步终端列表失败：${getErrorMessage(err)}`);
      }
    }
    setActiveSessionId(sessionId);
    setActiveView('terminal');
  }, []);

  const handleOpenExternal = useCallback(async (url: string) => {
    const api = window.orchestrator;
    if (!api) return;
    try {
      await api.system.openExternal(url);
    } catch (err) {
      setErrorBanner(`打开外部链接失败：${getErrorMessage(err)}`);
    }
  }, []);

  const upsertQuotaStatus = useCallback((updated: AgentQuotaStatus) => {
    setQuotaStatuses((prev) => {
      const idx = prev.findIndex((item) => item.agentId === updated.agentId);
      if (idx === -1) return [...prev, updated];
      const next = prev.slice();
      next[idx] = updated;
      return next;
    });
  }, []);

  const handleProbeAgentQuota = useCallback(
    async (agentId: string) => {
      const api = window.orchestrator;
      if (!api) return;
      setProbingAgentId(agentId);
      try {
        const updated = await api.quota.probeCommand(agentId);
        upsertQuotaStatus(updated);
        setSuccessBanner(`已刷新 ${updated.agentName} 的额度状态`);
      } catch (err) {
        setErrorBanner(`刷新额度失败：${getErrorMessage(err)}`);
      } finally {
        setProbingAgentId((prev) => (prev === agentId ? null : prev));
      }
    },
    [upsertQuotaStatus],
  );

  const handleClearCooldown = useCallback(
    async (agentId: string) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        const updated = await api.quota.clearCooldown(agentId);
        upsertQuotaStatus(updated);
        setSuccessBanner(`已解除 ${updated.agentName} 的限流冷却`);
      } catch (err) {
        setErrorBanner(`解除冷却失败：${getErrorMessage(err)}`);
      }
    },
    [upsertQuotaStatus],
  );

  const handleToggleSafeMode = useCallback(async () => {
    const api = window.orchestrator;
    if (!api || isUpdatingSafeMode) return;
    const nextEnabled = !safeMode;
    if (!nextEnabled) {
      const confirmed = window.confirm(
        '确定要关闭全局「安全模式」吗？\n\n关闭后，将允许向 CLI 传入自动确认/自动审批参数（如 auto-approve 类标记）。请确保你已了解相关风险并只在受控仓库中运行。',
      );
      if (!confirmed) return;
    }
    setIsUpdatingSafeMode(true);
    try {
      const settings = await api.safety.setSafeMode(nextEnabled);
      setSafeMode(settings.safeMode);
      setSuccessBanner(
        settings.safeMode
          ? '已开启全局安全模式：自动审批标记已被拦截'
          : '已关闭全局安全模式：请谨慎审核所有 Agent 操作',
      );
    } catch (err) {
      setErrorBanner(`切换安全模式失败：${getErrorMessage(err)}`);
    } finally {
      setIsUpdatingSafeMode(false);
    }
  }, [safeMode, isUpdatingSafeMode]);

  const handleInspectCircuitTerminal = useCallback(
    async (sessionId: string) => {
      setCircuitAlertEvent(null);
      await handleOpenInFullTerminal(sessionId);
    },
    [handleOpenInFullTerminal],
  );

  const quotaStatusMap = useMemo(() => {
    const map: Record<string, AgentQuotaStatus> = {};
    for (const status of quotaStatuses) {
      map[status.agentId] = status;
    }
    return map;
  }, [quotaStatuses]);

  const handleRequestHandoff = useCallback(
    (opts: { sourceMessage?: ChatMessage; targetWorkerId?: string }) => {
      setHandoffModalState({
        isOpen: true,
        sourceMessage: opts.sourceMessage ?? null,
        initialTargetWorkerId: opts.targetWorkerId,
      });
    },
    [],
  );

  const handleHandoffToWorker = useCallback((workerId: string) => {
    setHandoffModalState({
      isOpen: true,
      sourceMessage: null,
      initialTargetWorkerId: workerId,
    });
  }, []);

  const handleCloseHandoffModal = useCallback(() => {
    setHandoffModalState({
      isOpen: false,
      sourceMessage: null,
      initialTargetWorkerId: undefined,
    });
  }, []);

  const handleConfirmHandoff = useCallback(
    async (input: ManualHandoffInput) => {
      const api = window.orchestrator;
      if (!api) return;
      try {
        await api.chat.manualHandoff(input);
        const targetName =
          registry?.workerAgents.find((w) => w.id === input.targetWorkerId)
            ?.name ?? input.targetWorkerId;
        setHandoffModalState({
          isOpen: false,
          sourceMessage: null,
          initialTargetWorkerId: undefined,
        });
        setActiveView('chat');
        setSuccessBanner(`已发起手动接力，正在移交给 ${targetName} 执行`);
      } catch (err) {
        setErrorBanner(`手动接力失败：${getErrorMessage(err)}`);
        throw err;
      }
    },
    [registry],
  );

  const handleApproveDispatch = useCallback(
    async (input: ApproveDispatchInput) => {
      const api = window.orchestrator;
      if (!api?.chat.approveDispatch) return;
      try {
        await api.chat.approveDispatch(input);
        setSuccessBanner('已批准派发，正在调度本地官方 Worker 执行');
      } catch (err) {
        setErrorBanner(`批准派发失败：${getErrorMessage(err)}`);
      }
    },
    [],
  );

  const handleRejectDispatch = useCallback(
    async (messageId: string, reason?: string) => {
      const api = window.orchestrator;
      if (!api?.chat.rejectDispatch) return;
      try {
        await api.chat.rejectDispatch(messageId, reason);
        setSuccessBanner('已拒绝本次派单建议');
      } catch (err) {
        setErrorBanner(`拒绝派单失败：${getErrorMessage(err)}`);
      }
    },
    [],
  );

  const handleBuildManualBridgePacket = useCallback(
    async (goal: string, cwd?: string): Promise<ManualBridgePacket | null> => {
      const api = window.orchestrator;
      if (!api?.personAgent?.buildManualBridgePacket) return null;
      try {
        const packet = await api.personAgent.buildManualBridgePacket(goal, cwd);
        setSuccessBanner('已生成手工桥接请求包并准备复制');
        return packet;
      } catch (err) {
        setErrorBanner(`生成手工桥接请求包失败：${getErrorMessage(err)}`);
        return null;
      }
    },
    [],
  );

  const handleSubmitManualBridgeReply = useCallback(
    async (input: SubmitManualBridgeReplyInput) => {
      const api = window.orchestrator;
      if (!api?.chat.submitManualBridgeReply) return;
      try {
        const res = await api.chat.submitManualBridgeReply(input);
        if (res.hasDispatch) {
          setSuccessBanner(
            `已成功解析 ${res.taskCount} 条派单指令，请审批后派发`,
          );
        } else {
          setSuccessBanner('已记录回复内容（未检测到结构化派单 JSON）');
        }
      } catch (err) {
        setErrorBanner(`解析手工桥接回复失败：${getErrorMessage(err)}`);
      }
    },
    [],
  );

  const handleCopyBridgeContext = useCallback(
    async (goalHint?: string): Promise<boolean> => {
      setIsBridgeBusy(true);
      try {
        const trimmedHint = goalHint?.trim() ?? '';
        const isDirect =
          trimmedHint.length > 0 &&
          (/生图|生成.{0,8}(图|图片|插画|海报|头像|壁纸|图标|logo)|画(一|个|张|幅)|绘(制|画)|海报|插画|头像|壁纸|宝可梦|皮卡丘|配图|照片|pokemon|pikachu|logo|icon|draw\s|paint\s|generate.{0,12}(image|picture|photo|art)/i.test(
            trimmedHint,
          ) ||
            !/代码|重构|修复|报错|bug|接口|后端|前端|测试|数据库|组件|页面|派单|拆解|审查|项目|仓库|目录|文件|函数|编译|打包|部署|git|worktree|typescript|react|node|python|api|refactor|implement|fix|build|test|debug|review/i.test(
              trimmedHint,
            ));
        let textToCopy = trimmedHint;
        if (!isDirect) {
          const goal =
            trimmedHint ||
            '请根据当前项目上下文拆解下一步执行计划并输出标准派单 JSON。';
          const packet = await handleBuildManualBridgePacket(
            goal,
            workspacePathRef.current || undefined,
          );
          if (!packet) return false;
          textToCopy = packet.promptText;
        }
        lastClipboardRef.current = textToCopy.trim();
        const writeNative = window.orchestrator?.system.writeClipboardText;
        if (writeNative) {
          await writeNative(textToCopy);
        } else {
          await navigator.clipboard.writeText(textToCopy);
        }
        const snap = await window.orchestrator?.system.readClipboardContent?.();
        if (snap?.hash) {
          lastClipboardHashRef.current = snap.hash;
          dismissedClipboardHashRef.current = snap.hash;
        }
        setClipboardSuggestion(null);
        setSuccessBanner(
          isDirect
            ? '已复制精简提问到剪贴板（无派单 JSON 干扰），直接去 Ctrl+V 发送'
            : '已复制派单上下文到剪贴板，请粘贴到网页端发送',
        );
        return true;
      } catch (err) {
        setErrorBanner(`写入剪贴板失败：${getErrorMessage(err)}`);
        return false;
      } finally {
        setIsBridgeBusy(false);
      }
    },
    [handleBuildManualBridgePacket],
  );

  const handlePasteBridgeClipboard = useCallback(
    async (sourceLabel: string, goalHint?: string): Promise<boolean> => {
      setIsBridgeBusy(true);
      try {
        const readNative = window.orchestrator?.system.readClipboardContent;
        if (readNative) {
          const snap = await readNative();
          if (snap.kind === 'image') {
            const attachment =
              await window.orchestrator?.system.saveClipboardImage?.(sourceLabel);
            if (!attachment) {
              setErrorBanner('无法保存剪贴板图片');
              return false;
            }
            lastClipboardHashRef.current = snap.hash;
            dismissedClipboardHashRef.current = snap.hash;
            setClipboardSuggestion(null);
            await handleSubmitManualBridgeReply({
              replyText: '',
              images: [attachment],
              cwd: workspacePathRef.current || undefined,
              goalHint,
              sourceLabel,
            });
            return true;
          }
          if (snap.kind === 'text' && snap.text) {
            lastClipboardRef.current = snap.text;
            lastClipboardHashRef.current = snap.hash;
            dismissedClipboardHashRef.current = snap.hash;
            setClipboardSuggestion(null);
            await handleSubmitManualBridgeReply({
              replyText: snap.text,
              cwd: workspacePathRef.current || undefined,
              goalHint,
              sourceLabel,
            });
            return true;
          }
          setErrorBanner('剪贴板为空，请先复制网页端文本回复或图片');
          return false;
        }

        const clipText = (await navigator.clipboard.readText()).trim();
        if (!clipText) {
          setErrorBanner('剪贴板为空，请先在网页端复制官方回复');
          return false;
        }
        lastClipboardRef.current = clipText;
        await handleSubmitManualBridgeReply({
          replyText: clipText,
          cwd: workspacePathRef.current || undefined,
          goalHint,
          sourceLabel,
        });
        return true;
      } catch (err) {
        setErrorBanner(
          `无法直接读取剪贴板，请在下方手动粘贴：${getErrorMessage(err)}`,
        );
        return false;
      } finally {
        setIsBridgeBusy(false);
      }
    },
    [handleSubmitManualBridgeReply],
  );

  const handleSubmitBridgeText = useCallback(
    async (replyText: string, sourceLabel: string, goalHint?: string) => {
      setIsBridgeBusy(true);
      try {
        lastClipboardRef.current = replyText.trim();
        setClipboardSuggestion(null);
        await handleSubmitManualBridgeReply({
          replyText,
          cwd: workspacePathRef.current || undefined,
          goalHint,
          sourceLabel,
        });
      } finally {
        setIsBridgeBusy(false);
      }
    },
    [handleSubmitManualBridgeReply],
  );

  const handleRecordOutboundClipboard = useCallback((text: string) => {
    lastClipboardRef.current = text.trim();
    void window.orchestrator?.system
      .readClipboardContent?.()
      .then((snap) => {
        if (snap?.hash) {
          lastClipboardHashRef.current = snap.hash;
          dismissedClipboardHashRef.current = snap.hash;
        }
      })
      .catch(() => {});
  }, []);

  const handleAcceptClipboardSuggestion = useCallback(
    async (provider: WebBridgeProvider) => {
      if (!clipboardSuggestion) return;
      const sourceLabel = `${WEB_BRIDGE_URLS[provider].label} 网页桥接`;
      setWebBridgeProvider(provider);
      await handlePasteBridgeClipboard(sourceLabel);
    },
    [clipboardSuggestion, handlePasteBridgeClipboard],
  );

  const handleDismissClipboardSuggestion = useCallback(() => {
    if (clipboardSuggestion?.hash) {
      dismissedClipboardHashRef.current = clipboardSuggestion.hash;
    }
    setClipboardSuggestion(null);
  }, [clipboardSuggestion]);

  const handleAttachClipboardSuggestionToComposer = useCallback(async () => {
    if (!clipboardSuggestion) return;
    dismissedClipboardHashRef.current = clipboardSuggestion.hash;
    if (clipboardSuggestion.kind === 'image') {
      try {
        const attachment =
          await window.orchestrator?.system.saveClipboardImage?.('剪贴板图片');
        if (attachment) {
          await handleSendChatMessage({
            content: '',
            images: [attachment],
            cwd: workspacePathRef.current || undefined,
          });
        }
      } catch (err) {
        setErrorBanner(`插入图片失败：${getErrorMessage(err)}`);
      }
    } else if (clipboardSuggestion.text) {
      await handleSendChatMessage({
        content: clipboardSuggestion.text,
        cwd: workspacePathRef.current || undefined,
      });
    }
    setClipboardSuggestion(null);
  }, [clipboardSuggestion, handleSendChatMessage]);

  const handleToggleClipboardWatch = useCallback((enabled: boolean) => {
    setClipboardWatchEnabled(enabled);
    if (enabled) {
      // Seed baseline with current clipboard so existing content isn't spuriously ingested.
      void (async () => {
        const readNative = window.orchestrator?.system.readClipboardContent;
        if (readNative) {
          const snap = await readNative().catch(() => null);
          lastClipboardHashRef.current = snap?.hash ?? '';
          lastClipboardRef.current = snap?.text ?? '';
        } else {
          const text = await navigator.clipboard.readText().catch(() => '');
          lastClipboardRef.current = (text ?? '').trim();
        }
      })();
      setSuccessBanner(
        '已开启剪贴板自动回流监听：复制网页端文本或图片后将自动入流',
      );
    }
  }, []);

  // Smart window-focus clipboard check: detects new text or image when returning from browser
  // without blindly swallowing unrelated copies in the background.
  useEffect(() => {
    let focusTimer: number | null = null;
    const isOutboundText = (text: string) =>
      text === lastClipboardRef.current ||
      text.includes('纯派单边界（Pure Dispatcher）') ||
      text.includes('[项目共享记忆摘要]') ||
      text.includes('以下是 Worker 执行完成后的极简验收摘要');

    const checkOnFocus = () => {
      if (clipboardWatchEnabled) return;
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        focusTimer = null;
        const readNative = window.orchestrator?.system.readClipboardContent;
        if (!readNative) return;
        void readNative()
          .then((snap) => {
            if (snap.kind === 'empty' || !snap.hash) return;
            if (
              snap.hash === lastClipboardHashRef.current ||
              snap.hash === dismissedClipboardHashRef.current
            ) {
              return;
            }
            if (snap.kind === 'text' && snap.text && isOutboundText(snap.text)) {
              lastClipboardHashRef.current = snap.hash;
              return;
            }
            setClipboardSuggestion(snap);
          })
          .catch(() => {});
      }, 240);
    };

    window.addEventListener('focus', checkOnFocus);
    return () => {
      window.removeEventListener('focus', checkOnFocus);
      if (focusTimer !== null) window.clearTimeout(focusTimer);
    };
  }, [clipboardWatchEnabled]);

  // Low-frequency clipboard polling when user explicitly enables auto-reflow (text & image).
  useEffect(() => {
    if (!clipboardWatchEnabled) return;
    const providerLabel = `${WEB_BRIDGE_URLS[webBridgeProvider].label} 网页桥接`;
    const timer = window.setInterval(() => {
      if (bridgeIngestingRef.current) return;
      const readNative = window.orchestrator?.system.readClipboardContent;
      if (readNative) {
        void readNative()
          .then(async (snap) => {
            if (snap.kind === 'empty' || !snap.hash) return;
            if (snap.hash === lastClipboardHashRef.current) return;
            if (snap.kind === 'text' && snap.text) {
              if (
                snap.text === lastClipboardRef.current ||
                snap.text.includes('纯派单边界（Pure Dispatcher）') ||
                snap.text.includes('[项目共享记忆摘要]') ||
                snap.text.includes('以下是 Worker 执行完成后的极简验收摘要')
              ) {
                lastClipboardHashRef.current = snap.hash;
                return;
              }
              lastClipboardHashRef.current = snap.hash;
              lastClipboardRef.current = snap.text;
              bridgeIngestingRef.current = true;
              try {
                await handleSubmitManualBridgeReply({
                  replyText: snap.text,
                  cwd: workspacePathRef.current || undefined,
                  sourceLabel: providerLabel,
                });
              } finally {
                bridgeIngestingRef.current = false;
              }
              return;
            }
            if (snap.kind === 'image') {
              lastClipboardHashRef.current = snap.hash;
              bridgeIngestingRef.current = true;
              try {
                const attachment =
                  await window.orchestrator?.system.saveClipboardImage?.(
                    providerLabel,
                  );
                if (attachment) {
                  await handleSubmitManualBridgeReply({
                    replyText: '',
                    images: [attachment],
                    cwd: workspacePathRef.current || undefined,
                    sourceLabel: providerLabel,
                  });
                }
              } finally {
                bridgeIngestingRef.current = false;
              }
            }
          })
          .catch(() => {});
        return;
      }

      void navigator.clipboard
        .readText()
        .then(async (raw) => {
          const text = (raw ?? '').trim();
          if (!text || text === lastClipboardRef.current) return;
          if (
            text.includes('纯派单边界（Pure Dispatcher）') ||
            text.includes('[项目共享记忆摘要]') ||
            text.includes('以下是 Worker 执行完成后的极简验收摘要')
          ) {
            lastClipboardRef.current = text;
            return;
          }
          lastClipboardRef.current = text;
          bridgeIngestingRef.current = true;
          try {
            await handleSubmitManualBridgeReply({
              replyText: text,
              cwd: workspacePathRef.current || undefined,
              sourceLabel: providerLabel,
            });
          } finally {
            bridgeIngestingRef.current = false;
          }
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [
    clipboardWatchEnabled,
    webBridgeProvider,
    handleSubmitManualBridgeReply,
  ]);

  const activePersonAgent = useMemo(() => {
    if (!registry) return null;
    return (
      registry.personAgents.find(
        (a) => a.id === registry.activePersonAgentId,
      ) ?? null
    );
  }, [registry]);

  const workerSummary = useMemo(() => {
    const total = registry?.workerAgents.length ?? 0;
    const ready =
      registry?.workerAgents.filter((w) =>
        Boolean(findDetectedTool(w, detectedTools)?.available),
      ).length ?? 0;
    return { ready, total };
  }, [registry, detectedTools]);

  if (!hasBridge) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[#F4F6F9] px-6 text-center text-[#0F172A]">
        <div className="max-w-md rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.05)]">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-amber-200 bg-amber-50">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
          </div>
          <h1 className="text-sm font-semibold text-[#0F172A]">未检测到桌面端 IPC 桥接</h1>
          <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
            当前页面正在普通浏览器预览环境中运行，
            <code className="mx-1 rounded bg-[#F3F5F8] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
              window.orchestrator
            </code>
            不可用。请通过 Electron 桌面端启动（
            <code className="rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[11px] text-[#2563EB]">
              npm run dev
            </code>
            ）。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#F4F6F9] text-[#0F172A]">
      {/* Top Minimalist Navigation Bar (48px) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white px-4">
        {/* Left: Logo + Title */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex shrink-0 items-center gap-2">
            <OrchestratorLogo size={22} />
            <span className="text-[15px] font-bold tracking-tight text-[#0F172A]">
              Agent Orchestrator
            </span>
          </div>
        </div>

        {/* Center: 3 Primary View Switchers */}
        <nav className="flex shrink-0 items-center gap-1.5" aria-label="主视图切换">
          <button
            type="button"
            onClick={() => setActiveView('chat')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-medium transition ${
              activeView === 'chat'
                ? 'bg-[#E0ECFF] text-[#2563EB]'
                : 'text-[#334155] hover:bg-[#F3F5F8] hover:text-[#0F172A]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            指挥室
          </button>
          <button
            type="button"
            onClick={() => setActiveView('terminal')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-medium transition ${
              activeView === 'terminal'
                ? 'bg-[#E0ECFF] text-[#2563EB]'
                : 'text-[#334155] hover:bg-[#F3F5F8] hover:text-[#0F172A]'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            终端
            {sessions.length > 0 && (
              <span
                className={`rounded-full px-1.5 py-0 font-mono text-[10px] ${
                  activeView === 'terminal'
                    ? 'bg-[#2563EB]/15 text-[#2563EB]'
                    : 'bg-[#F1F5F9] text-[#64748B]'
                }`}
              >
                {sessions.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveView('swarm')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-medium transition ${
              activeView === 'swarm'
                ? 'bg-[#E0ECFF] text-[#2563EB]'
                : 'text-[#334155] hover:bg-[#F3F5F8] hover:text-[#0F172A]'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            看板
            {(swarmRun?.status === 'running' ||
              swarmRun?.status === 'planning') && (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2563EB]" />
            )}
          </button>
        </nav>

        {/* Right: Exactly 3 minimalist outline icon buttons */}
        <div className="flex flex-1 shrink-0 items-center justify-end gap-1">
          <button
            type="button"
            disabled={isUpdatingSafeMode}
            onClick={() => void handleToggleSafeMode()}
            aria-pressed={safeMode}
            aria-label={safeMode ? '安全模式已开启' : '安全模式已关闭'}
            title={
              safeMode
                ? '安全模式已开启：拦截自动确认/自动审批参数（点击关闭需二次确认）'
                : '安全模式已关闭：允许自动审批参数（点击立即重新开启）'
            }
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition disabled:opacity-50 ${
              safeMode
                ? 'text-[#334155] hover:bg-[#F3F5F8] hover:text-[#0F172A]'
                : 'bg-amber-50 text-amber-600 hover:bg-amber-100'
            }`}
          >
            {safeMode ? (
              <Shield className="h-[18px] w-[18px] stroke-[1.75]" />
            ) : (
              <ShieldAlert className="h-[18px] w-[18px] stroke-[1.75]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowMemoryModal(true)}
            aria-label="共享记忆 & MCP"
            title="共享记忆 & MCP Server 配置"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#334155] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
          >
            <Database className="h-[18px] w-[18px] stroke-[1.75]" />
          </button>

          <button
            type="button"
            onClick={() => setShowPersonAgentConfig(true)}
            aria-label="全局设置与总控配置"
            title={`总控配置 / API Key 自动识别（当前：${activePersonAgent?.name ?? '未选择'} · Workers ${workerSummary.ready}/${workerSummary.total}）`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#334155] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
          >
            <Settings className="h-[18px] w-[18px] stroke-[1.75]" />
          </button>
        </div>
      </header>

      {/* Dismissible Success Banner */}
      {successBanner && (
        <div className="mx-3 mt-2 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs text-emerald-800">
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
            <span className="truncate">{successBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessBanner(null)}
            aria-label="关闭成功提示"
            className="shrink-0 rounded p-0.5 text-emerald-600 transition hover:bg-emerald-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Dismissible Error Banner */}
      {errorBanner && (
        <div className="mx-3 mt-2 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-xs text-rose-800">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
            <span className="truncate">{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="关闭错误提示"
            className="shrink-0 rounded p-0.5 text-rose-500 transition hover:bg-rose-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Three-Column Rounded Layout */}
      <main className="flex min-h-0 min-w-0 flex-1 gap-3 overflow-hidden p-3">
        <AgentStatusSidebar
          registry={registry}
          detectedTools={detectedTools}
          isRefreshing={isRefreshing}
          onRefreshEnv={handleRefreshEnv}
          onSetActivePersonAgent={handleSetActivePersonAgent}
          onUpdateAgentPath={handleUpdateAgentPath}
          onUpsertPersonAgent={handleUpsertPersonAgent}
          onDeletePersonAgent={handleDeletePersonAgent}
          onUpsertWorkerAgent={handleUpsertWorkerAgent}
          onDeleteWorkerAgent={handleDeleteWorkerAgent}
          onLaunchAgent={handleLaunchAgent}
          onOpenExternal={handleOpenExternal}
          onHandoffToWorker={handleHandoffToWorker}
          quotaStatuses={quotaStatusMap}
          probingAgentId={probingAgentId}
          onProbeAgentQuota={handleProbeAgentQuota}
          onClearCooldown={handleClearCooldown}
          onOpenPersonAgentConfig={() => setShowPersonAgentConfig(true)}
          onOpenWebBridge={undefined}
          repoStatus={repoStatus}
          onSelectRepoDirectory={() => void handleSelectRepoDirectory()}
          onOpenAuditLog={() => setShowAuditModal(true)}
          onToggleRightPanel={() => setShowGitPanel((prev) => !prev)}
          showRightPanel={showGitPanel}
        />

        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          {activeView === 'chat' ? (
            <UnifiedChat
              registry={registry}
              detectedTools={detectedTools}
              chatState={chatState}
              defaultCwd={workspacePath}
              onSetActivePersonAgent={handleSetActivePersonAgent}
              onSetRoutingMode={(mode) => {
                void handleSetRoutingMode(mode);
              }}
              onSendMessage={handleSendChatMessage}
              onSendWorkerInput={handleSendWorkerInput}
              onCancelRun={handleCancelChatRun}
              onClearSession={handleClearChatSession}
              onOpenInFullTerminal={(sessionId) => {
                void handleOpenInFullTerminal(sessionId);
              }}
              onInspectWorktree={handleInspectWorktree}
              onRequestHandoff={handleRequestHandoff}
              onApproveDispatch={handleApproveDispatch}
              onRejectDispatch={handleRejectDispatch}
              onBuildManualBridgePacket={handleBuildManualBridgePacket}
              onSubmitManualBridgeReply={handleSubmitManualBridgeReply}
              onOpenPersonAgentConfig={() => setShowPersonAgentConfig(true)}
              clipboardWatchEnabled={clipboardWatchEnabled}
              onToggleClipboardWatch={handleToggleClipboardWatch}
              onCopyBridgeContext={handleCopyBridgeContext}
              onPasteBridgeClipboard={() =>
                handlePasteBridgeClipboard(
                  `${WEB_BRIDGE_URLS[webBridgeProvider].label} 网页桥接`,
                )
              }
              onRecordOutboundClipboard={handleRecordOutboundClipboard}
              onOpenWebBridgeTab={undefined}
              activeBridgeProvider={webBridgeProvider}
              clipboardSuggestion={null}
              onAcceptClipboardSuggestion={undefined}
              onDismissClipboardSuggestion={undefined}
              onAttachClipboardSuggestionToComposer={undefined}
              onCreateConversation={handleCreateConversation}
              onSwitchConversation={handleSwitchConversation}
              onRenameConversation={handleRenameConversation}
              onDeleteConversation={handleDeleteConversation}
              onPickConversationWorkspace={handlePickConversationWorkspace}
            />
          ) : activeView === 'swarm' ? (
            <SwarmBoard
              registry={registry}
              detectedTools={detectedTools}
              quotaStatuses={quotaStatusMap}
              swarmRun={swarmRun}
              workspacePath={workspacePath}
              onStartSwarm={handleStartSwarm}
              onCancelSwarm={handleCancelSwarm}
              onClearSwarm={handleClearSwarm}
              onInspectWorktree={handleInspectWorktree}
              onOpenInFullTerminal={(sessionId) => {
                void handleOpenInFullTerminal(sessionId);
              }}
            />
          ) : (
            <TerminalView
              sessions={sessions}
              activeSessionId={activeSessionId}
              registry={registry}
              detectedTools={detectedTools}
              onSelectSession={setActiveSessionId}
              onCloseTab={handleCloseTab}
              onKillSession={handleKillSession}
              onOpenShell={handleOpenShell}
              onLaunchAgent={handleLaunchAgent}
            />
          )}
        </div>

        {showGitPanel && (
          <GitWorkbenchPanel
            repoPath={workspacePath}
            repoStatus={repoStatus}
            worktrees={worktrees}
            selectedWorktreePath={selectedWorktreePath}
            gitHistory={gitHistory}
            isGitLoading={isGitLoading}
            activeTab={activeGitTab}
            onTabChange={setActiveGitTab}
            onSelectWorktree={setSelectedWorktreePath}
            onSelectRepoDirectory={() => {
              void handleSelectRepoDirectory();
            }}
            onRefreshGit={() => refreshGitData(workspacePath)}
            onError={showError}
            onSuccess={showSuccess}
            onCollapse={() => setShowGitPanel(false)}
            webBridgeProvider={webBridgeProvider}
            onWebBridgeProviderChange={setWebBridgeProvider}
            clipboardWatchEnabled={clipboardWatchEnabled}
            onToggleClipboardWatch={handleToggleClipboardWatch}
            isBridgeBusy={isBridgeBusy}
            onCopyBridgeContext={handleCopyBridgeContext}
            onPasteBridgeClipboard={handlePasteBridgeClipboard}
            onSubmitBridgeText={handleSubmitBridgeText}
            onOpenExternal={(url) => void handleOpenExternal(url)}
            gitRemote={gitRemote}
            onCloneGitHubRepo={handleCloneGitHubRepo}
            onBindGitHubRemote={handleBindGitHubRemote}
          />
        )}
      </main>

      <ManualHandoffModal
        isOpen={handoffModalState.isOpen}
        projectPath={workspacePath}
        workers={registry?.workerAgents ?? []}
        detectedTools={detectedTools}
        initialTargetWorkerId={handoffModalState.initialTargetWorkerId}
        sourceMessage={handoffModalState.sourceMessage}
        lastExecutorName={chatState.lastExecutor?.agentName ?? null}
        isBusy={chatState.isBusy}
        onClose={handleCloseHandoffModal}
        onConfirm={handleConfirmHandoff}
      />

      <MemoryAndMcpModal
        isOpen={showMemoryModal}
        projectPath={workspacePath}
        onClose={() => setShowMemoryModal(false)}
        onSuccess={showSuccess}
        onError={showError}
      />

      <AuditLogModal
        isOpen={showAuditModal}
        quotaStatuses={quotaStatuses}
        probingAgentId={probingAgentId}
        onProbeQuota={handleProbeAgentQuota}
        onClearCooldown={handleClearCooldown}
        onOpenExternal={handleOpenExternal}
        onClose={() => setShowAuditModal(false)}
      />

      <CircuitBreakerModal
        event={circuitAlertEvent}
        onInspectTerminal={(sessionId) => {
          void handleInspectCircuitTerminal(sessionId);
        }}
        onDismiss={() => setCircuitAlertEvent(null)}
      />

      <PersonAgentConfigModal
        isOpen={showPersonAgentConfig}
        registry={registry}
        onClose={() => setShowPersonAgentConfig(false)}
        onRegistryUpdated={(nextRegistry) => setRegistry(nextRegistry)}
        onUpsertPersonAgent={handleUpsertPersonAgent}
        onSetActivePersonAgent={(id) => {
          void handleSetActivePersonAgent(id);
        }}
        onSuccess={showSuccess}
        onError={showError}
      />
    </div>
  );
}
