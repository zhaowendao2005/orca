import AppKit
import Security
import LocalAuthentication

func refuse(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 5, let pid = Int32(args[2]), pid >= 0 else { refuse("无效的切换请求") }
let test = args[3] == "isolated"
let home = FileManager.default.homeDirectoryForCurrentUser
let bundle = test ? home.appendingPathComponent("Applications/Orca.app") : URL(fileURLWithPath: "/Applications/Orca.app")
let identifier = test ? "io.github.zhaowendao2005.orca.profile-standin" : "com.stablyai.orca"
let signer = test ? "certificate leaf = H\"61746F74008AE323C7F46318C714F103A9683CB0\"" : "anchor apple generic and certificate leaf[subject.OU] = \"6CX3WHS9HZ\""
let rule = "identifier \"\(identifier)\" and \(signer)"
var requirement: SecRequirement?
var code: SecStaticCode?
guard bundle.resolvingSymlinksInPath().path == bundle.path,
      SecRequirementCreateWithString(rule as CFString, [], &requirement) == errSecSuccess,
      let requirement,
      SecStaticCodeCreateWithPath(bundle as CFURL, [], &code) == errSecSuccess,
      let code, SecStaticCodeCheckValidity(code, [], requirement) == errSecSuccess
else { refuse("生产版路径、签名或发布者不匹配") }

let running = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
if args[1] == "restore" {
    guard running.isEmpty else { refuse("已有生产实例，未重复启动") }
    if test {
        let child = Process()
        child.executableURL = bundle.appendingPathComponent("Contents/MacOS/Orca")
        child.standardInput = FileHandle.nullDevice
        child.standardOutput = FileHandle.nullDevice
        child.standardError = FileHandle.nullDevice
        try child.run()
    } else {
        let config = NSWorkspace.OpenConfiguration()
        config.activates = false
        NSWorkspace.shared.openApplication(at: bundle, configuration: config) { app, error in
            guard error == nil, app?.bundleURL?.path == bundle.path else { refuse("无法恢复原生产实例") }
            exit(0)
        }
        RunLoop.main.run()
    }
    exit(0)
}
if !test {
    let context = LAContext()
    context.interactionNotAllowed = true
    let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "orca Safe Storage",
        kSecReturnAttributes as String: true,
        kSecUseAuthenticationContext as String: context
    ]
    guard SecItemCopyMatching(query as CFDictionary, nil) == errSecSuccess else {
        refuse("无法确认官方版钥匙串，请先解锁并启动官方版")
    }
}
if pid == 0 {
    guard running.isEmpty else { refuse("生产实例仍在运行或没有可验证的目录锁") }
    exit(0)
}
func processStart(_ pid: pid_t) -> UInt64 {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
          info.pbi_pid == UInt32(pid), info.pbi_uid == getuid(), info.pbi_start_tvsec > 0
    else { refuse("无法验证生产进程的用户和启动时间") }
    return info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec
}

let started = processStart(pid)
// The desktop lock stores ps lstart in milliseconds, rounded down to the second.
guard let recorded = Double(args[4]), recorded.isFinite, recorded > 0,
      floor(recorded / 1000) == Double(started / 1_000_000) else {
    refuse("生产版启动时间与目录锁不匹配")
}
var guest: SecCode?
guard running.count == 1, let app = running.first,
      app.processIdentifier == pid, app.bundleURL?.path == bundle.path,
      app.executableURL?.path == bundle.appendingPathComponent("Contents/MacOS/Orca").path,
      SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid: pid] as CFDictionary, [], &guest) == errSecSuccess,
      let guest, SecCodeCheckValidity(guest, [], requirement) == errSecSuccess
else { refuse("目录锁与运行中的生产实例不一致，请手动检查") }
guard !app.isTerminated, processStart(pid) == started else { refuse("生产进程已更换") }
if args[1] == "quit" {
    guard app.terminate() else { refuse("生产版拒绝退出，未强制结束") }
    let deadline = Date().addingTimeInterval(20)
    while !app.isTerminated && Date() < deadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
    }
    guard app.isTerminated else { refuse("生产版尚未退出，请保存任务后重试") }
}
