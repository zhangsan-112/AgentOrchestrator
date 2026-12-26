import type {
  ApiKeyProbeInput,
  ApiKeyProbeResult,
  OfficialApiProvider,
} from '../../shared/types';

export interface ProviderPreset {
  provider: OfficialApiProvider;
  label: string;
  defaultBaseUrl: string;
}

export const OFFICIAL_API_PRESETS: Readonly<
  Record<OfficialApiProvider, ProviderPreset>
> = {
  openai: {
    provider: 'openai',
    label: 'OpenAI Official',
    defaultBaseUrl: 'https://api.openai.com/v1',
  },
  anthropic: {
    provider: 'anthropic',
    label: 'Anthropic Official',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
  },
  gemini: {
    provider: 'gemini',
    label: 'Google Gemini Official',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  xai: {
    provider: 'xai',
    label: 'xAI Grok Official',
    defaultBaseUrl: 'https://api.x.ai/v1',
  },
  deepseek: {
    provider: 'deepseek',
    label: 'DeepSeek Official',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
  },
  custom: {
    provider: 'custom',
    label: '自定义官方 HTTPS Endpoint',
    defaultBaseUrl: '',
  },
};

const PROBE_TIMEOUT_MS = 15_000;
const NON_CHAT_MODEL_RE =
  /(embed|embedding|whisper|tts|dall-e|moderation|rerank|realtime|audio|transcribe|imagen|veo|babbage|davinci|aqa)/i;

const PREFERRED_MODEL_PATTERNS: Readonly<
  Record<OfficialApiProvider, readonly RegExp[]>
> = {
  xai: [/grok-4/i, /grok-3/i, /grok-2/i, /grok/i],
  anthropic: [
    /claude-opus-4/i,
    /claude-sonnet-4/i,
    /claude-3-7-sonnet/i,
    /claude-3-5-sonnet/i,
    /claude/i,
  ],
  gemini: [
    /gemini-2\.5-pro/i,
    /gemini-2\.5-flash/i,
    /gemini-2\.0-flash/i,
    /gemini-1\.5-pro/i,
    /gemini/i,
  ],
  openai: [
    /^gpt-5/i,
    /^gpt-4\.1/i,
    /^gpt-4o/i,
    /^o4-mini/i,
    /^o3/i,
    /^gpt-4/i,
  ],
  deepseek: [/deepseek-reasoner/i, /deepseek-chat/i, /deepseek/i],
  custom: [/pro|sonnet|opus|grok|gpt-4|deepseek|chat|flash/i],
};

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return `****${trimmed.slice(-2)}`;
  }
  const prefixMatch = /^(sk-ant-|xai-|AIza|sk-)/.exec(trimmed);
  const prefix = prefixMatch ? prefixMatch[1] : trimmed.slice(0, 3);
  return `${prefix}****${trimmed.slice(-4)}`;
}

export function sanitizeSecretText(text: string, secret: string): string {
  if (!text) return '';
  const trimmedSecret = secret.trim();
  if (!trimmedSecret) return text;
  return text.split(trimmedSecret).join(maskApiKey(trimmedSecret));
}

export function assertSafeOfficialBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('请填写有效的官方 HTTPS Base URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Base URL 格式无效：${trimmed}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('为保障凭据安全，官方 API Endpoint 仅允许 HTTPS 协议');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function inferProviderFromApiKey(
  apiKey: string,
  override?: { provider?: OfficialApiProvider; baseUrl?: string },
): {
  provider: OfficialApiProvider;
  providerLabel: string;
  baseUrl: string;
  ambiguousPrefix: boolean;
  suggestedProviders: OfficialApiProvider[];
} {
  const key = apiKey.trim();
  let detected: OfficialApiProvider = 'custom';
  let ambiguousPrefix = false;
  let suggestedProviders: OfficialApiProvider[] = [
    'openai',
    'anthropic',
    'gemini',
    'xai',
    'deepseek',
    'custom',
  ];

  if (key.startsWith('xai-')) {
    detected = 'xai';
    suggestedProviders = ['xai', 'custom'];
  } else if (key.startsWith('sk-ant-')) {
    detected = 'anthropic';
    suggestedProviders = ['anthropic', 'custom'];
  } else if (key.startsWith('AIza')) {
    detected = 'gemini';
    suggestedProviders = ['gemini', 'custom'];
  } else if (key.startsWith('sk-')) {
    detected = 'openai';
    ambiguousPrefix = true;
    suggestedProviders = ['openai', 'deepseek', 'custom'];
  }

  const chosenProvider = override?.provider ?? detected;
  const preset = OFFICIAL_API_PRESETS[chosenProvider];
  const baseUrl =
    override?.baseUrl?.trim() ||
    preset.defaultBaseUrl;

  return {
    provider: chosenProvider,
    providerLabel: preset.label,
    baseUrl: baseUrl.replace(/\/+$/, ''),
    ambiguousPrefix: override?.provider ? ambiguousPrefix && chosenProvider !== 'xai' && chosenProvider !== 'anthropic' && chosenProvider !== 'gemini' : ambiguousPrefix,
    suggestedProviders,
  };
}

export function recommendDefaultModel(
  provider: OfficialApiProvider,
  models: string[],
): string | null {
  if (models.length === 0) return null;
  const chatCandidates = models.filter((m) => !NON_CHAT_MODEL_RE.test(m));
  const pool = chatCandidates.length > 0 ? chatCandidates : models;

  const patterns = PREFERRED_MODEL_PATTERNS[provider] ?? [];
  for (const pattern of patterns) {
    const matched = pool.find((m) => pattern.test(m));
    if (matched) return matched;
  }

  return pool[0] ?? null;
}

function extractModelsFromResponse(
  provider: OfficialApiProvider,
  payload: unknown,
): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  const seen = new Set<string>();
  const models: string[] = [];

  const pushUnique = (raw: string) => {
    const cleaned = raw.trim().replace(/^models\//i, '');
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    models.push(cleaned);
  };

  if (provider === 'gemini' && Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      const methods = Array.isArray(m.supportedGenerationMethods)
        ? m.supportedGenerationMethods.map(String)
        : null;
      if (methods && !methods.includes('generateContent')) {
        continue;
      }
      if (typeof m.name === 'string') {
        pushUnique(m.name);
      }
    }
    if (models.length > 0) return models.sort();
  }

  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      if (typeof m.id === 'string') {
        pushUnique(m.id);
      } else if (typeof m.name === 'string') {
        pushUnique(m.name);
      }
    }
  } else if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (typeof item === 'string') {
        pushUnique(item);
      } else if (item && typeof item === 'object') {
        const m = item as Record<string, unknown>;
        if (typeof m.id === 'string') pushUnique(m.id);
        else if (typeof m.name === 'string') pushUnique(m.name);
      }
    }
  }

  return models.sort();
}

function buildModelsRequest(
  provider: OfficialApiProvider,
  safeBaseUrl: string,
  apiKey: string,
): { url: string; headers: Record<string, string> } {
  const url = `${safeBaseUrl}/models`;
  if (provider === 'anthropic') {
    return {
      url,
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        Accept: 'application/json',
      },
    };
  }
  if (provider === 'gemini') {
    return {
      url,
      headers: {
        'x-goog-api-key': apiKey,
        Accept: 'application/json',
      },
    };
  }
  return {
    url,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
  };
}

export async function detectAndProbeApiKey(
  input: ApiKeyProbeInput,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiKeyProbeResult> {
  const rawKey = input.apiKey?.trim() ?? '';
  const maskedKey = maskApiKey(rawKey);
  const inferred = inferProviderFromApiKey(rawKey, {
    provider: input.providerOverride,
    baseUrl: input.customBaseUrl,
  });

  if (!rawKey) {
    return {
      ok: false,
      ...inferred,
      models: [],
      recommendedModel: null,
      maskedKey: '',
      error: '请输入官方 API Key',
    };
  }

  let safeBaseUrl: string;
  try {
    safeBaseUrl = assertSafeOfficialBaseUrl(inferred.baseUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      ...inferred,
      models: [],
      recommendedModel: null,
      maskedKey,
      error: sanitizeSecretText(msg, rawKey),
    };
  }

  // For ambiguous generic `sk-` keys without explicit override/customBaseUrl,
  // try official HTTPS providers in order (OpenAI -> DeepSeek) — never proxies/relays.
  const canAutoTryOfficialSk =
    inferred.ambiguousPrefix &&
    !input.providerOverride &&
    !input.customBaseUrl?.trim() &&
    rawKey.startsWith('sk-');

  const candidates: Array<{ provider: OfficialApiProvider; baseUrl: string }> =
    canAutoTryOfficialSk
      ? [
          { provider: 'openai', baseUrl: OFFICIAL_API_PRESETS.openai.defaultBaseUrl },
          { provider: 'deepseek', baseUrl: OFFICIAL_API_PRESETS.deepseek.defaultBaseUrl },
        ]
      : [{ provider: inferred.provider, baseUrl: safeBaseUrl }];

  let lastError = '探测官方 /models 失败';

  for (const candidate of candidates) {
    const preset = OFFICIAL_API_PRESETS[candidate.provider];
    const req = buildModelsRequest(candidate.provider, candidate.baseUrl, rawKey);

    try {
      const response = await fetchImpl(req.url, {
        method: 'GET',
        headers: req.headers,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });

      if (!response.ok) {
        let detail = '';
        try {
          detail = (await response.text()).slice(0, 200);
        } catch {
          detail = '';
        }
        const safeDetail = sanitizeSecretText(detail, rawKey);
        lastError = `官方 /models 验证失败（HTTP ${response.status}）${safeDetail ? `：${safeDetail}` : ''}`;
        continue;
      }

      const payload = (await response.json()) as unknown;
      const models = extractModelsFromResponse(candidate.provider, payload);
      const recommendedModel = recommendDefaultModel(candidate.provider, models);

      if (models.length === 0) {
        lastError = '已连通官方端点，但未解析到可用模型列表，请检查厂商或 Base URL 选择。';
        continue;
      }

      return {
        ok: true,
        provider: candidate.provider,
        providerLabel: preset.label,
        baseUrl: candidate.baseUrl,
        ambiguousPrefix: inferred.ambiguousPrefix,
        suggestedProviders: inferred.suggestedProviders,
        models,
        recommendedModel,
        maskedKey,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = `探测官方 /models 失败：${sanitizeSecretText(msg, rawKey)}`;
    }
  }

  return {
    ok: false,
    ...inferred,
    baseUrl: safeBaseUrl,
    models: [],
    recommendedModel: null,
    maskedKey,
    error: canAutoTryOfficialSk
      ? `已自动尝试 OpenAI / DeepSeek 官方端点均未通过（${lastError}）。若该 Key 来自其他官方厂商，请切换厂商并填写其官方 HTTPS Base URL。`
      : lastError,
  };
}
