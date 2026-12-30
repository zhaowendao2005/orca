# Orca 总计划 · Gemini Bridge 原生派发、主标签分组与右侧工具切换

2026-12-30 · 设计评审记录。文中的路径、行号和功能状态均以第 0 节所列提交为准。

[打开离线原型](demo.html)　[宽屏](wide.png)　[窄屏](narrow.png)　[组菜单](context.png)　[三版下拉菜单](right-drawer-menu-demos.html)　[图标栏与拖放](right-drawer-icon-strip-demo.html)　[50 个图标](right-drawer-icon-strip-demo.html?count=50)　[分工和文件账](#files)　[查看后续改动](#diff)

**建议先验证原生派发，再打开真实桌面执行。** 用可控的假 ACP 走通「列模型 → 指定模型 → 受管 Worker → 唯一结果 → 唤醒直接父级」。真人看过 Demo 再决定两个 UI 切片是否进入开发，它们都不阻塞协议。优先让扩展仓负责 Gemini、模型来源、目录授权和白名单。fork 只补执行宿主必须掌握的权限、编排、目录与原生控件。

| 本轮交付                                           | 后续候选范围                                                                           | 评审决定                                                                  |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 设计计划、标签分组原型、三张示例图和两个工具栏原型 | 假 ACP 与原生文字链路 59，文件与受管 MCP 9，可选白名单 4，两个 UI 22，共 94 个去重候选 | 先确认组的关闭语义、工具面板密度和 Bridge 的文件边界。未经审阅不改正式 UI |

## 0　基线和现状

- **O** 为 `orca-fork` 仓库。代码定位以 `ca911b923f08cf4e3dad6bfff5c4e9e2bd6cd9fb` 为准。开发分支 `personal/dev-main` 后续已调整侧栏和档案切换，实施前应复核 `AppRail`、`PersonalProfileSwitch` 和启动交接的最新改动。
- **E** 为 `orca-extension` 仓库，参照 `46b8669d4804e91d865adc7602e9caa8e757cb23`。`plugins/gemini-bridge`、`plugins/subagent-allowlist` 的树对象前缀分别为 `ae38ff2f`、`7954c33d`。
- 直接阅读 E 的 `plan/orca-fork/README.md`、`plan/gemini-bridge/PLAN.md` 及插件源码。前者比较的 `34283ef69`、`97e48e83e` 只作历史参照。后者的早期“不做多代理”和协议 2 记录不代表当前后台队列。E 的 Bridge README 第 130 行记载一次 Helium → Neon 的同会话 MCP 验证，属于已有记录。本轮没有连接 Gemini 桌面、验证登录或实测 Gemini 并发上限。
- 下文相对路径按 O 或 E 解析。**“现状”来自本地源码或实测，“提案”均待实现**。示例只用虚构标识，无用户页面内容。

## 1　原生派发

### 1.1　实际可用的部分和断点

| 层               | 本次核实的事实                                                                                                                                                                                                                                                                                                                        | 由此决定的边界                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| E · Bridge 0.2.0 | `plugins/gemini-bridge/orca-plugin.json` 是 trusted-worker，声明 workspace:read、storage:own、settings:own、MCP、`.gemini-chat` 编辑器、面板和状态栏。`mcp/server.mjs` 以 stdio JSON-RPC 连 `tasks.sock`，`mcp/socket.mjs` 检查目录所有者和私有权限                                                                                   | 现有工具可继续独立使用。进程的 cwd 和同用户套接字不能证明原生 Dispatch 身份                                                            |
| E · 工作区       | `worker.mjs:161–171` 从 `workspace.readContext` 取焦点，再对 `workspace.list` 查本机工作树或本机文件夹。`tasks/routes.mjs:9–45,113–130` 仅持一份内存授权，按账号、工作区、根路径、cwd 和 files 校验。`tasks/queue.mjs:272,566` 再读工作区                                                                                             | 受管入口必须用启动时由宿主绑定的作用域，不能因焦点切换改投另一个目录。旧授权不能自动升级                                               |
| E · 模型         | `mcp/server.mjs`、`tasks/queue.mjs:144,462`、`editor/main.ts`、`panel/index.html` 及 `native/src/selectors.rs:146–180` 均有三项静态选项。`native/src/main.rs:520–527` 的 preflight 只给已识别当前模型及 nextModel 信号                                                                                                                | Helium、Neon、Carbon 是支持表，不能据此宣称该账号此刻全部可用，也不能靠轮切探测                                                        |
| O · 上游 ACP     | `src/main/acp/launch/custom-acp-launch-registry.ts:48` 从设置同步整表。`src/main/runtime/agent-session/installation/structured-agent-session-host-assembly.ts:84–110` 动态注册，`model-catalog/structured-agent-model-catalog-wiring.ts` 更新探针，`src/shared/agent-launch/picker/agent-launch-picker-rows.ts:209` 已处理自定义 Chat | 复用此链和原生选模器。不能第二次整表同步挤掉用户配置。`custom-acp-launch-spec.ts` 的指令交付会写 AGENTS.md，插件入口必须改走会话内指令 |
| O · 目录与 CLI   | `src/shared/plugins/contributions/plugin-contribution-points.ts:284` 仍为 `agentHarnesses: reservedList`。`src/cli/agents/agent-launch-request.ts:69`、`agent-models.ts:206,284`、`src/shared/rpc-contract/preflight/preflight-params.ts:62`、`agent-launch/agent-launch-params.ts:21` 及 `installed-agents.ts:183` 有静态校验或过滤  | 设置里能开自定义 Chat，尚不等于插件可安装为 Agent，或 CLI 可按它的 ID 派发                                                             |
| O · Worker       | `orchestration-worker-start-params.ts:39` 的 agent 已是 OptionalString。`worker-configured-agent-preflight.ts` 会把非内置值按配置别名解析，`worker-agent-launchers.ts:56` 和 `worker-start-validation.ts:226` 仍走 TuiAgent，回执也会抹去非内置 ID                                                                                    | 改目标解析、启动模式、偏好和回执。保留已配置别名及内置类型，不把字符串拼成命令                                                         |
| O · 结算         | `chat-worker-turn-stops.ts:39–60` 处理停顿和待输入。`worker-report-settlement.ts` 校验 Dispatch 及重复 observation。`send-point-to-point.ts:222–230` 在消息、结算和回执提交后才 nudge。`settled-worker-follow-through.ts:31` 负责保存恢复信息与续传未读邮件                                                                           | 直接复用原生报告事务及通知。不能用“安静了一会”判成功，也不能把未读跟进逻辑当作父级唤醒                                                 |
| E · 白名单       | `plugins/subagent-allowlist/src/worker.mjs:495,646,734,761` 解析 CLI 输出，监听 launch、prompt、tool。清单三项 `onError` 均为 pass。O 的 `plugin-hook-payloads.ts` 里 launch 带 command、env、terminalId 等，没有可信的最终模型                                                                                                       | 命令解析可作为旧宿主兼容。新增一个结构化、不可改写的发送前检查，白名单是可选消费者                                                     |

**现有 MCP 的九个工具。** `health` 读状态，`dispatch` 新建，`status` 与 `wait` 查单项，`list` 与 `pool_status` 查可见记录和复用池，`followup` 续问，`steer` 排下一轮，`stop` 请求取消。`brief_text` 最多 60,000 字节，`timeout_min` 默认 15、允许 1–120。`wait_seconds` 默认 20、允许 1–25，超时只返回当时状态。可选 `request_id` 接受 8–80 位字母、数字、下划线或连字符，同作用域同参数返回旧记录，异参拒绝。队列只保留有限记录，不能用它代替宿主永久去重。现有示例，**本轮没有执行**。

```json
{
  "method": "tools/call",
  "jsonrpc": "2.0",
  "id": 1,
  "params": {
    "name": "dispatch",
    "arguments": {
      "request_id": "demo-001",
      "brief_text": "只返回 BRIDGE_OK",
      "model": "Neon",
      "file_mode": false
    }
  }
}
```

### 1.2　最小契约（提案）

**注册。** P0 只开放相对插件包的受信 ACP 入口。宿主检查引擎下限、实际授权、已批准的包版本、真实路径在包内、文件类型及平台。禁止目录逃逸、任意 shell 字符串和隐式 full access。注册索引保留所有者、实例代次与启动签名，按内置、自定义配置、已批准插件三种来源合并。复用 `isValidCustomAcpAgentId`，拒绝覆盖内置 ID、dsb、用户自定义项、别名和其他插件同名项。重复启用幂等，禁用先撤销新派发和凭据，在途按原实例结算或转待核对。安装批准必须明确提示能启动本地代码、接收任务文本、访问桌面，文件另授权。

```json
{
  "contributes": {
    "agentHarnesses": [
      {
        "id": "gemini-bridge",
        "name": "Gemini Bridge",
        "protocol": "acp",
        "entry": "acp/server.mjs",
        "platforms": ["darwin"],
        "surface": "chat",
        "completionMode": "turn-result"
      }
    ]
  }
}
```

**目录。** P0 复用 `preflight.installedAgents`、`preflight.agentModels`、`agentSession.modelCatalog`，向结果增添来源、主机、能力、可用性和目录版本，保留原字段。P1 给持 `agent:read` 的插件添加 `orca.host.call('agent.catalog.list', {workspaceId, agentId?, includeModels?})`，返回 `{revision,agents}`。当前 `agents.list` 读在用的 Agent，并非模型目录。优先按需刷新，可延后只发 ID 与 revision 的失效事件。离线单项携原因，不阻塞全量。CLI 的 `--agent`、`--model` 参数保持原样。

```json
{
  "revision": "r7",
  "agents": [
    {
      "id": "gemini-bridge",
      "source": "plugin",
      "pluginKey": "local.gemini-bridge",
      "executionHostId": "local",
      "availability": "ready",
      "capabilities": {
        "chat": true,
        "worker": true,
        "terminal": false,
        "effort": false,
        "canDispatch": false
      },
      "models": [{ "id": "Neon", "providerId": "google", "label": "Neon", "isDefault": true }]
    }
  ]
}
```

- ACP 适配器以 stdio 接 `initialize → session/new → session/set_config_option → session/prompt`，报告 `session/update`，接受 `session/cancel`。探测只建可销毁的逻辑会话，返回 `configOptions` 中 category=model 的 select，`currentValue` 指已核实默认值。`acp-listing-session-models.ts:83–104` 在缺少删除或安全丢弃能力时会拒绝探测。实现可删除的逻辑会话并声明相应能力，删除探测会话不能删任何 Gemini 历史。探测阶段零提示、零生成槽、零挂载、零仓库写入、零前台激活。不能安全探测则标为 unavailable。
- 由 Bridge 维护唯一模型源。原生助手只读枚举账户当前可见项与可验证 ID，和能安全选择、回读的映射取交集。无法无副作用读全表时仅暴露可验证项及“列表不完整”，不猜别名、不自动切换。MCP schema、面板、编辑器、队列和 ACP 共用快照。按执行主机、插件实例、工作区、账号隔离缓存，账号变更、禁用、升级即失效。过期可看不可据此放行。
- 首次显式 raw ID 优先，然后取工作区、全局已有偏好，再取适配器的可验证默认。未提供的偏好层直接跳过。追问没有指定模型时优先上轮核实值，并重验。旧 MCP 省略时仍可跟随桌面，受管请求必须先解析实际默认再过策略。显式禁用、过期或不支持 effort 都拒绝。切换失败不偷偷降级。发送前和回显时分别回读，记录 `requestedModel`、`resolvedModel`、`observedModel`，未知为 null。回显不符转待核对，禁止自动重发。
- 模型唯一键为 `(agentId, rawId)`。白名单保存 `gemini-bridge::Neon`，显示 `gemini-bridge---google---Neon`。展示路径不能反推成 `google/Neon`。支持旧导入和离线引用，保留项目、全局和角色策略。宿主与 Bridge 不导入白名单代码。

**派发与身份。** 现有 `agent.launch`、`orchestration.workerStart` 兼容扩展。CLI 只查 ID 语法，执行主机解析已注册目标，使用带来源的辨别联合并单独保留 TuiAgent。仅支持 Chat 时全局偏好可自动选择 structured 并写明缘由。显式请求终端、远端 macOS、SSH/WSL、非 macOS 运行 Bridge 均拒绝。手机可作为已授权本机运行时的客户端，不能传手机文件路径给桌面。Folder 以宿主的 workspaceId 和经核验的根目录工作，不要求 Git。

```ts
// 宿主私有，工作区和父链来自已认证的启动会话。
type BoundTurn = {
  hostId: string
  workspaceId: string
  workspaceKind: 'worktree' | 'folder'
  pluginKey: string
  instance: string
  accountScope: string
  grantRevision: number
  runId: string
  taskId: string
  dispatchId: string
  parentDispatchId: string | null
  sessionId: string
  turnId: string
  attempt: number
  requestId: string
  access: 'text' | 'workspace-rw'
  modelId: string
  catalogRevision: string
}
type DispatchCheck = {
  kind: 'launch' | 'worker' | 'retry' | 'followup' | 'steer' | 'model-change'
  origin: 'user' | 'agent' | 'automation'
  actor: { agentId?: string; parentDispatchId?: string }
  scope: { hostId: string; workspaceId: string; projectId?: string }
  target: { agentId: string; modelId: string | null; providerId?: string; effort?: string }
}
```

1. 主代理或有权限的子代理经原生命令派发，宿主查调用身份、Run、直接父级、深度、目标主机和工作区。`src/shared/orchestration/workers/nested-worker-depth.ts` 默认根为 0、上限为 4，以当前宿主设置为准。新树先按项目预检，建成再按实际目录复核。不能从提示词、cwd、模型自报的父 ID 获权。子级不得扩大上级授权。
2. 经启动时继承的私有管道交付短期、单次兑换、绑定实例和轮次的凭据，插件适配器仅能兑换自己的作用域，探测凭据只能列目录。宿主保留可信映射，Bridge 私有保存 `task_id ↔ cid/generation/echo`。撤销、重试、换账号、换根或换版使旧凭据失效。凭据和绝对路径不写进命令行、正文、回执、白名单事件或日志。trusted-worker 是需信任的进程，授权约束宿主入口，不能把它宣传成 OS 沙箱。
3. 新增 `agent.dispatch.before`，沿用 `orca.hooks.on`、`next(event)`、`{deny: reason}` 和 `denied_by_plugin`，载荷只含 DispatchCheck，不可改写。解析最终模型后、进程或副作用发生前检查。覆盖 Chat、CLI、终端、复用、重试、改模、嵌套与受管 MCP，排队出队需再次核验授权和策略版本。已启用严格策略时按 `onError: deny` 处理超时、崩溃和目录未知。未安装策略插件则沿用宿主权限。策略不靠分析启动命令，不读取任务正文。
4. 无 Shell 但支持 MCP 的调用方按已认证会话获得通用 `worker_start/show/read/stop/send` 和等待通知，映射到同一宿主方法。受管模式下旧 MCP 写入转宿主，适配器直接进入内部队列，避免递归。旧 socket 拒绝无授权写入，读也检查所有权。兼容模式只在显式独立启用时保留，不能宣称受宿主策略保护。Gemini 能当 Worker 不代表桌面能转派，只有验证工具通道后才声明 `canDispatch`。没有此能力时由有工具的父级继续调度，严禁从 Gemini 输出解析并执行 shell。

**具体运行例。** 由根会话派发 Pi，Pi 再以自己的身份请求 Bridge。在宿主内将验明的父 Dispatch 绑定至新尝试，给适配器的只是一张本轮可兑换的授权。适配器先向原插件进程兑换，插件使用唯一的 native helper 和现有队列，不能每次启动 ACP 时另开一套写入者。标准 ACP 只传会话操作，不把自定义验权字段当作上游已有协议。会话的模型及取消消息示意如下，取消针对测试中的活动轮次。

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "session/set_config_option",
  "params": { "sessionId": "s1", "configId": "model", "value": "Neon" }
}
```

```json
{ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": "s1" } }
```

### 1.3　调度、文件和回报

| 事件               | 处理与验收                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 接受、排队、提交   | `worker-start` 的 ready 仅表示启动就绪，`dispatch` 返回 queued 仅表示入队。队列记录排队、开始提交、确认回显、实际观察生成、结束五个节点。`tasks/concurrency.mjs` 的自动窗口从 3 起，最高 8，手动最大 16，受助手能力和降载约束，不支持并行则 1。每账号待处理上限 40。AX 仍单执行器，提交未确认前不切换，只有同账号、同根身份、同工作区、不同会话的独立文本才可并行。9–16 属实验档，不能用 in_flight 当实测生成数 |
| 追问、插话、等用户 | 已完成最新轮才可 `followup`，核验 cid、账号、根、来源、版本与继承权限。运行中 `steer` 仅排一条下一轮，不抢占。旧轮被替代则拒绝。受管的下一轮交由宿主未读邮件或新 Dispatch 接续，不能同时由宿主和 Bridge 各排一次。待用户回答走原生 question/reply，审批交用户在实际可执行的界面处理，二者都保持未完成                                                                                                           |
| 取消和断线         | 排队中取消，桌面发送数应为 0。运行中先封锁旧结果，再发 ACP cancel，按已验证的 cid、generation、echo 请求一次停止，观察真实停止。`tasks/queue.mjs:7,561,662–679` 有 8 秒待核对路径。提交中、审批中或无法证明当前轮时禁止盲点停止，报告 stopping/review。超时、断线和关闭标签不能作为停止证据，禁止自动重发或声称没有副作用                                                                                       |
| 独立文件授权       | 默认 text，不附带工作区。开启受管 Agent 与允许文件读写是两个决定，继续沿用目录清单、账号、工作区及真实路径、dev、ino 复核，挂载前和读回前都检查。文件与自定义目录任务独占，不能复用无关聊天。撤权取消未发送项，阻止后续读写和复用，在途按真实停止或核对处理，不承诺撤回已交给桌面的内容                                                                                                                         |
| 文件交接           | E 的 `tasks/results.mjs` 在 `.gemini-task/<uuid>/brief.md` 独占创建任务书，`result.md` 必须为稳定普通文件、单硬链接、无符号链接、≤512 KiB，目录身份一致，首行状态 ok/partial/blocked，正文非空、尾行 DONE。只有 ok 且当前轮结束才能成功。仓库可见副作用必须在授权前告知，不自动提交、清理或修改忽略规则                                                                                                         |
| 对账               | E 的 `tasks/queue.mjs` 持久化 background.v1 元数据，正文、预览和回答在内存，重载会取消 queued、把 submitting 转 review；记录至 80 条时会回收。宿主另存 attempt、turn、请求摘要和已接收报告 ID。启动恢复时先从原生会话日志与受信任务映射读回，无可靠结果则待核对。新尝试另发 ID，旧结果只能记入原尝试                                                                                                            |

**只结算一次。** 现有原生 Agent 默认仍自行发 `worker_done`。只有声明 `turn-result` 的适配器才去掉要求使用 CLI 汇报的前言。其正常流为 `queued → submitting → running → 已核实结果 → 原生结算`。绑定有效、未被取消、ACP 最终成功、最后用户轮与结果吻合、非空且无待输入或未处理子任务，才由宿主代报。Bridge 当前会校验 cid/generation/echo、二次稳定读取；此证据应和 ACP 终止原因一同验证。partial、blocked 先作为非成功结果交父级决定，明确的执行失败走 failed，review 报需核对而不谎报成功，业务上“发现缺陷但任务完成”仍可 succeeded。

- 以 `(dispatchId,attempt,sessionId,turnId)` 派生稳定请求标识和报告 observation，重复输入回放同一回执，异参冲突拒绝。宿主串行裁决取消与终态，先提交的状态有效。`send-point-to-point` 复用既有 worker 报告的身份、重放和事务，邮件、Task/Dispatch 状态、回执一次提交，**提交后**通知直接父级。重启重投未读通知时按消息 ID 合并，不插第二封邮件。
- 验收用 `主代理 → Pi 子代理 → 假 ACP 孙代理`，孙结果只唤醒 Pi，Pi 完成后才唤醒根。分别记录发送数、结果数、有效 worker_done、父级读到的邮件、开始处理的父轮次，正常各为 1，重复终态、重连和迟到回执不增加计数。事务失败没有提前唤醒。断线期间只能保证一次逻辑结算，无法证明桌面是否已提交时必须停在待核对。

**目标命令示例。** 仅在未来具备能力的 fork 和已明确批准的隔离测试工作区执行。第一条不指定模型的启动应回报解析后的默认，第二条必须精确使用 Neon。保留回执中的 dispatchId，后续只对所属任务操作。

```sh
orca agent installed --worktree current --json
orca agent models --worktree current --agent gemini-bridge --json
orca orchestration worker-start --environment local --worktree current --agent gemini-bridge --spec '只返回 DEFAULT_OK' --json
orca orchestration worker-start --environment local --worktree current --agent gemini-bridge --model Neon --spec '只返回 BRIDGE_OK' --json
# 将 d1 替换为上次成功返回的 dispatchId。已完成的会话续问会产生新派发
dispatchId='d1'
orca orchestration worker-read --dispatch "$dispatchId" --source auto
orca orchestration send --to "dispatch:$dispatchId" --subject '续问' --body '只返回 NEXT_OK'
# 单独的取消场景，将 d2 替换为正在运行的测试派发 ID
runningId='d2'
orca orchestration worker-stop --dispatch "$runningId"
```

```json
{
  "runId": "r1",
  "taskId": "t1",
  "dispatchId": "d1",
  "state": "ready",
  "mode": "structured",
  "requestedModel": null,
  "resolvedModel": "Neon",
  "observedModel": null,
  "origin": "adapter-default"
}
```

| 错误或状态示例                                                                                            | 调用方下一步                                                                       |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `agent_unconfigured`、`capability_unsupported`、`nested_worker_depth_exceeded`                            | 检查执行主机、安装状态、终端/effort 支持和层级，不换到其他代理                     |
| `{"code":"denied_by_plugin","data":{"pluginKey":"local.subagent-allowlist","reason":"项目未允许此模型"}}` | 展示拒绝来源，实际发送数为 0。现有错误码，data 为示意                              |
| `model_unavailable`、`model_unverified`、`grant_revoked`、`workspace_mismatch`（拟增）                    | 刷新目录或重新授权，再由用户决定是否发起新尝试。不能静默用桌面默认                 |
| `queue_full`、`request_conflict`、`outcome_unknown`（拟增）                                               | 分别等待余量、核对原参数、按旧 ID 只读对账。结果不明时换 ID 重投会造成重复提交     |
| 已取消后回显、旧实例回包、账号改变                                                                        | 回包只记录原尝试，当前 Dispatch 不完成。账号或授权错误不向别的工作区暴露任务存在性 |

### 1.4　逐关验收和退出

1. **A0/A1** 选模拟器。用临时配置与合成工作区演练自定义 ACP，再用同一端点验证安装授权路径。假目录给两个模型，能模拟无默认、目录改变、延迟、审批、失败、乱序、断线、取消与重复回包。发现期间不写 AGENTS.md、不建真实任务。重复 ID、禁用重载、卸载、探测清理都可重放。
2. **A2/A3** 选择器、单项与全量 CLI 看同一目录。默认、显式、不可用和无 effort 四种结果可追踪。模拟 Worker 从根与子级分别启动，读回、续问、停止、重试、休眠父级唤醒和重启对账达到上面的计数。A4 通过前只给模拟配置使用。
3. **A4/C** 无白名单时正常，有策略时直发、复用、出队前撤权、换模型、嵌套及跨工作区各试一个被禁请求，桌面发送数必须为 0。验证策略超时拒绝、卸载无残留、目录列表离线不丢引用。C 缺席不能使 Bridge 失效。
4. **B1** 先接模拟桌面，再经单独授权在本机真实 Bridge 发最小纯文字轮次。按账号实际可用项指定模型并回读，验证切焦点、重复报告、重载、下一轮与取消。一个任务起步，再用两个独立会话记录实际生成重叠。更高并发只在专用环境另行授权评估，不在共享机器做压力测试。
5. **B2/A5** 在可丢弃目录单独验证文件授权拒绝、目录被替换、链接、撤权、文件独占、坏回执。仅 MCP 调用方和两种原生调用方各完成一次受管任务，受管旧 socket 无旁路。远程、Folder、手机入口分别验证授权或明确拒绝。宿主升级不兼容时保留独立 MCP 清单，不能让一个新保留字段拖垮整包。

**停止和回滚。** 发现跨工作区读写、策略漏检、未授权目录、重复桌面发送、双重结算、父级误唤醒或隐式改仓库，立即关闭新派发，留存原 ID 对账。禁用插件先拒绝新实例，再排空或隔离在途，最后撤注册。上游若已有等价注册、目录、策略或完成契约，按能力逐项删除 fork 接点，保留在途兼容，不长期维护平行调度器。

## 2　主标签与右侧工具原型

### 2.1　先试 Demo

另外两个原型分别用于[比较三版菜单](right-drawer-menu-demos.html)和[拖放、固定与排序](right-drawer-icon-strip-demo.html)。图标栏将顺序和选中项写入本地 `localStorage`，点击“Mock 50 个图标”即可检查长列表。

在本机打开 [demo.html](demo.html)，无需服务、网络、登录或依赖。初始 6 个标签和 2 个组。所有内容都是样例，刷新或点“重置示例”恢复，原型不持久化、不运行终端、不连插件。图一给主栏和左右宽度关系，图三给右栏密度，图二只参考顶部组名与色线。图中私人页面内容没有进入文件。使用 36 px 栏、26 px 胶囊、6 px 间距、右栏约 32.4% 和 722 px 上限。模拟页采用本地可用字体与内联线性图标，正式宿主使用 Geist、main.css、shadcn 和 Lucide 体系。

| 试用动作                                          | 期望结果                                                                                                                                                                                                   |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 右键“主聊天” → 新建标签组 → 输入组名、选色 → 创建 | 组名旁有折叠箭头，组上方细色线与成员范围一致。空名或重名阻止保存。组内可再开新标签                                                                                                                         |
| 点组名，再点一次。右键组名 → 重命名和改色         | 折叠只隐藏标签头、显示数量及活动标记，内容保留。可修改名称和颜色                                                                                                                                           |
| 右键 PLAN.md → 移至组 → 交付，再选“移出分组”      | 一次只属于一个组，移入后展开并选中，最后一项移出时去掉空组                                                                                                                                                 |
| 解除分组，或关闭组内标签                          | **解组只撤销组织关系，所有标签保留。关闭先给数量和确认，取消不变，确认才关闭成员。** 单标签 × 只关该项                                                                                                     |
| Tab 聚焦后 Shift + F10 或右键，窄屏点省略号       | 键盘菜单可走方向键、Enter、Esc。省略号可定位折叠项和管理组，横向滚动不抢占操作区                                                                                                                           |
| 右栏首位图标或“切换右侧工具”                      | 自绘 2×2 图形的三个小格代表同级工具，第四格下箭头提示向下展开。宽 504 px 三列平铺，窄屏留 8 px 安全边距，两列或单列。选中项勾选。方向键、Home/End、Enter、Esc 回焦、点外部、再次点击和关闭按钮均有退出路径 |
| 选 Gemini 设置，再收起或展开右栏                  | 切换内容并保持当前工具。窄屏采用覆盖层，先 Esc 关菜单，再 Esc 关栏。模拟面板只演示入口和展示态，不实现各插件内部设置                                                                                       |

![1600 × 650，工具选择器与主标签](wide.png)

[390 × 700 工具选择器](narrow.png) · [390 × 700 组菜单](context.png)

### 2.2　正式主标签方案

- **复用界限。** O 的贡献点支持 panels、commands、customEditors、newFiles 和 statusBarItems 等，未提供主标签条插槽、按统一 tab ID 的原生菜单注入或固定首位操作。`sidebarCards` 也仍保留。让插件继续贡献工具和内容。主标签、标题栏布局和菜单由 renderer 一个薄接点负责。不给插件开放任意 DOM 或整个 store。
- **分屏保持原义。** `src/shared/workspace-layout/tab-groups/tab-types.ts` 的 TabGroup 已是分屏叶，含 activeTabId、tabOrder、recentTabIds。`moveUnifiedTabToGroup` 和 `dropUnifiedTab` 用于分屏与拖放，`setUnifiedTabColor` 是单项颜色。彩色集合另建 `TabBundle {id,title,colorToken,collapsed,memberTabIds}`，主键为当前 profile、执行主机、带所有者的 workspaceKey、窗口布局和分屏 groupId。成员仅存稳定的统一 tab.id，不用标题、位置或路径新造身份。保留单项颜色、pin、MRU、分屏布局与现有拖放语义。
- **菜单与更新。** `TabBarItemRow.tsx` 让原生聊天也走 SortableTab。把同一组 ContextMenu 子项接入 `SortableTabContextMenu`、`EditorFileTabContextMenu`、`BrowserTabContextMenu`，保留原拆分、重命名、固定和关闭项。只有可管理的真实标签允许加入，固定 Home、只读镜像、未落定的预览先排除。建组、改名、改色、移入、移出、解组是 store 命令，使用 `appStoreActions` 与 `useAppStoreEntry/Fields`。正式名称走 i18n。组头用折叠箭头、计数和可访问名称，不靠颜色单独传意。
- **排序与窗口化。** 只用 `tabOrder` 作权威顺序。移组用 `reorderUnifiedTabs` 及 `tab-order-layout-owner.ts` 送主进程，收到正确布局后再确认成员。拖到其他分屏按原行为先移出集合。`resolveRenderedTabStrip` 与 `WindowedTabStrip` 同步产生可见槽、宽度、滚动锚点、可排序 ID 和落点，组头不冒充内容 ID。折叠不卸载面板。外部导航到隐藏成员时展开。顶层测量容器独立，避免布局和 setState 互相触发。
- **安全关闭。** 组关闭通过 `useBulkTabCloseConfirmation` 扩展 scope 和 `closeTabsAfterConfirmation`，对确认前后的成员取交集，仅关闭仍属于该组、可关闭且未固定项。继续走宿主现有未保存编辑、终端、Chat 和远端退休确认流程，不能直接删 store 记录；被拒绝项保留，未关完的组保留。解组从不调用 `closeUnifiedTabs`。
- **持久化提案。** 初版只保存设备本地视图偏好，按上述复合键做版本化独立存储，主布局确认后写，刷新只恢复匹配项，去重、删除空组，未知版本忽略并保留旧记录。仅在权威布局完整后清理失效 ID，短暂断连、惰性加载或切换工作区不能判定删除。外部窗口按各自布局隔离，写失败保留内存并提示。若要求跨设备同步，另评估主进程布局所有权、`workspace-session-unified-tabs.ts` 的清理、补丁和移动端兼容，未计入首版。插件停用或回滚后所有原 tab 仍可见。

### 2.3　正式右栏方案

- 图一、三对应机器人工作区样例。主页、连接器、聊天、成员、文件、Gemini 设置、快速启动、子代理白名单、Token 监控为同级。正式选择器复用 `useRightSidebarBotActivityItems → useRightSidebarActivityItems → getVisibleRightSidebarActivityItems`，按 `arrangeActivityItems` 和 `activityOrderForPage` 区分普通/机器人顺序，沿用隐藏策略和 hiddenActiveItem 恢复规则。不能硬编码九项。普通 Git 可有资源管理器、智能体、源代码控制和检查，文件夹有附加工作树及 PR 检查，远端可有端口，群组和权限受限场景继续过滤。
- **只读已生成的条目，唯一写入口为 `selectActivityTab(item.id, fromKeyboard)`**。`use-right-sidebar-tab-routing.ts` 已处理 explorer、连接器二次点击、vault 键盘聚焦、文件夹记忆和卸载。保留 `effectiveTab`、`setRightSidebarTab`、`showRightSidebarFiles` 和 RetainedPluginPanels；不增加第二份选中状态，不修改左 Sidebar 数据、个人资料切换、工作区所有者和现有 watcher。右栏收起使用 `toggleRightSidebar`，只在用户打开入口时按需加载。
- 固定首位放在 SortableContext 外，使用现有 Popover/Tooltip 和方向键网格，向下对齐并避开窗口控件，宽度从外层独立量取，给 `getTopActivityBarLayout` 扣除按钮空间。新选择器已覆盖溢出项时避免重复 More 入口，保留原排序和隐藏设置。Windows 自绘标题栏在 card 区呈现，Mac 避开拖拽区，侧置栏保持原布局。极窄先保首位、当前项和收起，超高滚动。键盘退出还焦，切到 Agents 时遵循现有搜索聚焦。手机沿用已有移动导航，不把桌面右键当唯一操作方式。
- **合并前退出条件。** 审阅未通过、上游已提供等效控件、数据切换分支正在改同一状态入口、需要改左栏所有权、只读模式越权、窗口化错位、误关或未保存丢失均暂停对应切片。先与新基线比较，若上游贡献点足够就把展示逻辑退回插件并删除 fork 接点。若上游已有同义分组，先做可逆映射和旧数据回读再退出。U1/U2 可单独关掉，不影响 Bridge。

<a id="files"></a>

## 3　角色、文件和成本

### 3.1　分阶段文件账

下表按第一次预期修改归属，跨阶段复用不重计。新增与修改列只计非测试文件，测试列是计划扩展的现存测试文件。模拟器属于工具文件。P0 原生文本试点为 A0–A4+B1，A5+B2 为文件与受管 MCP 路径，C 为可选消费者，U1/U2 独立待审。初报粗估 43–62，核查后把分散的启动校验、受管通道、原生选模、窗口化、关闭保护和本地化都纳入，形成下列完整候选范围。它是排期估算，不要求每个文件都改。

| 阶段     | 仓库 | 负责人                | 依赖                        | 新增 | 修改 | 测试 | 合计 |
| -------- | ---- | --------------------- | --------------------------- | ---: | ---: | ---: | ---: |
| A0       | O    | 协议与模拟器          | 可先行                      |    1 |    1 |    0 |    2 |
| A1       | O    | 宿主插件与 ACP        | A0                          |    2 |    9 |    1 |   12 |
| A2       | O    | 目录、CLI 与选模      | A1                          |    1 |    9 |    0 |   10 |
| A3       | O    | 编排与结算            | A2                          |    1 |    9 |    2 |   12 |
| A4       | O    | 宿主安全与插件 SDK    | A2，可和 A3 并行            |    2 |    7 |    0 |    9 |
| B1       | E    | Bridge 适配与选模     | A1 契约可模拟，A3+A4 后联调 |    2 |   11 |    1 |   14 |
| B2       | E    | Bridge 文件与受管 MCP | B1 + A4，受管转派需 A5      |    0 |    4 |    1 |    5 |
| C        | E    | 可选白名单            | A4，可与 B1 并行            |    0 |    4 |    0 |    4 |
| A5       | O    | 无 Shell 调用方与集成 | A3 + A4，可与 B1 并行       |    1 |    2 |    1 |    4 |
| U1       | O    | 主标签、状态与本地化  | 审阅 Demo 后                |    4 |   13 |    0 |   17 |
| U2       | O    | 右侧工具选择器        | 审阅 Demo 后，与 U1 可并行  |    1 |    4 |    0 |    5 |
| **小计** | O    |                       |                             |   13 |   54 |    4 |   71 |
| **小计** | E    |                       |                             |    2 |   19 |    2 |   23 |
| **小计** | 合并 |                       |                             |   15 |   73 |    6 |   94 |

**按仓库根目录拼接下列前缀和文件名。** 未标注为拟改已有文件。每个拟改和测试路径均已在本机核对存在，新增项为拟定名。保留已可用组件不计改动，旧文件后续阶段再触及只在首个阶段计算。若实际采用新增 API minor、生成目录、独立权限项或移动端原生入口，另列 version floor、生成物和客户端适配差额，不在评审阶段预写。`agent.catalog.changed` 是按需读取之后的可选增量能力。

#### A0 · O · 协议与模拟器

- `tests/tools/native-chat-lab/agent/` 下的 新增 `plugin-acp-server.ts`、`lab-agent-entry.ts`

#### A1 · O · 宿主插件与 ACP

- `src/shared/plugins/contributions/` 下的 新增 `plugin-agent-harness.ts`、`plugin-contribution-points.ts`、`plugin-contribution-summary.ts`
- `src/shared/plugins/manifest/` 下的 `plugin-schema-field-docs.ts`
- `src/main/plugins/contributions/` 下的 新增 `plugin-agent-harness-sync.ts`
- `src/main/plugins/runtime/` 下的 `plugin-runtime-binding.ts`
- `src/main/acp/launch/` 下的 `custom-acp-launch-registry.ts`、`custom-acp-launch-spec.ts`、测试 `custom-acp-launch-registry.test.ts`
- `src/main/runtime/agent-session/installation/` 下的 `structured-agent-session-host-assembly.ts`、`structured-agent-runtime-metadata.ts`
- `src/main/runtime/agent-session/model-catalog/` 下的 `structured-agent-model-catalog-wiring.ts`

#### A2 · O · 目录、CLI 与选模

- `src/shared/agent-launch/` 下的 新增 `catalog/agent-target.ts`、`choices/agent-launch-model-preferences.ts`
- `src/cli/agents/` 下的 `agent-launch-request.ts`、`agent-models.ts`
- `src/shared/rpc-contract/` 下的 `preflight/preflight-params.ts`、`agent-launch/agent-launch-params.ts`
- `src/main/runtime/rpc/methods/preflight/` 下的 `installed-agents.ts`、`workspace-agent-models.ts`
- `src/main/runtime/rpc/methods/agent-launch/` 下的 `agent-launch-intent-resolution.ts`
- `src/main/agent-launch/` 下的 `agent-launch-mode.ts`

#### A3 · O · 编排与结算

- `src/main/runtime/orchestration/workers/launch/` 下的 `worker-agent-launchers.ts`、`worker-dispatch-preamble.ts`
- `src/main/runtime/rpc/methods/orchestration/worker/start/launch/` 下的 `worker-configured-agent-preflight.ts`、`worker-start-validation.ts`、`worker-launch-preferences.ts`
- `src/main/runtime/rpc/methods/orchestration/` 下的 `structured-workers/orchestration-structured-worker-session.ts`、`worker/worker-stop.ts`、`messaging/send-point-to-point.ts`
- `src/main/runtime/orchestration/workers/turn-stops/` 下的 新增 `turn-result-report.ts`、`chat-worker-turn-stops.ts`、测试 `chat-worker-exit-reporting.test.ts`
- `src/main/runtime/rpc/methods/orchestration/messaging/` 下的 测试 `reminted-worker-report.test.ts`

#### A4 · O · 宿主安全与插件 SDK

- `src/shared/plugins/` 下的 `contributions/plugin-hook-contribution.ts`、`events/plugin-hook-payloads.ts`、`workers/plugin-host-api-panel-methods.ts`
- `src/main/plugins/` 下的 `hooks/plugin-hook-dispatch.ts`、新增 `hooks/agent-dispatch-check.ts`、`workers/host-api/plugin-host-panel-method-bindings.ts`
- `src/main/acp/session/` 下的 `acp-structured-session-adapter.ts`
- `src/main/runtime/` 下的 新增 `agent-session/launch/managed-agent-grant.ts`
- `src/main/runtime/rpc/methods/structured-sessions/creation/` 下的 `structured-agent-session-create-handler.ts`

#### B1 · E · Bridge 适配与选模

- `plugins/gemini-bridge/` 下的 新增 `acp/server.mjs`、新增 `tasks/models.mjs`、`orca-plugin.json`、`worker.mjs`、`tasks/routes.mjs`、`tasks/queue.mjs`、`panel/index.html`、`panel/tasks.js`、`editor/main.ts`、`native/src/main.rs`、`native/src/ax.rs`、`native/src/selectors.rs`、`native-client.mjs`、测试 `tasks/queue.test.mjs`

#### B2 · E · Bridge 文件与受管 MCP

- `plugins/gemini-bridge/` 下的 `mcp/server.mjs`、`mcp/socket.mjs`、`tasks/results.mjs`、`directory-routes.mjs`、测试 `folders.test.mjs`

#### C · E · 可选白名单

- `plugins/subagent-allowlist/` 下的 `orca-plugin.json`、`src/worker.mjs`、`src/catalog-parser.mjs`、`src/policy.mjs`

#### A5 · O · 无 Shell 调用方与集成

- `src/main/mcp-servers/` 下的 新增 `session-worker-tools.ts`、`session-mcp-launch.ts`、`terminal/terminal-mcp-launch.ts`、测试 `session-mcp-launch.test.ts`

#### U1 · O · 主标签、状态与本地化

- `src/renderer/src/components/tab-bar/` 下的 新增 `strip/TabBundleHeader.tsx`、新增 `model/TabBundleMenuItems.tsx`、`TabBar.tsx`、`strip/rendered-tab-strip.ts`、`strip/WindowedTabStrip.tsx`、`strip/tab-strip-window.ts`、`terminal-tabs/SortableTabContextMenu.tsx`、`editor-tabs/EditorFileTabContextMenu.tsx`、`browser-tabs/BrowserTabContextMenu.tsx`
- `src/renderer/src/store/slices/tabs/` 下的 新增 `tab-bundles.ts`、`create-tabs-slice.ts`、`tabs-slice-contract.ts`
- `src/renderer/src/lib/workspace/tabs/` 下的 新增 `tab-bundle-storage.ts`
- `src/renderer/src/components/terminal/tab-lifecycle/` 下的 `use-bulk-tab-close-confirmation.ts`
- `src/shared/workspace-layout/tab-groups/` 下的 `bulk-tab-close-confirmation.ts`
- `src/renderer/src/i18n/locales/` 下的 `en.json`、`zh.json`

#### U2 · O · 右侧工具选择器

- `src/renderer/src/components/right-sidebar/activity-bar/` 下的 新增 `ActivityPicker.tsx`、`right-sidebar-top-activity-bar.tsx`、`activity-bar-overflow.ts`
- `src/renderer/src/components/right-sidebar/` 下的 `RightSidebar.tsx`
- `src/renderer/src/app-shell/chrome/` 下的 `RightSidebarToggle.tsx`

**测试边界。** A1 检查注册抢占与禁用后残留授权，A3 关注迟到回包完成错误 Dispatch、取消与成功竞态，A5 检查跨会话凭据泄漏，B1/B2 检查重复发送及目录身份置换。只在现有归属用例能覆盖真实风险时增加对应 case。UI 用隔离的合成场景与截图核验，禁用正式用户数据、可见窗口和 UI 单测。实施时先查 `pnpm test:targets <源文件>`，按改动跑定向测试且最多两个 worker。生成物和宿主 API 的最低版本在发布前按实际签入版本登记，缺少能力的旧宿主不加载新清单。本阶段不做全量检查或推送前检查。

**合并纪律。** A2 和 A3 共同使用经校验的 agent target 类型，A3 和 A4 共用唯一发送前判断，禁止在不同代理里复制策略。A1–A4 未接真实 Bridge 前可拆 4 次独立审查。B1、B2 和 C 分别在插件仓提交，不碰 Catalog 和 release。U1、U2 共享的本地化路径归 U1 首次改动，U2 如果先落地只转移归属。U2 仅接取现有条目和回调，不接管数据源。每个阶段按上文验收通过后才接下一段。

### 3.2　多工作树、依赖与额外磁盘

**这次零安装。** 工作树共享 Git 对象库，拥有独立索引和工作目录。`orca.yaml` setup 先执行 `config/scripts/development/setup/run-internal-dev-setup.mjs`（仅有有效的 ORCA_INTERNAL_DEV_SETUP 才运行内部脚本）再 `pnpm install`。已有树与新树的 setup 策略不同，不能从“有 Git 工作树”推断“已装包”。`package.json:445` 固定 pnpm 12.18.0，`pnpm-workspace.yaml` 限本机 OS/CPU 和允许的构建脚本，`config/pnpmfile.cjs:21–25,47` 默认在非 CI 开启全局虚拟存储，可用进程级 `ORCA_PNPM_GLOBAL_VIRTUAL_STORE=0` 关闭。CI 默认关，存在专用强制开关。本轮未执行 setup、pnpm install、rebuild、store prune、reclaim 或配置写入。

- **估算磁盘空间。** 共享虚拟存储时，根部 `node_modules` 的大小主要反映链接和元数据。估算每棵树的增量时还应考虑工作区包、编译缓存、独立输出、新内容块和原生模块的 ABI。不同卷、文件系统与链接方式的测量值不可直接相减。
- **写时复制。** `src/main/git/worktrees/creation/worktree-cow-template-seed.ts` 和 `native/worktree-cow-clone/main.c` 从干净模板尝试 CoW，条件不满足时走正常 checkout。模板克隆不能保证已安装依赖可跨卷复用，也不能保证符号链接的目标已隔离。
- **将来的最小工作流。** 正式开发时，在新隔离树由固定 pnpm 根据冻结锁文件生成本树链接，先尝试离线命中。缺包先列明差额，不改已有树配置。只复用内容寻址包与已有不可变产物。不把任何一树的 node_modules 做另一树的软链、硬链目录或可变副本，不能把含相对链接的 links 树直接 cp。共享虚拟存储有写风险的原生、补丁、依赖变更实验，按进程关闭全局虚拟存储，选用树私有虚拟目录和 clone-or-copy 的包导入方式，确认物理目标和写入隔离后才构建。异卷或无 reflink 时预算按真实复制，Windows 留意 junction 和文件锁。
- **原生隔离。** `package.json:192` 的 postinstall 会构建 workspace 包并执行 `config/scripts/native-build/node-addons/rebuild-native-deps.mjs`。它先探测已装产物，`native-build-entry.cjs` 以 realpath 检测共享包。共享 node-pty 等按平台、架构、N-API 或 runtime ABI 原子发布，如 `build/orca-napi-darwin-arm64`，不得原位覆盖共享 build/Release。Electron、Rust target、out、dist、生成包和 typecheck 缓存按任务隔离，不在用户树上重编。改 Node/Electron、补丁、OS、架构、pnpm 或 lockfile 时重算键与 ABI，先看 diff，再按新锁重新链接和探测，禁止照搬旧二进制。
- 并行作者各自一树、共用不可变数据，不用共享 stash。合并前先看锁、pnpmfile、补丁及工作区包清单。非依赖改动出现锁文件漂移、挂到另一树可写目录、未知 ABI、需要全量重装或空间不足就停止该切片，保留证据；不要通过删除别人的缓存“修复”。

<a id="diff"></a>

## 4　当前和后续如何看 Diff

本目录包含设计计划、原型和示例图。可在 Orca 的“源代码控制”中选择“最近提交”查看差异，也可在仓库根目录运行以下命令。第一条列出此目录的改动，后两条以集成原型前的 Dev 版本为基线。

```sh
git log --oneline -- plan/bridge-tabs
base=4857e1298a79881eec7ef2d524b5206413ebb200
git diff --stat "$base" HEAD -- plan/bridge-tabs
git diff "$base" HEAD -- plan/bridge-tabs
```

**后续。** 选择有实际改动的隔离 Git 工作区，右侧范围选“未提交”查看暂存、未暂存和新文件，选特定提交看单次差异，选“所有更改”看分支合并范围，先核对基线。未来分支从创建时真实基线记下全 SHA，先核对 `git merge-base`。下面固定了当前已读的 O、E 参照，开发基线推进后要改用届时记录的起点，不要直接在已暂存的 E 原树运行写命令。

```sh
# 在新的 Orca 功能树内，若从本次开发快照启动
git merge-base 8ed80c0b0d357f9b14d06d765513c45ee62f6499 HEAD
git diff 8ed80c0b0d357f9b14d06d765513c45ee62f6499...HEAD -- src tests
git diff --name-only ca911b923f08cf4e3dad6bfff5c4e9e2bd6cd9fb..personal/dev-main -- src/renderer/src/components/sidebar src/renderer/src/components/right-sidebar src/renderer/src/components/tab-bar

# 在新的插件功能树内，若从本次插件快照启动
git diff 46b8669d4804e91d865adc7602e9caa8e757cb23...HEAD -- plugins/gemini-bridge plugins/subagent-allowlist

# 两个功能树都适用，按需限定路径。最后一条仅用于尚未加入索引的文本新文件
git status --short
git diff
git diff --cached
git diff HEAD
git diff --no-index -- /dev/null path/to/new-file
```

`--no-index` 发现差异时退出码 1 属正常结果，Windows 用 NUL 替换 /dev/null。不要借“看差异”去暂存他人文件。合并前先看两边已有的权限、启动、Sidebar 数据切换和其他工作，若有同一所有者或接口语义冲突，暂停相关切片并由负责人重新对齐，不自动覆盖。

### 4.1　本阶段证据和未做项

- 在 ORCA_BACKGROUND_LAUNCH=1 下用既有独立 Playwright、无头 Chromium、离线 file URL、DPR 1 通过 CDP 截图，无外部请求和页面异常。宽 1600×650 验证键盘切到成员、Esc 回焦、收起展开、建组改名改色、移组移出、解组保留 6、取消关闭仍 6、确认关两项剩 4。390×700 验证切 Gemini 设置、关闭和菜单边界，320×480 补测浅深色选择器边界。交付三张浅色截图。首次脚本在选色按钮上按 Enter 只选色，调整为输入框提交后通过，Pi 独立复验通过。
- 没有真实原生 Worker 接入、Gemini 消息、真实 Gemini 文件交接、触屏和跨浏览器验证，也没有 Electron 产品 UI 投产或安装发布。单页验证不能替代后续的宿主验收。正式 UI 的验收单独记录。
