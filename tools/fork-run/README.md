# fork-run

两个仓库共用一个本地入口。只在受信的开发机上运行，仅输入明确授权的本地夹具。仓库没有新增依赖、安装钩子或常驻服务。

## 第一次调用

在包含本工具的 orca-fork 根目录设置本次 shell 的环境。使用 Node 24、已有的 Playwright 和 Chromium。像素比对还需要已有的 pngjs。若该工作树没有 node_modules，可借用另一个已构建开发树里的依赖。`DEV` 指向已构建、可信、未打包的 Orca 源码根目录。`EXT` 指向含有已验收拓扑面板的 orca-extension 仓库根目录。菜单场景使用本仓库的[离线原型](../../plan/bridge-tabs/right-drawer-menu-demos.html)。

```sh
export ORCA_BACKGROUND_LAUNCH=1
export FORK_RUN_DIR="$PWD/tools/fork-run"
export PATH="$FORK_RUN_DIR:$PATH"
export NODE_PATH="$DEV/node_modules"
# Playwright 默认浏览器未就绪时，指定现有 headless shell 的绝对路径
export FORK_RUN_CHROMIUM="$CHROMIUM"
export PANEL="$EXT/plugins/token-monitor/panel"
export MENU="$PWD/plan/bridge-tabs/right-drawer-menu-demos.html"

fork-run list
timeout 10 fork-run doctor --target "$EXT"
timeout 30 fork-run topology --target "$PANEL"
timeout 30 fork-run menus --target "$MENU" --theme dark
timeout 35 fork-run dev --target "$DEV" --launch-dev
```

直接用 `"$FORK_RUN_DIR/fork-run"` 也可以。在 Windows 可用 `node <路径>/fork-run` 调用单次浏览器任务。HTML、插件面板都在新的无头浏览器上下文打开，无需 HTTP 服务。`html` 接收一个文件，`panel` 和 `topology` 接收含 `index.html` 的目录。只提供本地静态资源，页面使用伪源、受限 CSP 和 Playwright 路由。外部请求、WebSocket、越界符号链接、隐藏文件、非静态扩展名和非 GET 请求均受限。依赖真实后端或插件宿主 API 的页面需先提供离线夹具。请勿在含凭证的目录中执行不可信页面。

默认创建私有结果目录 `~/.cache/fork-run/<场景>-<随机值>`。`--out` 只接受父目录存在、末级尚不存在的新路径。成功返回单行 JSON，`index` 是可点击的本地截图索引。`result.json` 含异常计数、分阶段时间和每张图的实际像素尺寸，`details.json` 保存拓扑测量。失败退出码为 1，已经生成的图保留。控制台、页面异常和日志只输出类别与计数。截图本身可能包含可见内容，不要输入私人数据或公开上传结果。

## 注册与复用

内置表见 [scenes.json](scenes.json)。额外 JSON 文件是独立场景表，每次调用重读。外部场景只能使用 `html` 或 `panel`，不允许命令、脚本、环境覆盖、目标路径或特权类型。目标由调用方显式给出。元素操作使用 Playwright 严格定位器，每个选择器应唯一。单场景最多 100 步，截图名只允许英文字母、数字、下划线和连字符。没有 `shot` 时自动截一张。

```json
{
  "preview": {
    "kind": "html",
    "width": 1440,
    "height": 900,
    "scale": 2,
    "theme": "light",
    "query": { "variant": "v1", "open": "1" },
    "steps": [
      { "hover": ".v1-grid [aria-checked=true]" },
      { "shot": "grid" },
      { "click": "[data-variant=v2]" },
      { "fill": ["#v2Filter", "用量"] },
      { "visible": "#drawer .v2-list" },
      { "shot": "filtered" }
    ]
  }
}
```

保存为 `preview.json` 后运行下列任一命令。`drag` 和 `scroll` 的两个数字为水平和垂直位移，单位为 CSS 像素，例如 `{"drag":[".topo-resize-handle",0,180]}` 和 `{"scroll":[".content",0,400]}`。

```sh
timeout 30 fork-run preview --config preview.json --target "$MENU"
timeout 30 fork-run html --target "$MENU" --width 1280 --height 840 --scale 2
timeout 30 fork-run panel --target "$PANEL" --hash tree --theme dark
timeout 30 fork-run menus --target "$MENU" --baseline "$BASELINE"
```

主题通过颜色偏好和 `theme` 查询参数传入。`--hash` 设置 URL 片段。`--baseline` 指向旧截图目录，按同名 PNG 逐像素比较 RGBA。不同尺寸、缺图、任一像素不同均报错，有像素差异时生成 `diff-*.png` 并链接。时钟、动态数值和字体变化也会造成差异。静态渲染请使用冻结数据。

## 热运行、并发与清理

在一个终端前台执行 `timeout 120 fork-run serve --warm --idle-ms 30000`，另一终端以相同环境正常调用。省略 `--warm` 可在首个请求到达后才启动。只在 Unix 上复用，私有套接字按 `FORK_RUN_SESSION` 区分，默认 `default`。最后一个连接结束后达到空闲阈值，浏览器和服务一同退出。无服务时自动单次冷启动。浏览器损坏后重建，二进制文件、Playwright 包、Node 版本、语言或时区变化会使客户端绕过旧实例，返回 `invalidated`。配置和输入文件不跨请求缓存。

每次调用各自持有上下文和输出目录，允许同时提交两个独立请求。Dev 全局独占，争用返回 `BUSY`，输出冲突返回 `OUTPUT_BUSY`。`--timeout-ms` 默认 20000，可设 100 至 120000。超时会关闭本次上下文和独立实例，外层 timeout 需给清理留出余量。SIGKILL 或断电后的旧锁会拒绝复用，请先核实 `~/.cache/fork-run/*.lock/pid` 和服务的真实退出情况，仅清理已确认失效的对应锁或套接字。

## 原生能力与变更边界

- `dev --target "$DEV" --launch-dev` 只支持本机 macOS 已构建的 Orca。创建私有 Electron 副本、临时 HOME 和 userData，显式关闭前台、登录 shell、更新检查和遥测。通过 Playwright 验证未打包、目录匹配、窗口隐藏，再经 CDP 读取真实渲染器。每次都独立启动和清理。构建缺失或不符合后台策略时中止。
- 追加 `--refresh` 刷新本次隔离渲染器。仅在确认有权限时追加 `--reload-plugin "$PLUGIN"`。工具复制指定插件目录，忽略隐藏项和 node_modules，拒绝符号链接。用该开发树的 `out/cli/index.js plugin dev reload` 首次加载、再次重载，并核对插件身份。不会代批授权或重载现用插件。需宿主批准的插件可能被拒绝。
- `doctor --target "$DIR" --pid "$PID" --port "$PORT" --log "$LOG"` 可单独选择各项。只探测指定进程和 127.0.0.1 端口，查看依赖、Git 变更计数与指定日志末尾最多 256 KiB。文件夹工作区支持无 Git 模式。日志错误会导致非零退出。
- `workflow` 返回仓库现有 macOS 构建命令与签名脚本位置，执行已有 entitlements 静态检查。构建和签名需在另行授权的原流程完成。工具不执行打包、签名、发布、安装或重启。

## 验收与计时

```sh
mkdir -p "$HOME/.cache/fork-run-check"
cd "$FORK_RUN_DIR"
RUN="$(mktemp -d "$HOME/.cache/fork-run-check/sample-XXXXXX")"
timeout 95 node series.mjs "$RUN/topology" topology --target "$PANEL"
timeout 95 node series.mjs "$RUN/menus" menus --target "$MENU"
timeout 95 node series.mjs "$RUN/dev" dev --target "$DEV" --launch-dev
timeout 85 node acceptance.mjs "$RUN/checks" "$DEV"
```

`series.mjs` 模拟三个独立的本地调用方请求。首轮请求早于服务创建，后两轮须复用浏览器。Dev 每轮都用新实例。调用方等 CLI 返回并逐个检查索引链接和图片文件后才记录 `verifiedAt`。任一轮交付超过 10000 毫秒返回非零，原始 JSON 与 PNG 都保留。`acceptance.mjs` 覆盖并发、输出与实例互斥、命令拒绝、资源越界、远程拒绝、状态和主题、像素比较、超时、空闲回收、环境失效、日志、Git、启动授权与插件副本重载。不传开发树时跳过两项真实 Dev 检查。

实际调度器在收到请求时记录 Unix 毫秒时间，派发时再记录一次，调用时传 `--requested-at "$REQUEST_MS" --dispatched-at "$DISPATCH_MS"`。同一台机器、同一时间基准。`requested → dispatched → received → started → imagesWritten → executed → indexWritten → localDelivery` 分别标识上游请求、派发、CLI 接入、取得锁开始、最后一张图片写入、执行结束、索引落盘、本地结果就绪。最终交付以 `series.json` 中的 `verifiedAt - requested` 或真实调用方确认收到全部图的时间为准。缺少上游时间时相应字段为 null，`cliMs` 只表示 CLI 区间，`chatDelivery` 始终留空待外层系统记录。本地样本不能证明自然语言请求到聊天送达的时限。

拓扑场景内置的 [fixture.js.txt](fixture.js.txt) 是原离线夹具的逐字副本，仅在内存中置换 `monitor/runtime.js` 的 `demoRecords`。700×900 连续 8 图验证默认泳道、折叠、拖拽重置、深层子树、单节点、来源胶囊跳转、同名与同轮会话、树形、筛选、悬停、滚动对齐和叶子状态。520×950 取 1 图，320×1100 取上下 2 图，检查缩进树、无横向溢出和统计栏布局。全部在 DPR 2 直接截图并校验 PNG 头。详见 [topology.mjs](topology.mjs)。

## Monitor 聊天交付

设置好本文开头的环境后，在目标工作树外也可直接调用。无需再派发模型或后台服务。

```sh
timeout 30 fork-run topology --chat --target "$PANEL"
```

成功时 stdout 的 `chat.reply` 是一份本机可用的 Markdown 文件，含 11 条绝对图片引用。保留文件所在目录，宿主在原请求对应的聊天里展示该内容。工具自身只生成文件，绝不访问历史聊天或发送消息。归档后图片路径可能改变，请用同目录的相对链接 `index.html` 查看历史结果。

### 接入真实收发时间

1. 调用方在用户发出请求时保留消息的唯一标识和同机 Unix 毫秒时间。派发时再取一次时间。将其映射到 `--request-id`、`--requested-at`、`--dispatched-at`。ID 限 1 至 64 位字母、数字、下划线和连字符。无上游 ID 时 CLI 创建 UUID，但此时无法自动关联一条既有聊天。没有真实时间就省略相应参数。
2. CLI 输出的 `chat.deliveryId` 只对应这次结果。响应使用 `reply.md` 原文，保留每张图的唯一标记 `chat.tags`。在获得授权的收件端观察对应消息中的图片，等每张图片连在 DOM 中、具有可见布局、加载完成且 `decode()` 成功，再记录 `tag`、`width`、`height` 和 `decodedAt`。不要计空白占位图。各时刻均使用同一时钟。
3. 收件端仅提供 `{requestId, deliveryId, source, images}` 元数据，`source` 为 `host`，`images` 是上述 11 项。用下列第二条命令核对。此工具不验证外部回执的身份，结果标为 `caller-supplied`。错单、缺图、重号、空图、早于本地完成或未来的时间都会拒绝。`totalMs` 从用户提交计至最后一张图解码完成。若发出时间缺失或只有本地预览，聊天总耗时和十秒结论均为 null。

```sh
timeout 30 fork-run topology --target "$PANEL" --chat --request-id "$REQUEST_ID" --requested-at "$REQUEST_MS" --dispatched-at "$DISPATCH_MS" --out "$NEW_RUN"
timeout 8 fork-run receipt --target "$NEW_RUN" --receipt "$RECEIPT_JSON"
```

`bot chats` 的 `lastTurn.at` 表示已保存的状态转换，`agent wait` 表示回合结果。这两个接口都不提供逐图送达回执。请勿用其拼接端到端耗时。

### 隔离验证

- `timeout 95 node "$FORK_RUN_DIR/series.mjs" "$RUN/preview" topology --chat --target "$PANEL"` 验证 Markdown、真实 PNG 尺寸和本机 Chromium 对全部 11 张图片的解码。回执的 `source` 为 `local-browser`，不会产生聊天送达结论。

## 回滚

结束自己启动的前台服务，移除当前 shell 的临时 PATH 和环境设置，先另存仍需保留的证据，再清理自己创建的输出目录。没有宿主补丁、全局安装、驻留任务、生产配置或数据库迁移需要撤销。
