# Mac 个人开发版 · 数据切换和更新检查

2026-12-30，基线 `personal/dev-main` 的 `61906223e`。本次改动只在 Dev 源码和替身上验收。既有 `1.4.214-personal.20261230.3` 与其 ZIP 保持原样，不包含本轮代码。下方保留阶段 1 的历史记录，其中签名初始化说明已经过期。现有脚本只接受此前固定的个人签名身份。

## 左侧图标栏

开启应用图标栏后，个人 Mac 开发版在左下方显示一个数据库按钮。工作区列表打开时，它紧邻准星上方，与同列按钮共用 28 px 点击区域和 14 px 间距。收起列表后按钮仍在底部。图标栏关闭时不在列表内另设入口。开发为蓝色，生产为橙色。悬停显示当前和目标的完整路径。

- 已有签名开发版保留原有确认、进程身份检查、排空写入者、备份和退出重启流程。切回开发时保留生产期间的修改。
- 源码开发实例没有受签名保护的进程验证助手，普通启动仅展示路径。显式后台夹具使用 `ORCA_PERSONAL_FIXTURE_ROOT`、独占租约和模拟目录，可在模拟数据间申请重启。它不会接管真实生产资料。
- 同一进程中，检查、切换、恢复互斥。进入生产数据、存在交接记录或恢复记录时拒绝更新检查。启动在创建个人目录之前和取得档案锁之后检查未完成的更新记录。

## 只读检查

Mac arm64 个人版的菜单和设置共用手动检查入口。直接点击只访问 `zhaowendao2005/orca`，按住 Option 点击只读取本地目录。检查失败或没有候选时，保持当前来源。上游渠道、版本选择器、自动安装和远程主机安装入口不会参与个人更新。

| 配置                                | 作用                                                                                                                                                                             |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORCA_PERSONAL_EDITION=development` | 在源码 Dev 中选择个人身份                                                                                                                                                        |
| `ORCA_PERSONAL_UPDATE_VERSION`      | 源码 Dev 的比较基线，例如 `1.4.214-personal.20261230.3`。打包版使用应用自身版本                                                                                                  |
| `ORCA_PERSONAL_UPDATE_PUBLIC_KEY`   | 源码 Dev 使用更新目录以外的 Ed25519 公钥 PEM 绝对路径。打包版仅读取受应用签名保护的 `Contents/Resources/orca-personal-release.pub`。本次没有配置长期密钥，也未制作包含公钥的新包 |
| `ORCA_PERSONAL_UPDATE_DIR`          | 本地实体目录绝对路径，缺省为 `~/Library/Application Support/Orca Personal Updates/<channel>`                                                                                     |

开发身份只接受 `personal-development-YYYYMMDD` 预发布，稳定身份只接受 `personal-stable-YYYYMMDD` 正式发布。GitHub 检查使用匿名 API，最多读 5 页，每页 100 条。满 5 页仍无法确认总量时停止。只读清单和签名，未下载远端 ZIP。私有或无权读取的发布源会报错。

清单和签名分别为 `personal-release.json` 和 `personal-release.sig`。Mac 检查使用 schema 2，绑定仓库、渠道、上海日历日期、版本、源码提交、包名、arm64、字节数和 SHA-256。仅接受版本数字递增且日期不倒退的制品。本地检查还核对实体 ZIP。旧 schema 1 仍可通过原双平台工具验证，缺少明确的个人版本时不能成为桌面候选。

## 失败恢复的范围

`src/main/updater/personal/personal-update-rollback.ts` 提供离线快照和恢复函数。调用方必须提供写入者排空检查和构建身份验证。先核查档案锁、交接记录和目录身份，再独占创建档案同级的 `<profile>.personal-update.json`，保存应用及档案快照。两份摘要都匹配后才执行候选验证。验证异常或构建身份不符时先核实两份旧快照，分别保留失败现场并恢复原件，恢复后再次核验。写入者仍在、快照损坏或所有权不明时保留记录并阻止继续。不可直接删除记录绕过检查。

本轮只通过文本替身调用这些函数。中断恢复需调用 `recoverPersonalUpdate`，未提供对真实安装的启动器或自动恢复命令。若恢复进程自身被强制中断且残留 `.recovering`，需人工核实没有恢复进程或写入者后再处置。真实 Mac 交付仍需校验应用及助手的代码签名、版本与运行时兼容性、离线状态、重启健康和实际数据库一致性。

## 钥匙串与凭据

1. 清单 Ed25519 密钥用于验证发布元数据。Mac 代码签名身份用于验证应用和助手。两者都不能证明对既有 Safe Storage 项目的访问权限。
2. 签名开发版在接管真实数据前拒绝后台或模拟钥匙串模式。启动时的 `ElectronSecretStore.asyncProtection.isProtectedAsync()` 检查异步加密可用性，并对当前进程生成的探针做加密和解密。它只能证明当前进程能完成该往返。更改显示名称或通过探针均无法证明能解开官方版已有密文。
3. 目录快照可以包含加密字节，不含系统钥匙串。回滚目录不会改变钥匙串授权，也无法撤销外部服务端会话变更。不要复制、删除或重新授权既有凭据来绕过失败。
4. 后续若获授权，应在独立测试账户用无敏感内容的哨兵密文，验证两种身份双向解密、拒绝授权、锁屏及恢复后旧版读回。当前没有读取实际登录项、修改系统信任或验证真实登录态连续性。

## 定向复现

在工作树根目录运行，使用本地已有的 `timeout`。

```sh
export ORCA_BACKGROUND_LAUNCH=1 RAYON_NUM_THREADS=2
timeout 40 node config/scripts/personal/check-mac-update-simulation.mjs
timeout 30 node config/scripts/personal/check-profile-simulation.mjs
timeout 115 pnpm fixtures:shot 'sidebar/chrome/PersonalProfileSwitch:*' --once --theme both --scale 2
```

第一项仅为临时文本生成测试清单，网络由内存响应替代。第二项复用档案切换夹具。截图来自真实 AppRail 组件和预设身份，不代表已启动完整 Electron 应用或访问真实账户。

---

# 自用 Orca 开发阶段 1（历史记录）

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
