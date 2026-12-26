import type {
  PersonAgentConfig,
  TranscribeAudioInput,
  TranscribeAudioResult,
} from '../../shared/types';
import { assertSafeOfficialBaseUrl } from './apiKeyDetector';
import type { AgentRegistry } from './agentRegistry';
import type { EncryptedSecretStore } from './personAgentAdapter';

const MAX_AUDIO_BASE64_BYTES = 12 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;

function pickAsrModel(agent: PersonAgentConfig): string | null {
  const models = agent.availableModels ?? [];
  const patterns = [
    /qwen[-_]?audio.*asr/i,
    /fun[-_]?asr/i,
    /whisper/i,
    /transcribe/i,
  ];
  for (const re of patterns) {
    const found = models.find((m) => re.test(m));
    if (found) return found;
  }
  return null;
}

function findCandidateApiAgent(
  registry: AgentRegistry,
  secretStore: EncryptedSecretStore,
): PersonAgentConfig | null {
  const snapshot = registry.getSnapshot();
  const active = snapshot.personAgents.find(
    (a) => a.id === snapshot.activePersonAgentId,
  );
  if (
    active &&
    active.providerType === 'official-api' &&
    active.apiBaseUrl &&
    secretStore.getMeta(active.id).hasKey
  ) {
    return active;
  }
  // Prefer any saved official-api agent that lists an ASR model
  const apiAgents = snapshot.personAgents.filter(
    (a) =>
      a.providerType === 'official-api' &&
      Boolean(a.apiBaseUrl) &&
      secretStore.getMeta(a.id).hasKey,
  );
  const withAsr = apiAgents.find((a) => pickAsrModel(a) !== null);
  return withAsr ?? apiAgents[0] ?? null;
}

function extractChatText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const msg = (choices[0] as { message?: { content?: unknown } })?.message;
  const content = msg?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

async function tryChatCompletionsAsr(
  baseUrl: string,
  apiKey: string,
  model: string,
  audioBase64: string,
  format: 'wav' | 'webm',
): Promise<{ ok: boolean; text?: string; error?: string; status?: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'input_audio',
                input_audio: {
                  data: `data:audio/${format};base64,${audioBase64}`,
                  format,
                },
              },
            ],
          },
        ],
        stream: false,
      }),
      signal: controller.signal,
    });
    const raw = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: `HTTP ${res.status}`,
      };
    }
    const parsed = JSON.parse(raw) as unknown;
    const text = extractChatText(parsed);
    if (!text) {
      return { ok: false, error: '未识别到有效文字' };
    }
    return { ok: true, text };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '网络请求失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function tryAudioTranscriptionsApi(
  baseUrl: string,
  apiKey: string,
  model: string,
  audioBuffer: Buffer,
  mimeType: string,
  format: 'wav' | 'webm',
): Promise<{ ok: boolean; text?: string; error?: string; status?: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType });
    form.append('file', blob, `voice.${format}`);
    form.append('model', model);
    form.append('language', 'zh');

    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal: controller.signal,
    });
    const raw = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: `HTTP ${res.status}`,
      };
    }
    const parsed = JSON.parse(raw) as { text?: unknown };
    const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
    if (!text) {
      return { ok: false, error: '未识别到有效文字' };
    }
    return { ok: true, text };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '网络请求失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribeAudioWithSavedApi(
  input: TranscribeAudioInput,
  registry: AgentRegistry,
  secretStore: EncryptedSecretStore,
): Promise<TranscribeAudioResult> {
  const base64 = (input.audioBase64 ?? '').replace(/^data:[^;]+;base64,/i, '').trim();
  if (!base64) {
    return { ok: false, error: '录音数据为空', suggestWindowsDictation: false };
  }
  const audioBuffer = Buffer.from(base64, 'base64');
  if (audioBuffer.length === 0 || audioBuffer.length > MAX_AUDIO_BASE64_BYTES) {
    return {
      ok: false,
      error: '录音为空或超过 12 MB 限制',
      suggestWindowsDictation: false,
    };
  }

  const candidate = findCandidateApiAgent(registry, secretStore);
  if (!candidate || !candidate.apiBaseUrl) {
    return {
      ok: false,
      error: '尚未配置支持语音转写的官方 API Key',
      suggestWindowsDictation: true,
    };
  }

  const apiKey = secretStore.getSecret(candidate.id);
  if (!apiKey) {
    return {
      ok: false,
      error: '无法读取已加密的 API Key',
      suggestWindowsDictation: true,
    };
  }

  let baseUrl: string;
  try {
    baseUrl = assertSafeOfficialBaseUrl(candidate.apiBaseUrl);
  } catch {
    return {
      ok: false,
      error: '当前 API Base URL 不是合法的 HTTPS 地址',
      suggestWindowsDictation: true,
    };
  }

  const format: 'wav' | 'webm' = input.format === 'webm' ? 'webm' : 'wav';
  const mimeType = input.mimeType || (format === 'wav' ? 'audio/wav' : 'audio/webm');
  const detectedModel = pickAsrModel(candidate);
  const errors: string[] = [];

  if (detectedModel && /audio|asr/i.test(detectedModel)) {
    const chatRes = await tryChatCompletionsAsr(
      baseUrl,
      apiKey,
      detectedModel,
      base64,
      format,
    );
    if (chatRes.ok && chatRes.text) {
      return {
        ok: true,
        text: chatRes.text,
        model: detectedModel,
        provider: candidate.name,
      };
    }
    if (chatRes.error) errors.push(`${detectedModel}(chat): ${chatRes.error}`);

    const audioRes = await tryAudioTranscriptionsApi(
      baseUrl,
      apiKey,
      detectedModel,
      audioBuffer,
      mimeType,
      format,
    );
    if (audioRes.ok && audioRes.text) {
      return {
        ok: true,
        text: audioRes.text,
        model: detectedModel,
        provider: candidate.name,
      };
    }
    if (audioRes.error) errors.push(`${detectedModel}(audio): ${audioRes.error}`);
  }

  // Fallback to standard OpenAI transcription models
  const fallbackModels = detectedModel && !/audio|asr/i.test(detectedModel)
    ? [detectedModel, 'whisper-1']
    : ['whisper-1', 'gpt-4o-mini-transcribe'];
  for (const model of fallbackModels) {
    const res = await tryAudioTranscriptionsApi(
      baseUrl,
      apiKey,
      model,
      audioBuffer,
      mimeType,
      format,
    );
    if (res.ok && res.text) {
      return {
        ok: true,
        text: res.text,
        model,
        provider: candidate.name,
      };
    }
    if (res.error) errors.push(`${model}: ${res.error}`);
  }

  return {
    ok: false,
    error: `语音转写失败（${errors.slice(0, 2).join('；') || '接口不支持'}）`,
    suggestWindowsDictation: true,
  };
}
