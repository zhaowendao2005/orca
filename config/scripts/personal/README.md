# 自用桌面发行

仅适用于 `zhaowendao2005/orca`。两个入口都只接受 `workflow_dispatch`。保留原有 21 点上游同步，日常推送和同步不会触发打包。开发版使用 `personal/dev-main`，稳定版预留 `personal/stable`，对应构建身份为 `development` 和 `production`。稳定版需另行批准并部署分支。

## 首次启用

核查时默认分支为 `main`，远端尚无上述两个个人分支。本地合并并不会开启 Actions。首次启用需另行授权，在个人分支部署完整提交，并确保默认分支有同名的两个工作流文件。工作流单独成提交，便于单独登记。若 `main` 必须与上游完全一致，先确定默认分支登记方案，不能把登记提交直接塞进镜像或改掉同步。不要在 `main` 运行个人任务。见 [GitHub 手动触发规则](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)。

以下命令在准备发行的干净工作区根目录执行。使用已登录 GitHub 的 `gh`、Node 24 和仓库锁定的 pnpm。版本来自本次源码的基础版本、上海日期和递增序号。示例为当天第一次构建，同日重做候选时递增末尾数字。

```sh
V="$(node -p "require('./package.json').version.split('-')[0]")-personal.$(TZ=Asia/Shanghai date +%Y%m%d).1"
```

## Windows 可先独立交付

```sh
gh workflow run personal-windows.yml -R zhaowendao2005/orca --ref personal/dev-main -f version="$V"
```

默认仅构建并保存 7 天。**仅在本次获准发行时**，在上面那条命令末尾加 `-f publish=true`。该授权只适用于本次构建。重新触发会构建新的包，不能引用其他运行的制品。工作流使用 `windows-2022`，复用已验证的 Windows x64 安装、编译及 NSIS 检查步骤和个人版打包配置，禁用签名及 electron-builder 自动发布。检查安装包内 AMD64 可执行文件、原生插件和个人版标记，保存 EXE、blockmap、`windows-build.json` 及 `SHA256SUMS.txt`。获准后由独立的 `ubuntu-slim` 任务下载同次运行的构件，复核来源和摘要后发布。Windows 安装包无代码签名，不生成 Mac 更新清单。

## Mac 仅在固定签名机打包

在已配置个人构建依赖、钥匙串和清单密钥的 Apple Silicon Mac 上，确认远端个人分支指向本机 HEAD，按现有日发行规则于上海时间 21 点后执行。

```sh
ORCA_BACKGROUND_LAUNCH=1 node config/scripts/personal/stage-mac.mjs development "$V"
```

脚本通过原有个人版配置锁定自签证书，编译 arm64 并校验签名。清单私钥仅从本机签名目录读取。仓库的 `config/scripts/personal/release.pub` 为现有更新公钥，禁止从草稿加载替代公钥。脚本仅上传 ZIP、`personal-release.json`、`personal-release.sig` 和 `SHA256SUMS.txt` 到 GitHub Release 草稿。完成后执行脚本打印的命令，其中 `DRAFT_ID` 为草稿数字 ID。

```sh
gh workflow run personal-mac.yml -R zhaowendao2005/orca --ref personal/dev-main -f version="$V" -f draft_id="$DRAFT_ID"
```

`ubuntu-slim` 仅处理准入、验签、摘要检查和发布。清单必须为 schema 2，绑定当日标签、目标渠道、完整版本、源码 SHA 和唯一 arm64 ZIP。跨日或源码漂移会拒绝发行。两个工作流的准入和发布阶段都不安装桌面依赖。

## 队列、标签和恢复

- [GitHub 并发规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)按进入并发组的时间排序，默认一个运行项和一个等待项。准入按仓库、平台、渠道串行，使用 `queue: max` 避免迟到的旧请求提前替换新请求。它分页核对同仓库、工作流、分支、触发事件和渠道，按日期及数值版本比较，取消前再读 jobs 和 run。仅对尚未启动的旧请求调用普通 cancel，不强制取消或取消运行中的 run。
- 下游构建和发布各自使用单等待槽，新任务替换等待项，保留执行项。进入构建、发布和创建最终标签前复查版本，较新活动任务或已成功任务会阻止旧版反超。禁止使用 Re-run 重新发行，使用新 dispatch。GitHub 的 cancel 接口没有按状态原子取消选项，准入锁用于防止尚未准入的旧任务在复查后启动。
- 草稿按平台、渠道和完整版本命名。最终标签每天每平台各一个，Mac 为 `personal-<channel>-YYYYMMDD`，Windows 为 `personal-windows-<channel>-YYYYMMDD`。两者独立发布，互不追加资产。Mac 更新器仅匹配前者。开发版标为预发布，均不设置 Latest。
- 发布前检查目标标签不存在、草稿 ID 和资产摘要未变，只创建指向本次源码 SHA 的新标签，读回复核后把对应草稿改为最终标签并公开。若上传、抢占标签或公开失败，保留现场。先核对该版本的草稿、资产及标签，禁止覆盖资产、重定向已有标签或自动删除草稿。若标签已创建但公开失败，须由维护者核实后处理。
