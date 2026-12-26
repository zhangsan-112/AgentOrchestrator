import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  type IPC_CHANNELS as SharedIpcChannels,
  type AgentQuotaStatus,
  type ApiKeyProbeInput,
  type AppendSharedMemoryInput,
  type ApproveDispatchInput,
  type AuditLogQueryOptions,
  type ChatStreamEvent,
  type CircuitBreakerEvent,
  type ManualHandoffInput,
  type OrchestratorAPI,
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
  type WorkerAgentConfig,
} from '../shared/types';

// Keep preload self-contained for Electron's default sandbox: true runtime.
// Typed against SharedIpcChannels so tsc guarantees exact sync with shared/types.ts.
const IPC_CHANNELS: typeof SharedIpcChannels = {
  env: {
    detectAll: 'env:detectAll',
    detectTool: 'env:detectTool',
  },
  agents: {
    getRegistry: 'agents:getRegistry',
    setActivePersonAgent: 'agents:setActivePersonAgent',
    upsertPersonAgent: 'agents:upsertPersonAgent',
    deletePersonAgent: 'agents:deletePersonAgent',
    upsertWorkerAgent: 'agents:upsertWorkerAgent',
    deleteWorkerAgent: 'agents:deleteWorkerAgent',
    updateAgentPath: 'agents:updateAgentPath',
  },
  pty: {
    spawn: 'pty:spawn',
    spawnAgentSession: 'pty:spawnAgentSession',
    write: 'pty:write',
    resize: 'pty:resize',
    kill: 'pty:kill',
    list: 'pty:list',
    getBuffer: 'pty:getBuffer',
    onData: 'pty:data',
    onExit: 'pty:exit',
    onCircuitTripped: 'pty:circuitTripped',
  },
  chat: {
    getState: 'chat:getState',
    setRoutingMode: 'chat:setRoutingMode',
    sendMessage: 'chat:sendMessage',
    manualHandoff: 'chat:manualHandoff',
    sendWorkerInput: 'chat:sendWorkerInput',
    cancelRun: 'chat:cancelRun',
    clearSession: 'chat:clearSession',
    approveDispatch: 'chat:approveDispatch',
    rejectDispatch: 'chat:rejectDispatch',
    submitManualBridgeReply: 'chat:submitManualBridgeReply',
    createConversation: 'chat:createConversation',
    switchConversation: 'chat:switchConversation',
    renameConversation: 'chat:renameConversation',
    deleteConversation: 'chat:deleteConversation',
    setConversationWorkspace: 'chat:setConversationWorkspace',
    onEvent: 'chat:event',
  },
  personAgent: {
    probeApiKey: 'personAgent:probeApiKey',
    saveApiKeyMainAgent: 'personAgent:saveApiKeyMainAgent',
    deleteEncryptedKey: 'personAgent:deleteEncryptedKey',
    listSecretMeta: 'personAgent:listSecretMeta',
    buildManualBridgePacket: 'personAgent:buildManualBridgePacket',
  },
  system: {
    getDefaultCwd: 'system:getDefaultCwd',
    openExternal: 'system:openExternal',
    selectRepoDirectory: 'system:selectRepoDirectory',
    readClipboardContent: 'system:readClipboardContent',
    writeClipboardText: 'system:writeClipboardText',
    saveClipboardImage: 'system:saveClipboardImage',
    saveBridgeImageDataUrl: 'system:saveBridgeImageDataUrl',
    readBridgeImage: 'system:readBridgeImage',
    writeClipboardImage: 'system:writeClipboardImage',
    revealBridgeImage: 'system:revealBridgeImage',
    transcribeAudio: 'system:transcribeAudio',
  },
  worktree: {
    list: 'worktree:list',
    create: 'worktree:create',
    getDiff: 'worktree:getDiff',
    merge: 'worktree:merge',
    cleanup: 'worktree:cleanup',
  },
  git: {
    getRepoStatus: 'git:getRepoStatus',
    createCheckpoint: 'git:createCheckpoint',
    getCommitHistory: 'git:getCommitHistory',
    getCommitFiles: 'git:getCommitFiles',
    rollbackToCommit: 'git:rollbackToCommit',
    restoreSingleFile: 'git:restoreSingleFile',
    getRemoteInfo: 'git:getRemoteInfo',
    bindGitHubRemote: 'git:bindGitHubRemote',
    cloneGitHubRepo: 'git:cloneGitHubRepo',
    getGitHubCliStatus: 'git:getGitHubCliStatus',
    listGitHubRepos: 'git:listGitHubRepos',
  },
  memory: {
    readSharedMemory: 'memory:readSharedMemory',
    writeSharedMemory: 'memory:writeSharedMemory',
    appendSharedMemory: 'memory:appendSharedMemory',
    listTaskRecords: 'memory:listTaskRecords',
    deleteTaskRecord: 'memory:deleteTaskRecord',
    getMcpConfig: 'memory:getMcpConfig',
  },
  quota: {
    getAllStatuses: 'quota:getAllStatuses',
    probeCommand: 'quota:probeCommand',
    clearCooldown: 'quota:clearCooldown',
    onUpdated: 'quota:updated',
  },
  audit: {
    listLogs: 'audit:listLogs',
  },
  safety: {
    getSettings: 'safety:getSettings',
    setSafeMode: 'safety:setSafeMode',
  },
  swarm: {
    getState: 'swarm:getState',
    start: 'swarm:start',
    cancel: 'swarm:cancel',
    clear: 'swarm:clear',
    onEvent: 'swarm:event',
  },
};

const api: OrchestratorAPI = {
  env: {
    detectAll: () => ipcRenderer.invoke(IPC_CHANNELS.env.detectAll),
    detectTool: (id: string, commandOrPath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.env.detectTool, id, commandOrPath),
  },
  agents: {
    getRegistry: () => ipcRenderer.invoke(IPC_CHANNELS.agents.getRegistry),
    setActivePersonAgent: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.agents.setActivePersonAgent, id),
    upsertPersonAgent: (agent: PersonAgentConfig) =>
      ipcRenderer.invoke(IPC_CHANNELS.agents.upsertPersonAgent, agent),
    deletePersonAgent: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.agents.deletePersonAgent, id),
    upsertWorkerAgent: (agent: WorkerAgentConfig) =>
      ipcRenderer.invoke(IPC_CHANNELS.agents.upsertWorkerAgent, agent),
    deleteWorkerAgent: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.agents.deleteWorkerAgent, id),
    updateAgentPath: (
      kind: 'person' | 'worker',
      id: string,
      customPath: string,
    ) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.agents.updateAgentPath,
        kind,
        id,
        customPath,
      ),
  },
  pty: {
    spawn: (options: PtySpawnOptions) =>
      ipcRenderer.invoke(IPC_CHANNELS.pty.spawn, options),
    spawnAgentSession: (
      kind: 'person' | 'worker',
      agentId: string,
      mode: 'interactive' | 'login',
      cwd?: string,
    ) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.pty.spawnAgentSession,
        kind,
        agentId,
        mode,
        cwd,
      ),
    write: (sessionId: string, data: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.pty.write, sessionId, data),
    resize: (sessionId: string, cols: number, rows: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.pty.resize, sessionId, cols, rows),
    kill: (sessionId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.pty.kill, sessionId),
    list: () => ipcRenderer.invoke(IPC_CHANNELS.pty.list),
    getBuffer: (sessionId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.pty.getBuffer, sessionId),
    onData: (cb: (event: PtyDataEvent) => void) => {
      const listener = (_event: IpcRendererEvent, payload: PtyDataEvent) => {
        cb(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.pty.onData, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.pty.onData, listener);
      };
    },
    onExit: (cb: (event: PtyExitEvent) => void) => {
      const listener = (_event: IpcRendererEvent, payload: PtyExitEvent) => {
        cb(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.pty.onExit, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.pty.onExit, listener);
      };
    },
    onCircuitTripped: (cb: (event: CircuitBreakerEvent) => void) => {
      const listener = (
        _event: IpcRendererEvent,
        payload: CircuitBreakerEvent,
      ) => {
        cb(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.pty.onCircuitTripped, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.pty.onCircuitTripped, listener);
      };
    },
  },
  chat: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.chat.getState),
    setRoutingMode: (mode: RoutingMode) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.setRoutingMode, mode),
    sendMessage: (input: SendChatMessageInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.sendMessage, input),
    manualHandoff: (input: ManualHandoffInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.manualHandoff, input),
    sendWorkerInput: (messageId: string, data: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.sendWorkerInput, messageId, data),
    cancelRun: () => ipcRenderer.invoke(IPC_CHANNELS.chat.cancelRun),
    clearSession: () => ipcRenderer.invoke(IPC_CHANNELS.chat.clearSession),
    approveDispatch: (input: ApproveDispatchInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.approveDispatch, input),
    rejectDispatch: (messageId: string, reason?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.rejectDispatch, messageId, reason),
    submitManualBridgeReply: (input: SubmitManualBridgeReplyInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.submitManualBridgeReply, input),
    createConversation: (workspacePath?: string, title?: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.chat.createConversation,
        workspacePath,
        title,
      ),
    switchConversation: (conversationId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.switchConversation, conversationId),
    renameConversation: (conversationId: string, title: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.chat.renameConversation,
        conversationId,
        title,
      ),
    deleteConversation: (conversationId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.chat.deleteConversation, conversationId),
    setConversationWorkspace: (workspacePath: string, conversationId?: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.chat.setConversationWorkspace,
        workspacePath,
        conversationId,
      ),
    onEvent: (cb: (event: ChatStreamEvent) => void) => {
      const listener = (_event: IpcRendererEvent, payload: ChatStreamEvent) => {
        cb(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.chat.onEvent, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.chat.onEvent, listener);
      };
    },
  },
  personAgent: {
    probeApiKey: (input: ApiKeyProbeInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.personAgent.probeApiKey, input),
    saveApiKeyMainAgent: (input: SaveApiKeyMainAgentInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.personAgent.saveApiKeyMainAgent, input),
    deleteEncryptedKey: (agentId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.personAgent.deleteEncryptedKey, agentId),
    listSecretMeta: () =>
      ipcRenderer.invoke(IPC_CHANNELS.personAgent.listSecretMeta),
    buildManualBridgePacket: (goal: string, cwd?: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.personAgent.buildManualBridgePacket,
        goal,
        cwd,
      ),
  },
  system: {
    getDefaultCwd: () => ipcRenderer.invoke(IPC_CHANNELS.system.getDefaultCwd),
    openExternal: (url: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.system.openExternal, url),
    selectRepoDirectory: () =>
      ipcRenderer.invoke(IPC_CHANNELS.system.selectRepoDirectory),
    readClipboardContent: () =>
      ipcRenderer.invoke(IPC_CHANNELS.system.readClipboardContent),
    writeClipboardText: (text: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.system.writeClipboardText, text),
    saveClipboardImage: (label?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.system.saveClipboardImage, label),
    saveBridgeImageDataUrl: (dataUrl: string, label?: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.system.saveBridgeImageDataUrl,
        dataUrl,
        label,
      ),
    readBridgeImage: (fileName: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.system.readBridgeImage, fileName),
    writeClipboardImage: (fileName: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.system.writeClipboardImage, fileName),
    revealBridgeImage: (fileName: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.system.revealBridgeImage, fileName),
    transcribeAudio: (input: TranscribeAudioInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.system.transcribeAudio, input),
  },
  worktree: {
    list: (repoPath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.worktree.list, repoPath),
    create: (repoPath: string, taskId: string, agentName: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.worktree.create,
        repoPath,
        taskId,
        agentName,
      ),
    getDiff: (worktreePath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.worktree.getDiff, worktreePath),
    merge: (worktreePath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.worktree.merge, worktreePath),
    cleanup: (worktreePath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.worktree.cleanup, worktreePath),
  },
  git: {
    getRepoStatus: (repoPath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.git.getRepoStatus, repoPath),
    createCheckpoint: (repoPath: string, label: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.git.createCheckpoint, repoPath, label),
    getCommitHistory: (repoPath: string, limit?: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.git.getCommitHistory, repoPath, limit),
    getCommitFiles: (repoPath: string, commitHash: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.git.getCommitFiles,
        repoPath,
        commitHash,
      ),
    rollbackToCommit: (
      repoPath: string,
      commitHash: string,
      mode: RollbackMode,
    ) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.git.rollbackToCommit,
        repoPath,
        commitHash,
        mode,
      ),
    restoreSingleFile: (
      repoPath: string,
      commitHash: string,
      filePath: string,
    ) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.git.restoreSingleFile,
        repoPath,
        commitHash,
        filePath,
      ),
    getRemoteInfo: (repoPath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.git.getRemoteInfo, repoPath),
    bindGitHubRemote: (repoPath: string, githubUrl: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.git.bindGitHubRemote,
        repoPath,
        githubUrl,
      ),
    cloneGitHubRepo: (githubUrl: string, parentDir: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.git.cloneGitHubRepo,
        githubUrl,
        parentDir,
      ),
    getGitHubCliStatus: () =>
      ipcRenderer.invoke(IPC_CHANNELS.git.getGitHubCliStatus),
    listGitHubRepos: (limit?: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.git.listGitHubRepos, limit),
  },
  memory: {
    readSharedMemory: (projectPath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.memory.readSharedMemory, projectPath),
    writeSharedMemory: (projectPath: string, content: string) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.memory.writeSharedMemory,
        projectPath,
        content,
      ),
    appendSharedMemory: (input: AppendSharedMemoryInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.memory.appendSharedMemory, input),
    listTaskRecords: (projectPath?: string, limit?: number) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.memory.listTaskRecords,
        projectPath,
        limit,
      ),
    deleteTaskRecord: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.memory.deleteTaskRecord, id),
    getMcpConfig: (projectPath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.memory.getMcpConfig, projectPath),
  },
  quota: {
    getAllStatuses: () => ipcRenderer.invoke(IPC_CHANNELS.quota.getAllStatuses),
    probeCommand: (agentId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.quota.probeCommand, agentId),
    clearCooldown: (agentId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.quota.clearCooldown, agentId),
    onUpdated: (cb: (statuses: AgentQuotaStatus[]) => void) => {
      const listener = (
        _event: IpcRendererEvent,
        payload: AgentQuotaStatus[],
      ) => {
        cb(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.quota.onUpdated, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.quota.onUpdated, listener);
      };
    },
  },
  audit: {
    listLogs: (options?: AuditLogQueryOptions) =>
      ipcRenderer.invoke(IPC_CHANNELS.audit.listLogs, options),
  },
  safety: {
    getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.safety.getSettings),
    setSafeMode: (enabled: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.safety.setSafeMode, enabled),
  },
  swarm: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.swarm.getState),
    start: (input: StartSwarmInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.swarm.start, input),
    cancel: () => ipcRenderer.invoke(IPC_CHANNELS.swarm.cancel),
    clear: () => ipcRenderer.invoke(IPC_CHANNELS.swarm.clear),
    onEvent: (cb: (event: SwarmStreamEvent) => void) => {
      const listener = (
        _event: IpcRendererEvent,
        payload: SwarmStreamEvent,
      ) => {
        cb(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.swarm.onEvent, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.swarm.onEvent, listener);
      };
    },
  },
};

contextBridge.exposeInMainWorld('orchestrator', api);
