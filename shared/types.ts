export type ToolId = 'agy' | 'codex' | 'claude' | 'git' | 'muse' | 'grokbot' | (string & {});

export interface DetectedTool {
  id: string;
  command: string;
  resolvedPath: string | null;
  available: boolean;
  version: string | null;
  source: 'path' | 'common-dir' | 'custom' | 'not-found';
  checkedAt: string;
  error?: string;
}

export type PersonAgentProviderType =
  | 'cli'
  | 'official-cli'
  | 'official-api'
  | 'manual-bridge';

export type PersonAgentAdapterMode =
  | 'official-cli'
  | 'official-api'
  | 'manual-bridge';

export type OfficialApiProvider =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'xai'
  | 'deepseek'
  | 'custom';

export interface PersonAgentConfig {
  id: string;
  name: string;
  description: string;
  providerType: PersonAgentProviderType;
  command: string;
  customPath?: string;
  defaultArgs: string[];
  loginArgs?: string[];
  apiBaseUrl?: string;
  apiModel?: string;
  apiKeyEnvVar?: string;
  apiProvider?: OfficialApiProvider;
  hasEncryptedApiKey?: boolean;
  maskedApiKey?: string;
  availableModels?: string[];
  builtIn: boolean;
}

export interface WorkerAgentConfig {
  id: string;
  name: string;
  description: string;
  command: string;
  customPath?: string;
  defaultArgs: string[];
  roles: string[];
  loginArgs?: string[];
  quotaCommand?: string;
  billingUrl?: string;
  enabled: boolean;
  builtIn: boolean;
}

export interface AgentRegistrySnapshot {
  activePersonAgentId: string;
  personAgents: PersonAgentConfig[];
  workerAgents: WorkerAgentConfig[];
}

export interface PtySpawnOptions {
  sessionId?: string;
  agentId?: string;
  title: string;
  command: string;
  args?: string[];
  cwd?: string;
  cols?: number;
  rows?: number;
  worktreePath?: string;
  worktreeBranch?: string;
  repoPath?: string;
  idleTimeoutMs?: number;
  enableCircuitBreaker?: boolean;
}

export interface PtySessionInfo {
  sessionId: string;
  agentId?: string;
  title: string;
  command: string;
  args: string[];
  cwd: string;
  pid: number;
  status: 'running' | 'paused' | 'exited';
  pausedReason?: 'timeout' | 'error-loop';
  exitCode?: number;
  startedAt: string;
  worktreePath?: string;
  worktreeBranch?: string;
  repoPath?: string;
}

export interface PtyDataEvent {
  sessionId: string;
  data: string;
}

export interface PtyExitEvent {
  sessionId: string;
  exitCode: number;
  signal?: number;
}

export type RoutingMode = 'auto' | 'manual';

export type ChatMessageKind =
  | 'user'
  | 'coordinator-plan'
  | 'worker-execution'
  | 'coordinator-summary'
  | 'system';

export type PlannerSource = 'cli' | 'official-api' | 'role-heuristic';

export type WorkerRunStatus =
  | 'queued'
  | 'running'
  | 'awaiting-confirmation'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface HandoffContextSummary {
  fromAgentId: string;
  fromAgentName: string;
  lineCount: number;
  recentLines: string[];
  changedFiles: string[];
  generatedAt: string;
}

export interface PlannedWorkerTask {
  taskId: string;
  step?: number;
  title?: string;
  workerId: string;
  workerName: string;
  role: string;
  instruction: string;
  rationale: string;
}

export interface ChatImageAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  width?: number;
  height?: number;
  createdAt: string;
  label?: string;
}

export interface ClipboardSnapshot {
  kind: 'empty' | 'text' | 'image';
  hash: string;
  text?: string;
  imageDataUrl?: string;
  width?: number;
  height?: number;
}

export interface TranscribeAudioInput {
  audioBase64: string;
  mimeType?: string;
  format?: 'wav' | 'webm';
}

export interface TranscribeAudioResult {
  ok: boolean;
  text?: string;
  model?: string;
  provider?: string;
  error?: string;
  suggestWindowsDictation?: boolean;
}

export interface ChatMessage {
  id: string;
  turnId: string;
  kind: ChatMessageKind;
  senderId: string;
  senderName: string;
  senderRole: 'user' | 'person-agent' | 'worker' | 'system';
  content: string;
  createdAt: string;
  updatedAt: string;
  plannerSource?: PlannerSource;
  fallbackReason?: string;
  plannedTasks?: PlannedWorkerTask[];
  workerId?: string;
  workerRoles?: string[];
  assignedRole?: string;
  ptySessionId?: string;
  status?: WorkerRunStatus;
  exitCode?: number;
  awaitingConfirmation?: boolean;
  confirmationHint?: string;
  handoffFrom?: HandoffContextSummary;
  outputSummaryLines?: string[];
  changedFiles?: string[];
  worktreePath?: string;
  worktreeBranch?: string;
  checkpointTag?: string;
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  relayRound?: number;
  maxRelayRounds?: number;
  manualBridgePacket?: ManualBridgePacket;
  acceptancePacket?: string;
  images?: ChatImageAttachment[];
}

export interface ApiKeyProbeInput {
  apiKey: string;
  providerOverride?: OfficialApiProvider;
  customBaseUrl?: string;
}

export interface ApiKeyProbeResult {
  ok: boolean;
  provider: OfficialApiProvider;
  providerLabel: string;
  baseUrl: string;
  ambiguousPrefix: boolean;
  suggestedProviders: OfficialApiProvider[];
  models: string[];
  recommendedModel: string | null;
  maskedKey: string;
  error?: string;
}

export interface SaveApiKeyMainAgentInput {
  agentId?: string;
  name?: string;
  apiKey: string;
  provider: OfficialApiProvider;
  baseUrl: string;
  model: string;
  availableModels?: string[];
  setAsMainAgent?: boolean;
}

export interface SecretKeyMeta {
  agentId: string;
  hasKey: boolean;
  maskedPreview: string | null;
  provider?: OfficialApiProvider;
  updatedAt?: string;
}

export interface ManualBridgePacket {
  packetId: string;
  agentId: string;
  agentName: string;
  promptText: string;
  createdAt: string;
  mode?: 'direct' | 'dispatch';
}

export interface EditedDispatchTask {
  taskId?: string;
  step?: number;
  title?: string;
  workerId: string;
  role: string;
  instruction: string;
  rationale?: string;
}

export interface ApproveDispatchInput {
  messageId: string;
  tasks?: EditedDispatchTask[];
}

export interface SubmitManualBridgeReplyInput {
  replyText: string;
  cwd?: string;
  goalHint?: string;
  sourceLabel?: string;
  images?: ChatImageAttachment[];
}

export interface LastExecutorSummary {
  agentId: string;
  agentName: string;
  completedAt: string;
}

export interface ChatConversationSummary {
  id: string;
  title: string;
  workspacePath: string;
  messageCount: number;
  routingMode: RoutingMode;
  createdAt: string;
  updatedAt: string;
  isActive: boolean;
}

export interface ChatSessionState {
  routingMode: RoutingMode;
  isBusy: boolean;
  activeTurnId: string | null;
  lastExecutor: LastExecutorSummary | null;
  messages: ChatMessage[];
  pendingApprovalMessageId?: string | null;
  activeManualBridgePacket?: ManualBridgePacket | null;
  activeConversationId?: string;
  conversations?: ChatConversationSummary[];
  workspacePath?: string;
}

export interface SendChatMessageInput {
  content: string;
  mode?: RoutingMode;
  targetWorkerId?: string;
  cwd?: string;
  requireDispatchApproval?: boolean;
  maxRelayRounds?: number;
  privateMainChat?: boolean;
  images?: ChatImageAttachment[];
}

export type ChatStreamEvent =
  | { type: 'message:upsert'; message: ChatMessage }
  | { type: 'state:update'; state: Omit<ChatSessionState, 'messages'> }
  | { type: 'session:cleared' };

export interface GitRepoStatus {
  isGitRepo: boolean;
  repoRoot: string | null;
  currentBranch: string | null;
  headCommit: string | null;
  hasCommits: boolean;
  isDirty: boolean;
  error?: string;
}

export interface GitCheckpoint {
  tagName: string;
  commitHash: string;
  shortHash: string;
  label: string;
  createdAt: string;
  hadUncommittedChanges: boolean;
}

export interface GitCommitItem {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  date: string;
  refs: string[];
  checkpoints: string[];
  isCheckpoint: boolean;
  isHead: boolean;
}

export interface GitHistorySnapshot {
  repoRoot: string;
  currentBranch: string;
  headCommit: string;
  commits: GitCommitItem[];
  checkpoints: GitCheckpoint[];
  backupBranches: string[];
}

export type RollbackMode = 'revert' | 'hard';

export interface GitRollbackResult {
  mode: RollbackMode;
  targetCommit: string;
  newHeadCommit: string;
  backupBranch?: string;
  message: string;
}

export interface GitRestoreFileResult {
  commitHash: string;
  filePath: string;
  restoredAt: string;
}

export interface GitRemoteInfo {
  hasOrigin: boolean;
  originUrl: string | null;
  browserUrl: string | null;
  isGitHub: boolean;
  branch: string;
}

export interface GitCloneResult {
  repoPath: string;
  remoteUrl: string;
  browserUrl: string;
  branch: string;
  alreadyExisted: boolean;
}

export interface GitHubCliStatus {
  installed: boolean;
  loggedIn: boolean;
  account: string | null;
  error?: string;
}

export interface GitHubRepoItem {
  nameWithOwner: string;
  url: string;
  description: string;
  isPrivate: boolean;
  updatedAt: string;
  defaultBranch: string;
}

export interface WorktreeInfo {
  id: string;
  repoPath: string;
  worktreePath: string;
  branchName: string;
  baseBranch: string;
  taskId: string;
  agentName: string;
  baseCommit: string;
  createdAt: string;
  changedFileCount: number;
  status: 'active' | 'merged' | 'removed';
}

export type DiffFileStatus =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'untracked';

export interface WorktreeDiffFile {
  path: string;
  status: DiffFileStatus;
  additions: number;
  deletions: number;
}

export interface WorktreeDiffResult {
  worktreePath: string;
  branchName: string;
  baseBranch: string;
  files: WorktreeDiffFile[];
  diffText: string;
  truncated: boolean;
  hasUncommittedChanges: boolean;
  commitCountAhead: number;
}

export interface WorktreeMergeResult {
  merged: boolean;
  conflict: boolean;
  targetBranch: string;
  mergedCommit?: string;
  checkpoint?: GitCheckpoint;
  cleanedUp: boolean;
  message: string;
}

export interface WorktreeCleanupResult {
  removed: boolean;
  worktreePath: string;
  deletedBranch: string | null;
}

export type SharedMemorySection =
  | 'architecture'
  | 'modified_files'
  | 'pitfalls'
  | 'handoff_log';

export interface SharedMemoryDocument {
  projectPath: string;
  filePath: string;
  exists: boolean;
  content: string;
  updatedAt: string | null;
}

export interface MemoryTaskRecord {
  id: string;
  project_path: string;
  agent_name: string;
  role: string;
  task_summary: string;
  created_at: string;
}

export interface AppendSharedMemoryInput {
  projectPath: string;
  section: SharedMemorySection;
  entry: string;
  agentName?: string;
  role?: string;
  changedFiles?: string[];
  recordToDb?: boolean;
}

export interface ManualHandoffInput {
  targetWorkerId: string;
  projectPath?: string;
  sourceMessageId?: string;
  note?: string;
  includeSharedMemory?: boolean;
}

export interface McpConfigSnippet {
  serverName: string;
  command: string;
  args: string[];
  serverScriptPath: string;
  dbPath: string;
  projectPath: string;
  tools: string[];
  configJson: string;
}

export type QuotaHealthStatus = 'normal' | 'near-limit' | 'cooldown';

export interface AgentQuotaStatus {
  agentId: string;
  agentName: string;
  health: QuotaHealthStatus;
  todayCalls: number;
  todayDurationMs: number;
  todaySuccess: number;
  todayFailed: number;
  weekCalls: number;
  weekDurationMs: number;
  weekSuccess: number;
  weekFailed: number;
  cooldownUntil: string | null;
  cooldownReason: string | null;
  lastUsageSummary: string | null;
  lastUsageSource: 'passive' | 'manual-command' | null;
  lastUsageUpdatedAt: string | null;
  quotaCommand?: string;
  billingUrl?: string;
}

export type CircuitBreakerReason = 'timeout' | 'error-loop';

export interface CircuitBreakerEvent {
  sessionId: string;
  agentId?: string;
  title: string;
  reason: CircuitBreakerReason;
  detail: string;
  errorSignature?: string;
  repeatCount?: number;
  triggeredAt: string;
}

export type AuditLogCategory =
  | 'pty'
  | 'dispatch'
  | 'quota'
  | 'circuit-breaker'
  | 'git'
  | 'handoff'
  | 'safety';

export type AuditLogSeverity = 'info' | 'warn' | 'error';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  category: AuditLogCategory;
  action: string;
  agentId: string | null;
  agentName: string | null;
  severity: AuditLogSeverity;
  summary: string;
  details: string | null;
}

export interface AuditLogQueryOptions {
  limit?: number;
  category?: AuditLogCategory;
  agentId?: string;
}

export interface SafetySettings {
  safeMode: boolean;
  idleTimeoutMinutes: number;
  maxErrorLoopRetries: number;
}

export type SwarmRunStatus =
  | 'idle'
  | 'planning'
  | 'running'
  | 'completed'
  | 'needs-human'
  | 'failed'
  | 'cancelled';

export type SwarmSubtaskStatus =
  | 'queued'
  | 'staggering'
  | 'coding'
  | 'reviewing'
  | 'completed'
  | 'needs-human'
  | 'failed'
  | 'cancelled';

export interface SwarmReviewRound {
  round: number;
  reviewerId: string;
  reviewerName: string;
  sessionId?: string;
  verdict: 'approved' | 'rejected';
  feedback: string;
  completedAt: string;
}

export interface SwarmSubtaskNode {
  id: string;
  title: string;
  role: string;
  scopeHint: string;
  instruction: string;
  rationale: string;
  workerId: string;
  workerName: string;
  reviewerWorkerId?: string;
  reviewerWorkerName?: string;
  dependencies: string[];
  status: SwarmSubtaskStatus;
  staggerDelayMs?: number;
  codingRound: number;
  rejectionCount: number;
  maxReviewRejections: number;
  activeSessionId?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  changedFiles: string[];
  outputSummaryLines: string[];
  reviewHistory: SwarmReviewRound[];
  needsHumanReason?: string;
  error?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface StartSwarmInput {
  goal: string;
  projectPath?: string;
  maxConcurrency?: number;
  enableReviewLoop?: boolean;
  maxReviewRejections?: number;
}

export interface SwarmRunSnapshot {
  runId: string;
  goal: string;
  projectPath: string;
  coordinatorId: string;
  coordinatorName: string;
  plannerSource: PlannerSource;
  planSummary: string;
  fallbackReason?: string;
  checkpointTag?: string;
  status: SwarmRunStatus;
  maxConcurrency: number;
  activeConcurrency: number;
  jitterRangeMs: [number, number];
  enableReviewLoop: boolean;
  maxReviewRejections: number;
  subtasks: SwarmSubtaskNode[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  summaryMarkdown?: string;
}

export type SwarmStreamEvent =
  | { type: 'run:updated'; run: SwarmRunSnapshot }
  | { type: 'run:cleared' };

export const IPC_CHANNELS = {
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
} as const;

export interface OrchestratorAPI {
  env: {
    detectAll(): Promise<DetectedTool[]>;
    detectTool(id: string, commandOrPath: string): Promise<DetectedTool>;
  };
  agents: {
    getRegistry(): Promise<AgentRegistrySnapshot>;
    setActivePersonAgent(id: string): Promise<AgentRegistrySnapshot>;
    upsertPersonAgent(agent: PersonAgentConfig): Promise<AgentRegistrySnapshot>;
    deletePersonAgent(id: string): Promise<AgentRegistrySnapshot>;
    upsertWorkerAgent(agent: WorkerAgentConfig): Promise<AgentRegistrySnapshot>;
    deleteWorkerAgent(id: string): Promise<AgentRegistrySnapshot>;
    updateAgentPath(
      kind: 'person' | 'worker',
      id: string,
      customPath: string,
    ): Promise<{ registry: AgentRegistrySnapshot; detected: DetectedTool }>;
  };
  pty: {
    spawn(options: PtySpawnOptions): Promise<PtySessionInfo>;
    spawnAgentSession(
      kind: 'person' | 'worker',
      agentId: string,
      mode: 'interactive' | 'login',
      cwd?: string,
    ): Promise<PtySessionInfo>;
    write(sessionId: string, data: string): Promise<void>;
    resize(sessionId: string, cols: number, rows: number): Promise<void>;
    kill(sessionId: string): Promise<boolean>;
    list(): Promise<PtySessionInfo[]>;
    getBuffer(sessionId: string): Promise<string>;
    onData(cb: (event: PtyDataEvent) => void): () => void;
    onExit(cb: (event: PtyExitEvent) => void): () => void;
    onCircuitTripped(cb: (event: CircuitBreakerEvent) => void): () => void;
  };
  chat: {
    getState(): Promise<ChatSessionState>;
    setRoutingMode(mode: RoutingMode): Promise<ChatSessionState>;
    sendMessage(
      input: SendChatMessageInput,
    ): Promise<{ turnId: string; accepted: boolean }>;
    manualHandoff(
      input: ManualHandoffInput,
    ): Promise<{ turnId: string; accepted: boolean }>;
    sendWorkerInput(messageId: string, data: string): Promise<void>;
    cancelRun(): Promise<boolean>;
    clearSession(): Promise<ChatSessionState>;
    approveDispatch?(
      input: ApproveDispatchInput,
    ): Promise<{ turnId: string; accepted: boolean }>;
    rejectDispatch?(messageId: string, reason?: string): Promise<boolean>;
    submitManualBridgeReply?(
      input: SubmitManualBridgeReplyInput,
    ): Promise<{ messageId: string; hasDispatch: boolean; taskCount: number }>;
    createConversation?(
      workspacePath?: string,
      title?: string,
    ): Promise<ChatSessionState>;
    switchConversation?(conversationId: string): Promise<ChatSessionState>;
    renameConversation?(
      conversationId: string,
      title: string,
    ): Promise<ChatSessionState>;
    deleteConversation?(conversationId: string): Promise<ChatSessionState>;
    setConversationWorkspace?(
      workspacePath: string,
      conversationId?: string,
    ): Promise<ChatSessionState>;
    onEvent(cb: (event: ChatStreamEvent) => void): () => void;
  };
  personAgent?: {
    probeApiKey(input: ApiKeyProbeInput): Promise<ApiKeyProbeResult>;
    saveApiKeyMainAgent(
      input: SaveApiKeyMainAgentInput,
    ): Promise<{ registry: AgentRegistrySnapshot; secretMeta: SecretKeyMeta }>;
    deleteEncryptedKey(agentId: string): Promise<boolean>;
    listSecretMeta(): Promise<SecretKeyMeta[]>;
    buildManualBridgePacket(
      goal: string,
      cwd?: string,
    ): Promise<ManualBridgePacket>;
  };
  system: {
    getDefaultCwd(): Promise<string>;
    openExternal(url: string): Promise<void>;
    selectRepoDirectory(): Promise<string | null>;
    readClipboardContent?(): Promise<ClipboardSnapshot>;
    writeClipboardText?(text: string): Promise<boolean>;
    saveClipboardImage?(label?: string): Promise<ChatImageAttachment | null>;
    saveBridgeImageDataUrl?(
      dataUrl: string,
      label?: string,
    ): Promise<ChatImageAttachment>;
    readBridgeImage?(fileName: string): Promise<string | null>;
    writeClipboardImage?(fileName: string): Promise<boolean>;
    revealBridgeImage?(fileName: string): Promise<boolean>;
    transcribeAudio?(
      input: TranscribeAudioInput,
    ): Promise<TranscribeAudioResult>;
  };
  worktree: {
    list(repoPath: string): Promise<WorktreeInfo[]>;
    create(
      repoPath: string,
      taskId: string,
      agentName: string,
    ): Promise<WorktreeInfo>;
    getDiff(worktreePath: string): Promise<WorktreeDiffResult>;
    merge(worktreePath: string): Promise<WorktreeMergeResult>;
    cleanup(worktreePath: string): Promise<WorktreeCleanupResult>;
  };
  git: {
    getRepoStatus(repoPath: string): Promise<GitRepoStatus>;
    createCheckpoint(repoPath: string, label: string): Promise<GitCheckpoint>;
    getCommitHistory(
      repoPath: string,
      limit?: number,
    ): Promise<GitHistorySnapshot>;
    getCommitFiles(repoPath: string, commitHash: string): Promise<string[]>;
    rollbackToCommit(
      repoPath: string,
      commitHash: string,
      mode: RollbackMode,
    ): Promise<GitRollbackResult>;
    restoreSingleFile(
      repoPath: string,
      commitHash: string,
      filePath: string,
    ): Promise<GitRestoreFileResult>;
    getRemoteInfo(repoPath: string): Promise<GitRemoteInfo>;
    bindGitHubRemote(
      repoPath: string,
      githubUrl: string,
    ): Promise<GitRemoteInfo>;
    cloneGitHubRepo(
      githubUrl: string,
      parentDir: string,
    ): Promise<GitCloneResult>;
    getGitHubCliStatus(): Promise<GitHubCliStatus>;
    listGitHubRepos(limit?: number): Promise<GitHubRepoItem[]>;
  };
  memory: {
    readSharedMemory(projectPath: string): Promise<SharedMemoryDocument>;
    writeSharedMemory(
      projectPath: string,
      content: string,
    ): Promise<SharedMemoryDocument>;
    appendSharedMemory(
      input: AppendSharedMemoryInput,
    ): Promise<{ document: SharedMemoryDocument; record?: MemoryTaskRecord }>;
    listTaskRecords(
      projectPath?: string,
      limit?: number,
    ): Promise<MemoryTaskRecord[]>;
    deleteTaskRecord(id: string): Promise<boolean>;
    getMcpConfig(projectPath: string): Promise<McpConfigSnippet>;
  };
  quota: {
    getAllStatuses(): Promise<AgentQuotaStatus[]>;
    probeCommand(agentId: string): Promise<AgentQuotaStatus>;
    clearCooldown(agentId: string): Promise<AgentQuotaStatus>;
    onUpdated(cb: (statuses: AgentQuotaStatus[]) => void): () => void;
  };
  audit: {
    listLogs(options?: AuditLogQueryOptions): Promise<AuditLogEntry[]>;
  };
  safety: {
    getSettings(): Promise<SafetySettings>;
    setSafeMode(enabled: boolean): Promise<SafetySettings>;
  };
  swarm: {
    getState(): Promise<SwarmRunSnapshot | null>;
    start(input: StartSwarmInput): Promise<SwarmRunSnapshot>;
    cancel(): Promise<boolean>;
    clear(): Promise<void>;
    onEvent(cb: (event: SwarmStreamEvent) => void): () => void;
  };
}
