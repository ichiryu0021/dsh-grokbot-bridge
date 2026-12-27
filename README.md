# Grok Bot 桥接 · dsh-grokbot-bridge

DeepSeek Harness（DSH）的 Grok Bot 联络插件：在 DSH 本机开一个只供本机访问的小桥接，通过 **Grok Bot 桌面端的自定义 MCP 连接器（命令 / 这台电脑）** 把 DSH 的任务能力交给 Grok Bot 调用。

你在外面用 Grok Bot 说“去 DeepSeek Harness 的某项目里修一下并测试”，Grok Bot 就能在这台电脑上选择 DSH 已有工作区、创建或续接 DSH 会话、查看进度和最终回复。它还可以在运行中的回合里插话发送、向会话注入模型可见的上下文，并在你明确要求时切换该会话的 DSH 权限预设。它不会把 DSH 的网页端口暴露到公网，也不会把任意 shell 直接开放给 Grok Bot。

当前版本 **1.2.1**。适配 DSH `0.4.0-rc.1`（包括 DSH 0.4 的工作区环境模型），以及带“命令 / 这台电脑”自定义连接器的 Grok Bot 桌面版（在 `1.15.0` 验证）。

## 工作方式

```text
Grok Bot 对话（手机 / 云端）
        │  使用“DeepSeek Harness”连接器
        ▼
Grok Bot 桌面端（本机，连接器运行位置 = 这台电脑）
        │  启动 Node 子进程，MCP stdio
        ▼
mcp-server.mjs ── Bearer 令牌 ──▶ 127.0.0.1:<临时端口> / DSH Host 插件
                                         │
                                         ▼
                              DSH 已有工作区 / 会话 / 智能体
```

插件会在数据目录中放一份可独立运行的 MCP stdio 服务（`mcp-server.mjs`），Grok Bot 只负责拉起它。该服务每次调用都会重新读取当前桥接的端口和临时令牌，因此 DSH 重启或重置连接后不需要重新配置 Grok Bot 命令。会话进度和回复来自 DSH 自己的会话日志与状态，不使用插件私有消息格式。

## 安装

在 DSH 的 **Plugins → Add plugin** 选择本目录，或让 DSH 执行：

```text
plugin_manager install_bundle，target 指向 D:\Project\GrokBot联络插件
```

插件自带 Host 服务、Web 侧边栏面板、`grokbot_bridge` DSH 工具、图标与本地化元数据，无 npm 依赖、无安装脚本。Grok Bot 连接器需要一个 Node.js 20+ 来运行本地 MCP 子进程：插件会优先使用 **DSH 自带的 runtime Node**（`$DSH_HOME/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/`），也可回退到系统 Node 或配置 `nodePath`，因此 Mac 不必另装 Node。

## 快速开始

### 1. 在 DSH 打开桥接

在 DSH 左侧边栏底部打开 **Grok Bot** 面板。默认安装后桥接即开启，状态应为：

> 桥接已开启 · 仅本机 `127.0.0.1:<端口>`

面板会给出下面这些值，并带“复制”按钮：

| Grok Bot 连接器字段 | 填写内容 |
|---|---|
| 名称 | `DeepSeek Harness` |
| 类型 | **命令** |
| 运行位置 | **这台电脑** |
| 命令 | 面板显示的本机 Node.js 完整路径（通常是 DSH 自带的 runtime Node） |
| 参数 | 面板显示的唯一一个路径（插件数据目录下的 `mcp-server.mjs`） |

### 2. 在 Grok Bot 添加连接器

1. 打开 Grok Bot 桌面端 → **连接应用** → **你的插件** → **添加自定义连接器**。
2. 按下表填写，并把面板里的**命令**、**参数**分别复制到对应字段。参数是一个完整路径，只填一项，不要拆分。
3. 点 **添加插件**。回到 DSH 的 Grok Bot 面板：Grok Bot 尚未调用时显示“等待 Grok Bot 调用”；在 Grok Bot 里实际发起一次调用后，会变为“Grok Bot 最近已连接”，并显示成功调用次数和最近活动时间。
4. 在 Grok Bot 对话里直接说，例如：

   > 用 DeepSeek Harness 查看一下 DSH 有哪些工作区；在 `项目名` 那个工作区里检查测试，修复失败项并汇报结果。如果 DSH 需要我批准或回答，就告诉我停在哪里。

之后可以让它“看看刚才那个 DSH 会话的进度”“继续告诉它……”“取消当前回合”。Grok Bot 会根据工具描述调用 `dsh_list_workspaces` → `dsh_start_task` → `dsh_wait_session` / `dsh_get_session`。

> 运行位置必须选 **这台电脑**。选“Grok Bot 的电脑”会把命令放到 Grok Bot 的云电脑执行，那里读不到本机的桥接文件，也无法操作这台电脑上的 DSH。

## 暴露给 Grok Bot 的工具

| MCP 工具 | 作用 |
|---|---|
| `dsh_list_workspaces` | 列出已有 DSH 工作区、目录和最近会话，供 Grok Bot 选择工作位置 |
| `dsh_list_sessions` | 按工作区列出 DSH 会话及运行状态 |
| `dsh_start_task` | 在选定的已有工作区新建 DSH 会话并排队一条任务；可选 `permissionPreset` 在第一条提示前设置权限预设 |
| `dsh_message_session` | 给已有 DSH 会话发送后续指示；`mode` 默认 `queue`，也可为 `steer`（插话发送，不取消当前回合） |
| `dsh_inject_context` | 向已有会话注入模型可见的上下文；不唤醒空闲会话，等待下一个步骤边界或下一次唤醒 |
| `dsh_set_permission_preset` | 切换已有会话的 DSH 权限预设（如 `workspace-write`、`danger-full-access`） |
| `dsh_get_session` | 读取运行状态、待处理输入、待领取项、权限预设、权限目录、最后回合结果和最近消息；支持 `afterSeq` 只取新消息 |
| `dsh_wait_session` | 长轮询，最长等 60 秒直到空闲/需要输入，再返回上述状态和消息 |
| `dsh_cancel_turn` | 请求取消当前活动回合；**不会**移除已排队的后续提示 |

每次任务投递后都是异步执行。`dsh_get_session` 会返回 `running`、`queueCount`、`pendingInput`、`lastTurn`、`cursor` 与消息；工具说明要求 Grok Bot 在 DSH 因审批/提问挂起时提醒你，不能声称任务已完成。`lastTurn.kind` 为 `completed` 且 `running=false`、无待处理输入时才算正常结束；`error`、`blocked`、`aborted` 等要按实际状态汇报。

### 1.2.1 修复：冷启动后 Grok Bot 面板报 HTTP 404

- 原因：DSH 冷启动时插件可能早于 `webServer` 挂载而激活；旧代码 `ctx.get('webServer')` 取不到服务就直接返回，三个面板路由永远不会注册，面板轮询 `/dsh-grokbot/state` 得到 404（桥接进程和 `grokbot_bridge` 工具不受影响）。
- 修复：用 `ctx.inject(['webServer'], ...)` 等 WebServer 就绪后再注册面板路由；`connection` 改为每个请求时读取。新增“webServer 延迟挂载”冷启动测试。

### 1.2.0 兼容更新：DSH 0.4 工作区环境

- DSH 0.4 的 `Workspace` 不再带 `path`：工作区目录改由 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` 读取。桥接的工作区列表、按目录匹配和白名单判断都改用主目录；旧宿主仍回退到 `workspace.path`。
- `engines.dsh` 更新为 `^0.4.0-rc.1`，桥接版本号同步为 `1.2.0`。

### 1.1.0 新能力：插话发送、上下文注入、权限预设

- **插话发送（steer）**：`dsh_message_session` 新增 `mode` 参数：`queue`（默认，排在当前回合之后）或 `steer`（在运行中回合的下一个步骤边界交付，不取消当前回合和它的工具；空闲会话照常开始一轮）。`steer` 是尽力投递：回合即将结束、被取消或释放时，消息可能仍留在收件箱直到下一次唤醒，或被丢弃；请用 `dsh_get_session` 核对。`dsh_get_session` / `dsh_wait_session` 的 `pendingDeliveries` 列出已接收但尚未被领取的 `queued`、`steering`、`context` 项。
- **上下文注入**：`dsh_inject_context` 调用 DSH 的 `agent.inject()`，写入一条 `source.kind = "grokbot-bridge"` 的模型可见上下文（不是普通用户消息）。它**不唤醒**空闲会话：运行中的会话在最近的后续步骤边界领取；空闲会话会一直等到下一条 `prompt` 或 `steer` 唤醒它。取消或释放可能丢弃未领取的上下文。需要让 DSH 马上做事时请用 `dsh_message_session`。
- **权限预设**：`dsh_get_session` 现在返回 `permissionPreset`、`permissionCatalog` 与 `permissionDefault`。`dsh_set_permission_preset` 可把该会话切换到目录内的预设；`dsh_start_task` 的 `permissionPreset` 会在第一条提示前应用。在默认部署里 `danger-full-access` 预设对应 `sandbox: danger-full-access` 与 `approval: never`，会让该会话不再弹出逐次审批。**只有在你明确要求提升权限时才让 Grok Bot 切换**；切换会写进 DSH 会话日志。

## 安全设计

- **仅本机回环**：桥接 HTTP 服务绑定 `127.0.0.1` 的临时端口，不监听局域网/公网；校验 Host 头与 `application/json` 内容类型，不返回 CORS 许可。
- **临时令牌**：每次桥接启动生成 256 位随机令牌，只写入数据目录的 `bridge.json`（尽量设为仅当前用户可读写）。状态面板和 DSH 工具永远不返回完整令牌。暂停、正常卸载或 DSH 退出后删除桥接文件；DSH 重启后旧令牌失效。
- **能力最小化**：Grok Bot 只能选 DSH 已登记的工作区与会话，以及少量任务动作（排队/插话发送、上下文注入、切换权限预设）；不能传任意目录路径、不能直接调用 DSH 的任意工具、也不是通用远程 shell。真正的文件/命令操作仍由 DSH 智能体按 DSH 的权限和审批规则执行。
- **审批与权限**：DSH 的审批弹窗、提问仍只能在你这边处理；Grok Bot 会看到 `pendingInput`，但无法代为点“允许”或回答。它可以在你明确要求时切换会话的权限预设；若切到 `danger-full-access`（该预设配置为 `sandbox: danger-full-access`、`approval: never`），该会话会按预设直接执行而不再逐次询问。请只在你信任的个人 Bot 上、并只在你明确要求“提升权限”时使用这项能力；权限切换会写入 DSH 会话日志。
- **工作区白名单**：可选配置 `allowedWorkspaceIds` 限定哪些工作区/会话可见可操作；空数组表示 DSH 中所有已有工作区。
- **个人 Bot 边界**：请只在个人 Bot 上添加这个本机连接器。团队成员能给它发消息的 Bot，可能也会让成员指挥这台电脑。不要给共享 Bot 配本机连接器。
- **同一 Windows 用户信任边界**：本机同账户下能读 `bridge.json` 的程序也可调用桥接；请保护数据目录与账户安全。

## 面板与 DSH 工具

侧边栏 **Grok Bot** 面板提供状态、连接信息复制、暂停/开启桥接、重置连接凭据。面板把“桥接是否运行”和“Grok Bot 最近是否有调用”分开显示：只有桥接运行中且最近 90 秒有调用（或正在处理调用）时才显示“最近已连接”，暂停/禁用后不会再显示绿色连接；调用次数只统计成功的工具调用。暂停后 Grok Bot 调用会失败，重新开启会生成新端口和临时凭据，暂停状态会保留到重启后。重置会立即换新端口和新令牌并重启桥接，Grok Bot 连接器下次调用会自动读取新的桥接文件，不需要重填命令。

DSH 智能体可使用 `grokbot_bridge` 工具：

- `status`：只读，返回桥接状态、最近调用和应填到 Grok Bot 的确切命令/参数。
- `enable` / `disable`：开启或暂停桥接，并写入数据目录的 `settings.json`，重启后保持。
- `rotate`：换新端口/令牌并重启桥接（同时解除暂停）。

也可以用对话让 DSH：“用 grokbot_bridge 查看连接状态”“暂停 Grok Bot 桥接”“重新生成 Grok Bot 连接凭据”。

## 可选配置

放在插件行的 `config` 中，全部可省略：

| 字段 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `true` | 插件级总开关；设为 `false` 时面板不能重新开启 |
| `dataDir` | `$DSH_HOME/grokbot-bridge` | 桥接运行时文件目录：`bridge.json`（含临时令牌）、`settings.json`、`mcp-server.mjs`、`tools.js` |
| `allowedWorkspaceIds` | `[]` | 允许 Grok Bot 访问的工作区 id 白名单；空数组 = 所有已有工作区 |
| `maxPromptChars` | `24000` | 单条提示最大字符数（200–24000） |
| `maxMessageChars` | `4000` | 返回的单条消息最大字符数（200–12000），超出会标记截断 |
| `maxMessages` | `12` | `dsh_get_session` / `dsh_wait_session` 默认消息条数（1–30） |
| `nodePath` | 自动查找 | 给 Grok Bot 连接器“命令”字段使用的 Node.js 可执行文件完整路径；默认优先 DSH 自带 runtime |

`DSH_HOME` 默认是 `~/.dsh`；当前用户的本机桥接数据目录因此通常是 `C:\Users\<你>\.dsh\grokbot-bridge`。

## 故障排查

- **面板一直显示“等待 Grok Bot 调用”**：确认已把连接器加到个人 Bot，类型是“命令”、运行位置是“这台电脑”，命令与参数与面板一致；添加后可在 Grok Bot 里让它试一次，再回来刷新。如果距离上次调用超过 90 秒，也会回到“等待 Grok Bot 调用”，这是表示当前没有在途调用，不代表连接器失效。
- **`DeepSeek Harness bridge is not reachable`**：DSH 没运行、插件被暂停，或 Grok Bot 连接器进程是旧的。先在 DSH 面板确认桥接开启，再重试；仍不行就重启 Grok Bot 对话里的连接器（移除后重新添加，或重启 Grok Bot）。
- **`bridge token is missing or no longer valid`**：DSH 重启或重置后连接器读到了旧文件。本插件连接器会在下次调用时重新读文件；重试即可。若仍失败，在 DSH 面板点一次“重置连接凭据”，再让 Grok Bot 重试。
- **No Node.js**：先确认 DSH runtime 文件完整；也可安装 Node.js 20+，或在插件配置设置 `nodePath` 为 Node 可执行文件的完整路径。
- **没有可用工作区**：先在 DSH 里打开/登记至少一个工作区；本插件不会让 Grok Bot 任意指定新目录。
- **任务停住或一直等待**：用 `dsh_get_session` 查看 `pendingInput` 与 `lastTurn`；若 DSH 在等审批或提问，需回电脑处理。若该会话使用 `ask` 审批策略且你确实希望放宽，可让 Grok Bot 用 `dsh_set_permission_preset` 切到部署已配置的更高权限预设（会写入会话日志；只在你明确同意时）。如果部署没有提供 `permissionPresets`，则无法切换。
- **`permission_presets_unavailable` / `permission_preset_unavailable`**：当前 DSH 装配没有提供 `permissionPresets`，或预设名不在 `dsh_get_session.permissionCatalog` 中。先读目录再切换。
- **插话没有立刻生效**：`steer` 只在下一步骤边界交付，不会取消当前工具调用；当前回合若已结束，消息可能排队或丢弃。用 `dsh_get_session` 的 `pendingDeliveries`、`queueCount` 与 `lastTurn` 核对实际状态。

## 验证

```powershell
cd 'D:\Project\GrokBot联络插件'
npm test
```

测试覆盖服务配置与启动、本机回环鉴权（错令牌/错 Host/错方法）、真实 stdio MCP 往返、工具列表与调用、工作区白名单、任务创建/续接/等待/取消/游标消息、插话发送（steer）、上下文注入（不唤醒空闲会话）、权限预设读取与切换、暂停/重置/卸载清理、DSH 0.4 默认环境目录读取、冷启动路由延迟注册，以及插件 Cordis 入口注册与面板路由。1.2.1 共 14 项测试。

### 1.2.1 实测记录（2026-12-27）

- **自动化**：`node --test tests/bridge.test.mjs` 共 14 项全部通过（Windows x64，Node.js 24.19.0）。
- **冷启动复现与修复**：DSH Desktop `0.4.0-rc.1` 冷启动后，修复前 `/dsh-grokbot/state` 返回 404、面板显示“桥接错误：HTTP 404”；修复并重载 v1.2.1 后，`/dsh-grokbot/state`、`/dsh-grokbot/set-enabled`、`/dsh-grokbot/reset` 均正常注册并受认证保护；实际打开侧栏 Grok Bot 面板显示“桥接已开启 · 仅本机回环 127.0.0.1:8010”“等待 Grok Bot 调用”，不再报错。`grokbot_bridge` 状态返回 `version: "1.2.1"`、`running: true`、`error: null`；数据目录 `mcp-server.mjs` 已更新为 1.2.1。

### 1.2.0 实测记录（2026-12-27）

- **自动化**：`node --test tests/bridge.test.mjs` 共 13 项全部通过（Windows x64，Node.js 24.19.0）；测试用假宿主已改为 DSH 0.4 形态（工作区没有 `path`，目录来自默认环境）。
- **本机重载**：DSH Desktop `0.4.0-rc.1` 的 `desktop` profile 中，`plugin_manager` 显示 `dsh-grokbot-bridge` v1.2.0 且行 `include:dsh-grokbot-bridge` 为 active；`grokbot_bridge` 状态返回 `version: "1.2.0"`、`running: true`、`error: null`，数据目录中的 `mcp-server.mjs` 已更新为 1.2.0。
- **真实工作区读取**：通过本机桥接 `dsh_list_workspaces` 返回 26 个真实 DSH 0.4 工作区（25 个 `Z:\project` 项目 + 默认工作区），全部带非空主目录路径（0 个空路径）；`dsh_list_sessions` 正常返回会话的工作区 id 与 cwd。`sidebar.footer.action` 中 `grokbot-bridge-trigger` 为 active。
- **尚未实测**：未在 Grok Bot 桌面端这一轮重新发起对话（未做写入型端到端）。

### 1.1.0 实测记录（2026-12-27）

- **自动化**：`node --test tests/bridge.test.mjs` 共 12 项全部通过（Windows x64，Node.js 24.19.0）。
- **本机重载**：同步到本机 profile 的链接 bundle 并通过 `plugin_manager` 重新挂载 `include:dsh-grokbot-bridge` 后，`grokbot_bridge` 状态返回 `version: 1.1.0`、`capabilities.messageModes: ["queue","steer"]`、`capabilities.injectContext: true`、`capabilities.permissionPresets: true`。`~/.dsh/grokbot-bridge/mcp-server.mjs` 与 `tools.js` 已更新为新版本。
- **已安装 MCP 核对**：直接拉起数据目录的 `mcp-server.mjs` 调用 `tools/list`，看到新增的 `dsh_inject_context` 与 `dsh_set_permission_preset`，`dsh_message_session.inputSchema.properties.mode.enum` 为 `["queue","steer"]`；`dsh_get_session` 对真实 Host 返回 `permissionPreset: "danger-full-access"`、`permissionCatalog` 与 `pendingDeliveries`。
- **尚未实测**：未对真实会话执行加入上下文、插话或切换权限预设的写操作（改动用假 Host 的自动化测试覆盖）；Grok Bot 桌面端这一轮未重新发起真实对话。

### 1.0.0 实测记录（2026-12-24）

- **自动化**：`npm test` 共 8 项全部通过（Windows x64，Node.js 24.19.0）。
- **本机安装与显示**：在 DSH Desktop `0.3.0-rc.5` 的 `desktop` profile 安装并启用插件；`grokbot_bridge` 工具可用，桥接监听 `127.0.0.1` 临时端口；`sidebar.footer.action` 中 `grokbot-bridge-trigger` 槽位为 active。实际打开 DSH 面板核对了状态、五字段、复制按钮布局、暂停/重置与安全文案；Esc 可关闭弹窗并把键盘焦点还给“Grok Bot”触发按钮。
- **Grok Bot 与 DSH 端到端**：在 Grok Bot 桌面版 `1.15.0` 的“添加自定义连接器”中，以名称 `DeepSeek Harness`、类型“命令”、运行位置“这台电脑”、本机 `node.exe` 路径与 `mcp-server.mjs` 路径创建连接器。测试对话请求后，桥接收到 `grok-bot-desktop` 客户端调用；DSH 在“多电脑互通插件”工作区新建会话“只读连接测试与列出根目录前五项”，`dsh_get_session` 返回 `running: false`、`lastTurn.kind: "completed"`，助手回复根目录前 5 项：`.git`、`locale`、`release`、`src`、`tests`。测试任务为只读，没有修改文件。
- **macOS 安装**：在本机 Mac `ICHIRYUs-Mac-Mini.local`（arm64，DSH `0.3.0-rc.5`）安装并启用成功：8 项测试通过，插件行 active，桥接监听 `127.0.0.1:62013`，Node 命令自动解析到 DSH 自带 runtime 的 `node`。Mac 的 Grok Bot 桌面版 `1.14.0` 正在运行且已登录，但 Mac 的 DSH 请求 Computer Use 访问 Grok Bot 时审批超时，因此连接器尚未配置、未实测 Mac 上的 Grok Bot 联动。
- **尚未验证**：复制按钮的真实剪贴板写入、浅色主题与窄屏/放大字号下的截图级验收、Linux、macOS 的 Grok Bot 1.14.0 连接器与真实团队 Bot 场景，以及真实审批弹窗下的无人值守流程。

## 已知限制

- 需要 DSH 与 Grok Bot 桌面端同时运行；没有公网穿透、离线任务队列、独立中继或后台守护进程。
- MCP 为调用式：Grok Bot 不调用工具时，DSH 不会主动在 Grok Bot 对话里发消息；要查看结果需让 Grok Bot 查询。
- 只支持文字提示；不支持图片/附件、文件直接上传或创建任意新工作区。
- 远程不能直接回答 DSH 审批弹窗或提问；可通过切换权限预设放宽该会话的审批策略，是否这样做由你明确决定。无人值守执行仍受本机 DSH 权限、依赖、网络和模型配额影响。
- 1.0.0 在 Windows x64 + DSH 0.3.0-rc.5 + Grok Bot 桌面版 1.15.0 上完成端到端验证；1.1.0 完成自动化测试与已安装 Host/MCP 接口核对，但尚未经 Grok Bot 桌面对话对真实会话做写入型端到端验证。macOS arm64 的 DSH 插件安装与桥接已验证，但 Grok Bot 桌面版 1.14.0 的连接器配置尚未完成；Linux、其他版本、团队 Bot 场景未真机验收。
