# TASK_STATE

## 总体路线图状态

| 阶段 | 名称 | 状态 | 说明 |
| --- | --- | --- | --- |
| Phase 0 | 项目规范、脚手架与依赖基线 | `[已完成]` | 工程铁律、TS/Vite/Electron 基础配置、共享契约 `shared/types.ts`、`TASK_STATE.md` 已就绪并验证通过 |
| Phase 1 | 环境探测、Agent 注册表、PTY 引擎与基础工作台 | `[已完成]` | 主进程核心模块、IPC/Preload 桥接、React + xterm.js 基础工作台全部实现并通过验证 |
| Phase 2 | PersonAgent 协调者、SessionRouter 与 UnifiedChat | `[已完成]` | 协调规划/回退、群聊路由、自动跨 Agent 接力、交互确认检测与前端群聊指挥室全部实现并通过验证 |
| Phase 3 | Git Worktree 隔离、Diff 审核与安全版本回退 | `[已完成]` | `GitVersionManager`、`WorktreeManager`、`PtyManager`/`SessionRouter` 隔离绑定、双标签 Git 工作台 UI 与全量验证全部通过 |
| Phase 4 | 本地共享记忆与本地 MCP Server | `[已完成]` | `better-sqlite3`、`@modelcontextprotocol/sdk`、`zod`、`MemoryStore`、stdio `memoryServer`、`SessionRouter.manualHandoff`、共享记忆/MCP 弹窗与手动接力 UI 全部实现并通过验证 |
| Phase 5 | 合规额度监控、安全熔断与人工审批阀 | `[已完成]` | 零轮询三层 `QuotaMonitor`、Safe Mode 自动审批标记拦截、空闲超时与连续死循环熔断、审计日志弹窗与全量验证全部通过 |
| Phase 6 | PersonAgent 驱动的轻量级蜂群模式（Swarm） | `[已完成]` | 并发硬上限 `[1, 3]`、2~5s 随机错峰 Jitter、序列化 Worktree 隔离、Coding→Review 自动打回闭环与超限熔断、`SwarmBoard` 拓扑看板及全量验证全部通过 |

## [已完成] Phase 0–6 完整检查清单

- [x] Phase 0 工程红线、分层规范与 Windows/PowerShell 约定写入 `.agents/rules.md`
- [x] Phase 0 项目配置（`package.json`、`tsconfig*.json`、`vite.config.ts`、`index.html`、`.gitignore`）与依赖安装
- [x] Phase 0 共享类型契约与 `IPC_CHANNELS` 常量定义（`shared/types.ts`）
- [x] Phase 1 `EnvDetector` 本机官方 CLI 探测（`PATH` / 常见目录 / 自定义路径 / ANSI 清理版本解析 / Windows `.cmd`/`.bat` 经 `cmd.exe /d /c`）
- [x] Phase 1 `AgentRegistry` 注册表（内置 3 个 PersonAgent + 3 个 WorkerAgent、原子写 JSON 持久化、禁止删除内置项、禁止将 `official-api` 作为 CLI PTY 启动）
- [x] Phase 1 `PtyManager` 多会话 PTY 引擎（100 KB 环形缓冲、Windows 默认 `powershell.exe`、`.cmd`/`.bat` 经 `cmd.exe /d /c`、安全 resize/kill/killAll）
- [x] Phase 1 极薄 IPC 路由层（`electron/ipc/handlers.ts`）与 Preload `contextBridge` 契约暴露（`electron/preload.ts`）
- [x] Phase 1 Electron 主进程入口（`electron/main.ts`，`contextIsolation: true`、`nodeIntegration: false`、安全外链拦截、退出时清理 PTY）
- [x] Phase 1 渲染层暗黑极简工作台（`App.tsx`、`AgentStatusSidebar.tsx`、`TerminalView.tsx`）
- [x] Phase 2 共享群聊契约与依赖（`shared/types.ts`、`react-markdown`、`remark-gfm`）
- [x] Phase 2 `PersonAgentCoordinator` 三层规划与汇总（官方 CLI → 官方 API → 本地角色路由回退，含 ANSI 清理、关键行提取、中英文交互确认检测、Windows `.cmd` 参数净化）
- [x] Phase 2 `SessionRouter` 群聊路由与执行引擎（自动/手动模式、`@mention` 直达、跨 Agent 自动接力、实时确认检测与 `sendWorkerInput`、连续多轮确认状态重置修复、取消/清空/dispose）
- [x] Phase 2 群聊 IPC 接线（`electron/ipc/handlers.ts`、`electron/preload.ts`、`electron/main.ts`）
- [x] Phase 2 群聊指挥室 UI（`UnifiedChat.tsx`、`EmbeddedPtyTerminal.tsx`、`MarkdownContent.tsx`、`App.tsx` 视图切换与 `handleCloseTab` refs 清理）
- [x] Phase 2 双端类型检查、构建、核心与端到端冒烟测试（含双轮确认回归）、红线与范围审计全部通过
- [x] Phase 3 共享契约扩展（`shared/types.ts` 新增 Git/Worktree 类型、`IPC_CHANNELS` 与 `OrchestratorAPI`）
- [x] Phase 3 `GitVersionManager`（纯 `execFile('git', ..., { shell: false })`、`getRepoStatus`、`createCheckpoint`、`getCommitHistory`、`getCommitFiles`、`rollbackToCommit`（`revert` 与强制先建 `backup/before-reset-*` 分支的 `hard`）、`restoreSingleFile`、路径穿越与 ref 注入防护）
- [x] Phase 3 `WorktreeManager`（`.worktrees/` 通过 `<commonDir>/info/exclude` 排除保持主仓干净、 tracked + untracked 统一 diff 合成、`mergeWorktree` 合并前快照 + `--no-ff` 合并 + 冲突自动 abort 保留现场 + 成功后自动清理、`cleanupWorktree` 仅删 `agent/` 分支）
- [x] Phase 3 `PtyManager` + `SessionRouter` Worktree 隔离绑定、派发前自动快照、IPC/Preload 极薄接线与 `main.ts` 装配
- [x] Phase 3 渲染层 Git 工作台（`DiffReviewTab.tsx`、`VersionHistoryTab.tsx`、`GitWorkbenchPanel.tsx`、`UnifiedChat.tsx`、`App.tsx` 目录切换/审核 Diff 跳转/过时响应防护/双步确认）
- [x] Phase 3 双端类型检查、构建、临时 Git 仓库全量冒烟测试、红线与范围审计及前端审查全部通过
- [x] Phase 4 依赖与契约（`better-sqlite3@^13.2.0`、`@modelcontextprotocol/sdk@^1.32.3`、`zod@^4.6.7`、`@types/better-sqlite3@^9.6.0`、`rebuild:native` 脚本、`shared/types.ts` 新增记忆/MCP/手动接力类型与 IPC 契约）
- [x] Phase 4 `MemoryStore` 本地共享记忆与 SQLite 存储引擎（WAL + `busy_timeout=5000`、`readSharedMemory` 空项目零副作用、原子写 `.orchestrator/SHARED_MEMORY.md`、四分区插入与 `modified_files` 联动、Windows 大小写不敏感 `listTaskRecords`、`buildMemorySummaryExcerpt`、`buildMcpConfigSnippet`）
- [x] Phase 4 独立本地 stdio MCP Server（`electron/mcp/memoryServer.ts`，零 `electron`/`react`、零 `console.log`，注册 `read_shared_memory` 与 `append_shared_memory`）
- [x] Phase 4 `SessionRouter.manualHandoff` 与执行完成记录（非阻塞写入 SQLite / 有变更文件时追加 `handoff_log`、注入共享记忆摘要、`explicitHandoffFrom` 避免重复拼接上下文）
- [x] Phase 4 IPC/Preload 接线与 `main.ts` 装配（`userData/orchestrator-memory.db`、退出前关闭 `memoryStore`）
- [x] Phase 4 前端 UI（`ManualHandoffModal.tsx`、`MemoryAndMcpModal.tsx`、`UnifiedChat.tsx`、`AgentStatusSidebar.tsx`、`App.tsx` 顶部 `Phase 4 · 共享记忆与 MCP` 徽章与入口按钮）
- [x] Phase 4 双端类型检查、构建、双运行时 `better-sqlite3`（Node + Electron 45）、真实 stdio MCP 协议端到端测试、`SessionRouter.manualHandoff` 端到端测试、红线与范围审计及前端审查全部通过
- [x] Phase 5 共享契约扩展（`shared/types.ts` 扩展 `PtySpawnOptions`/`PtySessionInfo` 熔断字段，新增额度健康态、熔断事件、审计日志与安全设置类型及 `IPC_CHANNELS` / `OrchestratorAPI`）
- [x] Phase 5 `QuotaMonitor` 零轮询三层监控（SQLite `agent_invocations` / `operation_audit_logs` / `app_settings`、WAL + `busy_timeout=5000`、`safe_mode` 默认 `'true'` 持久化、被动 PTY 监听解析、按需手动 `probeQuotaCommand` 经 `execFile` + `shell: false`、`clearCooldown`）
- [x] Phase 5 `PtyManager` 安全模式与双熔断器（`stripDangerousAutoApproveFlags` 默认拦截危险自动审批标记并发射 `safety-blocked`、空闲超时熔断且 `write()` 重置计时器、`ErrorLoopTracker` 归一化签名与分片跨块检测、连续 >5 次相同错误触发熔断挂起为 `paused`）
- [x] Phase 5 协调与路由联动（`PersonAgentCoordinator` 接入 `cooldownAgentIds` 降权避让；`SessionRouter` 派发前拦截冷却中 Agent、发送中文冷却预警与可用备选 Worker 建议并写入 `'quota'` `'warn'` 审计日志）
- [x] Phase 5 IPC/Preload 极薄接线与 `main.ts` 装配（`userData/orchestrator-audit.db`、退出前清理）
- [x] Phase 5 前端 UI（`AuditLogModal.tsx`、`CircuitBreakerModal.tsx`、`AgentStatusSidebar.tsx`、`App.tsx` 全局安全模式开关与审计入口、`TerminalView.tsx` 兼容 `paused` 状态）
- [x] Phase 5 双端类型检查、构建、全量运行时冒烟测试、红线与范围审计及前端审查全部通过
- [x] Phase 6 共享契约扩展（`shared/types.ts` 新增 Swarm 状态/节点/事件/输入类型及 `IPC_CHANNELS.swarm` / `OrchestratorAPI.swarm`）
- [x] Phase 6 `SwarmOrchestrator` 核心调度引擎（`electron/core/swarmOrchestrator.ts`，硬并发上限 `[1, 3]`、串行 spawn gate + 2000–5000 ms 随机错峰 Jitter、序列化 Worktree 隔离、启动前安全快照、QuotaMonitor 冷却避让与拦截、Coding→Review 闭环与超限熔断 `needs-human`、`memoryStore` / `quotaMonitor` 结果落盘）
- [x] Phase 6 IPC/Preload 极薄接线与 `main.ts` 装配（`swarm:getState`、`swarm:start`、`swarm:cancel`、`swarm:clear`、`swarm:onEvent` 及 `before-quit` 清理）
- [x] Phase 6 前端看板与三标签切换（新增 `SwarmBoard.tsx`；更新 `App.tsx` 三标签 `群聊指挥室` / `蜂群看板` / `独立终端` 与 `Phase 6 · 轻量蜂群模式` 徽章；更新 `TerminalView.tsx` 为 `'paused'` 独立琥珀色脉动徽标 `已熔断暂停`）
- [x] Phase 6 双端类型检查、构建、端到端运行时冒烟测试（纯辅助函数、并发 Worktree + 错峰 + 审查通过闭环、打回超限熔断、冷却避让与拦截）、全项目（Phase 0–6）红线与 cleanliness 审计及前端审查全部通过

## [已修改文件] Phase 0–6 完整文件清单

### 配置与规范
- `.agents/rules.md`
- `.gitignore`
- `index.html`
- `package.json`（Phase 2 新增 `react-markdown@^10.1.0`、`remark-gfm@^4.0.1`；Phase 4 新增 `better-sqlite3@^13.2.0`、`@modelcontextprotocol/sdk@^1.32.3`、`zod@^4.6.7`、`@types/better-sqlite3@^9.6.0` 与 `rebuild:native` 脚本）
- `package-lock.json`
- `tsconfig.json`
- `tsconfig.electron.json`
- `tsconfig.renderer.json`
- `vite.config.ts`
- `TASK_STATE.md`

### 共享契约（`shared/`）
- `shared/types.ts`（Phase 3 扩展 Git/Worktree 类型与 IPC 契约；Phase 4 新增共享记忆、MCP 配置与手动接力类型及 `IPC_CHANNELS.memory` / `chat.manualHandoff`；Phase 5 扩展 `PtySpawnOptions`/`PtySessionInfo` 并新增额度、熔断、审计与安全契约；Phase 6 新增 Swarm 类型与 `IPC_CHANNELS.swarm` / `OrchestratorAPI.swarm`）

### 主进程、核心与 Preload（`electron/`）
- `electron/main.ts`（Phase 3 装配 `GitVersionManager`、`WorktreeManager`；Phase 4 装配 `MemoryStore`、`mcpServerScriptPath`；Phase 5 装配 `QuotaMonitor` 并绑定 `ptyManager`、`SessionRouter` 与 `before-quit` 清理；Phase 6 装配 `SwarmOrchestrator` 并于 `before-quit` 调用 `dispose()`）
- `electron/preload.ts`（Phase 3 暴露 `system.selectRepoDirectory`、`worktree.*`、`git.*`；Phase 4 暴露 `chat.manualHandoff`、`memory.*`；Phase 5 暴露 `pty.onCircuitTripped`、`quota.*`、`audit.*`、`safety.*`；Phase 6 暴露 `swarm.*`）
- `electron/ipc/handlers.ts`（Phase 3 接线 `system:selectRepoDirectory`、`worktree:*`、`git:*` 及交互会话 worktree 启动；Phase 4 接线 `chat:manualHandoff` 与 `memory:*`；Phase 5 接线 `quota:*`、`audit:listLogs`、`safety:*` 及 `pty:circuitTripped`/`quota:updated` 事件转发；Phase 6 接线 `swarm:*` 及 `swarmOrchestrator` 事件转发）
- `electron/core/envDetector.ts`
- `electron/core/agentRegistry.ts`
- `electron/core/ptyManager.ts`（Phase 3 新增 `setWorktreeManager`、`spawnWorkerInWorktree` 及会话 worktree 字段绑定；Phase 5 新增 Safe Mode 拦截、空闲超时与死循环熔断及 `circuit-tripped`/`safety-blocked` 事件）
- `electron/core/personAgentCoordinator.ts`（Phase 2 新增；Phase 5 新增 `cooldownAgentIds` 路由降权与提示）
- `electron/core/sessionRouter.ts`（Phase 2 新增；Phase 3 新增派发前快照与 worktree 隔离绑定；Phase 4 集成 `memoryStore` 与 `manualHandoff`；Phase 5 集成 `quotaMonitor` 冷却拦截、中文建议与 `'dispatch'`/`'handoff'`/`'quota'` 审计记录）
- `electron/core/gitVersionManager.ts`（Phase 3 新增）
- `electron/core/worktreeManager.ts`（Phase 3 新增）
- `electron/core/memoryStore.ts`（Phase 4 新增）
- `electron/core/quotaMonitor.ts`（Phase 5 新增）
- `electron/core/swarmOrchestrator.ts`（Phase 6 新增）
- `electron/mcp/memoryServer.ts`（Phase 4 新增）

### 渲染进程（`src/`）
- `src/env.d.ts`
- `src/index.css`
- `src/main.tsx`
- `src/App.tsx`（Phase 2/3/4/5/6 更新：新增 `workspacePath`、Git 面板开关、共享记忆入口、`Phase 6 · 轻量蜂群模式` 徽章、三标签 `群聊指挥室` / `蜂群看板` / `独立终端`、全局安全模式开关与二次确认、`审计日志` 按钮、熔断弹窗及 `quota.onUpdated`/`pty.onCircuitTripped`/`swarm.onEvent` 订阅清理与 Git 自动刷新）
- `src/components/AgentStatusSidebar.tsx`（Phase 4 新增 Worker「接力」按钮；Phase 5 新增三态健康灯、冷却倒计时、`今日 N 次`、额度摘要、手动刷新按钮与 `billingUrl` 链接）
- `src/components/TerminalView.tsx`（Phase 5 修正 `activeSessionStatusRef` 类型以安全处理 `'paused'` 状态；Phase 6 新增独立琥珀色脉动徽标 `已熔断暂停 · 超时` / `已熔断暂停 · 死循环` / `已熔断暂停`）
- `src/components/MarkdownContent.tsx`（Phase 2 新增）
- `src/components/EmbeddedPtyTerminal.tsx`（Phase 2 新增）
- `src/components/UnifiedChat.tsx`（Phase 2 新增；Phase 3 新增 worktree/checkpoint 标签与“审核 Diff”按钮；Phase 4 新增顶栏与 Worker 执行卡片「手动接力」按钮）
- `src/components/DiffReviewTab.tsx`（Phase 3 新增）
- `src/components/VersionHistoryTab.tsx`（Phase 3 新增）
- `src/components/GitWorkbenchPanel.tsx`（Phase 3 新增）
- `src/components/ManualHandoffModal.tsx`（Phase 4 新增）
- `src/components/MemoryAndMcpModal.tsx`（Phase 4 新增）
- `src/components/AuditLogModal.tsx`（Phase 5 新增）
- `src/components/CircuitBreakerModal.tsx`（Phase 5 新增）
- `src/components/SwarmBoard.tsx`（Phase 6 新增）

## [核心接口定义]

- **Phase 1 共享类型（`shared/types.ts`）**：`ToolId`、`DetectedTool`、`PersonAgentProviderType`、`PersonAgentConfig`、`WorkerAgentConfig`、`AgentRegistrySnapshot`、`PtySpawnOptions`、`PtySessionInfo`、`PtyDataEvent`、`PtyExitEvent`
- **Phase 2 共享类型（`shared/types.ts`）**：`RoutingMode`、`ChatMessageKind`、`PlannerSource`、`WorkerRunStatus`、`HandoffContextSummary`、`PlannedWorkerTask`、`ChatMessage`、`LastExecutorSummary`、`ChatSessionState`、`SendChatMessageInput`、`ChatStreamEvent`
- **Phase 3 共享类型（`shared/types.ts`）**：`GitRepoStatus`、`GitCheckpoint`、`GitCommitItem`（含 `checkpoints: string[]`、`isCheckpoint`、`isHead`）、`GitHistorySnapshot`（含 `backupBranches`）、`RollbackMode`、`GitRollbackResult`、`GitRestoreFileResult`、`WorktreeInfo`、`DiffFileStatus`、`WorktreeDiffFile`、`WorktreeDiffResult`、`WorktreeMergeResult`、`WorktreeCleanupResult`；扩展 `PtySpawnOptions` / `PtySessionInfo`（`worktreePath?`、`worktreeBranch?`、`repoPath?`）与 `ChatMessage`（`worktreePath?`、`worktreeBranch?`、`checkpointTag?`）
- **Phase 4 共享类型（`shared/types.ts`）**：`SharedMemorySection`、`SharedMemoryDocument`、`MemoryTaskRecord`（字段 `id, project_path, agent_name, role, task_summary, created_at`）、`AppendSharedMemoryInput`、`ManualHandoffInput`、`McpConfigSnippet`
- **Phase 5 共享类型（`shared/types.ts`）**：`QuotaHealthStatus`、`AgentQuotaStatus`、`CircuitBreakerReason`、`CircuitBreakerEvent`、`AuditLogCategory`、`AuditLogSeverity`、`AuditLogEntry`、`AuditLogQueryOptions`、`SafetySettings`；扩展 `PtySpawnOptions`（`idleTimeoutMs?`、`enableCircuitBreaker?`）与 `PtySessionInfo`（`status: 'running' | 'paused' | 'exited'`、`pausedReason?: 'timeout' | 'error-loop'`）
- **Phase 6 共享类型（`shared/types.ts`）**：`SwarmRunStatus`、`SwarmSubtaskStatus`、`SwarmReviewRound`、`SwarmSubtaskNode`、`StartSwarmInput`、`SwarmRunSnapshot`、`SwarmStreamEvent`
- **IPC 通道（`IPC_CHANNELS`）**：
  - `env`: `env:detectAll`、`env:detectTool`
  - `agents`: `agents:getRegistry`、`agents:setActivePersonAgent`、`agents:upsertPersonAgent`、`agents:deletePersonAgent`、`agents:upsertWorkerAgent`、`agents:deleteWorkerAgent`、`agents:updateAgentPath`
  - `pty`: `pty:spawn`、`pty:spawnAgentSession`、`pty:write`、`pty:resize`、`pty:kill`、`pty:list`、`pty:getBuffer`、`pty:data`、`pty:exit`、`pty:circuitTripped`
  - `chat`: `chat:getState`、`chat:setRoutingMode`、`chat:sendMessage`、`chat:manualHandoff`、`chat:sendWorkerInput`、`chat:cancelRun`、`chat:clearSession`、`chat:event`
  - `system`: `system:getDefaultCwd`、`system:openExternal`、`system:selectRepoDirectory`
  - `worktree`: `worktree:list`、`worktree:create`、`worktree:getDiff`、`worktree:merge`、`worktree:cleanup`
  - `git`: `git:getRepoStatus`、`git:createCheckpoint`、`git:getCommitHistory`、`git:getCommitFiles`、`git:rollbackToCommit`、`git:restoreSingleFile`
  - `memory`: `memory:readSharedMemory`、`memory:writeSharedMemory`、`memory:appendSharedMemory`、`memory:listTaskRecords`、`memory:deleteTaskRecord`、`memory:getMcpConfig`
  - `quota`: `quota:getAllStatuses`、`quota:probeCommand`、`quota:clearCooldown`、`quota:updated`
  - `audit`: `audit:listLogs`
  - `safety`: `safety:getSettings`、`safety:setSafeMode`
  - `swarm`: `swarm:getState`、`swarm:start`、`swarm:cancel`、`swarm:clear`、`swarm:onEvent`
- **Phase 2 核心模块导出**：
  - `electron/core/personAgentCoordinator.ts`：`stripAnsi`、`extractKeyOutputLines`、`detectConfirmationPrompt`、`sanitizeWindowsCmdArg`、`buildWorkerCliInvocation`、`parseCoordinatorPlanJson`、`buildRoleHeuristicPlan`、`CoordinatorPlan`、`WorkerExecutionResult`、`PersonAgentCoordinator`
  - `electron/core/sessionRouter.ts`：`parseMention`、`collectChangedFiles`、`buildHandoffPrompt`、`SessionRouter`（Phase 4 新增 `manualHandoff`）
- **Phase 3 核心模块导出**：
  - `electron/core/gitVersionManager.ts`：`GitCommandResult`、`sanitizeGitSlug`、`formatGitTimestamp`、`assertValidCommitRef`、`normalizeRelativeRepoFile`、`GitVersionManager`
  - `electron/core/worktreeManager.ts`：`WorktreeManagerOptions`、`WorktreeManager`
- **Phase 4 核心模块导出**：
  - `electron/core/memoryStore.ts`：`SHARED_MEMORY_SECTIONS`、`SECTION_ORDER`、`DEFAULT_MCP_SERVER_NAME`、`DEFAULT_MCP_TOOLS`、`normalizeProjectPath`、`createDefaultSharedMemoryTemplate`、`buildMcpConfigSnippet`、`MemoryStore`
  - `electron/mcp/memoryServer.ts`：`createMemoryMcpServer`（CLI 参数 `--project`、`--db` 及环境变量回退；stdio 工具 `read_shared_memory`、`append_shared_memory`）
- **Phase 5 核心模块导出**：
  - `electron/core/ptyManager.ts`（新增）：`stripDangerousAutoApproveFlags`、`normalizeErrorSignature`、`ErrorLoopTracker`、`SafetyBlockedEvent`、`ErrorLoopTrackerOptions`、`PtyManagerOptions`
  - `electron/core/quotaMonitor.ts`：`QuotaMonitorOptions`、`parseUsageSummary`、`parseRateLimitEvent`、`splitCommandString`、`QuotaMonitor`
- **Phase 6 核心模块导出**：
  - `electron/core/swarmOrchestrator.ts`：`HARD_MAX_CONCURRENCY`、`DEFAULT_JITTER_MIN_MS`、`DEFAULT_JITTER_MAX_MS`、`DEFAULT_MAX_REVIEW_REJECTIONS`、`clampSwarmConcurrency`、`computeRandomJitterMs`、`defaultSleep`、`parseReviewVerdict`、`pickReviewerWorker`、`buildSwarmSubtasksFromPlan`、`SwarmOrchestratorOptions`、`SwarmOrchestrator`（`getState`、`startSwarm`、`cancelSwarm`、`clearState`、`waitForRun`、`dispose`）
- **内置预设**：
  - PersonAgents：`muse`（默认）、`grokbot`、`antigravity-coordinator`
  - WorkerAgents：`codex`（`['backend', 'refactor']`）、`antigravity`（`['frontend', 'review', 'test']`）、`claude`（`['architecture', 'debug']`）

## [验证结果]

### Phase 6 及全项目终验（2026-12-26）
- **`npm run typecheck`**：退出码 `0`（`tsconfig.electron.json` 与 `tsconfig.renderer.json` 均通过）
- **`npm run build`**：退出码 `0`
  - `out/electron/electron/core/swarmOrchestrator.js`：存在
  - `out/electron/electron/main.js`：存在
  - `out/electron/electron/preload.js`：存在
  - `out/electron/electron/mcp/memoryServer.js`：存在
  - `dist/index.html`：存在（`0.45 kB`；CSS `61.41 kB`；JS `955.73 kB`）
- **全量内存运行时冒烟测试（`node -` 对编译产物 `out/electron/electron/core/*.js`，临时 Git 仓库、SQLite DB 与 `.cmd` 测试 shim 均位于 `os.tmpdir()`，`finally` 中 `dispose()` / `detachQuota()` / `killAll()` / `close()` + 删除临时目录）**：
  - **纯辅助函数（`PURE_HELPERS: PASS`）**：`clampSwarmConcurrency(99) === 3`、`clampSwarmConcurrency(0) === 1`、`clampSwarmConcurrency(undefined) === 3`；200 次 `computeRandomJitterMs()` 样本均严格位于 `[2000, 5000]`；`parseReviewVerdict` 正确识别 `VERDICT: APPROVED`、`VERDICT: REJECTED: fix null check`、`审查打回`、`LGTM` 及退出码回退
  - **Test A — 并行隔离 Worktree + 2~5s 错峰 + 审查通过闭环（`TEST_A: PASS`）**：
    - `maxConcurrency: 10` 被硬上限钳位为 `3`；生成 `2` 个子任务，峰值 `activeConcurrency: 2 <= 3`
    - 记录 3 次错峰延迟 `[2608, 3424, 4215]` ms，均严格落在 `[2000, 5000]`
    - 每个子任务拥有独立 `.worktrees/...` 目录与 `agent/...` 分支，启动前创建快照 `orchestrator/cp-20261226-134939-swarm-91ec0af5`
    - 审查回环均通过（`w-frontend` 由 `w-reviewer` 输出 `VERDICT: APPROVED`、`w-backend` 由 `w-frontend` 退出码 `0` 回退通过），最终状态 `'completed'`
    - `memoryStore` 记录 `1` 条任务记录，`quotaMonitor` 统计 `totalCalls: 4`
  - **Test B — 编码→审查打回循环与最大 2 轮超限熔断（`TEST_B: PASS`）**：
    - Reviewer 始终输出 `VERDICT: REJECTED: missing error handling`，`maxReviewRejections: 2`
    - 循环至 `rejectionCount: 3`（`reviewRounds: 3`）后停止，无死循环；子任务与整轮运行状态转为 `'needs-human'`，`needsHumanReason` 写入 `"审查打回已超过最大轮次（2 轮），已自动熔断交由人工接管"`；SQLite 审计日志生成 `category: 'circuit-breaker'` 条目（`cbAudits: 1`）
  - **Test C — 冷却避让与启动拦截（`TEST_C: PASS`）**：
    - 被动 PTY 429 限流将 `w-backend` 置入冷却后，Test C1 规划避开 `w-backend`（分配 `["w-frontend", "w-reviewer"]`）
    - 当全部 Worker 均处于冷却时，Test C2 在启动闸门拦截并写入 `category: 'quota'`、`severity: 'warn'` 审计日志（`quotaWarnAudits: 4`），运行状态 `'failed'`
- **全项目（Phase 0–6）红线与 cleanliness 审计**：
  - `electron/core/*` 与 `electron/mcp/*`：零 `electron` / `react` 导入
  - `src/*`：零 `node:*` / `fs` / `path` / `child_process` / `electron` 导入
  - `electron/mcp/memoryServer.ts`：零 `console.log`
  - `electron/core/quotaMonitor.ts`：零 `setInterval` / `setTimeout`
  - `gitVersionManager.ts` / `worktreeManager.ts` / `quotaMonitor.ts` / `swarmOrchestrator.ts`：零 `child_process.exec` / `execSync` / `shell: true`（`quotaMonitor.ts` 仅命中 4 处 `RegExp.exec` 与 1 处 SQLite `db.exec`）
  - 全仓零凭据/Token 文件读取，零 `safeMode = false` 默认值（Safe Mode 默认 `true`）
  - 工作区根目录零残留 `.db` / `.sqlite` / `.worktrees` / `.orchestrator` / 临时文件
- **前端快速审查**：
  - `SwarmBoard.tsx`：防限流护栏控制条（并发上限 1–3 与 `硬上限 3` 徽章、`2~5s Jitter`、`编码→审查闭环`、`最大打回` 轮次）、拓扑网格、审查记录折叠面板、`needs-human` 琥珀色熔断横幅、内联 `<EmbeddedPtyTerminal />`（`onSendInput` 转发 `window.orchestrator.pty.write`）与底部汇总 `审核 Diff` 按钮
  - `App.tsx`：三标签切换 `群聊指挥室` / `蜂群看板` / `独立终端`、`Phase 6 · 轻量蜂群模式` 徽章、`swarm.getState` 水合、`swarm.onEvent` 订阅清理与 Git 状态自动刷新
  - `TerminalView.tsx`：`'paused'` 状态渲染独立琥珀色脉动徽标（`已熔断暂停 · 超时` / `已熔断暂停 · 死循环` / `已熔断暂停`）

### Phase 5 验证（2026-12-26）
- **`npm run typecheck`**：退出码 `0`（`tsconfig.electron.json` 与 `tsconfig.renderer.json` 均通过）
- **`npm run build`**：退出码 `0`
  - `out/electron/electron/core/quotaMonitor.js`：存在
  - `out/electron/electron/core/ptyManager.js`：存在
  - `out/electron/electron/core/personAgentCoordinator.js`：存在
  - `out/electron/electron/core/sessionRouter.js`：存在
  - `out/electron/electron/main.js`：存在
  - `out/electron/electron/preload.js`：存在
  - `dist/index.html`：存在（`0.45 kB`；CSS `58.58 kB`；JS `923.60 kB`）
- **全量内存运行时冒烟测试（`node -` 对编译产物 `out/electron/electron/core/*.js`，临时 DB 与目录均位于 `os.tmpdir()`，`finally` 中 `killAll()` + `close()` + 清理）**：
  - **Safe Mode 参数拦截**：`stripDangerousAutoApproveFlags(['-p', 'hi', '--dangerously-skip-permissions', '--yolo', '--approval-mode', 'never'])` 精准剔除全部危险标记并保留 `['-p', 'hi']`；实时 `PtyManager`（`safeMode: true`）触发 `'safety-blocked'` 并在 SQLite 写入 `category: 'safety'`、`severity: 'warn'` 审计日志（`TEST_1A_STRIP_FLAGS` / `TEST_1B_LIVE_SAFETY_BLOCK` PASS）
  - **空闲超时熔断**：`PtyManager({ defaultIdleTimeoutMs: 600 })` 下连续 `write()` 成功重置计时器不误熔断，停止写入后触发 `'circuit-tripped'`（`reason: 'timeout'`）并转为 `status: 'paused'`、`pausedReason: 'timeout'`（`TEST_2_IDLE_TIMEOUT_AND_WRITE_RESET` PASS）
  - **死循环报错熔断**：`ErrorLoopTracker` 单测验证时间戳/重试编号归一化一致、前 5 次不触发、第 6 次跨双块分片触发（`count: 6`）；实时 PTY 输出 7 行相同 `Error: ECONNREFUSED 127.0.0.1` 触发 `'circuit-tripped'`（`reason: 'error-loop'`、`repeatCount: 6`）并写入 `category: 'circuit-breaker'`、`severity: 'error'` 审计日志（`TEST_3A_ERROR_LOOP_UNIT` / `TEST_3B_LIVE_ERROR_LOOP` PASS）
  - **三层 `QuotaMonitor`**：
    - 被动解析器：`parseUsageSummary('Total tokens: 12,450 (85% used)')` → `nearLimit: true`；`parseRateLimitEvent('HTTP 429 Too Many Requests: try again in 120 seconds')` → `retryAfterSeconds: 120` 且 `cooldownUntil` 在未来（`TEST_4A_PARSERS` PASS）
    - 实时 PTY 被动限流：打印 `Error 429: rate limit exceeded, retry after 90s` 后 `test-rl` 切换为 `health: 'cooldown'`、`todayCalls: 1`，并同时生成 `'pty'` 与 `'quota'` 审计记录（`TEST_4B_LIVE_RL_DETECTION` PASS）
    - `SessionRouter` 冷却联动：向冷却中 `@test-rl` 派单时未启动 CLI 进程、写入中文冷却预警与可用备选 Worker 建议、执行卡标记 `failed`，并写入 `dispatch_blocked_cooldown:warn` 审计日志（`TEST_4C_ROUTER_COOLDOWN_LINKAGE` PASS）
    - `clearCooldown('test-rl')` 恢复 `health: 'normal'`（`TEST_4D_CLEAR_COOLDOWN` PASS）
    - 按需手动 `probeQuotaCommand('test-rl')`（`quotaCommand: 'git --version'`）更新 `lastUsageSummary: 'git version 2.53.0.windows.1'`、`lastUsageSource: 'manual-command'` 并记录 `'quota'` 审计（`TEST_4E_MANUAL_PROBE` PASS）
    - Safe Mode 持久化：新库默认 `true`；`setSafeMode(false, ptyManager)` 在新建第二 `QuotaMonitor` 实例上保持 `false`（`TEST_4F_SAFE_MODE_PERSISTENCE` / `TEST_4G_FRESH_DEFAULT_SAFE_MODE_TRUE` PASS）
- **红线与范围审计**：
  - `electron/core/quotaMonitor.ts` 零 `setInterval`/`setTimeout`、零 `child_process.exec`/`execSync`、零 `shell: true`（5 处 `exec(` 命中均为 4 处 `RegExp.exec` 与 1 处 SQLite `db.exec`）
  - `electron/core/*` 与 `electron/mcp/*` 零 `electron`/`react` 导入；`electron/ipc/handlers.ts` 保持极薄转发层；`electron/preload.ts` 暴露 `pty.onCircuitTripped`、`quota.*`、`audit.*`、`safety.*`
  - `src/*` 零 `node:*`/`fs`/`path`/`child_process`/`electron` 导入
  - 零凭据/Token 文件读取、无 Phase 6 文件（`swarmOrchestrator`）提前创建、工作区根目录零残留临时文件或 `.db` 文件
- **前端快速审查**：
  - `AuditLogModal.tsx`：顶部额度概览条、冷却倒计时（仅在打开且有未来冷却时启动 1s `setInterval`）、分类/Agent 筛选、`reqSeqRef` 防过时覆盖、可展开脱敏详情抽屉
  - `CircuitBreakerModal.tsx`：`role="alertdialog"`、`aria-modal="true"`、归一化错误签名与连续次数展示、`打开终端排查` 跳转
  - `AgentStatusSidebar.tsx`：三态健康灯、按需 1s 倒计时、`今日 N 次`、手动/被动摘要标签、按需刷新额度按钮与 `billingUrl` 外链按钮
  - `App.tsx`：全局安全模式开关（默认 `true`，关闭前经 `window.confirm` 二次确认）、`审计日志` 按钮、`quota.onUpdated` 与 `pty.onCircuitTripped` 订阅及清理
  - `TerminalView.tsx`：`activeSessionStatusRef`（`PtySessionInfo['status'] | null`）在 `paused` 时跳过 resize/write 并禁用终止按钮

### Phase 4 验证（2026-12-26，保留）
- **`npm run typecheck`**：退出码 `0`（`tsconfig.electron.json` 与 `tsconfig.renderer.json` 均通过）
- **`npm run build`**：退出码 `0`
  - `out/electron/electron/core/memoryStore.js`：存在
  - `out/electron/electron/mcp/memoryServer.js`：存在
  - `out/electron/electron/core/sessionRouter.js`：存在
  - `out/electron/electron/main.js`：存在
  - `out/electron/electron/preload.js`：存在
  - `dist/index.html`：存在（`0.45 kB`；CSS `54.79 kB`；JS `890.24 kB`）
- **双运行时 `better-sqlite3` & `MemoryStore` 测试（`os.tmpdir()`，`finally` 清理并关闭 DB）**：
  - Plain Node（`CHECK3_NODE_OK`）：`readSharedMemory` 空项目返回 `exists: false` 且未创建 `.orchestrator/`；`appendSharedMemory` 创建全部 4 个分区、按标题精准插入（`architecture`、`pitfalls`、`handoff_log`）、`changedFiles` 联动写入 `modified_files`、SQLite `task_handoff_records` 字段与 WAL 模式校验通过；Windows 大小写不敏感 `listTaskRecords`、`deleteTaskRecord`、`writeSharedMemory`、`buildMemorySummaryExcerpt`（含长度截断）、`buildMcpConfigSnippet`（合法 JSON 含 `mcpServers["agent-orchestrator-memory"]`）全部通过
  - Electron 45 运行时（`ELECTRON_RUN_AS_NODE=1` + `spawnSync`）：`CHECK3_ELECTRON_OK 45.8.2 ABI=150`（写入、查询与关闭均正常）
- **真实本地 stdio MCP Server 端到端协议测试（`CHECK4_MCP_OK`）**：
  - 启动 `node out/electron/electron/mcp/memoryServer.js --project <tmpProj> --db <tmpDb>` 完成 `initialize` / `notifications/initialized` 握手
  - `tools/list` 确认暴露 `append_shared_memory` 与 `read_shared_memory`
  - `tools/call` 调用 `append_shared_memory` 写入 `Use WAL mode for local SQLite`，随后调用 `read_shared_memory(include_recent_records: true, limit: 10)` 验证返回包含记忆正文及 SQLite 记录（`codex` / `backend`）
  - stdout 零非 JSON-RPC 垃圾输出（`nonJsonCount: 0`）、stderr 为空、正常 EOF 退出（`exitCode: 0`）
- **`SessionRouter.manualHandoff` 端到端测试（`CHECK5_HANDOFF_OK`）**：
  - 使用临时 `MemoryStore`、`SessionRouter`、预埋 `MEM_DECISION_ALPHA` 架构决策：
  - `cmd.exe /d /c echo` Worker：`status: 'completed'`、`handoffFrom` 已绑定、spawn 参数完整含 `MEM_DECISION_ALPHA` 与 `Continue phase 4`（注：`cmd.exe` 本身在遇到参数内换行时会截断 `echo` 输出至首行）
  - Windows `.cmd` shim Worker（真实 CLI 路径经 `sanitizeWindowsCmdArg`）：`status: 'completed'`、`handoffFrom: 'Test Echo Worker'`、PTY stdout 实测输出包含 `MEM_DECISION_ALPHA` 与 `Continue phase 4 shim`
  - SQLite `task_handoff_records` 记录数由 `1` 增至 `5`，同时记录了 `handoff` 交接条目与 Worker 执行完成条目
- **红线与范围审计**：
  - `electron/core/*` 与 `electron/mcp/*` 零 `electron`/`react` 导入
  - `electron/mcp/memoryServer.ts` 零 `console.log`
  - `electron/ipc/handlers.ts` 保持极薄转发层；`electron/preload.ts` 正确映射 `chat.manualHandoff` 与 `memory.*`
  - `src/*` 零 `node:*`/`fs`/`path`/`child_process`/`electron` 导入
  - 零凭据/Token 读取、零 `--dangerously-skip-permissions`/`--yolo`
  - 无 Phase 5–6 文件（`quotaMonitor`、`swarmOrchestrator`）提前创建
  - 工作区无残留临时文件、`.db` 文件或 `.orchestrator/` 目录
- **前端快速审查**：
  - `ManualHandoffModal.tsx`：实时调用 `readSharedMemory` 预览且带 `cancelled` 过时响应防护，默认勾选共享记忆，具备 `memoryError`/`submitError` 错误提示与 `isBusy` 禁用态
  - `MemoryAndMcpModal.tsx`：双标签结构、可折叠追加表单（含 4 分区与可选变更文件）、`<MarkdownContent />` 预览/编辑切换与保存、SQLite 记录表与删除、一键复制 MCP JSON 反馈；数据加载带 `memoryReqRef`/`mcpReqRef` 序列号防过时覆盖
  - `UnifiedChat.tsx`、`AgentStatusSidebar.tsx`、`App.tsx`：顶栏与 Worker 执行卡片「手动接力」按钮、侧边栏 Worker「接力」按钮、`Phase 4 · 共享记忆与 MCP` 徽章与头部入口按钮接线清晰

### Phase 3 验证（2026-12-26，保留）
- **`npm run typecheck`**：退出码 `0`（`tsconfig.electron.json` 与 `tsconfig.renderer.json` 均通过）
- **`npm run build`**：退出码 `0`
  - `out/electron/electron/core/gitVersionManager.js`：存在
  - `out/electron/electron/core/worktreeManager.js`：存在
  - `out/electron/electron/core/ptyManager.js`：存在
  - `out/electron/electron/core/sessionRouter.js`：存在
  - `out/electron/electron/main.js`：存在
  - `out/electron/electron/preload.js`：存在
  - `dist/index.html`：存在（`0.45 kB`；CSS `51.26 kB`；JS `851.09 kB`）
- **内存冒烟测试（`node -` + `os.tmpdir()` 真实临时 Git 仓库，`finally` 清理并 `ptyManager.killAll()`）**：
  - `GitVersionManager`（`GVM_PASS`）：`getRepoStatus`、`createCheckpoint`（`orchestrator/cp-...-before-change`）、`getCommitHistory`（`isCheckpoint: true` 且 `checkpoints` 含快照 tag）、`restoreSingleFile`、`rollbackToCommit(..., 'revert')`（新增 revert 提交且保留历史）、`rollbackToCommit(..., 'hard')`（先建 `backup/before-reset-*` 备份分支再重置 `HEAD`）、路径穿越防护（`../outside.txt` 抛错）、ref 注入防护（`-n 1` / `a..b` 抛错）全部通过
  - `WorktreeManager`（`WM_PASS`）：`createWorktree` 创建 `agent/task-01-codex` 与 `.worktrees/task-01-codex` 且主仓 `git status --porcelain` 保持干净；`getDiff` 同时覆盖已跟踪修改与未跟踪新增文件 hunk；`mergeWorktree` 返回 `merged: true` / `conflict: false` / `orchestrator/cp-*` 快照 / `cleanedUp: true` 并合入主干、删除目录与分支；`cleanupWorktree` 删除 `task-02` 目录与 `agent/task-02-claude` 且主干不受影响；冲突测试返回 `merged: false` / `conflict: true`、保留冲突 worktree、创建快照且主干保持干净
  - `PtyManager` + `SessionRouter` Worktree 绑定（`ROUTER_PASS`）：经 `@cd-worker` 派发后 `message.worktreePath`、`message.worktreeBranch`、`message.checkpointTag` 均已填充，快照 tag 写入 `tmpRepo`，`ptyManager.listSessions()` 记录匹配的 `worktreePath`/`worktreeBranch`/`repoPath`，PTY 实际输出目录精确指向 `.worktrees/...`
- **红线与范围审计**：
  - `electron/core/worktreeManager.ts` 与 `electron/core/gitVersionManager.ts` 零 `exec()` / `execSync()` / `shell: true`
  - `electron/core/*` 零 `electron` / `react` 导入；`electron/ipc/handlers.ts` 保持极薄转发层
  - `src/*` 零 `node:*` / `fs` / `path` / `child_process` / `electron` 导入
  - 零凭据/Token 文件读取、零 `--dangerously-skip-permissions` / `--yolo`
  - 无 Phase 4–6 文件（`memoryStore`、`memoryServer`、`quotaMonitor`、`swarmOrchestrator`），`package.json` 无 `better-sqlite3` / `@modelcontextprotocol/sdk`
  - 工作区根目录无 `.worktrees` 或残留临时文件
- **前端快速审查**：
  - `DiffReviewTab.tsx`：`getDiff` 具备 `cancelled` 过时响应防护；“丢弃并清理”具备内联双步确认
  - `VersionHistoryTab.tsx`：`getCommitFiles` 具备 `cancelled` 过时响应防护；Hard Reset 具备双步确认模态框并明确提示自动创建 `backup/before-reset-<timestamp>` 备份分支
  - `GitWorkbenchPanel.tsx`：双标签结构与未初始化/无提交引导卡片清晰，布局无重复或破坏性约束
  - `UnifiedChat.tsx`：传递 `cwd: defaultCwd || undefined`，展示 `worktreeBranch` / `checkpointTag` 及“审核 Diff”按钮
  - `App.tsx`：`refreshGitData` 具备 `gitReqSeqRef` 过时响应防护，主分栏使用 `min-w-0` 防止横向溢出

### Phase 2 验证（保留）
- **`npm run typecheck`**：退出码 `0`（`tsconfig.electron.json` 与 `tsconfig.renderer.json` 均通过）
- **`npm run build`**：退出码 `0`
  - `out/electron/electron/core/personAgentCoordinator.js`：存在
  - `out/electron/electron/core/sessionRouter.js`：存在
  - `out/electron/electron/main.js`：存在
  - `out/electron/electron/preload.js`：存在
  - `dist/index.html`：存在（`0.45 kB`；CSS `43.16 kB`；JS `805.11 kB`）
- **核心函数与端到端冒烟测试（内存 `node` 脚本，临时目录位于 `os.tmpdir()` 并在 `finally` 删除）**：
  - `parseCoordinatorPlanJson`：原始 JSON 与 fenced JSON（含 `agy` → `antigravity` 别名）均通过
  - `buildRoleHeuristicPlan`：后端 → `codex`、前端/UI → `antigravity`、架构/调试 → `claude`、复合需求拆分 → `['codex', 'antigravity']`
  - `detectConfirmationPrompt`：EN/ZH 提示（`[y/N]`、`(y/n)`、`是否继续执行?`）返回 `waiting: true`，普通构建日志返回 `waiting: false`
  - `extractKeyOutputLines`：剥离 ANSI、过滤空行/spinner 噪声、严格上限 20 行
  - `sanitizeWindowsCmdArg`：换行压平并净化 `&`、`|`、`"`、`%`、`<`、`>`、`^`
  - `parseMention`：`@agy`、`@codex`、`@claude` 精准解析并剥离指令
  - `SessionRouter` (a) 手动 `@mention` 直达：绕过 PersonAgent、PTY 流式输出、`completed`、`exitCode: 0`、更新 `lastExecutor`
  - `SessionRouter` (b) 跨 Agent 自动接力：切换第二个 Worker 自动填充 `handoffFrom`（`fromAgentId: 'w1'`、20 行关键输出、`changedFiles: ['src/backend/api.ts']`），且第二个 Worker 实际收到接力上下文
  - `SessionRouter` (c) 自动调度回退：`muse` 不可用时优雅回退至 `plannerSource: 'role-heuristic'`，生成 `coordinator-plan` → 顺序执行 `['codex', 'antigravity']` → 生成 `coordinator-summary` → `isBusy: false`
  - `SessionRouter` (d) 交互确认检测与 `sendWorkerInput`：单轮确认与双轮连续确认回归测试均通过（`HINTS: ['First confirm? [y/n]:', 'Second confirm? [y/n]:']`、无旧提示重触发、`STEP1_OK_y` / `STEP2_OK_n`、`status: 'completed'`、`exitCode: 0`）
- **验证期间发现并已修复的问题**：
  - `electron/core/sessionRouter.ts` 原 `sendWorkerInput` 仅修改克隆消息对象，未清除 `executeWorkerTask` 闭包内的 `message.awaitingConfirmation` 与 `rollingTail`，导致同一 Worker PTY 后续二次确认无法触发；已由 `p2-backend` 增加 `activeConfirmationReset` 钩子修复并通过双轮回归验证。
- **红线与范围审计**：
  - `electron/` 与 `src/` 无凭据/Token 文件读取、无 `--dangerously-skip-permissions` / `--yolo`
  - `electron/core/*` 无 `electron` / `react` 导入；`electron/ipc/handlers.ts` 保持极薄转发层
  - `src/*` 无 `node:*` / `fs` / `path` / `child_process` / `electron` 导入
  - `package.json` 含 `react-markdown`、`remark-gfm`，无 Phase 4 依赖（`better-sqlite3`、`@modelcontextprotocol/sdk`）
  - 工作区无 Phase 3–6 文件，无残留临时文件
- **前端代码审查**：
  - `UnifiedChat.tsx`：`@` 补全 `ArrowUp`/`ArrowDown`/`Enter`/`Tab`/`Escape` 不与发送冲突且已处理 IME `isComposing`；`awaitingConfirmation === true` 时自动展开并琥珀色高亮卡片
  - `EmbeddedPtyTerminal.tsx`：具备 `isHydratingRef` + `pendingChunksRef` 竞态安全回填、防抖 `ResizeObserver`、卸载销毁清理及琥珀色确认快捷条
  - `MarkdownContent.tsx`：未启用 `rehype-raw`，无原始 HTML 注入；外链仅允许 `http:`/`https:` 并交由 `openExternal` 处理
  - `App.tsx`：条件渲染避免重复 xterm 实例，`handleCloseTab` 已改用 refs 消除 Updater 副作用

### Phase 1 历史验证（保留）
- `npm run typecheck`、`npm run build`、`EnvDetector.detectAll()`、`AgentRegistry` 持久化、`PtyManager` 及 `ELECTRON_RUN_AS_NODE=1` 下 `node-pty` N-API 检查全部通过。

### 非阻塞观察项
- Vite 构建仍提示 `vite.config.ts` ESM 语法按 CommonJS 加载，以及主包 JS 大于 500 kB（包含 xterm 与 markdown 解析依赖），后续阶段可按需优化。
- `EmbeddedPtyTerminal.tsx` 在极罕见的部分重叠回填边界下，`!buffer.endsWith(pending)` 可能产生少量重复文本，当前可用且未见实测异常，后续可按需做前缀重叠去重。
- `buildWorkerCliInvocation` 当前仅对 `.cmd`/`.bat` 执行 `sanitizeWindowsCmdArg` 压平换行；真实 Windows npm CLI shim（`.cmd`）不受影响，直接以 `cmd.exe /d /c echo` 作为测试命令时 `echo` 仅输出首行。
- `TerminalView.tsx` 中 `'paused'` 状态独立徽标问题已在 Phase 6 修复（显示琥珀色脉动徽标 `已熔断暂停`）。

## [下一步计划]

全项目 **Phase 0–6 已全部完成并通过终验**，可直接使用以下命令启动：

- **开发模式（热更新）**：`npm run dev`
- **生产构建与启动**：`npm run build` 后执行 `npm start`
- **全量类型检查**：`npm run typecheck`


---

## 增量补齐：PersonAgent（Muse / GrokBot）合规适配器与 API Key 自动识别 MainAgent（单 Agent 串行执行）

> 执行模式：已关闭蜂群模式（`monitor` 已销毁），全程单 Agent 串行完成。严格遵守「只增不破、最小改动面、零明文凭据、纯派单边界」。

### 第一步：现状只读盘点结果
| 检查项 | 改动前状态 | 说明 |
| --- | --- | --- |
| 1. 合规适配器（`official-cli` / `official-api` + `safeStorage` / `manual-bridge`） | ⚠️ 部分实现 | 已有基础 `cli`/`official-api` 环境变量调用，缺统一 `IPersonAgentAdapter`、`safeStorage` 加密存储、Anthropic/Gemini/xAI 流式 SSE 协议与 `manual-bridge` 零风控桥接 |
| 2. API Key 自动识别 MainAgent | ❌ 未实现 | 缺 `apiKeyDetector.ts` 前缀推断、官方 `/models` 只读探测、推荐默认模型与一键设为 MainAgent |
| 3. 纯派单边界 | ⚠️ 部分实现 | 总控未直接改文件/跑命令，缺显式 Pure Dispatcher 约束、`{ "dispatch": [{ "target", "role", "task" }] }` 协议兼容以及 `git diff --stat` + 最近 20 行极简验收回传 |
| 4. 安全审批与防死循环 | ⚠️ 部分实现 | Swarm 已有 2 轮打回熔断，主群聊 `SessionRouter` 缺默认挂起的「待批准派单卡片」审批拦截与单次需求 2 轮自动接力上限 |
| 5. 前端配置与交互 | ⚠️ 部分实现 | 缺旁路「MainAgent / PersonAgent 配置」弹窗、API Key 自动识别 UI、Muse/GrokBot 三模式切换、顶栏模型徽章、待批准派单卡片与 `manual-bridge` 快捷区 |

### 第二步：无损增量改动文件清单
- **新增**：
  - `electron/core/apiKeyDetector.ts` — 官方前缀识别（`xai-` / `sk-ant-` / `AIza` / `sk-`）、HTTPS 强制校验、官方 `/models` 只读探测、默认模型推荐、密钥脱敏
  - `electron/core/personAgentAdapter.ts` — `SecretCipher` + `EncryptedSecretStore`（注入 Electron `safeStorage`，不可用时拒绝明文落盘）、统一 `IPersonAgentAdapter`、`OfficialCliAdapter`、`OfficialApiAdapter`（OpenAI/xAI/DeepSeek/Custom + Anthropic + Gemini 官方 HTTPS SSE 流式）、`ManualBridgeAdapter`
  - `src/components/PersonAgentConfigModal.tsx` — 双 Tab 合规配置弹窗（快速接入 API Key 自动识别模型并加密设为 MainAgent + Muse/GrokBot 三模式切换）
- **无损扩展**：
  - `shared/types.ts` — 仅新增可选字段、`personAgent` 通道及 `approveDispatch` / `rejectDispatch` / `submitManualBridgeReply`，100% 保留原有 IPC 签名与数据结构
  - `electron/core/agentRegistry.ts` — 兼容 `'cli' | 'official-cli' | 'official-api' | 'manual-bridge'` 及 `apiProvider` / `availableModels`（禁止将 `official-api` / `manual-bridge` 作为 CLI PTY 启动）
  - `electron/core/personAgentCoordinator.ts` — 接入 `IPersonAgentAdapter` 与 `EncryptedSecretStore`；显式 Pure Dispatcher 系统提示词；同时兼容 `{ "dispatch": [...] }` 与原有 `{ "tasks": [...] }` 协议；新增 `collectGitDiffStat` 极简验收回传（状态 + `git diff --stat` + 最近 20 行关键输出）
  - `electron/core/sessionRouter.ts` — 保留原有 `@agy`/`@codex`/`@claude` 手动直连零干扰；总控派单默认挂起生成 `approvalStatus: 'pending'` 审批卡片并强制限制单次需求自动接力上限 `defaultMaxRelayRounds = 2`；新增 `approveDispatch`、`rejectDispatch`、`buildManualBridgePacket`、`submitManualBridgeReply`
  - `electron/main.ts`、`electron/ipc/handlers.ts`、`electron/preload.ts` — 注入 Electron 原生 `safeStorage` (`userData/person-agent-secrets.enc.json`)；`agents:getRegistry` 仅附带脱敏预览；透传新增 IPC
  - `src/components/AgentStatusSidebar.tsx`、`src/components/UnifiedChat.tsx`、`src/App.tsx` — 旁路挂载「总控配置」入口、模式/模型徽章、待批准派单卡片（【批准派发】【修改】【拒绝】）、`manual-bridge` 快捷区（【复制上下文去官方对话】【粘贴回复并解析派单】）

### 第三步：编译与回归验收结果
- **`npm run typecheck`**：退出码 `0`（`tsconfig.electron.json` 与 `tsconfig.renderer.json` 均通过）
- **`npm run build`**：退出码 `0`（`dist/index.html` `0.45 kB`；CSS `63.22 kB`；JS `985.54 kB`）
- **新增与回归冒烟测试（`node -`，临时仓库与 DB 位于 `%TEMP%` 并在 `finally` 清理，`SMOKE_EXIT=0`）**：
  - `TEST_API_KEY_DETECTOR: PASS`（`xai-`/`sk-ant-`/`AIza`/`sk-` 前缀推断、HTTPS 强制拦截、Gemini Key 仅放请求头、错误信息与返回对象零明文泄漏）
  - `TEST_ENCRYPTED_SECRET_STORE: PASS`（`safeStorage` 不可用时拒绝明文写入、落盘文件零明文、脱敏预览正确）
  - `TEST_ADAPTERS_SSE_AND_BRIDGE: PASS`（OpenAI/xAI、Anthropic、Gemini SSE 流式解析与 `ManualBridgeAdapter` 请求包生成）
  - `TEST_DISPATCH_PROTOCOL_PARSING: PASS`（同时兼容 `{ "dispatch": [...] }` 与 `{ "tasks": [...] }`）
  - `TEST_APPROVAL_AND_2ROUND_CAP: PASS`（派单挂起拦截、拒绝不执行、修改后批准派发、回传含 `git diff --stat`、第 2 轮完成后触发上限强制暂停）
  - `TEST_MANUAL_AT_BYPASS: PASS`（`@test-w` 手动直连绕过审批直接执行，原有通道无回归）
  - `TEST_MANUAL_BRIDGE_FLOW: PASS`（生成带纯派单边界请求包、粘贴回复自动解析为待批准派单卡片）
  - `TEST_REGRESSIONS: PASS`（`EnvDetector`、`GitVersionManager`、`WorktreeManager`、`MemoryStore`、`QuotaMonitor`、`PtyManager` 默认 `safeMode: true`、`SwarmOrchestrator` 硬并发上限 3 全部正常）
- **静态合规与解耦审计**：`BAD_CORE_COUNT=0`（零 `electron`/`react`/`puppeteer`/`playwright`/Cookie）、`BAD_SRC_COUNT=0`（零 Node/Electron 导入）、`ELECTRON_MAIN_SAFE_STORAGE=6`、`API_KEY_NO_CONSOLE_LOG=0`、工作区根目录零临时文件残留。


---

## Windows 桌面端打包记录（单 Agent 串行执行）

> 打包工具：`electron-builder@^26.18.0`（Target: `win32-x64`，输出目录 `release/`）

### 1. 改动文件与关键配置
- **`package.json`**：新增 `description`、`author`、打包脚本（`pack:win:dir`、`pack:win`）及 `build` 配置块：
  - `directories.output: "release"`（避免覆盖 Vite 渲染进程输出目录 `dist/`）
  - `asar: false`（确保 `node-pty` 原生模块及 `conpty.dll`/`OpenConsole.exe`/`winpty-agent.exe`、`better-sqlite3` 以及独立 stdio MCP Server `memoryServer.js` 可直接寻址与被外部 `node` 调用）
  - `npmRebuild: false`（直接复用已验证的 N-API `win32-x64` 预编译二进制，避免无 Python 环境触发 `node-gyp`）
  - `win.signAndEditExecutable: false`（无签名证书环境跳过签名与可执行资源修改）
  - 排除无关平台预编译文件（`darwin-*`、`linux*`、`win32-arm64`）与 `*.map`
- **`electron/main.ts`**：新增无损函数 `resolveDefaultCwd()`——开发态原样返回 `process.cwd()`；打包态若 `process.cwd()` 位于安装目录/`resources`/`WINDIR` 下（如桌面快捷方式启动），自动回退到用户 `Documents` 目录（兜底 `home`）
- **`.gitignore`**：新增 `release/`

### 2. 生成产物清单（`f:\AgentOrchestrator\release\`）
| 产物类型 | 路径 | 大小 |
| --- | --- | --- |
| NSIS 安装包（支持自定义安装目录、桌面/开始菜单快捷方式） | `release/Agent Orchestrator Setup 0.1.0.exe` | 127.53 MB |
| 便携版单文件（免安装直接运行） | `release/Agent Orchestrator-0.1.0-portable-x64.exe` | 111.37 MB |
| 绿色解压版主程序（免安装目录） | `release/win-unpacked/Agent Orchestrator.exe` | 239.30 MB |

### 3. 编译与打包产物冒烟验收结果
- **`npm run typecheck`**：退出码 `0`（Electron + Renderer 均通过）
- **`npm run build`**：退出码 `0`（`dist/index.html` `0.45 kB`、CSS `63.22 kB`、JS `985.54 kB`）
- **`npm run pack:win`**：退出码 `0`（全部必要文件 `ALL_REQUIRED_FILES_PRESENT`）
- **真实打包 EXE 原生模块与核心加载冒烟**（`ELECTRON_RUN_AS_NODE=1` 运行 `release\win-unpacked\Agent Orchestrator.exe`）：`{"status":"PACKAGED_EXE_SMOKE_OK","node":"24.24.0","electron":"45.8.2","modules":10}`，`EXIT_CODE=0`（验证 `node-pty`、`better-sqlite3` 内存查询及 10 个核心模块全部正常加载）
- **打包后独立 stdio MCP Server 冒烟**（本机 `node` 拉起 `release/win-unpacked/resources/app/out/electron/electron/mcp/memoryServer.js`）：`PACKAGED_MCP_SMOKE_OK { tools: [ 'read_shared_memory', 'append_shared_memory' ] }`
- **工作区整洁度**：根目录无临时脚本/数据库残留，仅新增 `release/` 输出目录（已加入 `.gitignore`）

### 4. 后续重新打包命令（PowerShell）
- 全量打包（`win-unpacked` + NSIS 安装包 + 便携版）：
  ```powershell
  $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
  $env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
  npm run pack:win
  ```
- 仅打包绿色解压目录：
  ```powershell
  npm run pack:win:dir
  ```


---

## 修复记录：打包后桌面端 `preload.js` 沙箱加载失败

- **现象**：双击桌面快捷方式启动后提示「未检测到桌面端 IPC 桥接 (`window.orchestrator` 不可用)」。
- **根因**：Electron 45 默认启用 `sandbox: true`，而 `electron/preload.ts` 编译产物 `out/electron/electron/preload.js` 包含本地相对引用 `require("../shared/types")`，在沙箱 preload 中抛出 `Error: module not found: ../shared/types`，导致 `contextBridge.exposeInMainWorld('orchestrator', api)` 未执行。
- **修复**：修改 `electron/preload.ts`，将 `IPC_CHANNELS` 运行时引用改为 `import type { IPC_CHANNELS as SharedIpcChannels } from '../shared/types'` 并在文件内自包含常量对象（保持编译期类型完全同步且不降低 `sandbox: true` 安全级别）。编译后 `out/electron/electron/preload.js` 仅保留 `require("electron")`。
- **验证**：
  - `npm run typecheck` 与 `npm run build:electron` 退出码 `0`。
  - 在 `sandbox: true` + `contextIsolation: true` + `nodeIntegration: false` 真实 `BrowserWindow` 下验证：`SANDBOX_VERIFY={"hasBridge":true,"keys":["env","agents","pty","chat","personAgent","system","worktree","git","memory","quota","audit","safety","swarm"],"bodyLen":668,"hasWarning":false}`。
  - 已直接同步更新本机已安装目录 `C:\Users\Lenovo\AppData\Local\Programs\Agent Orchestrator\resources\app\out\electron\electron\preload.js` 及 `release/win-unpacked/`，并后台重打包 `release/` 安装包与便携版。


---

## 修复记录：`PersonAgent → MainAgent` 文案统一与未安装 CLI 报错修复

- **文案统一（零破坏性，保留后端 IPC / 类型 / 存储键向后兼容）**：
  - `src/components/AgentStatusSidebar.tsx`：`PersonAgent（总控协调者）` → `MainAgent（总控协调者）`
  - `src/components/SwarmBoard.tsx`：`PersonAgent 总控拆单` / 占位提示 → `MainAgent`
  - `src/components/UnifiedChat.tsx`、`src/components/PersonAgentConfigModal.tsx`、`src/components/MemoryAndMcpModal.tsx`、`src/App.tsx`：统一用户可见 `MainAgent` 文案
  - `electron/core/agentRegistry.ts`：内置总控描述与报错信息改为 `MainAgent`
- **报错修复（截图中 `Executable for "Muse" (muse) was not found`）**：
  - `src/App.tsx`：首次加载检测完成后，若当前激活的 CLI 总控未检测到（如默认 `Muse`），自动无感切换至已就绪的 CLI 总控（优先 `Antigravity (总控)`）；并在 `getErrorMessage()` 中剥离 Electron `Error invoking remote method '...'` 原始前缀。
  - `src/components/AgentStatusSidebar.tsx`：补齐 `manual-bridge` 非 CLI 状态判断（显示紫色圆点与「手工桥接就绪」），对未检测到的 CLI 总控/Worker 禁用「官方登录」「启动终端 / 启动」按钮并给出中文悬停指引，防止误触报红。
  - `electron/core/agentRegistry.ts`：将缺失可执行文件报错改为友好中文指引。
- **验证与同步**：
  - `npm run typecheck` 与 `npm run build` 退出码 `0`；`preload.js` 仅保留 `require("electron")`；`ZERO_UI_PERSONAGENT_REMAINING`。
  - 已热同步最新 `dist/` 与 `out/electron/` 到本机已安装目录及 `release/win-unpacked/`，并重启桌面客户端。
  - 已清理被取消任务遗留的 `release/*.nsis.7z` 临时文件（如后续需同步刷新安装包/便携版，再执行 `npm run pack:win`）。


---

## 浅色（Light Mode）UI 视觉与布局重构（单 Agent 串行执行）

> 严格约束：零改动 `electron/core/` 与 `electron/ipc/` 业务逻辑及接口签名；仅在 `electron/main.ts` 增加 `autoHideMenuBar: true` 与浅色背景 `#F4F6F9`。

### 改动文件清单
- **`electron/main.ts`**：`BrowserWindow` 新增 `autoHideMenuBar: true`（按 Alt 呼出菜单栏），背景色调整为 `#F4F6F9`。
- **`index.html`、`src/index.css`**：全局画布基底切换为 `#F4F6F9`、文字 `#0F172A`、浅色细滚动条（`#CBD5E1`）。
- **`src/components/AgentBrandIcon.tsx`（新增）**：几何蓝色 `OrchestratorLogo` 与高辨识度内联 SVG 品牌图标（Antigravity、Codex、Claude Code 珊瑚橙星芒、Muse、GrokBot、Gemini/通用）。
- **`src/App.tsx`**：重构为 48px 纯白极简顶栏（左：Logo + 标题 + 可点击工作目录路径；中：`指挥室` / `终端` / `看板` 胶囊切换；右：严格 3 个线框图标 `安全模式` / `共享记忆 & MCP` / `全局设置与总控配置`）与三栏圆角纯白卡片布局（`gap-3 p-3`）。
- **`src/components/AgentStatusSidebar.tsx`**：重构为 252px 紧凑可折叠列表（`MainAgent 总控` / `Worker Agents 执行层`），默认仅展示状态圆点、品牌图标、名称、`CLI/API/桥接` 角标、状态副标题与右侧快捷图标；点击条目展开路径、登录、终端、接力、额度、账单、配置、删除等次要操作；底部固定 Git 分支与同步状态条 + 审计日志脉冲入口。
- **`src/components/UnifiedChat.tsx`**：重构 44px 顶部工具条（左：`自动调度 / 手动点名` 分段胶囊开关；右：实时 `运行时长` 计时器、接力、停止、清空）；消息气泡升级为品牌头像 + `主控` 浅蓝小徽章 + `#F3F5F8` 圆角气泡 + `@mention` 浅蓝标签高亮；底部悬浮圆角输入区（回形针、占位提示、`⌘↵` 键帽、圆形亮蓝向上发送按钮）。
- **`src/components/GitWorkbenchPanel.tsx`**：升级为下划线三 Tab 面板（`Diff 审核` | `版本历史` | `网页桥接`），内置零风控 `manual-bridge` 请求包复制与回复解析入口。
- **`src/components/DiffReviewTab.tsx`**：重构为按文件分组的浅色手风琴卡片（相对路径、`+` 绿 / `-` 红统计、折叠箭头），展开显示带行号、浅红删除行（`#FEE2E2`）、浅绿新增行（`#DCFCE7`）及轻量语法着色的等宽代码 Diff。
- **`src/components/MarkdownContent.tsx`、`VersionHistoryTab.tsx`、`SwarmBoard.tsx`、`TerminalView.tsx`、`EmbeddedPtyTerminal.tsx`、`AuditLogModal.tsx`、`CircuitBreakerModal.tsx`、`ManualHandoffModal.tsx`、`MemoryAndMcpModal.tsx`、`PersonAgentConfigModal.tsx`**：全量迁移为浅色极简配色，`xterm.js` 终端切换为浅色主题（`#F8FAFC` 背景 / `#0F172A` 前景 / `#2563EB` 光标）。

### 验收结果
- **`npm run typecheck`**：退出码 `0`（Electron + Renderer 零报错）。
- **`npm run build`**：退出码 `0`（`dist/index.html` `0.45 kB`、CSS `56.18 kB`、JS `983.06 kB`）。
- **深色残留审计**：`ZERO_DARK_CLASSES_REMAINING`。
- **真实沙箱窗口实测**：`bg="rgb(244, 246, 249)"`、`headerIconButtons=3`、`window.orchestrator` 13 模块全挂载、全部顶栏视图/右侧三 Tab/弹窗切换通过、`CONSOLE_ERRORS=0`。
- **截图校验**：已通过真实窗口截图确认与设计稿视觉一致（菜单栏隐藏、三栏圆角纯白、品牌图标、极简底栏与悬浮输入区）。
- **同步启动**：最新构建已热同步至本机安装目录与 `release/win-unpacked/` 并重新拉起桌面客户端。


---

## 无损追加：「Gemini / ChatGPT 网页端防封号桥接」与「MainAgent 拆单 → 执行 → 验收闭环」

### 1. 合规与防封号保障
- **零脚本注入**：`electron/main.ts` 启用 `webviewTag: true` 并挂载 `will-attach-webview` 强制守卫——移除任何 `preload` / `preloadURL`，强制 `nodeIntegration: false`、`nodeIntegrationInSubFrames: false`、`contextIsolation: true`、`sandbox: true`、`webSecurity: true`、`partition: 'persist:web-bridge'`，仅放行官方 Gemini / ChatGPT / Google / OpenAI HTTPS 域名。
- **纯手工剪贴板桥接**：零 Cookie 读取、零 Token 提取、零 DOM 监听/填表/模拟点击。

### 2. 改动文件清单
- **`electron/main.ts`**：`webviewTag: true` + `will-attach-webview` 与 `web-contents-created` 安全守卫（非白名单导航/弹窗交由系统浏览器安全打开）。
- **`shared/types.ts`**：可选字段增量扩展 `PlannedWorkerTask.{step,title}`、`EditedDispatchTask.{step,title}`、`ChatMessage.acceptancePacket`、`SubmitManualBridgeReplyInput.sourceLabel`（向后 100% 兼容）。
- **`electron/core/personAgentCoordinator.ts`**：
  - `parseCoordinatorPlanJson` 支持 `{ planSummary, dispatch: [{ step, target, title, task }] }` 并按 `step` 排序，保留旧 `role`/`tasks` 兼容；
  - `buildPureDispatcherSystemPrompt` 更新为统一纯派单协议；
  - 新增导出 `buildAcceptanceFeedbackPacket` 生成极简验收摘要（状态 + 变更文件 + `git diff --stat` + 最近 20 行输出）。
- **`electron/core/sessionRouter.ts`**：`approveDispatch` 保留 `step`/`title`；`submitManualBridgeReply` 支持 `sourceLabel` 来源标注；执行汇总时附加 `acceptancePacket` 至 `coordinator-summary` 消息。
- **`src/components/WebBridgePanel.tsx`（新增）**：浅色极简 `Gemini` / `ChatGPT` 切换子标签、`纯手工零脚本 · 防封号保护中` 安全条、【刷新】【在系统浏览器打开】、独立隔离 `<webview partition="persist:web-bridge">` 及 3 个核心剪贴板控件（【一键复制派单上下文】、【剪贴板自动回流】默认关闭开关、【手动粘贴回复并解析】+ 兜底手动粘贴区）。
- **`src/components/GitWorkbenchPanel.tsx`**：右侧 `网页桥接` Tab 挂载 `WebBridgePanel`（切到网页桥接时自动放宽至 `460px`）。
- **`src/App.tsx`**：集中管理网页桥接状态与低频（`1500ms`）剪贴板自动回流监听（默认关闭，开启时先记录基线并过滤本软件发出的派单/验收上下文包防止回环）。
- **`src/components/UnifiedChat.tsx`**：网页桥接快捷栏同步 3 个核心控件；待批准派单卡片展示 `步骤 N` 与 `title`；总控验收卡片增加【复制验收摘要回传网页端】与【打开网页桥接】快捷按钮。

### 3. 验证结果
- `npm run typecheck`、`npm run build` 均退出码 `0`；
- 协议解析与合规审计冒烟：`WEB_BRIDGE_AND_DISPATCH_SMOKE_OK`（无 `executeJavaScript`/`insertCSS`/`cookies`/`preload`/`puppeteer`/`playwright`）；
- 已热同步至本机安装目录与 `release/win-unpacked/` 并重新启动桌面端。


---

## 新增：「私聊总控（MainAgent）」多轮对话 → 拆单派发 → 回传验收闭环

- **`shared/types.ts`**：`SendChatMessageInput` 新增可选字段 `privateMainChat?: boolean`。
- **`electron/core/personAgentCoordinator.ts`**：
  - `CoordinatorPlan` 新增可选字段 `isDirectReply?: boolean`；
  - `buildPureDispatcherSystemPrompt` 明确允许 MainAgent 先与用户自然语言讨论/澄清方案（无需输出 JSON），确认要改代码时再输出标准 `dispatch` JSON；
  - `buildPlanningPrompt` / `planTasks` 新增可选 `conversationHistory`（近期 6 条私聊上下文）、`allowConversationalReply`、`forceMainAgent`；
  - 当总控（Official API 或 Official CLI）直接返回自然语言而非 JSON 时，保留真实对话回复（`isDirectReply: true`），不再误丢回复并错误回退至 `role-heuristic`。
- **`electron/core/sessionRouter.ts`**：
  - `privateMainChat` 为 `true` 时跳过 `@mention` Worker 抢占，始终直达 MainAgent 并附带近期私聊上下文；
  - 收到 `isDirectReply` 直接渲染为干净的 MainAgent 对话气泡（无报错横幅、无误派单）；收到 `dispatch` 则挂起生成待批准派单卡片，批准后由各本地官方 CLI 执行并回传精简验收摘要。
- **`src/components/UnifiedChat.tsx`**：顶部模式开关新增 **`私聊总控`**（与 `自动调度` / `手动点名` 并列），同步更新输入框引导语。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`；两轮模拟测试通过（`PRIVATE_MAIN_CHAT_E2E_OK { turn1Direct: true, turn2Steps: [ '1:codex:后端接口', '2:antigravity:前端页面' ] }`）；已热同步至桌面端并自动重启。


---

## 新增：直连 GitHub 仓库（克隆并打开 / 关联远程）

- **`shared/types.ts`**：新增 `GitRemoteInfo`、`GitCloneResult` 类型，增量新增 `IPC_CHANNELS.git.{getRemoteInfo,bindGitHubRemote,cloneGitHubRepo}` 及 `OrchestratorAPI.git` 对应方法。
- **`electron/core/gitVersionManager.ts`**：新增 `normalizeGitHubRepoUrl`（严格校验仅放行 `https://github.com/...`、`git@github.com:...` 与 `owner/repo` 简写，拒绝非 GitHub/HTTP/参数注入）、`getRemoteInfo`、`bindGitHubRemote`、`cloneGitHubRepo`（统一使用 `execFile` + `--`，复用系统本机 git 凭证，零令牌文件读取）。
- **`electron/ipc/handlers.ts` & `electron/preload.ts`**：透传上述 3 个新通道，`preload.js` 维持自包含（仅 `require("electron")`，兼容 Electron 45 `sandbox: true`）。
- **`src/components/GitWorkbenchPanel.tsx` & `src/App.tsx`**：
  - 右侧 Git 面板空状态新增「连接 / 克隆 GitHub 仓库」浅色卡片（支持输入 URL 或 `owner/repo`，提供【克隆并打开】与【关联当前目录】）；
  - 已连接 Git 仓库时，在 `Diff 审核` / `版本历史` 顶部展示 GitHub 远程快捷条（点击可在系统浏览器打开，支持快捷更换/绑定 `origin`）。
- **验证**：`npm run typecheck`、`npm run build` 退出码 `0`；`GITHUB_REMOTE_TEST_OK { preloadReqs: [ 'electron' ], branch: 'main', browserUrl: 'https://github.com/octocat/Hello-World' }`；已热同步至桌面端并自动重启。


---

## 升级：直接接入本机官方 GitHub CLI (`gh`)

- **`shared/types.ts`**：新增 `GitHubCliStatus`、`GitHubRepoItem` 与 `git.{getGitHubCliStatus,listGitHubRepos}`。
- **`electron/core/gitVersionManager.ts`**：
  - `getGitHubCliStatus()`：执行 `gh auth status`（绝不传 `--show-token`，仅提取安装状态、登录状态与用户名）；
  - `listGitHubRepos(limit)`：执行 `gh repo list --json ...` 直接拉取用户名下公/私有仓库列表；
  - `cloneGitHubRepo()`：优先调用官方 `gh repo clone`（自动兼容私有仓库授权），不可用时平滑回退 `git clone`。
- **`electron/ipc/handlers.ts` & `electron/preload.ts`**：透传新 IPC 通道，`preload.js` 保持仅 `require("electron")`。
- **`src/components/GitWorkbenchPanel.tsx`**：右侧卡片自动展示 `gh · <账号>` 状态灯与本人仓库列表（带私有锁图标），支持一键【克隆】打开，同时保留手动输入 `owner/repo` / URL 兜底。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`；真实本机 `gh` 实测通过（`GH_CLI_LIVE_OK`），已热同步至桌面端并自动重启。


---

## 新增：左侧总控与群聊接入 `Gemini` / `ChatGPT` 零脚本网页桥接预设

- **`electron/core/agentRegistry.ts`**：新增内置 `gemini-web-bridge` 与 `chatgpt-web-bridge`（`providerType: 'manual-bridge'`），自动合并至既有用户配置不覆盖已保存 API Key。
- **`electron/core/sessionRouter.ts`**：支持群聊中点名 `@gemini` / `@chatgpt`——严格走纯手工零脚本防封号流程，不注入 JS、不读 Cookie、不调私有接口，而是自动组装带上下文与拆单协议的请求包并生成带【复制上下文去官方对话】按钮的卡片。
- **`src/components/AgentBrandIcon.tsx`**：ChatGPT 匹配清晰六边形图标。
- **`src/components/AgentStatusSidebar.tsx`**：左侧紧凑显示 `Gemini [桥接]` / `ChatGPT [桥接]`，点击右侧图标或展开后【打开网页】直接联动切换右侧 `网页桥接` 对应标签页。
- **`src/components/UnifiedChat.tsx` & `src/App.tsx`**：群聊指挥室增加 `@gemini · Gemini 桥接` 与 `@chatgpt · ChatGPT 桥接` 紫色快捷点名胶囊，点击即插入点名并在右侧打开对应官方网页视图。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`；`BRIDGE_PRESETS_OK` 通过；已热同步至桌面端并自动重启。

---

## 修复：网页桥接白名单与 `<webview>` 生命周期优化（零脚本合规）

- **`electron/main.ts`**：在 `isAllowedWebBridgeUrl` 仅补充官方静态资源与人机验证域名（`challenges.cloudflare.com`、`oaistatic.com` / `*.oaistatic.com`、`oaiusercontent.com` / `*.oaiusercontent.com`），避免 `will-navigate` 误拦截验证跳转与官方图片/静态资源；继续严格保持零脚本、`preload` 剥离、`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`，不伪造指纹或绕过验证。
- **`src/components/WebBridgePanel.tsx`**：按需挂载并保留已访问子标签 `<webview>` 实例（切换 Gemini ↔ ChatGPT 时使用 `hidden` 而非卸载重建，避免丢失会话与反复重验）；监听 `did-start-loading`、`did-stop-loading`、`did-fail-load`（忽略 `-3` `ERR_ABORTED`），展示刷新转圈状态与加载受阻时的【系统浏览器打开】快捷条。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-XqoUg7X0.js` `1,000.69 kB`）；已热同步至 `C:\Users\Lenovo\AppData\Local\Programs\Agent Orchestrator\resources\app` 与 `release/win-unpacked/resources/app` 并重启桌面端。

---

## 优化：群聊会话与待审批派单本地持久化 + ChatGPT 外部浏览器协作卡片

- **`electron/core/sessionRouter.ts` & `electron/main.ts`**：
  - `SessionRouterOptions` 新增可选 `sessionStorePath?: string`（向后兼容）；主进程传入 `userData/chat-session.json`；
  - 自动原子写入（`.tmp` + `renameSync`，120ms 防抖并在 `clearSession` / `dispose` 时立即落盘）：保存 `routingMode`、最近 200 条 `messages`、`lastExecutor`、`pendingApprovals`、`activeManualBridgePacket`；
  - 重启恢复时自动将遗留的 `queued`/`running`/`awaiting-confirmation` 状态规范化为 `cancelled`（附重启提示），同时完整保留 `pending` 状态的待批准派单卡片以便继续点击【批准派发】或【拒绝】；
  - 损坏/缺失会话文件静默容错，不影响软件启动。
- **`src/components/WebBridgePanel.tsx`**：
  - `ChatGPT` 子标签默认切换为清爽的「**系统浏览器协作模式**」卡片（不再自动加载会被 Cloudflare 持续验证卡死的内置 `<webview>`），展示 3 步纯手工零封号桥接指引及一键【在系统浏览器打开 ChatGPT】按钮，同时保留可选的「仍尝试内置视图」开关；
  - `Gemini` 子标签保持默认内置 `<webview>` 可用不变；底部状态条更新提示会话与待审批卡片已自动本地持久化。
- **验证**：`npm run typecheck`、`npm run build` 均通过（退出码 `0`，`dist/assets/index-DynT6Tc2.js` `1,002.85 kB`）；`SESSION_PERSIST_OK` 冒烟验证通过（写入 → 重建实例恢复消息/路由模式/待审批卡片 → 拒绝卡片 → 清空落盘）；已热同步至本机安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 优化：ChatGPT & Gemini 网页桥接双向文本/图片体验升级（零脚本合规）

- **`shared/types.ts`**：新增 `ChatImageAttachment`、`ClipboardSnapshot`；`ManualBridgePacket` 新增可选 `mode?: 'direct' | 'dispatch'`；`ChatMessage`、`SendChatMessageInput`、`SubmitManualBridgeReplyInput` 新增可选 `images?: ChatImageAttachment[]`；`IPC_CHANNELS.system` 与 `OrchestratorAPI.system` 新增安全剪贴板/桥接图片通道（读写文本、读写图片、落盘保存、安全预览、定位文件）。
- **`electron/ipc/handlers.ts` & `electron/preload.ts` & `electron/main.ts`**：适配 Electron 45 异步 `Clipboard` API（`read`/`write` + `ClipboardItem`）；图片统一保存至 `userData/bridge-images/`，严格文件名正则校验 + 15 MB 上限，杜绝路径穿越；`preload.js` 保持仅依赖 `electron`（`sandbox: true` 安全）。
- **`electron/core/sessionRouter.ts`**：
  - `@chatgpt` / `@gemini` 智能区分 **精简直发模式 (`direct`)**（生图/普通问答不附带派单 JSON，避免干扰生图）与 **派单协议模式 (`dispatch`)**（涉及代码/重构/修复/拆单等关键词时保留完整共享记忆与 JSON 协议）；
  - `sendMessage` 与 `submitManualBridgeReply` 均支持纯图片或图文混排，并随 `chat-session.json` 本地持久化。
- **`src/components/ChatImageCard.tsx`（新建）**：浅色风格图片预览卡，支持点击放大（`Esc`/点空白关闭）、一键复制图片回剪贴板、打开文件所在位置。
- **`src/components/UnifiedChat.tsx`、`src/components/WebBridgePanel.tsx` & `src/App.tsx`**：
  - 发送 `@chatgpt` / `@gemini` 后自动复制精简提问/上下文并切换右侧对应标签；
  - 切回软件窗口（`window` `focus`）自动检测剪贴板新文本/新图片（跳过软件自身发出的提示词），在输入框上方弹出【一键插回 ChatGPT / Gemini / 放入输入框 / 忽略】提示条；
  - 输入框支持直接 `Ctrl+V` 粘贴图片（带可移除缩略图预览），右侧 `粘贴回复 / 图片` 与 `剪贴板自动回流` 同时支持文本和图片。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`；`BRIDGE_V2_SMOKE_OK` 通过；已热同步至安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 调整：Gemini 与 ChatGPT 统一默认「系统浏览器协作模式」

- **`src/components/WebBridgePanel.tsx`**：将 `embedChatGpt` 扩展为按 provider 控制的 `embeddedProviders`（默认均不自动加载内置 `<webview>`），`Gemini` 与 `ChatGPT` 统一显示「系统浏览器协作模式」卡片（一键打开系统浏览器 + 3 步双向文本/图片复制粘贴指引 + 可选「仍尝试内置视图」切换），并动态更新安全条文案（`系统浏览器模式` / `独立分区隔离`）。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-CVprQOoU.js` `1,016.67 kB`）；已热同步至本机安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 新增：左侧 Worker Agent 一键启用 / 禁用开关

- **`src/components/AgentStatusSidebar.tsx`**：
  - 在每个 Worker 卡片行内新增绿色/灰色拨动开关（`role="switch"`），点击立即通过现有 `onUpsertWorkerAgent` 持久化 `enabled` 状态至 `agents-registry.json`；
  - 禁用后卡片自动置灰并显示 **`禁用`** 角标、状态文案 **`已禁用 · 不参与派单`**，同时禁用终端启动按钮；后端路由与 `@` 自动补全已按 `enabled` 过滤，自动拦截派单与 `@` 误派（如可一键禁用未登录的 `Claude Code`）；
  - 展开详情区新增对应【启用 / 禁用】按钮；启用且检测到 CLI 时副标题改为更真实的 **`已安装 · <版本号>`**。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-v1XuQ83K.js` `1,017.69 kB`）；已热同步至本机安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 新增：指挥室语音输入（麦克风录音 + 自动匹配 ASR API + Win+H 兜底）

- **`electron/core/speechTranscriber.ts`（新建）**：复用用户已通过 `safeStorage` 加密保存的官方 API Key，自动从 `availableModels` 识别语音模型（如 `qwen-audio-3.0-asr-flash`、`fun-asr-flash-*`、`whisper-*`）；支持 `chat/completions`（`input_audio`）与标准 OpenAI `/audio/transcriptions` 双协议；严格 HTTPS 校验、零密钥日志。
- **`shared/types.ts`、`electron/ipc/handlers.ts`、`electron/preload.ts`、`electron/main.ts`**：新增 `system.transcribeAudio` IPC 通道；`main.ts` 通过 `setPermissionRequestHandler` 仅向主应用窗口放行麦克风 `media` 权限（拒绝内置 `<webview>` 与其他外部源）。
- **`src/utils/audioRecorder.ts`（新建）**：纯前端 `AudioContext` 采集并编码 16kHz 16-bit 单声道 PCM WAV（无外部依赖，上限 60 秒自动停止，取消/卸载立即释放麦克风）。
- **`src/components/UnifiedChat.tsx`**：输入框发送按钮左侧新增浅色圆形麦克风按钮，录音时显示红色脉冲计时胶囊（支持结束转写/取消），转写结果追加进输入框供确认修改后再发送；不可用或无 ASR 模型时提示使用 Windows 原生 `Win + H` 离线语音输入。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-DiGeSzGb.js` `1,024.27 kB`）；`VOICE_BUILD_CHECK_OK`（`preload` 仅依赖 `electron`）；已热同步至安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 新增：多会话管理与按会话持久化项目文件夹

- **`shared/types.ts`**：新增 `ChatConversationSummary`；`ChatSessionState` 新增可选 `activeConversationId`、`conversations`、`workspacePath`；`chat` IPC 通道新增 `createConversation`、`switchConversation`、`renameConversation`、`deleteConversation`、`setConversationWorkspace`。
- **`electron/core/sessionRouter.ts`**：
  - `userData/chat-session.json` 平滑升级为 `version: 2`（多会话数组 + `activeConversationId`），自动无损迁移既有 `version: 1` 单会话记录；
  - 每个会话独立持久化：`title`（首条消息自动生成简称，支持重命名）、`workspacePath`（启动或切换会话自动恢复对应项目目录，目录不存在时安全回退 `defaultCwd`）、`routingMode`、`messages`、`lastExecutor`、`pendingApprovals`、`activeManualBridgePacket`；
  - 任务执行中禁止切换/新建/删除，防止状态串扰。
- **`electron/ipc/handlers.ts` & `electron/preload.ts`**：透传上述 5 个通道，`preload.js` 保持仅依赖 `electron`（`sandbox: true` 安全）。
- **`src/components/UnifiedChat.tsx` & `src/App.tsx`**：
  - 顶栏下方新增紧凑浅色 **多会话标签条**（展示会话标题 + 对应项目文件夹简称角标 + 双击内联重命名 + 删除 + **`+ 新会话`** 按钮）；
  - 启动自动恢复上次激活会话及对应项目目录；切换仓库或克隆 GitHub 仓库时自动绑定到当前会话；切换会话同步刷新右侧 Git Diff / 历史面板。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-CyFvd4EF.js` `1,028.48 kB`）；`MULTI_SESSION_OK` 冒烟实测通过（v1→v2 迁移 → 独立目录新建 → 重命名 → 重启恢复 → 切回原会话 → 删除）；已热同步至安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 优化：任意会话独立自定义项目文件夹

- **`shared/types.ts`、`electron/core/sessionRouter.ts`、`electron/ipc/handlers.ts`、`electron/preload.ts`**：`setConversationWorkspace` 新增可选参数 `conversationId?: string`，支持在不切换当前会话的情况下直接为任意会话单独绑定项目文件夹（并立即原子持久化至 `chat-session.json`）。
- **`src/components/UnifiedChat.tsx` & `src/App.tsx`**：
  - 每个会话标签上的 `📁 文件夹` 角标升级为**可直接点击按钮**，点击弹出系统文件夹选择框修改该会话专属目录（修改当前会话时同步刷新顶栏路径与右侧 Git 面板，修改后台会话不影响当前工作区）；
  - **`+ 新会话`** 旁新增 **`选目录新建`** 按钮，一步选择目标文件夹并创建独立绑定会话。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-LtBVyz2H.js` `1,030.02 kB`）；已热同步至本机安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 精简：移除顶栏重复的全局文件夹选择器

- **`src/App.tsx`**：移除顶栏 `header` 左侧的 `C:\Users\Lenovo\Documents` 目录按钮（及未使用的 `Folder` 图标引入），避免与多会话标签上独立的文件夹角标视觉重复/产生“全局覆盖会话”的误解；保留每个会话标签上的独立 `📁 文件夹` 按钮与右侧 Git 仓库选择/克隆入口。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-CCN_wmae.js` `1,029.49 kB`）；已热同步至本机安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 升级：独立可折叠「会话目录」侧栏（支持自定义命名与目录管理）

- **`src/components/UnifiedChat.tsx`**：
  - 将原单行横向会话条升级为专用可折叠左侧 **`会话目录` 侧栏**（`w-[216px]`，默认展开，可通过顶栏【会话目录】按钮随时收起/展开）；
  - 顶部提供计数角标、**`+` 新建会话** 与 **`📁+` 选目录新建**；超过 4 个会话自动出现搜索框（可按会话名或目录过滤）；
  - 每个会话卡片支持 **点击铅笔图标或双击内联自定义命名**（`Enter` 保存 / `Esc` 取消，自动持久化至 `chat-session.json`）、**点击 `📁 文件夹名` 独立修改该项目目录**、悬浮显示删除按钮及消息条数统计。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-yB3uwVS_.js` `1,032.48 kB`）；已热同步至本机安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 精简与修复：移除网页桥接入口 + 修复指挥室工具栏竖排变形

- **`electron/core/agentRegistry.ts`**：移除内置 `gemini-web-bridge` 与 `chatgpt-web-bridge` 预设，并在 `loadFromDisk()` 中自动过滤旧配置里的这两项（保留用户已保存的 `official-api` / CLI 主控）。
- **`src/components/GitWorkbenchPanel.tsx`**：移除右侧 `网页桥接` 标签页，仅保留 **`Diff 审核` | `版本历史`**，并收紧面板宽度（`w-[316px] xl:w-[352px] max-w-[34vw]`）为中间对话留足空间。
- **`src/components/UnifiedChat.tsx` & `src/App.tsx`**：
  - 移除 `@gemini` / `@chatgpt` 紫色快捷胶囊、断开顶部剪贴板回流弹窗（保留输入框 `Ctrl+V` 粘贴与图片预览卡片），更新输入框占位提示为 `@codex / @agy`；
  - 修复工具栏按钮挤压竖排变形：收紧 `会话目录` 宽度（`w-[184px] xl:w-[208px]`），为工具栏所有按钮与时钟加 `whitespace-nowrap shrink-0`，在较窄宽度下仅隐藏 `会话目录` 与 `运行时长` 文字标签（保留图标与计时）。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`（`dist/assets/index-tMnX5bms.js` `1,021.29 kB`）；已热同步至本机安装目录与 `release/win-unpacked/` 并重启桌面端。

---

## 强化：「自动调度」一句话先让 MainAgent 拆单给已启用编程工具

- **`electron/core/sessionRouter.ts`**：修复 `planTasks` 调用中 `allowConversationalReply` 写死为 `true` 的问题，改为 `Boolean(input.privateMainChat)`（即 `私聊总控` 保留自由讨论，`自动调度` 强制走结构化拆单 JSON）。
- **`electron/core/personAgentCoordinator.ts`**：
  - `buildPureDispatcherSystemPrompt` 动态仅根据当前**已启用 Worker** 生成分工说明与 JSON 示例（彻底杜绝推荐已被禁用的 `Claude Code`）；
  - 在 `自动调度` 模式下明确要求将多任务按依赖顺序拆成多个 `step`，只输出标准 `dispatch` JSON（严禁纯聊天回复）；
  - 扩展 `official-cli` 模式的 `needsMultiAgentDecomposition` 中文多任务触发词（`顺便|还要|以及|加上|前端.*后端|接口.*页面|开发.*测试` 等，阈值从 80 字符收紧至 60 字符）。
- **验证**：`npm run typecheck`、`npm run build` 均退出码 `0`；`DISPATCH_PROMPT_OK` 实测通过（`autoStrict: true`、`noDisabledClaude: true`、`privateChatOk: true`）；已热同步至安装目录与 `release/win-unpacked/` 并重启桌面端。
