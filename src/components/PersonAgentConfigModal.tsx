import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Radio,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AgentRegistrySnapshot,
  ApiKeyProbeResult,
  OfficialApiProvider,
  PersonAgentConfig,
  PersonAgentProviderType,
  SecretKeyMeta,
} from '../../shared/types';

export interface PersonAgentConfigModalProps {
  isOpen: boolean;
  registry: AgentRegistrySnapshot | null;
  onClose: () => void;
  onRegistryUpdated: (registry: AgentRegistrySnapshot) => void;
  onUpsertPersonAgent: (agent: PersonAgentConfig) => Promise<void>;
  onSetActivePersonAgent: (id: string) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const PROVIDER_META: Readonly<
  Record<OfficialApiProvider, { label: string; baseUrl: string }>
> = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  anthropic: { label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1' },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  xai: { label: 'xAI Grok', baseUrl: 'https://api.x.ai/v1' },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  custom: { label: '自定义 HTTPS', baseUrl: '' },
};

function inferClientPrefixHint(key: string): {
  label: string;
  provider: OfficialApiProvider | null;
  ambiguous: boolean;
} {
  const trimmed = key.trim();
  if (!trimmed) return { label: '支持 xai- / sk-ant- / AIza / sk-', provider: null, ambiguous: false };
  if (trimmed.startsWith('xai-')) {
    return { label: '识别前缀: xAI Grok 官方', provider: 'xai', ambiguous: false };
  }
  if (trimmed.startsWith('sk-ant-')) {
    return { label: '识别前缀: Anthropic 官方', provider: 'anthropic', ambiguous: false };
  }
  if (trimmed.startsWith('AIza')) {
    return { label: '识别前缀: Google Gemini 官方', provider: 'gemini', ambiguous: false };
  }
  if (trimmed.startsWith('sk-')) {
    return {
      label: '通用 sk- 前缀：可在下方切换 OpenAI / DeepSeek / 自定义官方地址',
      provider: 'openai',
      ambiguous: true,
    };
  }
  return {
    label: '未命中已知前缀：请选择厂商并填写官方 HTTPS Base URL',
    provider: 'custom',
    ambiguous: true,
  };
}

function normalizeDisplayMode(
  providerType: PersonAgentProviderType,
): 'official-cli' | 'official-api' | 'manual-bridge' {
  if (providerType === 'official-api') return 'official-api';
  if (providerType === 'manual-bridge') return 'manual-bridge';
  return 'official-cli';
}

export function PersonAgentConfigModal({
  isOpen,
  registry,
  onClose,
  onRegistryUpdated,
  onUpsertPersonAgent,
  onSetActivePersonAgent,
  onSuccess,
  onError,
}: PersonAgentConfigModalProps) {
  const [activeTab, setActiveTab] = useState<'apikey' | 'modes'>('apikey');

  // API key quick setup state
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [providerOverride, setProviderOverride] = useState<
    OfficialApiProvider | ''
  >('');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [isProbing, setIsProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<ApiKeyProbeResult | null>(
    null,
  );
  const [selectedModel, setSelectedModel] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [targetAgentId, setTargetAgentId] = useState('');
  const [isSavingKey, setIsSavingKey] = useState(false);
  const [secretMetas, setSecretMetas] = useState<SecretKeyMeta[]>([]);

  // Mode editor state for existing PersonAgents
  const [savingAgentId, setSavingAgentId] = useState<string | null>(null);
  const [modeDrafts, setModeDrafts] = useState<
    Record<
      string,
      {
        mode: 'official-cli' | 'official-api' | 'manual-bridge';
        command: string;
        customPath: string;
        apiProvider: OfficialApiProvider;
        apiBaseUrl: string;
        apiModel: string;
      }
    >
  >({});

  const prefixHint = useMemo(
    () => inferClientPrefixHint(apiKeyInput),
    [apiKeyInput],
  );
  const lastAutoProbedRef = useRef<string>('');
  const isProbingRef = useRef(false);
  isProbingRef.current = isProbing;

  // Auto-probe official /models shortly after the user pastes/enters a valid-looking API key.
  useEffect(() => {
    if (!isOpen || activeTab !== 'apikey') return;
    const cleanKey = apiKeyInput.trim();
    if (cleanKey.length < 20) return;
    const looksKnown =
      cleanKey.startsWith('sk-') ||
      cleanKey.startsWith('xai-') ||
      cleanKey.startsWith('AIza');
    if (!looksKnown) return;
    const probeFingerprint = `${cleanKey}|${providerOverride}|${customBaseUrl.trim()}`;
    if (lastAutoProbedRef.current === probeFingerprint) return;

    const timer = window.setTimeout(() => {
      const api = window.orchestrator?.personAgent;
      if (!api || isProbingRef.current) return;
      lastAutoProbedRef.current = probeFingerprint;
      setIsProbing(true);
      setProbeResult(null);
      void api
        .probeApiKey({
          apiKey: cleanKey,
          providerOverride: providerOverride || undefined,
          customBaseUrl: customBaseUrl.trim() || undefined,
        })
        .then((res) => {
          setProbeResult(res);
          if (res.ok) {
            setSelectedModel(res.recommendedModel || res.models[0] || '');
            setDisplayName((prev) =>
              prev.trim()
                ? prev
                : `${PROVIDER_META[res.provider].label} MainAgent`,
            );
            onSuccess(
              `已自动识别 ${res.providerLabel}，可用模型 ${res.models.length} 个`,
            );
          }
        })
        .catch(() => {
          // User can click manual button to inspect error message.
        })
        .finally(() => {
          setIsProbing(false);
        });
    }, 550);

    return () => window.clearTimeout(timer);
  }, [
    isOpen,
    activeTab,
    apiKeyInput,
    providerOverride,
    customBaseUrl,
    onSuccess,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const api = window.orchestrator?.personAgent;
    if (api) {
      void api
        .listSecretMeta()
        .then((metas) => setSecretMetas(metas))
        .catch(() => {});
    }
    if (registry) {
      const drafts: typeof modeDrafts = {};
      for (const agent of registry.personAgents) {
        drafts[agent.id] = {
          mode: normalizeDisplayMode(agent.providerType),
          command: agent.command,
          customPath: agent.customPath ?? '',
          apiProvider: agent.apiProvider ?? 'openai',
          apiBaseUrl: agent.apiBaseUrl ?? '',
          apiModel: agent.apiModel ?? '',
        };
      }
      setModeDrafts(drafts);
    }
  }, [isOpen, registry]);

  if (!isOpen) return null;

  const handleProbe = async () => {
    const api = window.orchestrator?.personAgent;
    if (!api) {
      onError('当前环境不支持 MainAgent 配置 IPC 接口');
      return;
    }
    const cleanKey = apiKeyInput.trim();
    if (!cleanKey) {
      onError('请先输入官方 API Key');
      return;
    }
    setIsProbing(true);
    setProbeResult(null);
    try {
      const res = await api.probeApiKey({
        apiKey: cleanKey,
        providerOverride: providerOverride || undefined,
        customBaseUrl: customBaseUrl.trim() || undefined,
      });
      setProbeResult(res);
      if (res.ok) {
        setSelectedModel(res.recommendedModel || res.models[0] || '');
        if (!displayName.trim()) {
          setDisplayName(
            `${PROVIDER_META[res.provider].label} MainAgent`,
          );
        }
        onSuccess(
          `已识别 ${res.providerLabel}，成功拉取 ${res.models.length} 个可用模型`,
        );
      } else {
        onError(res.error || '探测官方模型列表失败');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsProbing(false);
    }
  };

  const handleSaveMainAgent = async () => {
    const api = window.orchestrator?.personAgent;
    if (!api) return;
    if (!probeResult?.ok || !selectedModel.trim()) {
      onError('请先完成 API Key 探测并选择可用模型');
      return;
    }
    const cleanKey = apiKeyInput.trim();
    if (!cleanKey) {
      onError('请输入有效的官方 API Key');
      return;
    }
    setIsSavingKey(true);
    try {
      const saved = await api.saveApiKeyMainAgent({
        agentId: targetAgentId.trim() || undefined,
        name: displayName.trim() || undefined,
        apiKey: cleanKey,
        provider: probeResult.provider,
        baseUrl: probeResult.baseUrl,
        model: selectedModel.trim(),
        availableModels: probeResult.models,
        setAsMainAgent: true,
      });
      onRegistryUpdated(saved.registry);
      setSecretMetas((prev) => {
        const idx = prev.findIndex(
          (m) => m.agentId === saved.secretMeta.agentId,
        );
        if (idx === -1) return [...prev, saved.secretMeta];
        const next = prev.slice();
        next[idx] = saved.secretMeta;
        return next;
      });
      // Immediately clear plaintext key from React state after encrypted persistence
      setApiKeyInput('');
      setProbeResult(null);
      setDisplayName('');
      setTargetAgentId('');
      lastAutoProbedRef.current = '';
      onSuccess(
        `已通过系统 safeStorage 加密保存 Key（${saved.secretMeta.maskedPreview}），并设为当前 MainAgent`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSavingKey(false);
    }
  };

  const handleDeleteSecret = async (agentId: string) => {
    const api = window.orchestrator?.personAgent;
    if (!api) return;
    try {
      await api.deleteEncryptedKey(agentId);
      setSecretMetas((prev) => prev.filter((m) => m.agentId !== agentId));
      const refreshed = await window.orchestrator?.agents.getRegistry();
      if (refreshed) onRegistryUpdated(refreshed);
      onSuccess(`已删除 ${agentId} 的加密 API Key`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveMode = async (
    agent: PersonAgentConfig,
    activate: boolean,
  ) => {
    const draft = modeDrafts[agent.id];
    if (!draft) return;
    setSavingAgentId(agent.id);
    try {
      await onUpsertPersonAgent({
        ...agent,
        providerType: draft.mode,
        command: draft.command.trim(),
        customPath: draft.customPath.trim() || undefined,
        apiProvider:
          draft.mode === 'official-api' ? draft.apiProvider : agent.apiProvider,
        apiBaseUrl:
          draft.mode === 'official-api'
            ? draft.apiBaseUrl.trim() || undefined
            : agent.apiBaseUrl,
        apiModel:
          draft.mode === 'official-api'
            ? draft.apiModel.trim() || undefined
            : agent.apiModel,
      });
      if (activate) {
        onSetActivePersonAgent(agent.id);
      }
      onSuccess(`已保存 ${agent.name} 的接入模式：${draft.mode}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAgentId(null);
    }
  };

  const effectiveProvider =
    providerOverride || prefixHint.provider || 'openai';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-violet-200 bg-violet-50">
              <KeyRound className="h-4 w-4 text-[#7C3AED]" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                MainAgent 合规配置
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                纯派单边界 · 仅支持官方 CLI / 官方 API（safeStorage 加密）/ 手工桥接
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#94A3B8] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-2 border-b border-[#E5E7EB] bg-[#F8FAFC] px-5 py-2">
          <button
            type="button"
            onClick={() => setActiveTab('apikey')}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'apikey'
                ? 'border-[#8B5CF6]/50 bg-violet-50 text-[#6D28D9]'
                : 'border-transparent text-[#94A3B8] hover:text-[#0F172A]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            快速接入 API Key
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('modes')}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'modes'
                ? 'border-[#3B82F6]/50 bg-[#EFF6FF] text-[#1D4ED8]'
                : 'border-transparent text-[#94A3B8] hover:text-[#0F172A]'
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            Muse / GrokBot / 模型切换
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {activeTab === 'apikey' ? (
            <>
              <div className="rounded-lg border border-[#10B981]/25 bg-[#10B981]/8 px-3.5 py-2.5 text-[11px] text-[#059669] flex items-start gap-2">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  API Key 仅通过 Electron 原生 <strong>safeStorage</strong>{' '}
                  加密存储在本地，不写入明文、不打印日志、不回显完整密钥。探测仅向对应厂商官方{' '}
                  <code className="rounded bg-white/80 px-1 font-mono">/models</code>{' '}
                  发起一次只读验证。
                </span>
              </div>

              <div className="space-y-3 rounded-lg border border-[#E5E7EB] bg-[#F3F5F8] p-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#334155]">
                    官方 API Key
                  </label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="粘贴 xai-... / sk-ant-... / AIza... / sk-..."
                    className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 font-mono text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#8B5CF6] focus:outline-none"
                  />
                  <div className="mt-1 text-[10px] text-[#94A3B8]">
                    {prefixHint.label}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-[#94A3B8]">
                      厂商覆盖（sk- 通用前缀可快速切换）
                    </label>
                    <select
                      value={providerOverride}
                      onChange={(e) => {
                        const val = e.target.value as OfficialApiProvider | '';
                        setProviderOverride(val);
                        if (val && val !== 'custom') {
                          setCustomBaseUrl(PROVIDER_META[val].baseUrl);
                        }
                      }}
                      className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#8B5CF6] focus:outline-none"
                    >
                      <option value="">自动根据前缀识别</option>
                      <option value="openai">OpenAI Official</option>
                      <option value="deepseek">DeepSeek Official</option>
                      <option value="xai">xAI Grok Official</option>
                      <option value="anthropic">Anthropic Official</option>
                      <option value="gemini">Google Gemini Official</option>
                      <option value="custom">自定义官方 HTTPS（含千问/百炼）</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[#94A3B8]">
                      官方 Base URL（可选覆盖，仅 HTTPS）
                    </label>
                    <input
                      value={customBaseUrl}
                      onChange={(e) => setCustomBaseUrl(e.target.value)}
                      placeholder={
                        PROVIDER_META[effectiveProvider].baseUrl ||
                        'https://api.example.com/v1'
                      }
                      className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#8B5CF6] focus:outline-none"
                    />
                    <div className="mt-1 flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setProviderOverride('custom');
                          setCustomBaseUrl(
                            'https://maas.qianwenaiapi.com/compatible-mode/v1',
                          );
                        }}
                        className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] text-[#475569] hover:border-[#BFDBFE] hover:text-[#2563EB]"
                      >
                        千问 MaaS
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProviderOverride('custom');
                          setCustomBaseUrl(
                            'https://dashscope.aliyuncs.com/compatible-mode/v1',
                          );
                        }}
                        className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] text-[#475569] hover:border-[#BFDBFE] hover:text-[#2563EB]"
                      >
                        阿里云百炼
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleProbe}
                    disabled={isProbing || !apiKeyInput.trim()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-violet-200 bg-violet-50 px-3.5 py-1.5 text-xs font-medium text-[#6D28D9] transition hover:bg-[#8B5CF6]/30 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isProbing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {isProbing ? '探测官方模型中...' : '自动识别模型'}
                  </button>
                </div>
              </div>

              {probeResult?.ok && (
                <div className="space-y-3 rounded-lg border border-emerald-200 bg-[#10B981]/[0.06] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-[#059669]">
                      <ShieldCheck className="h-4 w-4" />
                      已验证：{probeResult.providerLabel}
                      <span className="rounded border border-emerald-200 bg-white/80 px-1.5 py-0.5 font-mono text-[10px]">
                        {probeResult.maskedKey}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-[#94A3B8]">
                      {probeResult.baseUrl}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#334155]">
                        选择 MainAgent 模型（共 {probeResult.models.length} 个可用）
                      </label>
                      <select
                        value={selectedModel}
                        onChange={(e) => setSelectedModel(e.target.value)}
                        className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] focus:border-[#10B981] focus:outline-none"
                      >
                        {probeResult.models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                            {m === probeResult.recommendedModel ? ' (推荐)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#334155]">
                        绑定到指定总控 ID（可选，默认新建）
                      </label>
                      <select
                        value={targetAgentId}
                        onChange={(e) => setTargetAgentId(e.target.value)}
                        className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#10B981] focus:outline-none"
                      >
                        <option value="">自动创建/更新 {probeResult.provider}-main-agent</option>
                        {registry?.personAgents.map((a) => (
                          <option key={a.id} value={a.id}>
                            绑定至 {a.name} ({a.id})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[#334155]">
                      显示名称（可选）
                    </label>
                    <input
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={`${probeResult.providerLabel} MainAgent`}
                      className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#10B981] focus:outline-none"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveMainAgent}
                      disabled={isSavingKey || !selectedModel}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      {isSavingKey ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      加密保存并设为 MainAgent
                    </button>
                  </div>
                </div>
              )}

              {/* Stored encrypted keys overview */}
              <div className="space-y-2">
                <h3 className="text-[11px] font-semibold text-[#94A3B8]">
                  已加密保存的官方 Key（脱敏预览）
                </h3>
                {secretMetas.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#E5E7EB] px-3.5 py-3 text-center text-[11px] text-[#64748B]">
                    暂无已加密保存的 API Key
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {secretMetas.map((meta) => {
                      const boundAgent = registry?.personAgents.find(
                        (a) => a.id === meta.agentId,
                      );
                      const isActiveBound =
                        boundAgent &&
                        registry?.activePersonAgentId === boundAgent.id;
                      const models = boundAgent?.availableModels ?? [];
                      return (
                        <div
                          key={meta.agentId}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                            isActiveBound
                              ? 'border-[#BFDBFE] bg-[#EFF6FF]/70'
                              : 'border-[#E5E7EB] bg-[#F8FAFC]'
                          }`}
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <Lock className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                            <span className="font-mono font-medium text-[#0F172A]">
                              {meta.agentId}
                            </span>
                            <span className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#64748B]">
                              {meta.maskedPreview}
                            </span>
                            {isActiveBound && (
                              <span className="rounded-md bg-[#E0ECFF] px-1.5 py-0.5 text-[10px] font-medium text-[#2563EB]">
                                当前总控
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {boundAgent && models.length > 0 && (
                              <select
                                value={boundAgent.apiModel ?? models[0]}
                                aria-label={`切换 ${boundAgent.name} 模型`}
                                onChange={(e) => {
                                  const nextModel = e.target.value;
                                  void onUpsertPersonAgent({
                                    ...boundAgent,
                                    apiModel: nextModel,
                                  }).then(() =>
                                    onSuccess(
                                      `已将 ${boundAgent.name} 模型切换为 ${nextModel}`,
                                    ),
                                  );
                                }}
                                className="max-w-[180px] rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 font-mono text-[11px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                              >
                                {models.map((m) => (
                                  <option key={m} value={m}>
                                    {m}
                                  </option>
                                ))}
                              </select>
                            )}
                            {boundAgent && !isActiveBound && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSetActivePersonAgent(boundAgent.id);
                                  onSuccess(`已切换当前总控为 ${boundAgent.name}`);
                                }}
                                className="rounded-lg border border-[#BFDBFE] bg-white px-2 py-1 text-[10px] font-medium text-[#2563EB] hover:bg-[#EFF6FF]"
                              >
                                设为当前
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteSecret(meta.agentId)}
                              className="rounded-lg p-1 text-[#94A3B8] transition hover:bg-rose-50 hover:text-rose-600"
                              title="删除加密密钥"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {registry?.personAgents.map((agent) => {
                const draft = modeDrafts[agent.id] ?? {
                  mode: normalizeDisplayMode(agent.providerType),
                  command: agent.command,
                  customPath: agent.customPath ?? '',
                  apiProvider: agent.apiProvider ?? 'openai',
                  apiBaseUrl: agent.apiBaseUrl ?? '',
                  apiModel: agent.apiModel ?? '',
                };
                const isActive = registry.activePersonAgentId === agent.id;
                const updateDraft = (patch: Partial<typeof draft>) => {
                  setModeDrafts((prev) => ({
                    ...prev,
                    [agent.id]: { ...draft, ...patch },
                  }));
                };

                return (
                  <div
                    key={agent.id}
                    className={`rounded-lg border p-3.5 ${
                      isActive
                        ? 'border-emerald-200 bg-[#10B981]/[0.05]'
                        : 'border-[#E5E7EB] bg-[#F3F5F8]'
                    }`}
                  >
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[#0F172A]">
                          {agent.name}
                        </span>
                        <span className="font-mono text-[10px] text-[#64748B]">
                          {agent.id}
                        </span>
                        {isActive && (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] text-[#059669]">
                            当前 MainAgent
                          </span>
                        )}
                        {agent.hasEncryptedApiKey && (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-white/80 px-1.5 py-0.5 font-mono text-[9px] text-[#059669]">
                            <Lock className="h-2.5 w-2.5" />
                            {agent.maskedApiKey}
                          </span>
                        )}
                      </div>

                      {/* 3-way compliant mode switcher */}
                      <div className="inline-flex rounded-md border border-[#E5E7EB] bg-[#F8FAFC] p-0.5 text-[10px]">
                        {(
                          [
                            { id: 'official-cli', label: 'official-cli', Icon: Terminal },
                            { id: 'official-api', label: 'official-api', Icon: KeyRound },
                            { id: 'manual-bridge', label: 'manual-bridge', Icon: Link2 },
                          ] as const
                        ).map(({ id, label, Icon }) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => updateDraft({ mode: id })}
                            className={`inline-flex items-center gap-1 rounded px-2 py-1 font-mono transition ${
                              draft.mode === id
                                ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                : 'text-[#94A3B8] hover:text-[#0F172A]'
                            }`}
                          >
                            <Icon className="h-2.5 w-2.5" />
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {draft.mode === 'official-cli' && (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={draft.command}
                          onChange={(e) => updateDraft({ command: e.target.value })}
                          placeholder="CLI 命令 (如 muse / grokbot / agy)"
                          className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] focus:border-[#3B82F6] focus:outline-none"
                        />
                        <input
                          value={draft.customPath}
                          onChange={(e) =>
                            updateDraft({ customPath: e.target.value })
                          }
                          placeholder="手动路径覆盖（可选）"
                          className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] focus:border-[#3B82F6] focus:outline-none"
                        />
                      </div>
                    )}

                    {draft.mode === 'official-api' && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <select
                          value={draft.apiProvider}
                          onChange={(e) =>
                            updateDraft({
                              apiProvider: e.target.value as OfficialApiProvider,
                              apiBaseUrl:
                                PROVIDER_META[
                                  e.target.value as OfficialApiProvider
                                ].baseUrl || draft.apiBaseUrl,
                            })
                          }
                          className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2 py-1.5 text-[11px] text-[#0F172A] focus:border-[#3B82F6] focus:outline-none"
                        >
                          <option value="openai">OpenAI</option>
                          <option value="anthropic">Anthropic</option>
                          <option value="gemini">Gemini</option>
                          <option value="xai">xAI Grok</option>
                          <option value="deepseek">DeepSeek</option>
                          <option value="custom">Custom HTTPS</option>
                        </select>
                        <input
                          value={draft.apiBaseUrl}
                          onChange={(e) =>
                            updateDraft({ apiBaseUrl: e.target.value })
                          }
                          placeholder="官方 HTTPS Base URL"
                          className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2 py-1.5 font-mono text-[11px] text-[#0F172A] focus:border-[#3B82F6] focus:outline-none"
                        />
                        <input
                          value={draft.apiModel}
                          onChange={(e) =>
                            updateDraft({ apiModel: e.target.value })
                          }
                          placeholder="模型名 (可到左侧 Tab 自动探测)"
                          className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2 py-1.5 font-mono text-[11px] text-[#0F172A] focus:border-[#3B82F6] focus:outline-none"
                        />
                      </div>
                    )}

                    {draft.mode === 'manual-bridge' && (
                      <p className="rounded border border-[#8B5CF6]/25 bg-violet-50 px-2.5 py-1.5 text-[11px] text-[#6D28D9]">
                        零风控手工桥接：聊天室顶部/输入区将自动提供【复制上下文去官方对话】和【粘贴回复并解析派单】快捷区，绝不接触浏览器 Cookie 或私有接口。
                      </p>
                    )}

                    <div className="mt-2.5 flex justify-end gap-2">
                      <button
                        type="button"
                        disabled={savingAgentId === agent.id}
                        onClick={() => handleSaveMode(agent, false)}
                        className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1 text-[11px] text-[#334155] hover:border-[#3B82F6]"
                      >
                        仅保存模式
                      </button>
                      <button
                        type="button"
                        disabled={savingAgentId === agent.id}
                        onClick={() => handleSaveMode(agent, true)}
                        className="rounded bg-[#3B82F6] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#2563EB]"
                      >
                        保存并设为 MainAgent
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
