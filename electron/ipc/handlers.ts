import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  nativeImage,
  shell,
  type BrowserWindow,
} from 'electron';
import {
  IPC_CHANNELS,
  type AgentQuotaStatus,
  type AgentRegistrySnapshot,
  type ApiKeyProbeInput,
  type AppendSharedMemoryInput,
  type ApproveDispatchInput,
  type AuditLogQueryOptions,
  type ChatImageAttachment,
  type ChatStreamEvent,
  type CircuitBreakerEvent,
  type ClipboardSnapshot,
  type ManualHandoffInput,
  type PersonAgentConfig,
  type PtyDataEvent,
  type PtyExitEvent,
  type PtySpawnOptions,
  type RollbackMode,
  type RoutingMode,
  type SaveApiKeyMainAgentInput,
  type SendChatMessageInput,
  type StartSwarmInput,
  type SubmitManualBridgeReplyInput,
  type SwarmStreamEvent,
  type TranscribeAudioInput,
  type TranscribeAudioResult,
  type WorkerAgentConfig,
} from '../../shared/types';
import {
  assertSafeOfficialBaseUrl,
  detectAndProbeApiKey,
  OFFICIAL_API_PRESETS,
} from '../core/apiKeyDetector';
import type { AgentRegistry } from '../core/agentRegistry';
import type { EnvDetector } from '../core/envDetector';
import type { GitVersionManager } from '../core/gitVersionManager';
import {
  buildMcpConfigSnippet,
  type MemoryStore,
} from '../core/memoryStore';
import type { EncryptedSecretStore } from '../core/personAgentAdapter';
import type { PtyManager } from '../core/ptyManager';
import type { QuotaMonitor } from '../core/quotaMonitor';
import type { SessionRouter } from '../core/sessionRouter';
import { transcribeAudioWithSavedApi } from '../core/speechTranscriber';
import type { SwarmOrchestrator } from '../core/swarmOrchestrator';
import type { WorktreeManager } from '../core/worktreeManager';

export interface IpcHandlerDeps {
  envDetector: EnvDetector;
  agentRegistry: AgentRegistry;
  ptyManager: PtyManager;
  sessionRouter: SessionRouter;
  swarmOrchestrator: SwarmOrchestrator;
  gitVersionManager: GitVersionManager;
  worktreeManager: WorktreeManager;
  memoryStore: MemoryStore;
  quotaMonitor: QuotaMonitor;
  secretStore: EncryptedSecretStore;
  mcpServerScriptPath: string;
  getMainWindow: () => BrowserWindow | null;
  defaultCwd: string;
  bridgeImagesDir: string;
}

const BRIDGE_IMAGE_NAME_RE = /^[a-z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/i;
const MAX_BRIDGE_IMAGE_BYTES = 15 * 1024 * 1024;
const MIME_EXT_MAP: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const EXT_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function resolveSafeBridgeImagePath(
  bridgeImagesDir: string,
  fileName: string,
): string | null {
  const trimmed = (fileName ?? '').trim();
  if (!BRIDGE_IMAGE_NAME_RE.test(trimmed)) return null;
  const full = path.resolve(bridgeImagesDir, trimmed);
  const root = path.resolve(bridgeImagesDir) + path.sep;
  if (!full.toLowerCase().startsWith(root.toLowerCase())) return null;
  return full;
}

async function readClipboardImagePayload(): Promise<{
  buffer: Buffer;
  mimeType: string;
} | null> {
  const items = await clipboard.read();
  for (const item of items) {
    const imgType = item.types.find((t) =>
      /^image\/(png|jpeg|webp|gif)$/i.test(t),
    );
    if (!imgType) continue;
    const blob = await item.getType(imgType);
    if (blob && 'arrayBuffer' in blob && typeof blob.arrayBuffer === 'function') {
      const buf = Buffer.from(await blob.arrayBuffer());
      if (buf.length > 0 && buf.length <= MAX_BRIDGE_IMAGE_BYTES) {
        return { buffer: buf, mimeType: imgType.toLowerCase() };
      }
    }
  }
  return null;
}

function enrichRegistryWithSecretMeta(
  snapshot: AgentRegistrySnapshot,
  secretStore: EncryptedSecretStore,
): AgentRegistrySnapshot {
  return {
    ...snapshot,
    personAgents: snapshot.personAgents.map((agent) => {
      const meta = secretStore.getMeta(agent.id);
      return {
        ...agent,
        hasEncryptedApiKey: meta.hasKey,
        maskedApiKey: meta.maskedPreview ?? undefined,
      };
    }),
  };
}

function assertSafeExternalUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Disallowed external URL protocol: ${parsed.protocol}`);
  }
  return parsed.toString();
}

export function registerIpcHandlers(deps: IpcHandlerDeps): () => void {
  const {
    envDetector,
    agentRegistry,
    ptyManager,
    sessionRouter,
    swarmOrchestrator,
    gitVersionManager,
    worktreeManager,
    memoryStore,
    quotaMonitor,
    secretStore,
    mcpServerScriptPath,
    getMainWindow,
    defaultCwd,
    bridgeImagesDir,
  } = deps;

  const registeredChannels: string[] = [];
  const handle = (
    channel: string,
    listener: Parameters<typeof ipcMain.handle>[1],
  ): void => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, listener);
    registeredChannels.push(channel);
  };

  handle(IPC_CHANNELS.env.detectAll, () =>
    envDetector.detectAll(agentRegistry.getCustomPathMap()),
  );
  handle(
    IPC_CHANNELS.env.detectTool,
    (_event, id: string, commandOrPath: string) =>
      envDetector.detectTool(id, commandOrPath),
  );

  handle(IPC_CHANNELS.agents.getRegistry, () =>
    enrichRegistryWithSecretMeta(agentRegistry.getSnapshot(), secretStore),
  );
  handle(IPC_CHANNELS.agents.setActivePersonAgent, (_event, id: string) =>
    enrichRegistryWithSecretMeta(
      agentRegistry.setActivePersonAgent(id),
      secretStore,
    ),
  );
  handle(
    IPC_CHANNELS.agents.upsertPersonAgent,
    (_event, agent: PersonAgentConfig) =>
      enrichRegistryWithSecretMeta(
        agentRegistry.upsertPersonAgent(agent),
        secretStore,
      ),
  );
  handle(IPC_CHANNELS.agents.deletePersonAgent, (_event, id: string) => {
    secretStore.deleteSecret(id);
    return enrichRegistryWithSecretMeta(
      agentRegistry.deletePersonAgent(id),
      secretStore,
    );
  });
  handle(
    IPC_CHANNELS.agents.upsertWorkerAgent,
    (_event, agent: WorkerAgentConfig) =>
      agentRegistry.upsertWorkerAgent(agent),
  );
  handle(IPC_CHANNELS.agents.deleteWorkerAgent, (_event, id: string) =>
    agentRegistry.deleteWorkerAgent(id),
  );
  handle(
    IPC_CHANNELS.agents.updateAgentPath,
    async (
      _event,
      kind: 'person' | 'worker',
      id: string,
      customPath: string,
    ) => {
      const registry = agentRegistry.setCustomPath(kind, id, customPath);
      const agent =
        kind === 'person'
          ? agentRegistry.getPersonAgent(id)
          : agentRegistry.getWorkerAgent(id);
      const probeId = agent?.command || id;
      const target = customPath.trim() || probeId;
      const detected = await envDetector.detectTool(probeId, target);
      return { registry, detected };
    },
  );

  handle(IPC_CHANNELS.pty.spawn, (_event, options: PtySpawnOptions) =>
    ptyManager.spawn({ ...options, cwd: options.cwd || defaultCwd }),
  );
  handle(
    IPC_CHANNELS.pty.spawnAgentSession,
    async (
      _event,
      kind: 'person' | 'worker',
      agentId: string,
      mode: 'interactive' | 'login',
      cwd?: string,
    ) => {
      const launch = await agentRegistry.resolveAgentLaunch(
        kind,
        agentId,
        mode,
        envDetector,
      );
      const targetCwd = cwd || defaultCwd;
      if (kind === 'worker' && mode === 'interactive') {
        const result = await ptyManager.spawnWorkerInWorktree({
          agentId: launch.agentId,
          title: launch.title,
          command: launch.command,
          args: launch.args,
          repoPath: targetCwd,
          taskId: randomUUID().slice(0, 8),
          agentName: agentId,
        });
        return result.session;
      }
      return ptyManager.spawn({
        agentId: launch.agentId,
        title: launch.title,
        command: launch.command,
        args: launch.args,
        cwd: targetCwd,
      });
    },
  );
  handle(
    IPC_CHANNELS.pty.write,
    (_event, sessionId: string, data: string) => {
      ptyManager.write(sessionId, data);
    },
  );
  handle(
    IPC_CHANNELS.pty.resize,
    (_event, sessionId: string, cols: number, rows: number) => {
      ptyManager.resize(sessionId, cols, rows);
    },
  );
  handle(IPC_CHANNELS.pty.kill, (_event, sessionId: string) =>
    ptyManager.kill(sessionId),
  );
  handle(IPC_CHANNELS.pty.list, () => ptyManager.listSessions());
  handle(IPC_CHANNELS.pty.getBuffer, (_event, sessionId: string) =>
    ptyManager.getBuffer(sessionId),
  );

  handle(IPC_CHANNELS.chat.getState, () => sessionRouter.getState());
  handle(IPC_CHANNELS.chat.setRoutingMode, (_event, mode: RoutingMode) =>
    sessionRouter.setRoutingMode(mode),
  );
  handle(
    IPC_CHANNELS.chat.sendMessage,
    (_event, input: SendChatMessageInput) => sessionRouter.sendMessage(input),
  );
  handle(
    IPC_CHANNELS.chat.manualHandoff,
    (_event, input: ManualHandoffInput) => sessionRouter.manualHandoff(input),
  );
  handle(
    IPC_CHANNELS.chat.sendWorkerInput,
    (_event, messageId: string, data: string) => {
      sessionRouter.sendWorkerInput(messageId, data);
    },
  );
  handle(IPC_CHANNELS.chat.cancelRun, () => sessionRouter.cancelRun());
  handle(IPC_CHANNELS.chat.clearSession, () => sessionRouter.clearSession());
  handle(
    IPC_CHANNELS.chat.approveDispatch,
    (_event, input: ApproveDispatchInput) =>
      sessionRouter.approveDispatch(input),
  );
  handle(
    IPC_CHANNELS.chat.rejectDispatch,
    (_event, messageId: string, reason?: string) =>
      sessionRouter.rejectDispatch(messageId, reason),
  );
  handle(
    IPC_CHANNELS.chat.submitManualBridgeReply,
    (_event, input: SubmitManualBridgeReplyInput) =>
      sessionRouter.submitManualBridgeReply(input),
  );
  handle(
    IPC_CHANNELS.chat.createConversation,
    (_event, workspacePath?: string, title?: string) =>
      sessionRouter.createConversation(workspacePath, title),
  );
  handle(
    IPC_CHANNELS.chat.switchConversation,
    (_event, conversationId: string) =>
      sessionRouter.switchConversation(conversationId),
  );
  handle(
    IPC_CHANNELS.chat.renameConversation,
    (_event, conversationId: string, title: string) =>
      sessionRouter.renameConversation(conversationId, title),
  );
  handle(
    IPC_CHANNELS.chat.deleteConversation,
    (_event, conversationId: string) =>
      sessionRouter.deleteConversation(conversationId),
  );
  handle(
    IPC_CHANNELS.chat.setConversationWorkspace,
    (_event, workspacePath: string, conversationId?: string) =>
      sessionRouter.setConversationWorkspace(workspacePath, conversationId),
  );

  handle(
    IPC_CHANNELS.personAgent.probeApiKey,
    (_event, input: ApiKeyProbeInput) => detectAndProbeApiKey(input),
  );
  handle(
    IPC_CHANNELS.personAgent.saveApiKeyMainAgent,
    (_event, input: SaveApiKeyMainAgentInput) => {
      const safeBaseUrl = assertSafeOfficialBaseUrl(input.baseUrl);
      const model = input.model?.trim();
      if (!model) {
        throw new Error('请选择或填写有效的官方模型名称');
      }
      const preset = OFFICIAL_API_PRESETS[input.provider];
      const agentId = (
        input.agentId?.trim() || `${input.provider}-main-agent`
      )
        .toLowerCase()
        .replace(/[^a-z0-9-_]/g, '-');
      const existing = agentRegistry.getPersonAgent(agentId);
      const agentName =
        input.name?.trim() || existing?.name || `${preset.label} (${model})`;

      const secretMeta = secretStore.setSecret(
        agentId,
        input.apiKey,
        input.provider,
      );

      agentRegistry.upsertPersonAgent({
        id: agentId,
        name: agentName,
        description: existing?.description || `${preset.label} MainAgent（safeStorage 加密存储）`,
        providerType: 'official-api',
        command: existing?.command ?? '',
        defaultArgs: existing?.defaultArgs ?? [],
        loginArgs: existing?.loginArgs,
        apiProvider: input.provider,
        apiBaseUrl: safeBaseUrl,
        apiModel: model,
        availableModels: input.availableModels ?? existing?.availableModels,
        builtIn: existing?.builtIn ?? false,
      });

      const snapshot =
        input.setAsMainAgent !== false
          ? agentRegistry.setActivePersonAgent(agentId)
          : agentRegistry.getSnapshot();

      return {
        registry: enrichRegistryWithSecretMeta(snapshot, secretStore),
        secretMeta,
      };
    },
  );
  handle(
    IPC_CHANNELS.personAgent.deleteEncryptedKey,
    (_event, agentId: string) => secretStore.deleteSecret(agentId),
  );
  handle(IPC_CHANNELS.personAgent.listSecretMeta, () =>
    secretStore.listMeta(),
  );
  handle(
    IPC_CHANNELS.personAgent.buildManualBridgePacket,
    (_event, goal: string, cwd?: string) =>
      sessionRouter.buildManualBridgePacket(goal, cwd),
  );

  handle(IPC_CHANNELS.system.getDefaultCwd, () => defaultCwd);
  handle(IPC_CHANNELS.system.openExternal, async (_event, url: string) => {
    const safeUrl = assertSafeExternalUrl(url);
    await shell.openExternal(safeUrl);
  });
  handle(IPC_CHANNELS.system.selectRepoDirectory, async () => {
    const win = getMainWindow();
    const options = { properties: ['openDirectory'] as ('openDirectory')[] };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  handle(
    IPC_CHANNELS.system.readClipboardContent,
    async (): Promise<ClipboardSnapshot> => {
      try {
        const imgPayload = await readClipboardImagePayload();
        if (imgPayload) {
          const decoded = nativeImage.createFromBuffer(imgPayload.buffer);
          const pngBuffer = decoded.isEmpty() ? imgPayload.buffer : decoded.toPNG();
          const hash =
            'img:' + createHash('sha1').update(pngBuffer).digest('hex');
          const size = decoded.isEmpty() ? undefined : decoded.getSize();
          const preview =
            decoded.isEmpty()
              ? null
              : size && size.width > 360
                ? decoded.resize({ width: 360 })
                : decoded;
          const imageDataUrl = preview
            ? preview.toDataURL()
            : `data:${imgPayload.mimeType};base64,${imgPayload.buffer.toString('base64')}`;
          return {
            kind: 'image',
            hash,
            imageDataUrl,
            width: size?.width,
            height: size?.height,
          };
        }
      } catch {
        // Fallback to text read if clipboard image format isn't supported
      }
      const text = ((await clipboard.readText()) ?? '').trim();
      if (text) {
        const hash = 'txt:' + createHash('sha1').update(text).digest('hex');
        return { kind: 'text', hash, text };
      }
      return { kind: 'empty', hash: '' };
    },
  );

  handle(
    IPC_CHANNELS.system.writeClipboardText,
    async (_event, text: string): Promise<boolean> => {
      await clipboard.writeText(String(text ?? ''));
      return true;
    },
  );

  handle(
    IPC_CHANNELS.system.saveClipboardImage,
    async (_event, label?: string): Promise<ChatImageAttachment | null> => {
      const imgPayload = await readClipboardImagePayload();
      if (!imgPayload) return null;
      const decoded = nativeImage.createFromBuffer(imgPayload.buffer);
      const bufferToSave = decoded.isEmpty() ? imgPayload.buffer : decoded.toPNG();
      const ext = decoded.isEmpty()
        ? (MIME_EXT_MAP[imgPayload.mimeType] ?? 'png')
        : 'png';
      const mimeType = decoded.isEmpty() ? imgPayload.mimeType : 'image/png';
      if (bufferToSave.length === 0 || bufferToSave.length > MAX_BRIDGE_IMAGE_BYTES) {
        throw new Error('剪贴板图片为空或超过 15 MB 限制');
      }
      fs.mkdirSync(bridgeImagesDir, { recursive: true });
      const id = randomUUID();
      const fileName = `${id}.${ext}`;
      fs.writeFileSync(path.join(bridgeImagesDir, fileName), bufferToSave);
      const size = decoded.isEmpty() ? undefined : decoded.getSize();
      return {
        id,
        fileName,
        mimeType,
        width: size?.width,
        height: size?.height,
        createdAt: new Date().toISOString(),
        label: label?.trim() || undefined,
      };
    },
  );

  handle(
    IPC_CHANNELS.system.saveBridgeImageDataUrl,
    (_event, dataUrl: string, label?: string): ChatImageAttachment => {
      const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
        String(dataUrl ?? '').trim(),
      );
      if (!match) {
        throw new Error('仅支持 PNG / JPEG / WebP / GIF 图片格式');
      }
      const mimeType = match[1].toLowerCase();
      const ext = MIME_EXT_MAP[mimeType] ?? 'png';
      const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
      if (buffer.length === 0 || buffer.length > MAX_BRIDGE_IMAGE_BYTES) {
        throw new Error('图片为空或超过 15 MB 限制');
      }
      fs.mkdirSync(bridgeImagesDir, { recursive: true });
      const id = randomUUID();
      const fileName = `${id}.${ext}`;
      fs.writeFileSync(path.join(bridgeImagesDir, fileName), buffer);
      const decoded = nativeImage.createFromBuffer(buffer);
      const size = decoded.isEmpty() ? undefined : decoded.getSize();
      return {
        id,
        fileName,
        mimeType,
        width: size?.width,
        height: size?.height,
        createdAt: new Date().toISOString(),
        label: label?.trim() || undefined,
      };
    },
  );

  handle(
    IPC_CHANNELS.system.readBridgeImage,
    (_event, fileName: string): string | null => {
      const fullPath = resolveSafeBridgeImagePath(bridgeImagesDir, fileName);
      if (!fullPath || !fs.existsSync(fullPath)) return null;
      const buffer = fs.readFileSync(fullPath);
      if (buffer.length > MAX_BRIDGE_IMAGE_BYTES) return null;
      const ext = path.extname(fullPath).slice(1).toLowerCase();
      const mime = EXT_MIME_MAP[ext] ?? 'image/png';
      return `data:${mime};base64,${buffer.toString('base64')}`;
    },
  );

  handle(
    IPC_CHANNELS.system.writeClipboardImage,
    async (_event, fileName: string): Promise<boolean> => {
      const fullPath = resolveSafeBridgeImagePath(bridgeImagesDir, fileName);
      if (!fullPath || !fs.existsSync(fullPath)) return false;
      const img = nativeImage.createFromPath(fullPath);
      const pngBuffer = img.isEmpty() ? fs.readFileSync(fullPath) : img.toPNG();
      const mimeType = img.isEmpty()
        ? (EXT_MIME_MAP[path.extname(fullPath).slice(1).toLowerCase()] ?? 'image/png')
        : 'image/png';
      const blob = new Blob([new Uint8Array(pngBuffer)], { type: mimeType });
      await clipboard.write([new ClipboardItem({ [mimeType]: blob })]);
      return true;
    },
  );

  handle(
    IPC_CHANNELS.system.revealBridgeImage,
    (_event, fileName: string): boolean => {
      const fullPath = resolveSafeBridgeImagePath(bridgeImagesDir, fileName);
      if (!fullPath || !fs.existsSync(fullPath)) return false;
      shell.showItemInFolder(fullPath);
      return true;
    },
  );

  handle(
    IPC_CHANNELS.system.transcribeAudio,
    (_event, input: TranscribeAudioInput): Promise<TranscribeAudioResult> =>
      transcribeAudioWithSavedApi(input, agentRegistry, secretStore),
  );

  handle(IPC_CHANNELS.worktree.list, (_event, repoPath: string) =>
    worktreeManager.listWorktrees(repoPath),
  );
  handle(
    IPC_CHANNELS.worktree.create,
    (_event, repoPath: string, taskId: string, agentName: string) =>
      worktreeManager.createWorktree(repoPath, taskId, agentName),
  );
  handle(IPC_CHANNELS.worktree.getDiff, (_event, worktreePath: string) =>
    worktreeManager.getDiff(worktreePath),
  );
  handle(IPC_CHANNELS.worktree.merge, (_event, worktreePath: string) =>
    worktreeManager.mergeWorktree(worktreePath),
  );
  handle(IPC_CHANNELS.worktree.cleanup, (_event, worktreePath: string) =>
    worktreeManager.cleanupWorktree(worktreePath),
  );

  handle(IPC_CHANNELS.git.getRepoStatus, (_event, repoPath: string) =>
    gitVersionManager.getRepoStatus(repoPath),
  );
  handle(
    IPC_CHANNELS.git.createCheckpoint,
    (_event, repoPath: string, label: string) =>
      gitVersionManager.createCheckpoint(repoPath, label),
  );
  handle(
    IPC_CHANNELS.git.getCommitHistory,
    (_event, repoPath: string, limit?: number) =>
      gitVersionManager.getCommitHistory(repoPath, limit),
  );
  handle(
    IPC_CHANNELS.git.getCommitFiles,
    (_event, repoPath: string, commitHash: string) =>
      gitVersionManager.getCommitFiles(repoPath, commitHash),
  );
  handle(
    IPC_CHANNELS.git.rollbackToCommit,
    (_event, repoPath: string, commitHash: string, mode: RollbackMode) =>
      gitVersionManager.rollbackToCommit(repoPath, commitHash, mode),
  );
  handle(
    IPC_CHANNELS.git.restoreSingleFile,
    (_event, repoPath: string, commitHash: string, filePath: string) =>
      gitVersionManager.restoreSingleFile(repoPath, commitHash, filePath),
  );
  handle(IPC_CHANNELS.git.getRemoteInfo, (_event, repoPath: string) =>
    gitVersionManager.getRemoteInfo(repoPath),
  );
  handle(
    IPC_CHANNELS.git.bindGitHubRemote,
    (_event, repoPath: string, githubUrl: string) =>
      gitVersionManager.bindGitHubRemote(repoPath, githubUrl),
  );
  handle(
    IPC_CHANNELS.git.cloneGitHubRepo,
    (_event, githubUrl: string, parentDir: string) =>
      gitVersionManager.cloneGitHubRepo(githubUrl, parentDir),
  );
  handle(IPC_CHANNELS.git.getGitHubCliStatus, () =>
    gitVersionManager.getGitHubCliStatus(),
  );
  handle(IPC_CHANNELS.git.listGitHubRepos, (_event, limit?: number) =>
    gitVersionManager.listGitHubRepos(limit),
  );

  handle(IPC_CHANNELS.memory.readSharedMemory, (_event, projectPath: string) =>
    memoryStore.readSharedMemory(projectPath),
  );
  handle(
    IPC_CHANNELS.memory.writeSharedMemory,
    (_event, projectPath: string, content: string) =>
      memoryStore.writeSharedMemory(projectPath, content),
  );
  handle(
    IPC_CHANNELS.memory.appendSharedMemory,
    (_event, input: AppendSharedMemoryInput) =>
      memoryStore.appendSharedMemory(input),
  );
  handle(
    IPC_CHANNELS.memory.listTaskRecords,
    (_event, projectPath?: string, limit?: number) =>
      memoryStore.listTaskRecords(projectPath, limit),
  );
  handle(IPC_CHANNELS.memory.deleteTaskRecord, (_event, id: string) =>
    memoryStore.deleteTaskRecord(id),
  );
  handle(IPC_CHANNELS.memory.getMcpConfig, (_event, projectPath: string) =>
    buildMcpConfigSnippet({
      serverScriptPath: mcpServerScriptPath,
      dbPath: memoryStore.getDbPath(),
      projectPath,
    }),
  );

  handle(IPC_CHANNELS.quota.getAllStatuses, () =>
    quotaMonitor.getAllStatuses(),
  );
  handle(IPC_CHANNELS.quota.probeCommand, (_event, agentId: string) =>
    quotaMonitor.probeQuotaCommand(agentId),
  );
  handle(IPC_CHANNELS.quota.clearCooldown, (_event, agentId: string) =>
    quotaMonitor.clearCooldown(agentId),
  );

  handle(
    IPC_CHANNELS.audit.listLogs,
    (_event, options?: AuditLogQueryOptions) =>
      quotaMonitor.listAuditLogs(options),
  );

  handle(IPC_CHANNELS.safety.getSettings, () =>
    ptyManager.getSafetySettings(),
  );
  handle(IPC_CHANNELS.safety.setSafeMode, (_event, enabled: boolean) =>
    quotaMonitor.setSafeMode(enabled, ptyManager),
  );

  handle(IPC_CHANNELS.swarm.getState, () => swarmOrchestrator.getState());
  handle(IPC_CHANNELS.swarm.start, (_event, input: StartSwarmInput) =>
    swarmOrchestrator.startSwarm(input),
  );
  handle(IPC_CHANNELS.swarm.cancel, () => swarmOrchestrator.cancelSwarm());
  handle(IPC_CHANNELS.swarm.clear, () => swarmOrchestrator.clearState());

  const onData = (payload: PtyDataEvent): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.pty.onData, payload);
    }
  };

  const onExit = (payload: PtyExitEvent): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.pty.onExit, payload);
    }
  };

  const onCircuitTripped = (payload: CircuitBreakerEvent): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.pty.onCircuitTripped, payload);
    }
  };

  const onQuotaUpdated = (payload: AgentQuotaStatus[]): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.quota.onUpdated, payload);
    }
  };

  const onChatEvent = (payload: ChatStreamEvent): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.chat.onEvent, payload);
    }
  };

  const onSwarmEvent = (payload: SwarmStreamEvent): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.swarm.onEvent, payload);
    }
  };

  ptyManager.on('data', onData);
  ptyManager.on('exit', onExit);
  ptyManager.on('circuit-tripped', onCircuitTripped);
  quotaMonitor.on('updated', onQuotaUpdated);
  sessionRouter.on('event', onChatEvent);
  swarmOrchestrator.on('event', onSwarmEvent);

  return () => {
    for (const channel of registeredChannels) {
      ipcMain.removeHandler(channel);
    }
    ptyManager.off('data', onData);
    ptyManager.off('exit', onExit);
    ptyManager.off('circuit-tripped', onCircuitTripped);
    quotaMonitor.off('updated', onQuotaUpdated);
    sessionRouter.off('event', onChatEvent);
    swarmOrchestrator.off('event', onSwarmEvent);
  };
}
