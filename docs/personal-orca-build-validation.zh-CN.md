# 本机打包验证

构建基线为 Orca `v1.4.327` / `34283ef696c52425cdcc9b72a966585890ca8aef`。本机为 Apple Silicon，Node 24.22.1、pnpm 12.18.0、Xcode 27.3，依赖声明固定 Electron 45.8.2、electron-builder 26.15.3 和 Bun 1.5.0。

本目录用于测试制品。此机未找到 Orca 专用的固定签名身份，macOS 示例暂用 Ad hoc，Windows 示例面向未签名 NSIS 验证。不会发布、装入 /Applications、连接官方实例或迁入原有数据。私用长期命名、helper 认证、内置更新、签名与权限保留另见 [维护设计](personal-orca-maintenance.zh-CN.md)。

## 复现入口

在本工作树根目录执行，先按正常策略安装锁文件依赖。输出不进入 app.asar。单独的日志和最终产物留在 `dist/personal-local-validation`。以下只用于本机验证，尚未跑通的步骤见结果。避免有另一个进程同时改同一个工作树的 `node_modules` 或 `out`。

```sh
orca_audit_dir="$PWD/dist/personal-local-validation"
mkdir -p "$orca_audit_dir/bin" "$orca_audit_dir/logs" "$orca_audit_dir/cache"
# GYP 会把含空格的 Node 头文件路径拆成多个参数。临时编译目录也使用短路径。
orca_audit_scratch=$(mktemp -d /tmp/orca-personal-validation.XXXXXXXX)
mkdir -p "$orca_audit_scratch/tmp" "$orca_audit_scratch/node-gyp"
export COREPACK_HOME="$orca_audit_dir/cache/corepack"
export PATH="$orca_audit_dir/bin:$PATH"
export ELECTRON_CACHE="$orca_audit_dir/cache/electron"
export ELECTRON_BUILDER_CACHE="$orca_audit_dir/cache/electron-builder"
export ORCA_NODE_RUNTIME_CACHE_DIR="$orca_audit_dir/cache/orca-node-runtime"
export TMPDIR="$orca_audit_scratch/tmp"
export npm_config_devdir="$orca_audit_scratch/node-gyp"
export ORCA_PNPM_GLOBAL_VIRTUAL_STORE=0 ORCA_BUILD_OUTPUT_CACHE=0 HUSKY=0
export ORCA_SKIP_DEV_CLI_INSTALL=1 ORCA_BACKGROUND_LAUNCH=1
export ORCA_USER_DATA_PATH="$orca_audit_dir/profile-never-launch"
export CSC_IDENTITY_AUTO_DISCOVERY=false CSC_NAME=- ORCA_COMPUTER_MACOS_SIGN_IDENTITY=-
unset CSC_LINK CSC_KEY_PASSWORD WIN_CSC_LINK WIN_CSC_KEY_PASSWORD
unset ORCA_MAC_RELEASE ORCA_MAC_HOURLY ORCA_MAC_ADHOC ORCA_WIN_HOURLY ORCA_WIN_ADHOC
unset ORCA_WINDOWS_SIGNING_PROVIDER

corepack enable --install-directory "$orca_audit_dir/bin"
pnpm --version
pnpm install --frozen-lockfile --ignore-scripts --store-dir "$orca_audit_dir/cache/pnpm-store"
pnpm -C mobile install --frozen-lockfile --ignore-scripts --store-dir "$orca_audit_dir/cache/pnpm-store"
pnpm rebuild bun --store-dir "$orca_audit_dir/cache/pnpm-store"
pnpm run postinstall
pnpm -C mobile run postinstall
```

macOS 单架构应用包含可能仍为 universal 的 Swift helper。以下复用官方资产和 native 脚本，单独指向测试打包配置。测试配置不注册 URL scheme，不生成供给发布配置，保留底层签名、依赖和打包检查；包内可执行文件仍叫 Orca。不要启动测试包，现有运行时仍含官方更新策略和部分 helper 代码身份。官方打包器的 native smoke 若运行，只探测该工作树制品及隔离临时数据。此版本本地配置允许省略正式 CI 的 orcad 全平台部署模板和 Bun AOT，因此这两项也不构成生产验收。

```sh
pnpm run build:desktop:assets
# 在并行资源有限的机器上，先逐个跑 Mach-O helper。
for target in computer keyboard-layout notification-status process-footprint menu-bar socket-owner; do
  node "config/scripts/native-build/macos/build-$target-macos.mjs"
done
node config/scripts/native-build/build-worktree-cow-clone.mjs
pnpm run ensure:electron-runtime
ORCA_PERSONAL_VALIDATION_PLATFORM=darwin \
  ORCA_LOCAL_BUILD_VERSION=1.4.327-validation.1 \
  ORCA_BUILD_COMMIT="$(git rev-parse 'v1.4.327^{commit}')" \
  node node_modules/electron-builder/cli.js \
  --config config/electron-builder-personal-validation.config.cjs --mac dmg zip --arm64 --publish never
```

已缓存同版本、同架构 Electron ZIP 时，校验其 SHA-256 等于 `node_modules/electron/checksums.json` 后，可用 `"--config.electronDist=$orca_electron_zip"` 指向缓存文件，避免第二次下载。仅当原生探测已通过时可加 `ORCA_REUSE_PREPARED_NATIVE_RUNTIME=1` 复用同 host/arch 的编译。

Windows 项验证 `win32/x64` 的实际打包入口。上游拒绝在 macOS 编译所需 launcher，不能用 macOS addon 或未补齐的 NSIS 冒充成功。下一次用同一源码在隔离的 Windows x64 主机或 VM 安装 Node 24、固定 pnpm/Bun、VS Build Tools、Python 3 和 Rust MSVC，复现下面原生入口后再验证 PE、安装器和解包载荷。Apple Silicon Mac 上的 Windows ARM 虚拟机若使用 x64 模拟则属另外一条待验证路径。

```sh
node config/scripts/native-build/windows/build-windows-cli-launcher.mjs --arch x64
ORCA_PERSONAL_VALIDATION_PLATFORM=win32 \
  node node_modules/electron-builder/cli.js \
  --config config/electron-builder-personal-validation.config.cjs --win nsis --x64 --publish never
```

### 制品验收标准

- macOS：`file` 或 `lipo -archs` 验证主程序、`.node`、终端 host 和 Swift helper 的 arm64 slice。检查 `CFBundleIdentifier` 和辅助进程签名，`codesign --verify --deep --strict`、`hdiutil verify`、`unzip -t`，再记 SHA-256。运行和权限验证留给单独的测试环境。
- Windows：用 `file` 或 PE header 读取确认 unpacked 的 `Orca.exe`、`orca.exe`、`orca-agent-hook.exe`、terminal host 与 addon 都是 AMD64，再查 NSIS 内部 x64 payload。安装器外壳的机器字段不能代表其 payload。真实安装、终端和更新需 Windows 环境。

## 实际结果

### macOS arm64 · 通过隔离打包

- 移动端锁文件首次安装传输停滞，用固定锁文件、`--prefer-offline --network-concurrency=8` 和已有缓存重试成功。随后运行 mobile 的显式 `postinstall`，生成 KaTeX 与终端 CSS 等文件。Node-gyp 的带空格头文件路径改为无空格临时路径后，ShipIt、菜单快捷键和历史手势三个 addon 全部编译成功。
- 旧打包尝试发现 electron-builder 26.15.3 将 `-` 匹配到本机另一个带连字符的自签身份。已中止该尝试并弃置其不完整产物。验证配置的签名 hook 直接用 `@electron/osx-sign` 的 Ad hoc 模式签署并在打包前检查实际签名。`mac-arm64-package-adhoc.log` 仍可显示 builder 选择的身份，成品以 `codesign` 的实际输出为准。未修改钥匙串信任。
- `Orca.app` 的 ID 为 `io.github.zhaowendao2005.orca.validation`，版本 `1.4.327-validation.1`，无 URL scheme、无 `app-update.yml`。主包、Orca Agents、Computer Use、Menu Bar 均为 Ad hoc，辅助应用后两者仍有上游 bundle ID，禁止把这组测试包用于生产并行安装。
- `lipo -verify_arch arm64` 验过主程序、Node/Orca Agents、终端 host、sidecar、journal 锁、`node-pty`、上述三个 addon 和 Swift helper。打包器的隔离终端 smoke 成功开出 PTY，分发版 mobile web 资源检查通过。没有启动桌面程序或运行安装流程。
- `codesign --verify --deep --strict`、`hdiutil verify`、`unzip -tq` 均通过。输出为 `dist/personal-local-validation/mac-arm64` 下的 `orca-validation-1.4.327-validation.1-arm64.dmg`、同名 ZIP、blockmap 和 `SHA256SUMS.txt`。使用 `shasum -a 256 -c SHA256SUMS.txt` 核对成品。日志在同输出根的 `logs/`。
- 当前结果覆盖编译、签名、包完整性和构建器的隔离 helper 探测，不覆盖固定签名、TCC 匹配、自动更新、公证、生产安装和 GUI，也没有运行完整类型检查或应用回归。

### Windows x64 · 实际打包入口阻塞

- `win-x64-package.log` 确认 electron-builder 进入 `--win nsis --x64` 的 `beforePack`。上游检查拒绝缺失的 Windows x64 原生载荷，包括 notifications、power、registry、security、parcel watcher、Windows process tree 和 koffi。
- 单独试跑 `build-windows-cli-launcher.mjs --arch x64` 也被 `windows-rust-executable-build.mjs:71–73` 拒绝，因上游要求 Windows 宿主来编译 Rust launcher 和相关组件。此机的 Rust GNU 目标不能代替脚本要求的 MSVC 目标及 Windows addon 重编译。
- 没有输出 NSIS 或可验的 PE。可用 Windows x64 隔离环境接续，保留上游全部校验，在本地验证，不需要 GitHub Actions。
