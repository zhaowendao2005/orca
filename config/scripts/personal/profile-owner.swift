import AppKit
import Darwin

func refuse(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func isCurrentUserProcess(_ pid: pid_t) -> Bool {
    guard pid > 1 else { return false }
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return false }
    return info.pbi_pid == UInt32(pid) && info.pbi_uid == getuid()
}

func terminateApp(_ app: NSRunningApplication, timeoutSeconds: Double) {
    if app.isTerminated { return }
    _ = app.terminate()
    let gracefulDeadline = Date().addingTimeInterval(timeoutSeconds)
    while !app.isTerminated && Date() < gracefulDeadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
    }
    if !app.isTerminated {
        _ = app.forceTerminate()
        let forceDeadline = Date().addingTimeInterval(3)
        while !app.isTerminated && Date() < forceDeadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
    }
    if !app.isTerminated && isCurrentUserProcess(app.processIdentifier) {
        _ = kill(app.processIdentifier, SIGKILL)
        let killDeadline = Date().addingTimeInterval(2)
        while !app.isTerminated && Date() < killDeadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
    }
}

func terminatePid(_ pid: pid_t) {
    guard isCurrentUserProcess(pid) else { return }
    if let app = NSRunningApplication(processIdentifier: pid) {
        terminateApp(app, timeoutSeconds: 8)
        return
    }
    _ = kill(pid, SIGTERM)
    let deadline = Date().addingTimeInterval(5)
    while isCurrentUserProcess(pid) && Date() < deadline {
        usleep(100_000)
    }
    if isCurrentUserProcess(pid) {
        _ = kill(pid, SIGKILL)
        let killDeadline = Date().addingTimeInterval(2)
        while isCurrentUserProcess(pid) && Date() < killDeadline {
            usleep(50_000)
        }
    }
}

let args = CommandLine.arguments
guard args.count >= 4, let pid = Int32(args[2]), pid >= 0 else {
    refuse("无效的切换请求")
}
let action = args[1]
let test = args[3] == "isolated"
let home = FileManager.default.homeDirectoryForCurrentUser
let bundle = test
    ? home.appendingPathComponent("Applications/Orca.app")
    : URL(fileURLWithPath: "/Applications/Orca.app")
let identifier = test ? "io.github.zhaowendao2005.orca.profile-standin" : "com.stablyai.orca"

if action == "restore" {
    let running = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
    guard running.isEmpty, FileManager.default.fileExists(atPath: bundle.path) else {
        exit(0)
    }
    if test {
        let child = Process()
        child.executableURL = bundle.appendingPathComponent("Contents/MacOS/Orca")
        child.standardInput = FileHandle.nullDevice
        child.standardOutput = FileHandle.nullDevice
        child.standardError = FileHandle.nullDevice
        try child.run()
        exit(0)
    }
    let config = NSWorkspace.OpenConfiguration()
    config.activates = false
    NSWorkspace.shared.openApplication(at: bundle, configuration: config) { app, error in
        if let error {
            refuse("无法恢复原实例: \(error.localizedDescription)")
        }
        exit(app == nil ? 1 : 0)
    }
    RunLoop.main.run()
}

if action == "inspect" {
    exit(0)
}

if action == "quit" {
    if pid > 0 && pid != getpid() {
        terminatePid(pid)
    }
    for app in NSRunningApplication.runningApplications(withBundleIdentifier: identifier) {
        if app.processIdentifier != getpid() {
            terminateApp(app, timeoutSeconds: 8)
        }
    }
    exit(0)
}

refuse("未知操作: \(action)")
