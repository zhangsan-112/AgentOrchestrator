import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderCog,
  GitBranch,
  LogIn,
  PanelRightOpen,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  AgentQuotaStatus,
  AgentRegistrySnapshot,
  DetectedTool,
  GitRepoStatus,
  PersonAgentConfig,
  PersonAgentProviderType,
  WorkerAgentConfig,
} from '../../shared/types';
import { AgentBrandIcon } from './AgentBrandIcon';

export interface AgentStatusSidebarProps {
  registry: AgentRegistrySnapshot | null;
  detectedTools: Record<string, DetectedTool>;
  isRefreshing: boolean;
  onRefreshEnv: () => void;
  onSetActivePersonAgent: (id: string) => void;
  onUpdateAgentPath: (
    kind: 'person' | 'worker',
    id: string,
    customPath: string,
  ) => Promise<void>;
  onUpsertPersonAgent: (agent: PersonAgentConfig) => Promise<void>;
  onDeletePersonAgent: (id: string) => Promise<void>;
  onUpsertWorkerAgent: (agent: WorkerAgentConfig) => Promise<void>;
  onDeleteWorkerAgent: (id: string) => Promise<void>;
  onLaunchAgent: (
    kind: 'person' | 'worker',
    agentId: string,
    mode: 'interactive' | 'login',
  ) => Promise<void>;
  onOpenExternal: (url: string) => Promise<void>;
  onHandoffToWorker?: (workerId: string) => void;
  quotaStatuses?: Record<string, AgentQuotaStatus>;
  probingAgentId?: string | null;
  onProbeAgentQuota?: (agentId: string) => Promise<void>;
  onClearCooldown?: (agentId: string) => Promise<void>;
  onOpenPersonAgentConfig?: () => void;
  onOpenWebBridge?: (provider: 'gemini' | 'chatgpt') => void;
  repoStatus?: GitRepoStatus | null;
  onSelectRepoDirectory?: () => void;
  onOpenAuditLog?: () => void;
  onToggleRightPanel?: () => void;
  showRightPanel?: boolean;
}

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

function formatCooldownCountdown(
  cooldownUntil: string | null | undefined,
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

function getQuotaTooltip(quota: AgentQuotaStatus): string {
  return [
    `今日: ${quota.todayCalls} 次（成功 ${quota.todaySuccess} / 失败 ${quota.todayFailed}，时长 ${formatDuration(quota.todayDurationMs)}）`,
    `本周: ${quota.weekCalls} 次（成功 ${quota.weekSuccess} / 失败 ${quota.weekFailed}，累计 ${formatDuration(quota.weekDurationMs)}）`,
    quota.cooldownReason ? `冷却原因: ${quota.cooldownReason}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

export function findDetectedTool(
  agent: { id: string; command: string },
  detectedTools: Record<string, DetectedTool>,
): DetectedTool | undefined {
  return detectedTools[agent.id] ?? detectedTools[agent.command];
}

function parseSpaceArgs(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const matches = trimmed.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  return matches.map((token) => token.replace(/^"(.*)"$/, '$1'));
}

function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function getModeBadge(providerType: PersonAgentProviderType): string {
  if (providerType === 'official-api') return 'API';
  if (providerType === 'manual-bridge') return '桥接';
  return 'CLI';
}

export function AgentStatusSidebar({
  registry,
  detectedTools,
  isRefreshing,
  onRefreshEnv,
  onSetActivePersonAgent,
  onUpdateAgentPath,
  onUpsertPersonAgent,
  onDeletePersonAgent,
  onUpsertWorkerAgent,
  onDeleteWorkerAgent,
  onLaunchAgent,
  onOpenExternal,
  onHandoffToWorker,
  quotaStatuses,
  probingAgentId,
  onProbeAgentQuota,
  onClearCooldown,
  onOpenPersonAgentConfig,
  onOpenWebBridge,
  repoStatus,
  onSelectRepoDirectory,
  onOpenAuditLog,
  onToggleRightPanel,
  showRightPanel = true,
}: AgentStatusSidebarProps) {
  const [mainGroupOpen, setMainGroupOpen] = useState(true);
  const [workerGroupOpen, setWorkerGroupOpen] = useState(true);
  const [expandedPersonId, setExpandedPersonId] = useState<string | null>(null);
  const [expandedWorkerId, setExpandedWorkerId] = useState<string | null>(null);

  const [editingPersonPathId, setEditingPersonPathId] = useState<string | null>(
    null,
  );
  const [personPathDraft, setPersonPathDraft] = useState('');

  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [workerConfigDraft, setWorkerConfigDraft] = useState({
    customPath: '',
    defaultArgs: '',
    roles: '',
    quotaCommand: '',
    billingUrl: '',
  });

  const [showAddPerson, setShowAddPerson] = useState(false);
  const [newPerson, setNewPerson] = useState<{
    id: string;
    name: string;
    description: string;
    providerType: PersonAgentProviderType;
    command: string;
    defaultArgs: string;
    loginArgs: string;
    customPath: string;
    apiBaseUrl: string;
    apiModel: string;
    apiKeyEnvVar: string;
  }>({
    id: '',
    name: '',
    description: '',
    providerType: 'cli',
    command: '',
    defaultArgs: '',
    loginArgs: 'login',
    customPath: '',
    apiBaseUrl: '',
    apiModel: '',
    apiKeyEnvVar: '',
  });

  const [showAddWorker, setShowAddWorker] = useState(false);
  const [newWorker, setNewWorker] = useState({
    id: '',
    name: '',
    description: '',
    command: '',
    customPath: '',
    defaultArgs: '',
    loginArgs: 'login',
    roles: '',
    quotaCommand: '',
    billingUrl: '',
  });

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasActiveCooldown = useMemo(() => {
    if (!quotaStatuses) return false;
    return Object.values(quotaStatuses).some(
      (s) => s.health === 'cooldown' && Boolean(s.cooldownUntil),
    );
  }, [quotaStatuses]);

  useEffect(() => {
    if (!hasActiveCooldown) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveCooldown]);

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const togglePersonPathEditor = (agent: PersonAgentConfig) => {
    if (editingPersonPathId === agent.id) {
      setEditingPersonPathId(null);
      return;
    }
    setEditingPersonPathId(agent.id);
    setPersonPathDraft(agent.customPath ?? '');
  };

  const toggleWorkerEditor = (worker: WorkerAgentConfig) => {
    if (editingWorkerId === worker.id) {
      setEditingWorkerId(null);
      return;
    }
    setEditingWorkerId(worker.id);
    setWorkerConfigDraft({
      customPath: worker.customPath ?? '',
      defaultArgs: worker.defaultArgs.join(' '),
      roles: worker.roles.join(', '),
      quotaCommand: worker.quotaCommand ?? '',
      billingUrl: worker.billingUrl ?? '',
    });
  };

  const handleSavePersonPath = async (agentId: string) => {
    await runBusy(`person-path-${agentId}`, async () => {
      await onUpdateAgentPath('person', agentId, personPathDraft.trim());
      setEditingPersonPathId(null);
    });
  };

  const handleCreatePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = newPerson.id.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const name = newPerson.name.trim();
    if (!id || !name) return;

    await runBusy('add-person', async () => {
      await onUpsertPersonAgent({
        id,
        name,
        description: newPerson.description.trim() || '自定义总控 Agent',
        providerType: newPerson.providerType,
        command: newPerson.command.trim(),
        defaultArgs: parseSpaceArgs(newPerson.defaultArgs),
        loginArgs: parseSpaceArgs(newPerson.loginArgs),
        customPath: newPerson.customPath.trim() || undefined,
        apiBaseUrl: newPerson.apiBaseUrl.trim() || undefined,
        apiModel: newPerson.apiModel.trim() || undefined,
        apiKeyEnvVar: newPerson.apiKeyEnvVar.trim() || undefined,
        builtIn: false,
      });
      setNewPerson({
        id: '',
        name: '',
        description: '',
        providerType: 'cli',
        command: '',
        defaultArgs: '',
        loginArgs: 'login',
        customPath: '',
        apiBaseUrl: '',
        apiModel: '',
        apiKeyEnvVar: '',
      });
      setShowAddPerson(false);
    });
  };

  const handleCreateWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = newWorker.id.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const name = newWorker.name.trim();
    if (!id || !name) return;

    await runBusy('add-worker', async () => {
      await onUpsertWorkerAgent({
        id,
        name,
        description: newWorker.description.trim() || '自定义执行层 Agent',
        command: newWorker.command.trim() || id,
        customPath: newWorker.customPath.trim() || undefined,
        defaultArgs: parseSpaceArgs(newWorker.defaultArgs),
        loginArgs: parseSpaceArgs(newWorker.loginArgs),
        roles: parseCommaList(newWorker.roles),
        quotaCommand: newWorker.quotaCommand.trim() || undefined,
        billingUrl: newWorker.billingUrl.trim() || undefined,
        enabled: true,
        builtIn: false,
      });
      setNewWorker({
        id: '',
        name: '',
        description: '',
        command: '',
        customPath: '',
        defaultArgs: '',
        loginArgs: 'login',
        roles: '',
        quotaCommand: '',
        billingUrl: '',
      });
      setShowAddWorker(false);
    });
  };

  const handleSaveWorkerConfig = async (worker: WorkerAgentConfig) => {
    await runBusy(`save-worker-${worker.id}`, async () => {
      const nextPath = workerConfigDraft.customPath.trim();
      if (nextPath !== (worker.customPath ?? '')) {
        await onUpdateAgentPath('worker', worker.id, nextPath);
      }
      await onUpsertWorkerAgent({
        ...worker,
        customPath: nextPath || undefined,
        defaultArgs: parseSpaceArgs(workerConfigDraft.defaultArgs),
        roles: parseCommaList(workerConfigDraft.roles),
        quotaCommand: workerConfigDraft.quotaCommand.trim() || undefined,
        billingUrl: workerConfigDraft.billingUrl.trim() || undefined,
      });
      setEditingWorkerId(null);
    });
  };

  const activeMainAgent = useMemo(() => {
    if (!registry) return null;
    return (
      registry.personAgents.find(
        (a) => a.id === registry.activePersonAgentId,
      ) ?? null
    );
  }, [registry]);

  const orderedMainAgents = useMemo(() => {
    if (!registry) return [];
    const active = registry.personAgents.filter(
      (a) => a.id === registry.activePersonAgentId,
    );
    const others = registry.personAgents.filter(
      (a) => a.id !== registry.activePersonAgentId,
    );
    return [...active, ...others];
  }, [registry]);

  const gitBranchLabel = repoStatus?.isGitRepo
    ? repoStatus.currentBranch || 'main'
    : '未初始化';
  const gitSyncLabel = !repoStatus?.isGitRepo
    ? '非 Git 目录'
    : repoStatus.isDirty
      ? '有未提交改动'
      : 'Git 已同步';
  const gitDotColor = !repoStatus?.isGitRepo
    ? 'bg-[#94A3B8]'
    : repoStatus.isDirty
      ? 'bg-[#F59E0B]'
      : 'bg-[#10B981]';

  return (
    <aside className="flex h-full w-[252px] shrink-0 flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      {/* Scrollable compact list */}
      <div className="flex-1 space-y-5 overflow-y-auto px-3 py-3.5">
        {/* MainAgent 总控 Group */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => setMainGroupOpen((v) => !v)}
              className="flex items-center gap-1.5 text-[12px] font-semibold tracking-tight text-[#0F172A] hover:text-[#2563EB]"
            >
              <span>MainAgent 总控</span>
            </button>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={onRefreshEnv}
                disabled={isRefreshing}
                title="刷新本机 CLI 环境探测"
                className="rounded p-1 text-[#94A3B8] transition hover:bg-[#F3F5F8] hover:text-[#334155] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isRefreshing ? 'animate-spin text-[#2563EB]' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMainGroupOpen(true);
                  setShowAddPerson((v) => !v);
                }}
                title="添加自定义总控"
                className="rounded p-1 text-[#94A3B8] transition hover:bg-[#F3F5F8] hover:text-[#334155]"
              >
                {showAddPerson ? (
                  <X className="h-3 w-3" />
                ) : (
                  <Plus className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setMainGroupOpen((v) => !v)}
                aria-label="折叠或展开 MainAgent 分组"
                className="rounded p-1 text-[#64748B] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
              >
                {mainGroupOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {mainGroupOpen && (
            <div className="space-y-1.5">
              {showAddPerson && (
                <form
                  onSubmit={(e) => void handleCreatePerson(e)}
                  className="mb-2 space-y-2 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-2.5 text-[11px]"
                >
                  <input
                    value={newPerson.id}
                    onChange={(e) =>
                      setNewPerson((p) => ({ ...p, id: e.target.value }))
                    }
                    placeholder="ID（如 custom-lead）"
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                    required
                  />
                  <input
                    value={newPerson.name}
                    onChange={(e) =>
                      setNewPerson((p) => ({ ...p, name: e.target.value }))
                    }
                    placeholder="显示名称"
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                    required
                  />
                  <div className="grid grid-cols-3 gap-1">
                    {(['cli', 'official-api', 'manual-bridge'] as const).map(
                      (mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            setNewPerson((p) => ({ ...p, providerType: mode }))
                          }
                          className={`rounded-md border px-1.5 py-1 text-[10px] font-medium transition ${
                            newPerson.providerType === mode
                              ? 'border-[#2563EB]/40 bg-[#EFF6FF] text-[#2563EB]'
                              : 'border-[#E5E7EB] bg-white text-[#64748B]'
                          }`}
                        >
                          {mode === 'cli'
                            ? 'CLI'
                            : mode === 'official-api'
                              ? 'API'
                              : '桥接'}
                        </button>
                      ),
                    )}
                  </div>
                  {newPerson.providerType === 'cli' && (
                    <input
                      value={newPerson.command}
                      onChange={(e) =>
                        setNewPerson((p) => ({ ...p, command: e.target.value }))
                      }
                      placeholder="CLI 命令（如 agy）"
                      className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 font-mono text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                    />
                  )}
                  {newPerson.providerType === 'official-api' && (
                    <>
                      <input
                        value={newPerson.apiBaseUrl}
                        onChange={(e) =>
                          setNewPerson((p) => ({
                            ...p,
                            apiBaseUrl: e.target.value,
                          }))
                        }
                        placeholder="HTTPS Base URL"
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 font-mono text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                      />
                      <input
                        value={newPerson.apiModel}
                        onChange={(e) =>
                          setNewPerson((p) => ({
                            ...p,
                            apiModel: e.target.value,
                          }))
                        }
                        placeholder="模型名称"
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 font-mono text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                      />
                    </>
                  )}
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowAddPerson(false)}
                      className="rounded-md px-2 py-1 text-[10px] text-[#64748B] hover:bg-[#EDF0F5]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busyKey === 'add-person'}
                      className="rounded-md bg-[#2563EB] px-2.5 py-1 text-[10px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      保存
                    </button>
                  </div>
                </form>
              )}

              {orderedMainAgents.map((agent) => {
                const isActive = registry?.activePersonAgentId === agent.id;
                const isApi = agent.providerType === 'official-api';
                const isBridge = agent.providerType === 'manual-bridge';
                const isNonCli = isApi || isBridge;
                const tool = !isNonCli
                  ? findDetectedTool(agent, detectedTools)
                  : undefined;
                const isReady = isNonCli ? true : Boolean(tool?.available);
                const quota = !isNonCli ? quotaStatuses?.[agent.id] : undefined;
                const cooldownText =
                  quota?.health === 'cooldown'
                    ? formatCooldownCountdown(quota.cooldownUntil, nowMs)
                    : null;
                const isExpanded = expandedPersonId === agent.id;

                const dotClass = isBridge
                  ? 'bg-[#8B5CF6]'
                  : isApi
                    ? 'bg-[#10B981]'
                    : !isReady
                      ? 'bg-[#CBD5E1]'
                      : quota?.health === 'cooldown'
                        ? 'animate-pulse bg-rose-500'
                        : quota?.health === 'near-limit'
                          ? 'bg-amber-500'
                          : 'bg-[#10B981]';

                const statusText = isBridge
                  ? isActive
                    ? '指挥中 · 网页桥接'
                    : '桥接就绪'
                  : isApi
                    ? isActive
                      ? '指挥中 · API 就绪'
                      : 'API 已配置'
                    : !isReady
                      ? '未检测到 CLI'
                      : quota?.health === 'cooldown'
                        ? `限流冷却${cooldownText ? ` ${cooldownText}` : ''}`
                        : quota?.health === 'near-limit'
                          ? '接近上限'
                          : isActive
                            ? '指挥中 · 运行良好'
                            : '就绪 · 低负载';

                return (
                  <div
                    key={agent.id}
                    className={`rounded-xl border transition ${
                      isActive
                        ? 'border-[#E5E7EB] bg-[#F8FAFC]'
                        : 'border-transparent bg-white hover:bg-[#F3F5F8]/80'
                    }`}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        setExpandedPersonId((prev) =>
                          prev === agent.id ? null : agent.id,
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedPersonId((prev) =>
                            prev === agent.id ? null : agent.id,
                          );
                        }
                      }}
                      className="flex cursor-pointer items-center gap-2 px-2 py-2"
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`}
                      />
                      <AgentBrandIcon
                        id={agent.id}
                        name={agent.name}
                        size={26}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-[#0F172A]">
                            {agent.name
                              .replace(/\s*\(总控\)\s*$/, '')
                              .replace(/\s*\(网页桥接\)\s*$/, '')}
                          </span>
                          <span className="shrink-0 rounded border border-[#E5E7EB] bg-[#F1F5F9] px-1.5 py-0 font-mono text-[9px] font-medium text-[#64748B]">
                            {getModeBadge(agent.providerType)}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-[#64748B]">
                          {statusText}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isBridge && onOpenWebBridge) {
                            const prov = agent.id.toLowerCase().includes('chatgpt')
                              ? 'chatgpt'
                              : 'gemini';
                            onSetActivePersonAgent(agent.id);
                            onOpenWebBridge(prov);
                            return;
                          }
                          if (onOpenPersonAgentConfig) {
                            onOpenPersonAgentConfig();
                          } else {
                            setExpandedPersonId((prev) =>
                              prev === agent.id ? null : agent.id,
                            );
                          }
                        }}
                        title={
                          isBridge
                            ? '切换并打开右侧网页桥接'
                            : '总控配置与 API Key 自动识别'
                        }
                        className="shrink-0 rounded-md p-1 text-[#64748B] transition hover:bg-[#E5E7EB]/60 hover:text-[#0F172A]"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="space-y-2 border-t border-[#E5E7EB] px-2.5 py-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#64748B]">
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => onSetActivePersonAgent(agent.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-medium text-[#2563EB] hover:bg-[#DBEAFE]"
                            >
                              <Check className="h-3 w-3" />
                              设为当前总控
                            </button>
                          )}
                          {isActive && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                              当前主控
                            </span>
                          )}
                          {!isNonCli && quota && (
                            <span
                              title={getQuotaTooltip(quota)}
                              className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-mono text-[9px] text-[#475569]"
                            >
                              今日 {quota.todayCalls} 次
                            </span>
                          )}
                          {!isNonCli && tool?.version && (
                            <span className="truncate font-mono text-[9px] text-[#94A3B8]">
                              {tool.version}
                            </span>
                          )}
                        </div>

                        <div
                          className="truncate font-mono text-[10px] text-[#94A3B8]"
                          title={
                            isBridge
                              ? '手工桥接（零风控复制粘贴）'
                              : isApi
                                ? agent.apiBaseUrl || 'Official API'
                                : tool?.resolvedPath ||
                                  agent.customPath ||
                                  `未找到: ${agent.command}`
                          }
                        >
                          {isBridge
                            ? '手工桥接（零风控复制粘贴）'
                            : isApi
                              ? `${agent.apiBaseUrl || 'Official API'}`
                              : tool?.resolvedPath ||
                                agent.customPath ||
                                `未找到可执行文件 (${agent.command})`}
                        </div>

                        {isApi && (
                          <div className="flex items-center gap-1.5">
                            {agent.availableModels &&
                            agent.availableModels.length > 0 ? (
                              <select
                                value={agent.apiModel ?? agent.availableModels[0]}
                                aria-label={`切换 ${agent.name} 模型`}
                                onChange={(e) => {
                                  const nextModel = e.target.value;
                                  void onUpsertPersonAgent({
                                    ...agent,
                                    apiModel: nextModel,
                                  });
                                }}
                                className="min-w-0 flex-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-1 font-mono text-[10px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                              >
                                {agent.availableModels.map((m) => (
                                  <option key={m} value={m}>
                                    {m}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="font-mono text-[10px] text-[#475569]">
                                模型：{agent.apiModel || '未选择'}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            disabled={isNonCli || !isReady}
                            title={
                              isNonCli
                                ? '当前为非 CLI 模式，无需终端登录'
                                : !isReady
                                  ? `未检测到 ${agent.command}，请先安装或点击「路径」配置`
                                  : `在终端执行 ${agent.name} 官方登录`
                            }
                            onClick={() =>
                              void onLaunchAgent('person', agent.id, 'login')
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#334155] hover:bg-[#F3F5F8] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <LogIn className="h-2.5 w-2.5" />
                            官方登录
                          </button>
                          <button
                            type="button"
                            disabled={isNonCli || !isReady}
                            title={
                              isNonCli
                                ? '当前为非 CLI 模式，不支持终端启动'
                                : !isReady
                                  ? `未检测到 ${agent.command}`
                                  : `启动 ${agent.name} 交互式终端`
                            }
                            onClick={() =>
                              void onLaunchAgent(
                                'person',
                                agent.id,
                                'interactive',
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-medium text-[#2563EB] hover:bg-[#DBEAFE] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Play className="h-2.5 w-2.5" />
                            终端
                          </button>
                          {isBridge && onOpenWebBridge && (
                            <button
                              type="button"
                              onClick={() => {
                                const prov = agent.id
                                  .toLowerCase()
                                  .includes('chatgpt')
                                  ? 'chatgpt'
                                  : 'gemini';
                                onSetActivePersonAgent(agent.id);
                                onOpenWebBridge(prov);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-medium text-[#2563EB] hover:bg-[#DBEAFE]"
                            >
                              <ExternalLink className="h-2.5 w-2.5" />
                              打开网页
                            </button>
                          )}
                          {!isNonCli && (
                            <button
                              type="button"
                              onClick={() => togglePersonPathEditor(agent)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#475569] hover:bg-[#F3F5F8]"
                            >
                              <FolderCog className="h-2.5 w-2.5" />
                              路径
                            </button>
                          )}
                          {!isNonCli && quota && onProbeAgentQuota && (
                            <button
                              type="button"
                              disabled={
                                !quota.quotaCommand ||
                                probingAgentId === agent.id
                              }
                              onClick={() => void onProbeAgentQuota(agent.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#475569] hover:bg-[#F3F5F8] disabled:opacity-40"
                            >
                              <RefreshCw
                                className={`h-2.5 w-2.5 ${probingAgentId === agent.id ? 'animate-spin' : ''}`}
                              />
                              额度
                            </button>
                          )}
                          {!isNonCli &&
                            quota?.health === 'cooldown' &&
                            onClearCooldown && (
                              <button
                                type="button"
                                onClick={() => void onClearCooldown(agent.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] text-rose-600 hover:bg-rose-100"
                              >
                                <Unlock className="h-2.5 w-2.5" />
                                解除冷却
                              </button>
                            )}
                          {!agent.builtIn && (
                            <button
                              type="button"
                              onClick={() => void onDeletePersonAgent(agent.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-600 hover:bg-rose-100"
                              title="删除自定义总控"
                            >
                              <Trash2 className="h-2.5 w-2.5" />
                            </button>
                          )}
                        </div>

                        {editingPersonPathId === agent.id && (
                          <div className="flex items-center gap-1 pt-1">
                            <input
                              value={personPathDraft}
                              onChange={(e) =>
                                setPersonPathDraft(e.target.value)
                              }
                              placeholder="自定义 CLI 路径"
                              className="min-w-0 flex-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-1 font-mono text-[10px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={busyKey === `person-path-${agent.id}`}
                              onClick={() => void handleSavePersonPath(agent.id)}
                              className="rounded-md bg-[#2563EB] px-2 py-1 text-[10px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                            >
                              保存
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {!activeMainAgent && (
                <div className="px-2 py-2 text-[11px] text-[#94A3B8]">
                  暂未选择总控 Agent
                </div>
              )}
            </div>
          )}
        </section>

        {/* Worker Agents 执行层 Group */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => setWorkerGroupOpen((v) => !v)}
              className="text-[12px] font-semibold tracking-tight text-[#0F172A] hover:text-[#2563EB]"
            >
              Worker Agents 执行层
            </button>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => {
                  setWorkerGroupOpen(true);
                  setShowAddWorker((v) => !v);
                }}
                title="添加自定义 Worker"
                className="rounded p-1 text-[#94A3B8] transition hover:bg-[#F3F5F8] hover:text-[#334155]"
              >
                {showAddWorker ? (
                  <X className="h-3 w-3" />
                ) : (
                  <Plus className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setWorkerGroupOpen((v) => !v)}
                aria-label="折叠或展开 Worker 分组"
                className="rounded p-1 text-[#64748B] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
              >
                {workerGroupOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {workerGroupOpen && (
            <div className="space-y-1">
              {showAddWorker && (
                <form
                  onSubmit={(e) => void handleCreateWorker(e)}
                  className="mb-2 space-y-2 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-2.5 text-[11px]"
                >
                  <input
                    value={newWorker.id}
                    onChange={(e) =>
                      setNewWorker((w) => ({ ...w, id: e.target.value }))
                    }
                    placeholder="ID（如 gemini-cli）"
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                    required
                  />
                  <input
                    value={newWorker.name}
                    onChange={(e) =>
                      setNewWorker((w) => ({ ...w, name: e.target.value }))
                    }
                    placeholder="显示名称"
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                    required
                  />
                  <input
                    value={newWorker.command}
                    onChange={(e) =>
                      setNewWorker((w) => ({ ...w, command: e.target.value }))
                    }
                    placeholder="CLI 命令"
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 font-mono text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                  />
                  <input
                    value={newWorker.roles}
                    onChange={(e) =>
                      setNewWorker((w) => ({ ...w, roles: e.target.value }))
                    }
                    placeholder="角色标签（逗号分隔）"
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowAddWorker(false)}
                      className="rounded-md px-2 py-1 text-[10px] text-[#64748B] hover:bg-[#EDF0F5]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busyKey === 'add-worker'}
                      className="rounded-md bg-[#2563EB] px-2.5 py-1 text-[10px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      保存
                    </button>
                  </div>
                </form>
              )}

              {registry?.workerAgents.map((worker) => {
                const tool = findDetectedTool(worker, detectedTools);
                const isReady = Boolean(tool?.available);
                const isEnabled = worker.enabled !== false;
                const quota = quotaStatuses?.[worker.id];
                const effectiveQuotaCommand =
                  quota?.quotaCommand ?? worker.quotaCommand;
                const cooldownText =
                  quota?.health === 'cooldown'
                    ? formatCooldownCountdown(quota.cooldownUntil, nowMs)
                    : null;
                const isExpanded = expandedWorkerId === worker.id;
                const displayPath =
                  tool?.resolvedPath || worker.customPath || null;

                const dotClass = !isEnabled
                  ? 'bg-[#CBD5E1]'
                  : !isReady
                    ? 'bg-[#CBD5E1]'
                    : quota?.health === 'cooldown'
                      ? 'animate-pulse bg-rose-500'
                      : quota?.health === 'near-limit'
                        ? 'bg-amber-500'
                        : 'bg-[#10B981]';

                const subtitle = !isEnabled
                  ? '已禁用 · 不参与派单'
                  : !isReady
                    ? '未检测到 CLI'
                    : quota?.health === 'cooldown'
                      ? `限流冷却${cooldownText ? ` ${cooldownText}` : ''}`
                      : quota?.health === 'near-limit'
                        ? '接近上限'
                        : tool?.version
                          ? `已安装 · ${tool.version}`
                          : '已安装 · 就绪';

                const handleToggleEnabled = () => {
                  void onUpsertWorkerAgent({
                    ...worker,
                    enabled: !isEnabled,
                  });
                };

                return (
                  <div
                    key={worker.id}
                    className={`rounded-xl border transition ${
                      !isEnabled ? 'opacity-65' : ''
                    } ${
                      isExpanded
                        ? 'border-[#E5E7EB] bg-[#F8FAFC]'
                        : 'border-transparent bg-white hover:bg-[#F3F5F8]/80'
                    }`}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        setExpandedWorkerId((prev) =>
                          prev === worker.id ? null : worker.id,
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedWorkerId((prev) =>
                            prev === worker.id ? null : worker.id,
                          );
                        }
                      }}
                      className="flex cursor-pointer items-center gap-2 px-2 py-2"
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`}
                      />
                      <AgentBrandIcon
                        id={worker.id}
                        name={worker.name}
                        size={26}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-[#0F172A]">
                            {worker.name}
                          </span>
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0 font-mono text-[9px] font-medium ${
                              isEnabled
                                ? 'border-[#E5E7EB] bg-[#F1F5F9] text-[#64748B]'
                                : 'border-amber-200 bg-amber-50 text-amber-700'
                            }`}
                          >
                            {isEnabled ? 'CLI' : '禁用'}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-[#64748B]">
                          {subtitle}
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isEnabled}
                        aria-label={`${isEnabled ? '禁用' : '启用'} ${worker.name}`}
                        title={
                          isEnabled
                            ? `点击禁用 ${worker.name}（禁用后不再参与自动派单与 @ 点名）`
                            : `点击启用 ${worker.name}`
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleEnabled();
                        }}
                        className={`inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition ${
                          isEnabled
                            ? 'justify-end bg-[#10B981]'
                            : 'justify-start bg-[#CBD5E1]'
                        }`}
                      >
                        <span className="h-3 w-3 rounded-full bg-white shadow-xs" />
                      </button>
                      <button
                        type="button"
                        disabled={!isReady || !isEnabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onLaunchAgent('worker', worker.id, 'interactive');
                        }}
                        title={
                          !isEnabled
                            ? `${worker.name} 已禁用`
                            : !isReady
                              ? `未检测到 ${worker.command}，点击展开可手动指定路径`
                              : `启动 ${worker.name} 终端会话`
                        }
                        className="shrink-0 rounded-md p-1 text-[#475569] transition hover:bg-[#E5E7EB]/60 hover:text-[#2563EB] disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="space-y-2 border-t border-[#E5E7EB] px-2.5 py-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-1">
                          {worker.roles.map((r) => (
                            <span
                              key={r}
                              className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0 text-[9px] text-[#475569]"
                            >
                              {r}
                            </span>
                          ))}
                          {quota && (
                            <span
                              title={getQuotaTooltip(quota)}
                              className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0 font-mono text-[9px] text-[#2563EB]"
                            >
                              今日 {quota.todayCalls} 次
                            </span>
                          )}
                          {tool?.version && (
                            <span className="font-mono text-[9px] text-[#94A3B8]">
                              {tool.version}
                            </span>
                          )}
                        </div>

                        <div
                          className="truncate font-mono text-[10px] text-[#94A3B8]"
                          title={displayPath ?? `未找到: ${worker.command}`}
                        >
                          {displayPath ?? `未找到可执行文件 (${worker.command})`}
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={handleToggleEnabled}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                              isEnabled
                                ? 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            {isEnabled ? '禁用' : '启用'}
                          </button>
                          <button
                            type="button"
                            disabled={!isReady}
                            onClick={() =>
                              void onLaunchAgent('worker', worker.id, 'login')
                            }
                            title={
                              !isReady
                                ? `未检测到 ${worker.command}`
                                : `在终端执行 ${worker.name} 官方登录`
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#334155] hover:bg-[#F3F5F8] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <LogIn className="h-2.5 w-2.5" />
                            官方登录
                          </button>
                          {onHandoffToWorker && (
                            <button
                              type="button"
                              onClick={() => onHandoffToWorker(worker.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#475569] hover:bg-[#F3F5F8]"
                            >
                              <ArrowRightLeft className="h-2.5 w-2.5" />
                              接力
                            </button>
                          )}
                          {onProbeAgentQuota && (
                            <button
                              type="button"
                              disabled={
                                !effectiveQuotaCommand ||
                                probingAgentId === worker.id
                              }
                              onClick={() => void onProbeAgentQuota(worker.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#475569] hover:bg-[#F3F5F8] disabled:opacity-40"
                            >
                              <RefreshCw
                                className={`h-2.5 w-2.5 ${probingAgentId === worker.id ? 'animate-spin' : ''}`}
                              />
                              额度
                            </button>
                          )}
                          {worker.billingUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                void onOpenExternal(worker.billingUrl!)
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#475569] hover:bg-[#F3F5F8]"
                              title="打开官方额度页"
                            >
                              <ExternalLink className="h-2.5 w-2.5" />
                              账单
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleWorkerEditor(worker)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#475569] hover:bg-[#F3F5F8]"
                          >
                            <Settings2 className="h-2.5 w-2.5" />
                            配置
                          </button>
                          {quota?.health === 'cooldown' && onClearCooldown && (
                            <button
                              type="button"
                              onClick={() => void onClearCooldown(worker.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] text-rose-600 hover:bg-rose-100"
                            >
                              <Unlock className="h-2.5 w-2.5" />
                              解除冷却
                            </button>
                          )}
                          {!worker.builtIn && (
                            <button
                              type="button"
                              onClick={() => void onDeleteWorkerAgent(worker.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-600 hover:bg-rose-100"
                            >
                              <Trash2 className="h-2.5 w-2.5" />
                            </button>
                          )}
                        </div>

                        {editingWorkerId === worker.id && (
                          <div className="space-y-1.5 rounded-lg border border-[#E5E7EB] bg-white p-2">
                            <input
                              value={workerConfigDraft.customPath}
                              onChange={(e) =>
                                setWorkerConfigDraft((d) => ({
                                  ...d,
                                  customPath: e.target.value,
                                }))
                              }
                              placeholder="自定义 CLI 路径"
                              className="w-full rounded border border-[#E5E7EB] px-2 py-1 font-mono text-[10px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                            />
                            <input
                              value={workerConfigDraft.defaultArgs}
                              onChange={(e) =>
                                setWorkerConfigDraft((d) => ({
                                  ...d,
                                  defaultArgs: e.target.value,
                                }))
                              }
                              placeholder="默认参数（空格分隔）"
                              className="w-full rounded border border-[#E5E7EB] px-2 py-1 font-mono text-[10px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                            />
                            <input
                              value={workerConfigDraft.roles}
                              onChange={(e) =>
                                setWorkerConfigDraft((d) => ({
                                  ...d,
                                  roles: e.target.value,
                                }))
                              }
                              placeholder="擅长角色（逗号分隔）"
                              className="w-full rounded border border-[#E5E7EB] px-2 py-1 text-[10px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                            />
                            <input
                              value={workerConfigDraft.quotaCommand}
                              onChange={(e) =>
                                setWorkerConfigDraft((d) => ({
                                  ...d,
                                  quotaCommand: e.target.value,
                                }))
                              }
                              placeholder="额度探测命令（可选）"
                              className="w-full rounded border border-[#E5E7EB] px-2 py-1 font-mono text-[10px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                            />
                            <div className="flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setEditingWorkerId(null)}
                                className="rounded px-2 py-0.5 text-[10px] text-[#64748B] hover:bg-[#F3F5F8]"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `save-worker-${worker.id}`}
                                onClick={() =>
                                  void handleSaveWorkerConfig(worker)
                                }
                                className="rounded bg-[#2563EB] px-2 py-0.5 text-[10px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                              >
                                保存
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Fixed Status Bar */}
      <div className="flex shrink-0 items-center justify-between border-t border-[#E5E7EB] bg-white px-3 py-2.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onSelectRepoDirectory}
            title="点击切换工作目录 / Git 仓库"
            className="inline-flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#334155] transition hover:bg-[#F3F5F8]"
          >
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
            <span className="truncate">{gitBranchLabel}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-[#94A3B8]" />
          </button>
          <span className="h-3 w-px shrink-0 bg-[#E5E7EB]" />
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-[#059669]">
            <span className={`h-1.5 w-1.5 rounded-full ${gitDotColor}`} />
            <span className={!repoStatus?.isGitRepo ? 'text-[#64748B]' : repoStatus.isDirty ? 'text-amber-600' : 'text-[#059669]'}>
              {gitSyncLabel}
            </span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {!showRightPanel && onToggleRightPanel && (
            <button
              type="button"
              onClick={onToggleRightPanel}
              title="展开右侧审核面板"
              className="rounded-md p-1 text-[#64748B] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
            </button>
          )}
          {onOpenAuditLog && (
            <button
              type="button"
              onClick={onOpenAuditLog}
              title="查看本地审计日志与额度概览"
              aria-label="查看审计日志"
              className="rounded-md p-1 text-[#475569] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
            >
              <Activity className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
