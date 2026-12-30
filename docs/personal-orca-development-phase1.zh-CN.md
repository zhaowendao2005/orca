# 自用 Orca 开发阶段 1

隔离分支 `personal/dev-main` 基于已同步的官方 `747aa24dba39ec579d893252a6a0407609002c06`，保留 `personal/v1.4.327` 与 Windows 独立验证分支。`bc7426e7b` 将已提交的私人维护文档和验证配置移入开发分支；原工作树的未提交日志仍留在原处。

## 可运行的边界

- 新增 `config/electron-builder-personal.config.cjs` 与共用的 edition 标识。Mac 兼容元数据从实际打包 ID 取得，不再写回官方 ID。自用开发和生产使用独立产品名、包名、bundle ID、通知身份、用户根和 Chromium 根。主进程先决阶段定位用户根，再执行用户数据锁。重发布前还要验现有各 helper 的绝对身份、全局 CLI、Mac launchd/通知、Windows 卸载和真实 Keychain 行为。目前禁止个人版直接 serve，普通官方发布的行为保持原有路径。
- 在开发版左下设置栏上沿加入数据开关。确认提示和活动模式标记真实反映当前资格。官方和未验证自用生产目录一律拒绝。开发源码实例可选择自建的本机背景夹具，采用独占 lease、短时一次性切换计划、备份、严格拒绝链接以及往返重启路由。异常退出的残留 lease 拒绝启动，需要确认没有写入者后由操作者恢复；不自动删锁。
- 目前 fixture 协议只支持离线的数据集，尚未实现对一个运行中的关联生产实例的身份握手、协调退出、确认所有写入者离场及恢复原生产实例。也没有为真实生产 profile 验证 Safe Storage、协议和迁移边界。因此不能切换正式数据，不能把模拟按钮当成迁移功能。
- 个人包自动和手动检查不进入官方桌面更新链，Build Picker 也不访问官方 Release。独立渠道仍未接入应用的自动安装器。清单工具提供开发和稳定各自的中国日历唯一 tag、固定仓库、Ed25519 清单签名、目标文件 SHA-256 和错签/错渠道拒绝。`release-candidate.mjs` 在 21:00 前拒绝当天发布资格。它只输出候选，不会上传、发布、安装、注册定时任务或改官方镜像。
- Mac 证书工具只操作专用的用户钥匙串身份。先手动运行一次 `bash config/scripts/personal/macos-signing-identity.sh --initialize`，macOS 可能请求认证。每次构建用脚本输出的原指纹，缺失、失效或错签均停止。没有 sudo 或 Ad hoc 回退。此阶段未运行认证，也未生成或导入专用证书。
- Windows 使用此前验证过的独立 Actions 产线做原生构建。新个人包的 NSIS、Mac 稳定证书、签名 DR、运行更新未验，旧 Windows 验证包不能算新渠道制品。

## 局部复现

```sh
ORCA_BACKGROUND_LAUNCH=1 node config/scripts/personal/check-profile-simulation.mjs
pnpm tc:node --bun-concurrency=1 --bun-threads=2
pnpm tc:web --bun-concurrency=1 --bun-threads=2
ORCA_BACKGROUND_LAUNCH=1 pnpm fixtures:shot 'sidebar/chrome/PersonalProfileSwitch:*' --once --theme dark
```

烟测只生成和删除该次隔离夹具。一个独立 Node 模拟写入进程占有 lease，收到该子进程绑定的挑战值后写出最后的数据并正常退出；再核验备份、往返、外部路径拒绝，并用临时 Ed25519 密钥验证错签、错渠道和改包。这不代表 Electron 已实现生产写入者交接。有两个渲染截图。截图命令记录了 404，不能算渲染回归通过。Node 与 Web 类型检查以及主进程和 preload 构建通过，暂未启动完整 Electron 实例。构建与检查日志在 `~/.cache/orca-personal-development/logs/`，组件截图位于 `~/.cache/orca-personal-development/evidence/`。

## 下一阶段发版和回滚门槛

1. 实际的产品安装身份、CLI 路径、原生 helper 和服务先通过两个隔离实例的互不发现测试，再加入生产写入者协商。旧官方包必须保持拒接。
2. 在真实生产授权之前，未来个人生产版本必须支持可信的应用和 profile 所有者握手。先排空 PTY、daemon/serve、SQLite 和 Electron session，再完成独占切换、原地备份、副本版本检查以及退出/重启失败回退。收到确认前不能启动第二个写入者。跨 Keychain 的密钥和受信目录不得复制。
3. 用真实固定身份构建 Mac 两版，用独立 Windows x64 Actions 构建两个同渠道包。验证版本单调、同一信任根、破损和错签拒绝、安装器解包及更新后状态兼容。Mac 持续验证指定要求。Windows 不在缺可靠安装签名时启用自动安装。
4. 接通专属下载渠道前确认制品可见性，避免误上传私人源码。若定时任务放 GitHub Actions，计划任务只运行默认分支的工作流，不能为此修改官方镜像。可选由本机 21:00 调度入口，在专用持有者锁下确认当天 tag 尚未存在、验证候选后上传并读回。这里没有安装调度或启动任何发布。
5. 回滚保留前版二进制及升级前数据快照，按一对版本成对恢复。先关闭新安装任务并确认无活跃写入者。测试密钥、清单密钥、profile 凭据分别管理。
