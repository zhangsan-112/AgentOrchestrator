# AgentOrchestrator 项目工程铁律

本项目采用严格的阶段式交付与最小耦合架构。所有参与开发的人类与 Agent 必须无条件遵守以下红线。

## 1. 合规与防封红线（Absolute Red Lines）

- **严禁**任何形式的反向代理、API 中转/Relay 服务或伪造官方客户端请求。
- **严禁**提取、拷贝、解密、转发或读取用户本地凭据与认证文件（包括但不限于 `~/.claude`、`~/.codex`、`~/.gemini`、浏览器 Cookie/Token、系统钥匙串等）。
- **严禁**抓取、逆向官方网页端 API 或绕过官方计费/限流机制。
- **严禁**多账号轮询、自动切号或规避配额限制。
- **唯一合法启动方式**：所有 Agent 只能通过本地 `PATH`、常见官方安装目录或用户显式指定的自定义路径，直接启动用户本机已安装的官方 CLI 二进制文件。
- **登录与鉴权**：登录流程仅允许在交互式 PTY 中拉起官方 CLI 自身的登录命令，由用户在终端内直接完成。

## 2. 严格架构解耦（Layer Boundaries）

- `shared/`：仅存放主进程、Preload 与渲染进程共享的纯 TypeScript 类型定义与 `IPC_CHANNELS` 常量，禁止任何运行时副作用或平台 API 依赖。
- `electron/core/`：纯 Node.js / TypeScript 核心业务逻辑层（环境探测、Agent 注册表、PTY 管理等），不直接绑定 IPC 或 UI 逻辑。
- `electron/ipc/`：仅负责 IPC 通道注册与参数透传路由，**零业务逻辑**。
- `electron/mcp/`：独立的本地 `stdio` MCP Server（后续阶段实现），不得与渲染进程耦合。
- `src/`：纯 React UI 渲染层，**严禁**导入任何 Node.js 内置模块或 Electron API；所有主进程交互必须通过 `window.orchestrator`（Preload 暴露的 `OrchestratorAPI`）完成。

## 3. 上下文与防腐纪律（Context & Anti-Rot Discipline）

- **终端输出截断**：所有构建、安装、测试与检查命令输出超过 50 行时，必须截断（PowerShell 下使用 `| Select-Object -Last 50`），仅提取关键报错与结论。
- **搜索与忽略边界**：始终忽略 `node_modules/`、`dist/`、`out/`、`.worktrees/`、`.orchestrator/` 等生成与依赖目录。
- **严格按阶段推进**：严禁跳阶段开发，严禁提前安装或编写后续阶段依赖与代码（例如 Phase 4 的 `better-sqlite3`、`@modelcontextprotocol/sdk` 在当前阶段不得引入）。
- **零临时文件残留**：禁止在 `f:\AgentOrchestrator` 内遗留任何临时脚本、调试产物或一次性测试文件；临时探测优先在内存中执行（如 `node -e "..."`）。
- **状态交接**：每完成一个阶段或主要里程碑，及时更新根目录 `TASK_STATE.md`。

## 4. Windows / PowerShell 规范

- 本机开发 Shell 为 **Windows PowerShell 5.1**：**禁止**使用 `&&` 或 `||` 链接命令；统一使用 `;` 分隔并检查 `$LASTEXITCODE`。
- **`.cmd` / `.bat` Shim 执行规范**：在 Windows 上启动 npm 全局安装的 CLI 工具（`.cmd` / `.bat` shim）时，**必须**通过 `cmd.exe /d /c` 包装调用，避免 `spawn` 的 `EINVAL` 与参数解析异常。
- 路径比较与存在性探测需兼容 Windows 盘符大小写、`PATHEXT`（`.exe` / `.cmd` / `.bat`）以及含空格的安装路径。
