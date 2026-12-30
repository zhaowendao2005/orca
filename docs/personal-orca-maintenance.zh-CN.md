# 自用 Orca 维护设计

以本机官方 Orca 1.4.327 对应的稳定标签 `v1.4.327`（`34283ef696c52425cdcc9b72a966585890ca8aef`）为首个本地候选，分支 `personal/v1.4.327`。`origin` 为 `zhaowendao2005/orca`，`upstream` 为 `stablyai/orca`，不改动远端。这是浅层、按需拉取 blob 的副本。上游实验比较点 `97e48e83eb78b5730eda5f46814ddd6061e659c1` 与标签在 `79229aa712aa90d10a229679f2868f7a7120b663` 分叉，比较结果为主干点多 1827 个、缺少标签一侧 66 个提交。生产候选固定稳定标签，实验分支才考察 ACP 增量。

插件和公开 API 承担业务。只有公开 API 无法穿过宿主自身的授权、身份、生命周期或实时焦点边界，且独立验收证明有需要，才加一小层原生接口。下文的适配均为提案，本分支只实现文档和必要构建验证。源码定位以本地 tag 为准，主干点另行注明。

## 能力矩阵

| 能力 | 现有插件与官方能力 | 宿主缺口、回退和验收 |
|---|---|---|
| Gemini 桌面会话、编辑器、MCP | `gemini-bridge` 的 `orca-plugin.json` 已声明 MCP、隔离自定义编辑器、面板、设置、状态栏。现有 `worker.mjs`、`tasks/routes.mjs`、`tasks/queue.mjs` 和 `mcp/server.mjs` 保留模型回读、队列、授权、结果。当前 `worker.mjs:161` 取焦点工作区，任务路由另有目录和 MCP 授权。 | 旧宿主照常提供 MCP 和编辑器，明确其独立兼容模式。受管任务要改从宿主绑定的目标工作区取身份，禁止以焦点、cwd 或传入父 ID 当作授权。Bridge 继续负责 Gemini.app、目录权限、模型探测、并发、取消和恢复。Windows 标记 macOS Bridge 不可用，不替换为 Gemini CLI。 |
| Gemini ACP 注册、原生 Chat | 稳定 tag 无主干点的 `customAcpAgents` 动态注册。主干点已实现 `syncCustomAcpAgents`、动态结构化注册、用户表单以及 ACP 会话模型。两点的 `plugin-contribution-points.ts` 均保留 `agentHarnesses` 为空。 | 独立实验验证用户配置假 ACP，优先沿用上游新增的注册。插件安装带来的注册仍需来源、批准、包内路径和所有者撤销。旧版保持现有清单，按已承诺能力进入原生模式。验收禁用撤销新启动、重复 ID 拒绝、保留用户配置。 |
| Gemini 模型目录和指定模型 | Orca 已有 `preflight.agentModels`、`agentSession.modelCatalog`。主干点的 `preflight/installed-agents.ts:183` 仍按 `isTuiAgent`，CLI `agent-launch-request.ts:69` 和 `agent-models.ts` 仍依赖 TuiAgent 白名单。结构化 Worker 已有模型种子与首轮投递。 | UI 自定义 ACP 的模型读取和 Worker/CLI 支持应分别验收。使用 ACP `configOptions` 的 model 原始 ID，从实际执行主机探测，结果记录请求、选择和回读。未授权、未知或不匹配拒绝提交或待核对，不静默换模型。探测不发送提示词、不授权目录，避免上游自定义 ACP 写入仓库指令文件的路径。 |
| Gemini 嵌套派发、追问、停止、完成唤醒 | Orca 有 Task/Dispatch、调用方和父子关系、结构化 Worker、短期授权、结果通知。主干点 `worker-agent-launchers.ts:44–57,83,150` 仍依赖 TuiAgent。其 `worker-dispatch-preamble.ts:130–178` 仍要求执行者主动发 `worker_done`。 | ACP 能原生 Chat 不代表能被任意授权 Worker 嵌套派发，也不代表 ACP turn 完成会唤醒父级。以宿主受信的 dispatch/session/turn 绑定接回一次有效最终结果，复用现有结算，不为排队、审批、掉线、取消中结算。从有无 Shell 两侧分别测试调用入口；无 Shell 侧仅在证实需要时加通用编排 MCP。关闭实验能力时旧 MCP 保留，受管写入不可旁路。 |
| 白名单与代理策略 | `subagent-allowlist` 当前使用 `agent.launch.before`、`agent.prompt.before`、`agent.tool.before`；稳定 tag 文档将前两者描述为 terminal 路径，工具拒绝仅适用于相应支持方。 | 优先覆盖原生终端入口和现有 CLI 目录；只有原生结构化派发仍无法覆盖时加最终目标策略钩子，调用时不传任务正文、环境变量或凭证。严格策略下不可依赖启用失败时默许，非 Orca 入口使用插件现有兼容规则。 |
| Usage Monitor 工作区与状态 | `token-monitor/worker.mjs:100–124` 调用 `workspace.readContext`、`agents.list`、`agent.listSessions`。`workspace.changed` 有初始快照并覆盖工作区与终端列表变更；`agents.list` 有 terminal、可选 session、状态及任务，`agent.status.changed` 投影状态变更。 | 两快照未发现同工作区切 tab/分屏焦点事件，也未找到可权威读取并一致关联 Chat/终端/分屏的当前会话快照。状态变更不能代替焦点变更。先测插件链路，只有确认宿主输出滞后或无权威 ID 时补事件、快照和 ID 映射。 |
| Usage Monitor 稳定 ID、历史 | `agent.listSessions` 返回本机会话摘要，用于恢复和展示，限 200、标记截断，不给原始会话全文，缺部分来源和子会话。现有插件 `tracking.mjs:51,484–560` 读取本机布局/会话库，`orca-index.mjs` 关联请求和父子角色。 | 对照实际活动 tab、pane、native session 与 provider 引用。身份用执行主机、工作区与宿主稳定会话 ID 组成，来源多义时保留未知；不用标题、短 ID 或列表顺序猜。优先公开 API，私有表读取仅作为插件明确版本白名单下的只读兼容；不认识表布局时停读。历史完整性、分页、去重、费用、分栏时段、菜单重绘都归插件。 |
| Usage Monitor 延迟 | `panel/monitor/runtime.js:408–442` 监听工作区与状态、350/1000 ms 兜底轮询。插件下一阶段计划的合成环境得到约 336 ms 无事件跟随，刻意保持菜单开启得 10,138.4 ms；另有 8 秒请求超时。 | 真实“约十秒”仍未归因。测同工作区 A→B→A 的输入、宿主状态、插件读请求和返回、标题实际重绘，另计历史补齐；终端分屏、原生 Chat、文件页无会话、慢旧回包、打开菜单、面板可见性分别测。先修插件重绘、请求代际和历史分页，等待真机依据再决定宿主补丁。 |

## 最小宿主接口和探测

- 先以稳定 tag 的 `docs/reference/plugin-host-api.md`、`src/shared/plugins/events/plugin-events.ts`、`plugin-host-api-workspace-context.ts`、`plugin-host-api-agent-history.ts` 为公开契约，以 `src/main/plugins/workers/host-api/` 验证绑定。插件用 `orca.host.has('方法名')` 按 surface 探测，并分别处理 `unknown_method`、`not_permitted`、离线、未授权、状态暂未知。API minor 和应用版本用于诊断，不能推断服务端 capability。旧宿主兼容清单不放尚未接受的 `agentHarnesses`，避免整包拒绝。
- Usage Monitor 优先提案在 `agent:read` + 工作区授权内增加只读 `workspace.activeAgentSession` 和 `workspace.activeAgentSession.changed`（命名待定）。renderer 唯一焦点来源投影到宿主，返回 `scope/revision/active`，其中 `active=null` 表示没有目标，非空只含必要的 host/workspace/tab/pane/session 引用、映射状态及显示字段，绝不携带目录、聊天正文、令牌。事件可只发 revision 与作用域，读取解决冷启动和掉事件。先清旧目标，再异步补齐，同代际结果才更新；固定模式不跟随。未开放时退到公开事件与带限速的兼容轮询；被拒绝不能靠私库回退扩大权限。
- ACP 优先复用宿主现有动态注册、模型目录、会话与 worker 能力。专用插件拥有批准内的包入口、平台及最小能力；宿主验证真实路径、包边界、环境及所有者，传入短期绑定上下文。进程启动参数用 argv，不把名字拼接进 shell。托管提交以 dispatch/attempt/session/turn 检查重试幂等和晚回执，且严格检查取消是否确认。保留插件的访问策略与任务生命周期，宿主补丁不得内置 Gemini 型号、桌面 UI 路由、预算或项目白名单。

## 补丁台账

所有条目先建立最小复现实验。提交粒度按一项能力，一个机制，一个可回退提交。账上留原基线 tag/SHA、上游替代 commit、实测证据、入口开关及恢复步骤。

| 项目 | 处理与落点 | 合并冲突与退出条件 |
|---|---|---|
| M0 独立身份与本地构建 | 保留个人配置，官方打包不受影响。另存输出和签名策略；生产、调试、测试各自用户数据与服务；测试不得覆盖官方 app。 | 跟随上游依赖、原生 helper 和安全修复，冲突时将个人参数重接到现有钩子；上游有同等构建配置后删本地重复脚本，保留个人配置。 |
| G0 ACP 核心 | 优先升级带官方能力的稳定 tag，必要时仅移植经验证的动态注册、模型探测和选择器依赖；放在独立实验分支。 | 同等上游能力合入后整批删移植，直接用上游注册与 schema。缺兼容测试不进生产。 |
| G1 插件注册与统一发现 | 在贡献点及现有注册表做 owner 授权、增删、动态目标和模型目录。沿用内置 Agent 校验，仅在跨层边界扩展受校验的 ID。 | 跟随上游贡献点与 API 版本；上游可以注册、撤销、读主机模型及开启 Worker 后删除。卸载不得清除用户配置。 |
| G2 结构化派发与结果结算 | 接现有 worker launch、turn delivery、report settlement，添加 `turn-result` 条件模式及可信上下文；内置 Worker 原契约继续使用。 | 上游同等覆盖嵌套、停止、失败、幂等结算、父级唤醒时拆除。每次升级实测重复回执和旧轮次迟到不会完成新任务。 |
| G3 策略与可选 MCP | 复用现有 hooks 和权限，缺口才加统一 pre-dispatch；无 Shell 的受管调用方有需求才加通用 Orca MCP 薄封装。 | 上游可在最终选模与发送前覆盖同等入口即删除；现成 MCP 支持可替代封装。保留业务白名单在插件。 |
| U0 焦点投影 | 只在真机测量支持结论后加入事件、快照、稳定 ID 映射，沿用官方 plugin proxy。此项当前只调查。 | 上游覆盖 tab、pane、原生 Chat、无焦点、断线重同步后用其契约，撤掉自定义方法和依赖私表的回退。 |
| U1 历史、时段、菜单 | 插件自行改进记录、分析栏时间窗口、订阅与重绘。无 fork 补丁。 | 舍弃将计量、UI 和原始数据库查询搬进宿主的方案；若官方能力成熟，只替换数据来源。 |

## 上游同步、回归和回滚

1. `upstream` 默认只读，按稳定 tag 拿候选版本。保留每次发布所用源码 SHA、独立本地 tag、制品校验值、应用 ID、签名指纹、协议与数据库兼容记录。当前浅仓不能用本地 ancestry 猜历史，定向加深或按需取 tags 后判断。不要把主干直接覆盖稳定分支。长期个人补丁逐个在新候选重放，已分发历史不改写。
2. **保留**个人身份与数据分区、通过回归且仍有缺口的通用宿主补丁、插件端兼容旧宿主。**舍弃**已经被上游等价实现覆盖的补丁、绕过权限或依赖不稳定数据库的宿主代码、不可复现的实验。**跟随**上游 IPC、schema、权限、更新验证、安全修复、原生构建。冲突先做上游基线和能力探测，再比较输出/授权/幂等语义，选择用上游实现替换，或缩小补丁并留下证据和退出条件。API 不兼容则关功能并保留受验证的降级，不放宽校验。
3. Gemini 先用本地假 ACP 模拟 2 种模型、无权限、明确拒绝、等待审批、重复回执、失败、取消、迟到旧轮次。验证模型探测不写工作区、不提交任务，真实 Worker 首轮只投递一次、父级只唤醒一次、追问和停止归属正确，且旧宿主 MCP 不受影响。再在明确授权测试环境试真实 Bridge 的文字、文件目录、并发、模型回读，按权限隔离两条入口。此次无运行态验证。
4. Usage Monitor 测 A→B→A，同工作区的不同 tab 和分屏、原生聊天、文件页、同名会话、移动工作区和 ID 漂移。再测菜单保持打开、固定/跟随、慢旧回包、分页全历史、各栏独立时段与主子会话。分阶段计时并记录样本分位数，只有宿主边界可重现才开 U0。
5. 升级前停止用到测试档案的进程，快照数据根和外部工作区，并保存上一版制品及插件版本。回退先关闭新派发和自用更新，旧 Dispatch 对账后撤销注册，成对恢复应用和迁移前数据库，包含 SQLite WAL 的一致性，生产钥匙串和 profile 不混用。保留失败现场以便定位。固定自签用独立证书及 bundle ID，不与官方包互换，先用两版验证 DR/更新和 TCC，再考虑自用部署。

证据快照：`/Volumes/Lenovo/code-dev/orca-extension/plan/orca-fork/README.md`、`plan/token-monitor/regression-20261230/下一阶段计划.md` 及两个插件与 allowlist 的清单和上述源文件，均只读参考。宿主架构和构建验证分别记录，任何原生适配在本次均未实施。
