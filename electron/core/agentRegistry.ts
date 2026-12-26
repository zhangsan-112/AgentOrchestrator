import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  AgentRegistrySnapshot,
  PersonAgentConfig,
  WorkerAgentConfig,
} from '../../shared/types';
import type { EnvDetector } from './envDetector';

const DEFAULT_ACTIVE_PERSON_AGENT_ID = 'muse';

function createBuiltInPersonAgents(): PersonAgentConfig[] {
  return [
    {
      id: 'muse',
      name: 'Muse',
      description: '默认总控 MainAgent（官方 CLI）',
      providerType: 'cli',
      command: 'muse',
      defaultArgs: [],
      loginArgs: ['login'],
      builtIn: true,
    },
    {
      id: 'grokbot',
      name: 'GrokBot',
      description: 'GrokBot 总控 MainAgent（官方 CLI）',
      providerType: 'cli',
      command: 'grokbot',
      defaultArgs: [],
      loginArgs: ['login'],
      builtIn: true,
    },
    {
      id: 'antigravity-coordinator',
      name: 'Antigravity (总控)',
      description: 'Antigravity 总控 MainAgent（官方 CLI）',
      providerType: 'cli',
      command: 'agy',
      defaultArgs: [],
      loginArgs: ['login'],
      builtIn: true,
    },
  ];
}

function createBuiltInWorkerAgents(): WorkerAgentConfig[] {
  return [
    {
      id: 'codex',
      name: 'Codex',
      description: '后端实现与重构执行代理',
      command: 'codex',
      defaultArgs: [],
      roles: ['backend', 'refactor'],
      loginArgs: ['login'],
      quotaCommand: 'codex doctor',
      billingUrl: 'https://chatgpt.com/codex/settings/usage',
      enabled: true,
      builtIn: true,
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      description: '前端界面、代码审查与测试执行代理',
      command: 'agy',
      defaultArgs: [],
      roles: ['frontend', 'review', 'test'],
      loginArgs: ['login'],
      quotaCommand: 'agy usage',
      billingUrl: 'https://antigravity.google/',
      enabled: true,
      builtIn: true,
    },
    {
      id: 'claude',
      name: 'Claude Code',
      description: '架构设计与深度调试执行代理',
      command: 'claude',
      defaultArgs: [],
      roles: ['architecture', 'debug'],
      loginArgs: ['auth', 'login'],
      quotaCommand: undefined,
      billingUrl: 'https://claude.ai/settings/usage',
      enabled: true,
      builtIn: true,
    },
  ];
}

function sanitizePersonAgent(
  input: PersonAgentConfig,
  forceBuiltIn?: boolean,
): PersonAgentConfig {
  const customPath = input.customPath?.trim();
  const providerType: PersonAgentConfig['providerType'] =
    input.providerType === 'official-api'
      ? 'official-api'
      : input.providerType === 'manual-bridge'
        ? 'manual-bridge'
        : input.providerType === 'official-cli'
          ? 'official-cli'
          : 'cli';
  const result: PersonAgentConfig = {
    id: input.id.trim(),
    name: input.name.trim(),
    description: input.description ?? '',
    providerType,
    command: input.command?.trim() ?? '',
    defaultArgs: Array.isArray(input.defaultArgs)
      ? input.defaultArgs.map(String)
      : [],
    builtIn: forceBuiltIn ?? Boolean(input.builtIn),
  };

  if (customPath) result.customPath = customPath;
  if (Array.isArray(input.loginArgs)) {
    result.loginArgs = input.loginArgs.map(String);
  }
  if (input.apiBaseUrl?.trim()) result.apiBaseUrl = input.apiBaseUrl.trim();
  if (input.apiModel?.trim()) result.apiModel = input.apiModel.trim();
  if (input.apiKeyEnvVar?.trim()) {
    result.apiKeyEnvVar = input.apiKeyEnvVar.trim();
  }
  if (input.apiProvider) {
    result.apiProvider = input.apiProvider;
  }
  if (Array.isArray(input.availableModels)) {
    result.availableModels = input.availableModels.map(String);
  }

  return result;
}

function sanitizeWorkerAgent(
  input: WorkerAgentConfig,
  forceBuiltIn?: boolean,
): WorkerAgentConfig {
  const customPath = input.customPath?.trim();
  const result: WorkerAgentConfig = {
    id: input.id.trim(),
    name: input.name.trim(),
    description: input.description ?? '',
    command: input.command?.trim() ?? '',
    defaultArgs: Array.isArray(input.defaultArgs)
      ? input.defaultArgs.map(String)
      : [],
    roles: Array.isArray(input.roles) ? input.roles.map(String) : [],
    enabled: Boolean(input.enabled),
    builtIn: forceBuiltIn ?? Boolean(input.builtIn),
  };

  if (customPath) result.customPath = customPath;
  if (Array.isArray(input.loginArgs)) {
    result.loginArgs = input.loginArgs.map(String);
  }
  if (input.quotaCommand?.trim()) {
    result.quotaCommand = input.quotaCommand.trim();
  }
  if (input.billingUrl?.trim()) {
    result.billingUrl = input.billingUrl.trim();
  }

  return result;
}

export interface ResolvedAgentLaunch {
  agentId: string;
  title: string;
  command: string;
  args: string[];
}

export class AgentRegistry {
  private readonly storageFilePath?: string;
  private activePersonAgentId: string;
  private personAgents: PersonAgentConfig[];
  private workerAgents: WorkerAgentConfig[];

  constructor(storageFilePath?: string) {
    this.storageFilePath = storageFilePath;
    this.activePersonAgentId = DEFAULT_ACTIVE_PERSON_AGENT_ID;
    this.personAgents = createBuiltInPersonAgents();
    this.workerAgents = createBuiltInWorkerAgents();
    this.loadFromDisk();
  }

  getSnapshot(): AgentRegistrySnapshot {
    return {
      activePersonAgentId: this.activePersonAgentId,
      personAgents: this.personAgents.map((a) => sanitizePersonAgent(a)),
      workerAgents: this.workerAgents.map((a) => sanitizeWorkerAgent(a)),
    };
  }

  getPersonAgent(id: string): PersonAgentConfig | undefined {
    const found = this.personAgents.find((a) => a.id === id);
    return found ? sanitizePersonAgent(found) : undefined;
  }

  getWorkerAgent(id: string): WorkerAgentConfig | undefined {
    const found = this.workerAgents.find((a) => a.id === id);
    return found ? sanitizeWorkerAgent(found) : undefined;
  }

  getCustomPathMap(): Record<string, string | undefined> {
    const map: Record<string, string | undefined> = {};
    for (const agent of this.personAgents) {
      const custom = agent.customPath?.trim();
      if (!custom) continue;
      map[agent.id] = custom;
      if (agent.command) map[agent.command] = custom;
    }
    for (const agent of this.workerAgents) {
      const custom = agent.customPath?.trim();
      if (!custom) continue;
      map[agent.id] = custom;
      if (agent.command) map[agent.command] = custom;
    }
    return map;
  }

  setActivePersonAgent(id: string): AgentRegistrySnapshot {
    const exists = this.personAgents.some((a) => a.id === id);
    if (!exists) {
      throw new Error(`MainAgent not found: ${id}`);
    }
    this.activePersonAgentId = id;
    this.saveToDisk();
    return this.getSnapshot();
  }

  upsertPersonAgent(agent: PersonAgentConfig): AgentRegistrySnapshot {
    if (!agent.id?.trim()) {
      throw new Error('MainAgent id is required');
    }
    if (!agent.name?.trim()) {
      throw new Error('MainAgent name is required');
    }
    const idx = this.personAgents.findIndex((a) => a.id === agent.id);
    if (idx >= 0) {
      const existing = this.personAgents[idx];
      this.personAgents[idx] = sanitizePersonAgent(
        agent,
        existing.builtIn ? true : false,
      );
    } else {
      this.personAgents.push(sanitizePersonAgent(agent, false));
    }
    this.saveToDisk();
    return this.getSnapshot();
  }

  deletePersonAgent(id: string): AgentRegistrySnapshot {
    const idx = this.personAgents.findIndex((a) => a.id === id);
    if (idx < 0) {
      throw new Error(`MainAgent not found: ${id}`);
    }
    if (this.personAgents[idx].builtIn) {
      throw new Error(`Cannot delete built-in MainAgent: ${id}`);
    }
    this.personAgents.splice(idx, 1);
    if (this.activePersonAgentId === id) {
      this.activePersonAgentId =
        this.personAgents.find((a) => a.id === DEFAULT_ACTIVE_PERSON_AGENT_ID)
          ?.id ??
        this.personAgents[0]?.id ??
        DEFAULT_ACTIVE_PERSON_AGENT_ID;
    }
    this.saveToDisk();
    return this.getSnapshot();
  }

  upsertWorkerAgent(agent: WorkerAgentConfig): AgentRegistrySnapshot {
    if (!agent.id?.trim()) {
      throw new Error('WorkerAgent id is required');
    }
    if (!agent.name?.trim()) {
      throw new Error('WorkerAgent name is required');
    }
    const idx = this.workerAgents.findIndex((a) => a.id === agent.id);
    if (idx >= 0) {
      const existing = this.workerAgents[idx];
      this.workerAgents[idx] = sanitizeWorkerAgent(
        agent,
        existing.builtIn ? true : false,
      );
    } else {
      this.workerAgents.push(sanitizeWorkerAgent(agent, false));
    }
    this.saveToDisk();
    return this.getSnapshot();
  }

  deleteWorkerAgent(id: string): AgentRegistrySnapshot {
    const idx = this.workerAgents.findIndex((a) => a.id === id);
    if (idx < 0) {
      throw new Error(`WorkerAgent not found: ${id}`);
    }
    if (this.workerAgents[idx].builtIn) {
      throw new Error(`Cannot delete built-in WorkerAgent: ${id}`);
    }
    this.workerAgents.splice(idx, 1);
    this.saveToDisk();
    return this.getSnapshot();
  }

  setCustomPath(
    kind: 'person' | 'worker',
    id: string,
    customPath: string,
  ): AgentRegistrySnapshot {
    const trimmed = customPath.trim();
    const list = kind === 'person' ? this.personAgents : this.workerAgents;
    const target = list.find((a) => a.id === id);
    if (!target) {
      throw new Error(
        `${kind === 'person' ? 'MainAgent' : 'WorkerAgent'} not found: ${id}`,
      );
    }
    if (trimmed) {
      target.customPath = trimmed;
    } else {
      delete target.customPath;
    }
    this.saveToDisk();
    return this.getSnapshot();
  }

  async resolveAgentLaunch(
    kind: 'person' | 'worker',
    agentId: string,
    mode: 'interactive' | 'login',
    envDetector: EnvDetector,
  ): Promise<ResolvedAgentLaunch> {
    const agent =
      kind === 'person'
        ? this.getPersonAgent(agentId)
        : this.getWorkerAgent(agentId);

    if (!agent) {
      throw new Error(
        `${kind === 'person' ? 'MainAgent' : 'WorkerAgent'} not found: ${agentId}`,
      );
    }

    if (
      kind === 'person' &&
      ((agent as PersonAgentConfig).providerType === 'official-api' ||
        (agent as PersonAgentConfig).providerType === 'manual-bridge')
    ) {
      throw new Error(
        `MainAgent "${agent.name}" 使用 "${(agent as PersonAgentConfig).providerType}" 模式，不支持作为 CLI 终端会话启动。`,
      );
    }

    let resolved = agent.customPath
      ? await envDetector.resolveExecutable(agent.customPath)
      : null;

    if (!resolved && agent.command) {
      resolved = await envDetector.resolveExecutable(agent.command);
    }

    if (!resolved) {
      throw new Error(
        `未找到「${agent.name}」的官方 CLI 命令（${agent.customPath || agent.command}）。请先安装对应官方 CLI、点击「路径」手动指定，或在「总控配置」中切换为 API / 手工桥接模式。`,
      );
    }

    const args =
      mode === 'login'
        ? agent.loginArgs && agent.loginArgs.length > 0
          ? [...agent.loginArgs]
          : ['login']
        : [...(agent.defaultArgs ?? [])];

    const title = mode === 'login' ? `${agent.name} 登录` : agent.name;

    return {
      agentId: agent.id,
      title,
      command: resolved.path,
      args,
    };
  }

  private loadFromDisk(): void {
    if (!this.storageFilePath) return;
    if (!fs.existsSync(this.storageFilePath)) return;

    try {
      const raw = fs.readFileSync(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AgentRegistrySnapshot>;

      const builtInPersonMap = new Map(
        createBuiltInPersonAgents().map((a) => [a.id, a]),
      );
      const mergedPersons: PersonAgentConfig[] = [];
      const seenPersonIds = new Set<string>();

      if (Array.isArray(parsed.personAgents)) {
        for (const item of parsed.personAgents) {
          if (!item || typeof item !== 'object' || !item.id?.trim()) continue;
          const id = item.id.trim();
          // Remove deprecated built-in web bridge presets while preserving user API/CLI agents.
          if (id === 'gemini-web-bridge' || id === 'chatgpt-web-bridge') continue;
          const builtIn = builtInPersonMap.get(id);
          mergedPersons.push(
            sanitizePersonAgent(
              {
                ...(builtIn ?? ({} as PersonAgentConfig)),
                ...item,
                id,
              },
              Boolean(builtIn),
            ),
          );
          seenPersonIds.add(id);
        }
      }

      for (const [id, preset] of builtInPersonMap) {
        if (!seenPersonIds.has(id)) {
          mergedPersons.push(preset);
        }
      }
      this.personAgents = mergedPersons;

      const builtInWorkerMap = new Map(
        createBuiltInWorkerAgents().map((a) => [a.id, a]),
      );
      const mergedWorkers: WorkerAgentConfig[] = [];
      const seenWorkerIds = new Set<string>();

      if (Array.isArray(parsed.workerAgents)) {
        for (const item of parsed.workerAgents) {
          if (!item || typeof item !== 'object' || !item.id?.trim()) continue;
          const id = item.id.trim();
          const builtIn = builtInWorkerMap.get(id);
          mergedWorkers.push(
            sanitizeWorkerAgent(
              {
                ...(builtIn ?? ({} as WorkerAgentConfig)),
                ...item,
                id,
              },
              Boolean(builtIn),
            ),
          );
          seenWorkerIds.add(id);
        }
      }

      for (const [id, preset] of builtInWorkerMap) {
        if (!seenWorkerIds.has(id)) {
          mergedWorkers.push(preset);
        }
      }
      this.workerAgents = mergedWorkers;

      if (
        typeof parsed.activePersonAgentId === 'string' &&
        this.personAgents.some((a) => a.id === parsed.activePersonAgentId)
      ) {
        this.activePersonAgentId = parsed.activePersonAgentId;
      } else {
        this.activePersonAgentId =
          this.personAgents.find((a) => a.id === DEFAULT_ACTIVE_PERSON_AGENT_ID)
            ?.id ??
          this.personAgents[0]?.id ??
          DEFAULT_ACTIVE_PERSON_AGENT_ID;
      }
    } catch {
      // Keep built-in defaults if persisted JSON is unreadable or malformed.
      this.activePersonAgentId = DEFAULT_ACTIVE_PERSON_AGENT_ID;
      this.personAgents = createBuiltInPersonAgents();
      this.workerAgents = createBuiltInWorkerAgents();
    }
  }

  private saveToDisk(): void {
    if (!this.storageFilePath) return;

    const dir = path.dirname(this.storageFilePath);
    fs.mkdirSync(dir, { recursive: true });

    const tmpPath = path.join(
      dir,
      `.${path.basename(this.storageFilePath)}.${process.pid}.${Date.now()}.tmp`,
    );

    const payload = JSON.stringify(this.getSnapshot(), null, 2);
    try {
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.storageFilePath);
    } catch (error) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure.
      }
      throw error;
    }
  }
}
