import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  ManualBridgePacket,
  OfficialApiProvider,
  PersonAgentAdapterMode,
  PersonAgentConfig,
  PersonAgentProviderType,
  SecretKeyMeta,
} from '../../shared/types';
import {
  assertSafeOfficialBaseUrl,
  inferProviderFromApiKey,
  maskApiKey,
  sanitizeSecretText,
} from './apiKeyDetector';
import type { EnvDetector } from './envDetector';

const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_EXEC_BUFFER = 2 * 1024 * 1024;

export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(plainText: string): Buffer;
  decrypt(encrypted: Buffer): string;
}

interface EncryptedSecretEntry {
  cipherTextBase64: string;
  maskedPreview: string;
  provider?: OfficialApiProvider;
  updatedAt: string;
}

interface EncryptedSecretFilePayload {
  version: 1;
  secrets: Record<string, EncryptedSecretEntry>;
}

/**
 * Stores API keys strictly as encrypted blobs via the injected SecretCipher
 * (Electron native safeStorage in the main process). Never writes plaintext.
 */
export class EncryptedSecretStore {
  private readonly storageFilePath: string;
  private readonly cipher: SecretCipher;
  private entries: Record<string, EncryptedSecretEntry> = {};

  constructor(storageFilePath: string, cipher: SecretCipher) {
    this.storageFilePath = storageFilePath;
    this.cipher = cipher;
    this.loadFromDisk();
  }

  isEncryptionAvailable(): boolean {
    return this.cipher.isAvailable();
  }

  setSecret(
    agentId: string,
    rawKey: string,
    provider?: OfficialApiProvider,
  ): SecretKeyMeta {
    const cleanId = agentId.trim();
    const cleanKey = rawKey.trim();
    if (!cleanId) {
      throw new Error('agentId 不能为空');
    }
    if (!cleanKey) {
      throw new Error('API Key 不能为空');
    }
    if (!this.cipher.isAvailable()) {
      throw new Error(
        '系统 safeStorage 加密不可用，已拒绝明文存储 API Key。请改用环境变量方式或启用系统钥匙串。',
      );
    }

    const encrypted = this.cipher.encrypt(cleanKey);
    const updatedAt = new Date().toISOString();
    const maskedPreview = maskApiKey(cleanKey);

    this.entries[cleanId] = {
      cipherTextBase64: encrypted.toString('base64'),
      maskedPreview,
      provider,
      updatedAt,
    };
    this.saveToDisk();

    return {
      agentId: cleanId,
      hasKey: true,
      maskedPreview,
      provider,
      updatedAt,
    };
  }

  getSecret(agentId: string): string | null {
    const entry = this.entries[agentId.trim()];
    if (!entry) return null;
    if (!this.cipher.isAvailable()) return null;
    try {
      const buf = Buffer.from(entry.cipherTextBase64, 'base64');
      const plain = this.cipher.decrypt(buf).trim();
      return plain || null;
    } catch {
      return null;
    }
  }

  deleteSecret(agentId: string): boolean {
    const cleanId = agentId.trim();
    if (!(cleanId in this.entries)) return false;
    delete this.entries[cleanId];
    this.saveToDisk();
    return true;
  }

  getMeta(agentId: string): SecretKeyMeta {
    const cleanId = agentId.trim();
    const entry = this.entries[cleanId];
    if (!entry) {
      return { agentId: cleanId, hasKey: false, maskedPreview: null };
    }
    return {
      agentId: cleanId,
      hasKey: true,
      maskedPreview: entry.maskedPreview,
      provider: entry.provider,
      updatedAt: entry.updatedAt,
    };
  }

  listMeta(): SecretKeyMeta[] {
    return Object.keys(this.entries).map((id) => this.getMeta(id));
  }

  private loadFromDisk(): void {
    if (!this.storageFilePath || !fs.existsSync(this.storageFilePath)) {
      this.entries = {};
      return;
    }
    try {
      const raw = fs.readFileSync(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<EncryptedSecretFilePayload>;
      if (parsed && typeof parsed.secrets === 'object' && parsed.secrets) {
        const next: Record<string, EncryptedSecretEntry> = {};
        for (const [key, value] of Object.entries(parsed.secrets)) {
          if (
            value &&
            typeof value === 'object' &&
            typeof value.cipherTextBase64 === 'string' &&
            typeof value.maskedPreview === 'string' &&
            typeof value.updatedAt === 'string'
          ) {
            next[key] = {
              cipherTextBase64: value.cipherTextBase64,
              maskedPreview: value.maskedPreview,
              provider: value.provider,
              updatedAt: value.updatedAt,
            };
          }
        }
        this.entries = next;
      }
    } catch {
      this.entries = {};
    }
  }

  private saveToDisk(): void {
    const dir = path.dirname(this.storageFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = path.join(
      dir,
      `.${path.basename(this.storageFilePath)}.${process.pid}.${Date.now()}.tmp`,
    );
    const payload: EncryptedSecretFilePayload = {
      version: 1,
      secrets: this.entries,
    };
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
      fs.renameSync(tmpPath, this.storageFilePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
  }
}

export function normalizeAdapterMode(
  providerType: PersonAgentProviderType,
): PersonAgentAdapterMode {
  if (providerType === 'official-api') return 'official-api';
  if (providerType === 'manual-bridge') return 'manual-bridge';
  return 'official-cli';
}

export interface AdapterRequest {
  agent: PersonAgentConfig;
  prompt: string;
  cwd: string;
  timeoutMs?: number;
  onToken?: (token: string) => void;
}

export interface AdapterResponse {
  mode: PersonAgentAdapterMode;
  text: string | null;
  manualBridgePacket?: ManualBridgePacket;
  error?: string;
}

export interface IPersonAgentAdapter {
  readonly mode: PersonAgentAdapterMode;
  invoke(request: AdapterRequest): Promise<AdapterResponse>;
}

function getCommandBasename(commandOrPath: string): string {
  const base = path.basename(commandOrPath.trim());
  const ext = path.extname(base);
  const withoutExt =
    ext && /^\.(exe|cmd|bat|ps1|sh)$/i.test(ext)
      ? base.slice(0, -ext.length)
      : base;
  return withoutExt.toLowerCase();
}

function isWindowsScript(filePath: string): boolean {
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(filePath);
}

function sanitizeCmdArg(arg: string): string {
  return arg
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/"/g, "'")
    .replace(/[&|<>%^]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildCanonicalCliArgs(
  commandBase: string,
  defaultArgs: string[],
  prompt: string,
): string[] {
  const base = commandBase.toLowerCase();
  if (base === 'agy' || base === 'antigravity') {
    const fastFlags: string[] = [];
    if (!defaultArgs.includes('--disable-slash-commands')) {
      fastFlags.push('--disable-slash-commands');
    }
    if (!defaultArgs.includes('--effort')) {
      fastFlags.push('--effort', 'low');
    }
    return [...defaultArgs, ...fastFlags, '-p', prompt];
  }
  if (base === 'claude') {
    return [...defaultArgs, '-p', prompt];
  }
  if (base === 'codex') {
    return [...defaultArgs, 'exec', '--skip-git-repo-check', '--ephemeral', prompt];
  }
  return [...defaultArgs, prompt];
}

export class OfficialCliAdapter implements IPersonAgentAdapter {
  readonly mode: PersonAgentAdapterMode = 'official-cli';
  private readonly envDetector: EnvDetector;

  constructor(envDetector: EnvDetector) {
    this.envDetector = envDetector;
  }

  async invoke(request: AdapterRequest): Promise<AdapterResponse> {
    const { agent, prompt, cwd, timeoutMs = DEFAULT_TIMEOUT_MS } = request;
    const target = agent.customPath?.trim() || agent.command;
    if (!target) {
      return {
        mode: this.mode,
        text: null,
        error: `未配置 ${agent.name} 的官方 CLI 命令路径`,
      };
    }

    const resolved = await this.envDetector.resolveExecutable(target);
    if (!resolved) {
      return {
        mode: this.mode,
        text: null,
        error: `未在本机 PATH 或指定路径检测到官方 CLI (${target})`,
      };
    }

    const winScript = isWindowsScript(resolved.path);
    const safePrompt = winScript ? sanitizeCmdArg(prompt) : prompt;
    const base = getCommandBasename(agent.command || resolved.path);
    const cliArgs = buildCanonicalCliArgs(
      base,
      Array.isArray(agent.defaultArgs) ? agent.defaultArgs : [],
      safePrompt,
    );

    const file = winScript ? process.env.ComSpec || 'cmd.exe' : resolved.path;
    const args = winScript ? ['/d', '/c', resolved.path, ...cliArgs] : cliArgs;

    return new Promise<AdapterResponse>((resolve) => {
      execFile(
        file,
        args,
        {
          cwd,
          timeout: timeoutMs,
          windowsHide: true,
          encoding: 'utf8',
          maxBuffer: MAX_EXEC_BUFFER,
        },
        (error, stdout, stderr) => {
          if (error) {
            resolve({
              mode: this.mode,
              text: null,
              error:
                (typeof stderr === 'string' && stderr.trim()) ||
                error.message ||
                'CLI 调用失败',
            });
            return;
          }
          const output =
            typeof stdout === 'string' ? stdout : String(stdout ?? '');
          resolve({
            mode: this.mode,
            text: output.trim() || null,
          });
        },
      );
    });
  }
}

export class OfficialApiAdapter implements IPersonAgentAdapter {
  readonly mode: PersonAgentAdapterMode = 'official-api';
  private readonly secretStore?: EncryptedSecretStore;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    secretStore?: EncryptedSecretStore;
    fetchImpl?: typeof fetch;
  }) {
    this.secretStore = options?.secretStore;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  resolveApiKey(agent: PersonAgentConfig): {
    apiKey: string | null;
    source: 'safeStorage' | 'env' | 'none';
  } {
    const encrypted = this.secretStore?.getSecret(agent.id);
    if (encrypted) {
      return { apiKey: encrypted, source: 'safeStorage' };
    }
    const envName = agent.apiKeyEnvVar?.trim();
    if (envName) {
      const envValue = process.env[envName]?.trim();
      if (envValue) {
        return { apiKey: envValue, source: 'env' };
      }
    }
    return { apiKey: null, source: 'none' };
  }

  async invoke(request: AdapterRequest): Promise<AdapterResponse> {
    const {
      agent,
      prompt,
      timeoutMs = DEFAULT_TIMEOUT_MS,
      onToken,
    } = request;
    const model = agent.apiModel?.trim();
    const { apiKey } = this.resolveApiKey(agent);

    if (!apiKey) {
      return {
        mode: this.mode,
        text: null,
        error: agent.apiKeyEnvVar?.trim()
          ? `未找到加密存储的 API Key，且环境变量 ${agent.apiKeyEnvVar} 未设置`
          : `未为 ${agent.name} 配置官方 API Key`,
      };
    }

    const inferred = inferProviderFromApiKey(apiKey, {
      provider: agent.apiProvider,
      baseUrl: agent.apiBaseUrl,
    });

    if (!model) {
      return {
        mode: this.mode,
        text: null,
        error: `未为 ${agent.name} 选择官方模型名称`,
      };
    }

    let safeBaseUrl: string;
    try {
      safeBaseUrl = assertSafeOfficialBaseUrl(inferred.baseUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        mode: this.mode,
        text: null,
        error: sanitizeSecretText(msg, apiKey),
      };
    }

    try {
      if (inferred.provider === 'anthropic') {
        return await this.callAnthropic(
          safeBaseUrl,
          model,
          apiKey,
          prompt,
          timeoutMs,
          onToken,
        );
      }
      if (inferred.provider === 'gemini') {
        return await this.callGemini(
          safeBaseUrl,
          model,
          apiKey,
          prompt,
          timeoutMs,
          onToken,
        );
      }
      return await this.callOpenAiCompatible(
        safeBaseUrl,
        model,
        apiKey,
        prompt,
        timeoutMs,
        onToken,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        mode: this.mode,
        text: null,
        error: sanitizeSecretText(msg, apiKey),
      };
    }
  }

  private async readSseStream(
    response: Response,
    extractDelta: (jsonStr: string) => string | null,
    onToken?: (token: string) => void,
  ): Promise<string> {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let assembled = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        const delta = extractDelta(data);
        if (delta) {
          assembled += delta;
          onToken?.(delta);
        }
      }
    }

    const tail = buffer.trim();
    if (tail.startsWith('data:')) {
      const data = tail.slice(5).trim();
      if (data && data !== '[DONE]') {
        const delta = extractDelta(data);
        if (delta) {
          assembled += delta;
          onToken?.(delta);
        }
      }
    }

    return assembled.trim();
  }

  private async callOpenAiCompatible(
    safeBaseUrl: string,
    model: string,
    apiKey: string,
    prompt: string,
    timeoutMs: number,
    onToken?: (token: string) => void,
  ): Promise<AdapterResponse> {
    const endpoint = `${safeBaseUrl}/chat/completions`;
    const response = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        stream: true,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        mode: this.mode,
        text: null,
        error: `官方 API 请求失败（HTTP ${response.status}）`,
      };
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const text = await this.readSseStream(
        response,
        (data) => {
          try {
            const parsed = JSON.parse(data) as {
              choices?: Array<{
                delta?: { content?: unknown };
                message?: { content?: unknown };
              }>;
            };
            const piece =
              parsed.choices?.[0]?.delta?.content ??
              parsed.choices?.[0]?.message?.content;
            return typeof piece === 'string' ? piece : null;
          } catch {
            return null;
          }
        },
        onToken,
      );
      return { mode: this.mode, text: text || null };
    }

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = json?.choices?.[0]?.message?.content;
    return {
      mode: this.mode,
      text: typeof content === 'string' && content.trim() ? content.trim() : null,
    };
  }

  private async callAnthropic(
    safeBaseUrl: string,
    model: string,
    apiKey: string,
    prompt: string,
    timeoutMs: number,
    onToken?: (token: string) => void,
  ): Promise<AdapterResponse> {
    const endpoint = `${safeBaseUrl}/messages`;
    const response = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        temperature: 0.2,
        stream: true,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        mode: this.mode,
        text: null,
        error: `Anthropic 官方 API 请求失败（HTTP ${response.status}）`,
      };
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const text = await this.readSseStream(
        response,
        (data) => {
          try {
            const parsed = JSON.parse(data) as {
              type?: string;
              delta?: { type?: string; text?: unknown };
            };
            if (
              parsed.type === 'content_block_delta' &&
              typeof parsed.delta?.text === 'string'
            ) {
              return parsed.delta.text;
            }
            return null;
          } catch {
            return null;
          }
        },
        onToken,
      );
      return { mode: this.mode, text: text || null };
    }

    const json = (await response.json()) as {
      content?: Array<{ type?: string; text?: unknown }>;
    };
    const textParts = (json.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => String(c.text));
    const merged = textParts.join('').trim();
    return { mode: this.mode, text: merged || null };
  }

  private async callGemini(
    safeBaseUrl: string,
    model: string,
    apiKey: string,
    prompt: string,
    timeoutMs: number,
    onToken?: (token: string) => void,
  ): Promise<AdapterResponse> {
    const cleanModel = encodeURIComponent(model.replace(/^models\//i, ''));
    const endpoint = `${safeBaseUrl}/models/${cleanModel}:streamGenerateContent?alt=sse`;
    const response = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        mode: this.mode,
        text: null,
        error: `Gemini 官方 API 请求失败（HTTP ${response.status}）`,
      };
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const text = await this.readSseStream(
        response,
        (data) => {
          try {
            const parsed = JSON.parse(data) as {
              candidates?: Array<{
                content?: { parts?: Array<{ text?: unknown }> };
              }>;
            };
            const parts = parsed.candidates?.[0]?.content?.parts ?? [];
            const piece = parts
              .map((p) => (typeof p.text === 'string' ? p.text : ''))
              .join('');
            return piece || null;
          } catch {
            return null;
          }
        },
        onToken,
      );
      return { mode: this.mode, text: text || null };
    }

    const json = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: unknown }> };
      }>;
    };
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const text = parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim();
    return { mode: this.mode, text: text || null };
  }
}

export class ManualBridgeAdapter implements IPersonAgentAdapter {
  readonly mode: PersonAgentAdapterMode = 'manual-bridge';

  createPacket(agent: PersonAgentConfig, promptText: string): ManualBridgePacket {
    return {
      packetId: randomUUID(),
      agentId: agent.id,
      agentName: agent.name,
      promptText,
      createdAt: new Date().toISOString(),
    };
  }

  async invoke(request: AdapterRequest): Promise<AdapterResponse> {
    const packet = this.createPacket(request.agent, request.prompt);
    return {
      mode: this.mode,
      text: null,
      manualBridgePacket: packet,
    };
  }
}

export function createPersonAgentAdapter(
  mode: PersonAgentAdapterMode,
  deps: {
    envDetector: EnvDetector;
    secretStore?: EncryptedSecretStore;
    fetchImpl?: typeof fetch;
  },
): IPersonAgentAdapter {
  if (mode === 'official-api') {
    return new OfficialApiAdapter({
      secretStore: deps.secretStore,
      fetchImpl: deps.fetchImpl,
    });
  }
  if (mode === 'manual-bridge') {
    return new ManualBridgeAdapter();
  }
  return new OfficialCliAdapter(deps.envDetector);
}
