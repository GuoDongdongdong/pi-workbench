import AppKit

@MainActor
final class WorkbenchLauncher: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private var service: Process?
    private var lifetime: Pipe?
    private var output: Pipe?
    private var browser: Process?
    private var ready = false
    private var quitting = false
    private var outputBuffer = Data()
    private var startupError: String?
    private let statusItem = NSMenuItem(title: "正在启动工作台…", action: nil, keyEquivalent: "")
    private let openItem = NSMenuItem(title: "在浏览器中打开", action: #selector(openBrowser), keyEquivalent: "o")

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.applicationIconImage = makeIcon()
        let appMenu = NSMenu(title: "Pi 工作台")
        appMenu.addItem(statusItem)
        openItem.target = self
        appMenu.addItem(openItem)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出 Pi 工作台", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let root = NSMenu()
        let heading = NSMenuItem()
        heading.submenu = appMenu
        root.addItem(heading)
        NSApp.mainMenu = root
        startService()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if ready { openBrowser() }
        return false
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        let item = menu.addItem(withTitle: "在浏览器中打开", action: #selector(openBrowser), keyEquivalent: "")
        item.target = self
        return menu
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        item.action != #selector(openBrowser) || (ready && browser == nil && !quitting)
    }

    private func startService() {
        let input = Pipe()
        let messages = Pipe()
        guard let child = makeProcess(["app"]) else {
            showError("启动器配置不完整，请重新安装 Pi 工作台。")
            NSApp.terminate(nil)
            return
        }
        child.standardInput = input
        child.standardOutput = messages
        lifetime = input
        output = messages
        service = child
        messages.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { return }
            DispatchQueue.main.async { self?.receive(data) }
        }
        child.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { self?.serviceExited() }
        }
        do {
            try child.run()
        } catch {
            disposeService()
            showError("无法启动 Node.js 或 Pi。请确认它们仍在安装时的位置。")
            NSApp.terminate(nil)
        }
    }

    private func receive(_ data: Data) {
        guard !ready, !quitting, service != nil else { return }
        outputBuffer.append(data)
        while let newline = outputBuffer.firstIndex(of: 10) {
            let line = String(decoding: outputBuffer[..<newline], as: UTF8.self)
            outputBuffer.removeSubrange(...newline)
            if line == "PI_WORKSPACE_WAITING" {
                statusItem.title = "等待旧工作台完成当前任务…"
            } else if line == "PI_WORKSPACE_READY" {
                ready = true
                statusItem.title = "工作台正在运行：localhost:3142"
                openBrowser()
            } else if line.hasPrefix("PI_WORKSPACE_ERROR:") && startupError == nil {
                let body = line.dropFirst("PI_WORKSPACE_ERROR:".count)
                startupError = try? JSONDecoder().decode(String.self, from: Data(body.utf8))
            }
        }
    }

    @objc private func openBrowser() {
        guard ready, !quitting, browser == nil, let child = makeProcess(["link"]) else { return }
        browser = child
        child.terminationHandler = { [weak self] process in
            let failed = process.terminationStatus != 0
            DispatchQueue.main.async {
                guard let self else { return }
                self.browser = nil
                if failed && self.ready && !self.quitting {
                    self.showError("未能打开浏览器。请重试「在浏览器中打开」，或访问 localhost:3142。")
                }
            }
        }
        do {
            try child.run()
        } catch {
            browser = nil
            showError("无法打开浏览器，请访问 localhost:3142。")
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard service != nil else { return .terminateNow }
        if quitting { return .terminateLater }
        if ready {
            let alert = NSAlert()
            alert.messageText = "退出 Pi 工作台？"
            alert.informativeText = "退出会停止正在运行的会话。已保存的历史不会被删除。"
            alert.addButton(withTitle: "退出")
            alert.addButton(withTitle: "继续使用").keyEquivalent = "\u{1b}"
            guard alert.runModal() == .alertFirstButtonReturn else { return .terminateCancel }
            // A process can exit while the confirmation is open.
            guard service != nil else { return .terminateNow }
        }
        quitting = true
        statusItem.title = "正在关闭工作台…"
        // Closing the lifetime pipe also handles Force Quit without leaving Node and Pi behind.
        try? lifetime?.fileHandleForWriting.close()
        return .terminateLater
    }

    private func serviceExited() {
        let wasReady = ready
        disposeService()
        if quitting {
            NSApp.reply(toApplicationShouldTerminate: true)
        } else {
            showError(startupError ?? (wasReady ? "本地服务已停止。请重新打开 Pi 工作台。" : "无法启动工作台。请确认 3142 端口空闲，且项目和 Pi CLI 仍可用。"))
            NSApp.terminate(nil)
        }
    }

    private func disposeService() {
        output?.fileHandleForReading.readabilityHandler = nil
        try? lifetime?.fileHandleForWriting.close()
        output = nil
        lifetime = nil
        service = nil
        ready = false
    }

    private func makeProcess(_ arguments: [String]) -> Process? {
        let info = Bundle.main.infoDictionary
        guard let node = info?["PiNode"] as? String,
              let cli = info?["PiCLI"] as? String,
              let script = info?["PiWorkspaceScript"] as? String,
              let project = info?["PiProjectDirectory"] as? String,
              let path = info?["PiPath"] as? String else { return nil }
        let child = Process()
        child.executableURL = URL(fileURLWithPath: node)
        child.currentDirectoryURL = URL(fileURLWithPath: project, isDirectory: true)
        child.arguments = [script] + arguments + (arguments == ["app"] ? [cli] : [])
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = path
        if let agent = info?["PiAgentDirectory"] as? String {
            environment["PI_CODING_AGENT_DIR"] = agent
        }
        child.environment = environment
        child.standardOutput = FileHandle.nullDevice
        child.standardError = FileHandle.nullDevice
        return child
    }

    private func showError(_ message: String) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = "Pi 工作台"
        alert.informativeText = message
        alert.runModal()
    }

    private func makeIcon() -> NSImage {
        NSImage(size: NSSize(width: 128, height: 128), flipped: false) { frame in
            let tile = frame.insetBy(dx: 8, dy: 8)
            NSColor(calibratedRed: 0.29, green: 0.26, blue: 0.72, alpha: 1).setFill()
            NSBezierPath(roundedRect: tile, xRadius: 25, yRadius: 25).fill()
            let glyph = NSAttributedString(string: "π", attributes: [
                .font: NSFont.systemFont(ofSize: 78, weight: .medium), .foregroundColor: NSColor.white,
            ])
            glyph.draw(at: NSPoint(x: tile.midX - glyph.size().width / 2, y: tile.midY - glyph.size().height / 2 + 4))
            return true
        }
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let launcher = WorkbenchLauncher()
    app.setActivationPolicy(.regular)
    app.delegate = launcher
    withExtendedLifetime(launcher) { app.run() }
}
