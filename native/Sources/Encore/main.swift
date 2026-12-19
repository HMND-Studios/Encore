import Foundation
import AppKit
import SystemConfiguration
import WebKit
import UniformTypeIdentifiers

// MARK: - Silent-Key NSWindow Subclass (Prevents macOS NSBeep() on gameplay keys!)

final class EncoreWindow: NSWindow {
    override func keyDown(with event: NSEvent) {
        // Swallow unhandled key presses cleanly instead of calling super.keyDown -> NSBeep()
    }

    override func noResponder(for eventSelector: Selector) {
        // Prevent AppKit's default NSBeep() when a gameplay key isn't consumed by a text field
        if eventSelector == #selector(NSResponder.keyDown(with:)) {
            return
        }
        super.noResponder(for: eventSelector)
    }
}

// MARK: - Drag-and-Drop WKWebView Subclass

final class EncoreWebView: WKWebView {
    var onAudioFilesDropped: (([URL]) -> Void)?

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        registerForDraggedTypes([.fileURL])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) not supported")
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        // Keep standard Cmd menu shortcuts (Cmd+Q, Cmd+O, Cmd+F, Cmd+C/V/X/A, Ctrl+Cmd+F) working
        let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if mods.contains(.command) {
            return super.performKeyEquivalent(with: event)
        }
        return false
    }

    override func doCommand(by selector: Selector) {
        // Suppress macOS NSBeep() on WebKit noop: when gameplay keys are pressed outside text inputs
        if selector == Selector(("noop:")) {
            return
        }
        super.doCommand(by: selector)
    }

    override func noResponder(for eventSelector: Selector) {
        if eventSelector == #selector(NSResponder.keyDown(with:)) || eventSelector == Selector(("noop:")) {
            return
        }
        super.noResponder(for: eventSelector)
    }

    var onAudioDrag: ((Bool) -> Void)?
    private var draggingAudio = false

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        draggingAudio = !extractAudioURLs(from: sender).isEmpty
        guard draggingAudio else { return super.draggingEntered(sender) }
        onAudioDrag?(true)
        return .copy
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        draggingAudio ? .copy : super.draggingUpdated(sender)
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        guard draggingAudio else { return super.draggingExited(sender) }
        draggingAudio = false
        onAudioDrag?(false)
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        draggingAudio || super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = extractAudioURLs(from: sender)
        if draggingAudio { onAudioDrag?(false) }
        draggingAudio = false
        guard !urls.isEmpty else { return super.performDragOperation(sender) }
        onAudioFilesDropped?(urls)
        return true
    }

    private func extractAudioURLs(from info: NSDraggingInfo) -> [URL] {
        let items = info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
        return (items as? [URL] ?? []).filter(LocalTrackEngine.isAudioFile)
    }
}

// MARK: - Application Delegate & JS <-> Swift Bridge

final class EncoreAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    private var window: NSWindow!
    private var webView: EncoreWebView!
    private let localEngine = LocalTrackEngine()
    private let liveTap = ProcessAudioTapManager()
    private let computerName = SCDynamicStoreCopyComputerName(nil, nil) as String? ?? "Encore Mac"
    private lazy var stageLink = StageLinkServer(name: computerName) { [weak self] event in
        guard let self, self.isWebReady else { return }
        self.pushToJS(function: "__onNativeStageLink", payload: event)
    }
    private let controllerManager = ControllerManager()
    private let nowPlayingMonitor = NowPlayingMonitor()
    private let concertTicket = ConcertTicketPresenter()
    private var artworkTask: Task<Void, Never>?

    private let engineQueue = DispatchQueue(label: "com.hmndstudios.encore.playback", qos: .userInitiated)
    private var session = PlaybackSession()
    private var telemetryPending = false
    private var telemetryTimer: Timer?
    private let encoder = JSONEncoder()
    private var isWebReady = false
    private var readyForFiles = false
    private var pendingAudioURLs: [URL] = []
    private var challengeReady = false
    private var pendingChallenge: String?

    func application(_ application: NSApplication, open urls: [URL]) {
        handleOpenedAudioFiles(urls)
        for url in urls { handleChallengeURL(url) }
    }

    private func handleOpenedAudioFiles(_ urls: [URL]) {
        let audio = urls.filter(LocalTrackEngine.isAudioFile)
        guard !audio.isEmpty else { return }
        guard readyForFiles else {
            pendingAudioURLs.append(contentsOf: audio)
            return
        }
        handleImportedURLs(audio)
    }

    private func handleChallengeURL(_ url: URL) {
        guard let code = ConcertTicket.challengeCode(from: url) else { return }
        pendingChallenge = code
        deliverPendingChallenge()
    }

    private func deliverPendingChallenge() {
        guard challengeReady, let code = pendingChallenge else { return }
        pendingChallenge = nil
        webView.callAsyncJavaScript("window.__onNativeChallenge?.(code)", arguments: ["code": code],
                                    in: nil, in: .page, completionHandler: nil)
    }

    func windowDidResignKey(_ notification: Notification) {
        engineQueue.async { [localEngine] in localEngine.stopMenuAudio() }
    }

    func applicationDidHide(_ notification: Notification) {
        engineQueue.async { [localEngine] in localEngine.stopMenuAudio() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenuBar()
        setupWindowAndWebView()
        setupCallbacks()
        startTelemetryPump()

        // Optional automated screenshot capture for visual verification (--capture-screenshot <path> [--capture-mode <mode>])
        let args = CommandLine.arguments
        if let idx = args.firstIndex(of: "--capture-screenshot"), idx + 1 < args.count {
            let outPath = args[idx + 1]
            let captureMode: String
            if let mIdx = args.firstIndex(of: "--capture-mode"), mIdx + 1 < args.count {
                captureMode = args[mIdx + 1]
            } else if args.contains("--capture-gameplay") {
                captureMode = "gameplay"
            } else {
                captureMode = "menu"
            }

            DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) { [weak self] in
                guard let self = self else { return }
                if captureMode == "menu" {
                    self.captureWindowScreenshot(to: outPath, mode: "menu")
                } else {
                    self.webView.evaluateJavaScript("window.__encoreDebugMode && window.__encoreDebugMode('\(captureMode)')", completionHandler: nil)
                    let waitSec: Double = (captureMode == "gameplay" || captureMode == "practice" || captureMode == "bre" || captureMode == "apple_music") ? 2.8 : 1.0
                    DispatchQueue.main.asyncAfter(deadline: .now() + waitSec) {
                        self.captureWindowScreenshot(to: outPath, mode: captureMode)
                    }
                }
            }
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        stageLink.stop(synchronously: true)
        controllerManager.setFeedback(.off)
        telemetryTimer?.invalidate()
        session.cancel()
        nowPlayingMonitor.stop()
        engineQueue.sync {
            liveTap.stop()
            localEngine.stop()
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    private func resolveWebRoot() -> URL {
        if let resURL = Bundle.main.resourceURL?.appendingPathComponent("web"),
           FileManager.default.fileExists(atPath: resURL.appendingPathComponent("index.html").path) {
            return resURL
        }
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let distBundle = cwd.appendingPathComponent("Encore.app/Contents/Resources/web")
        if FileManager.default.fileExists(atPath: distBundle.appendingPathComponent("index.html").path) {
            return distBundle
        }
        return cwd.appendingPathComponent("web")
    }

    @objc private func openSettings() {
        webView?.evaluateJavaScript("window.__onNativeSettings?.()", completionHandler: nil)
    }

    private func setupMenuBar() {
        let mainMenu = NSMenu()
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)

        let appMenu = NSMenu(title: "Encore")
        appMenu.addItem(withTitle: "About Encore", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Settings…", action: #selector(openSettings), keyEquivalent: ",").target = self
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Import Audio Track...", action: #selector(openAudioFileDialog), keyEquivalent: "o")
        appMenu.addItem(withTitle: "Scan Music Folder for Tour...", action: #selector(openMusicFolderDialog), keyEquivalent: "f")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit Encore", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit

        let viewItem = NSMenuItem()
        mainMenu.addItem(viewItem)
        let viewMenu = NSMenu(title: "View")
        let fsItem = NSMenuItem(title: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fsItem.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fsItem)
        viewItem.submenu = viewMenu

        NSApp.mainMenu = mainMenu
    }

    private func setupWindowAndWebView() {
        let screenRect = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        var winWidth = min(1440.0, screenRect.width * 0.92)
        var winHeight = min(900.0, screenRect.height * 0.90)
        let args = CommandLine.arguments
        if let sIdx = args.firstIndex(of: "--window-size"), sIdx + 1 < args.count {
            let parts = args[sIdx + 1].split(separator: "x")
            if parts.count == 2, let w = Double(parts[0]), let h = Double(parts[1]) {
                winWidth = max(1024.0, w)
                winHeight = max(680.0, h)
            }
        }
        let winRect = NSRect(
            x: screenRect.midX - winWidth / 2,
            y: screenRect.midY - winHeight / 2,
            width: winWidth,
            height: winHeight
        )

        window = EncoreWindow(
            contentRect: winRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "Encore"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isMovableByWindowBackground = false
        window.backgroundColor = NSColor(calibratedRed: 0.04, green: 0.04, blue: 0.06, alpha: 1.0)
        window.minSize = NSSize(width: 1024, height: 680)
        window.collectionBehavior = [.fullScreenPrimary]
        window.delegate = self
        if !args.contains("--window-size") && !args.contains("--capture-screenshot") {
            window.setFrameAutosaveName("EncoreMainWindow")
        }

        let config = WKWebViewConfiguration()
        // The opening sting and controller-driven previews have no DOM click.
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "encore")
        config.setURLSchemeHandler(EncoreSchemeHandler(webRootURL: resolveWebRoot()), forURLScheme: "encore")
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        webView = EncoreWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.onAudioFilesDropped = { [weak self] urls in
            self?.handleOpenedAudioFiles(urls)
        }
        webView.onAudioDrag = { [weak self] active in
            self?.pushToJS(function: "__onNativeAudioDrag", payload: active)
        }

        let captureMode = args.contains("--capture-screenshot")
        window.contentView?.addSubview(webView)
        if captureMode && !args.contains("--foreground") {
            window.hasShadow = false
            window.isOpaque = false
            window.alphaValue = 0.001
            window.ignoresMouseEvents = true
            window.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
            window.orderFrontRegardless()
        } else {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }

        if let startURL = URL(string: "encore://app/index.html") {
            webView.load(URLRequest(url: startURL))
        }
    }

    private func setupCallbacks() {
        controllerManager.onEvent = { [weak self] payload in
            guard let self = self, self.isWebReady else { return }
            self.pushToJS(function: "__onNativeController", payload: payload)
        }
        nowPlayingMonitor.onNowPlayingChanged = { [weak self] info in
            guard let self = self, self.isWebReady else { return }
            if let info = info {
                self.pushToJS(function: "__onNativeNowPlaying", payload: info)
            } else {
                self.webView.evaluateJavaScript("window.__onNativeNowPlaying && window.__onNativeNowPlaying(null);", completionHandler: nil)
            }
        }
    }

    private func startTelemetryPump() {
        telemetryTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            guard let self, self.isWebReady, !self.telemetryPending,
                  let mode = self.session.mode, let ticket = self.session.ticket else { return }
            self.telemetryPending = true
            self.engineQueue.async { [localEngine = self.localEngine, liveTap = self.liveTap] in
                let snapshot = mode == .local ? localEngine.collectTelemetry() : liveTap.collectTelemetry()
                DispatchQueue.main.async {
                    self.telemetryPending = false
                    guard self.session.ticket === ticket else { return }
                    self.pushToJS(function: "__onNativeTelemetry", payload: snapshot)
                    if snapshot.finished { self.stopPlayback(reqId: nil) }
                }
            }
        }
        RunLoop.main.add(telemetryTimer!, forMode: .common)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        isWebReady = true
        let ctrlPayload = ControllerEventPayload(
            type: "connected",
            controllers: controllerManager.connectedControllersInfo(),
            button: nil, pressed: nil, value: nil, whammy: nil
        )
        pushToJS(function: "__onNativeController", payload: ctrlPayload)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        stageLink.stop()
        isWebReady = false
        readyForFiles = false
        challengeReady = false
        stopPlayback(reqId: nil)
        webView.reload()
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        stageLink.stop()
        isWebReady = false
        readyForFiles = false
        challengeReady = false
        artworkTask?.cancel()
        stopPlayback(reqId: nil)
    }

    /// One FIFO owns both playback graphs. Never block AppKit on analysis or
    /// ask an old completion to stop a newer song.
    private func launch<Value: Encodable>(
        reqId: Int?, mode: PlaybackSession.Mode, sourceId: String? = nil,
        prepare: @escaping (PlaybackTicket) throws -> Value
    ) {
        guard let ticket = session.begin() else {
            respondError(reqId: reqId, message: "A song is already loading or playing.")
            return
        }
        engineQueue.async { [localEngine, liveTap] in
            do {
                try ticket.check()
                localEngine.stopMenuAudio()
                let value = try prepare(ticket)
                try ticket.check()
                DispatchQueue.main.async {
                    guard self.session.activate(mode, ticket: ticket) else {
                        self.respondError(reqId: reqId, message: "Launch cancelled.")
                        return
                    }
                    self.respond(reqId: reqId, value: value)
                    if let sourceId { self.nowPlayingMonitor.select(sourceId: sourceId, ticket: ticket) }
                }
            } catch {
                liveTap.stop()
                localEngine.stop()
                DispatchQueue.main.async {
                    if self.session.ticket === ticket { self.session.cancel() }
                    self.respondError(reqId: reqId, message: error.localizedDescription)
                }
            }
        }
    }

    private func stopPlayback(reqId: Int?) {
        controllerManager.setFeedback(.off)
        if session.mode == .live { artworkTask?.cancel() }
        session.cancel()
        nowPlayingMonitor.stop()
        engineQueue.async { [localEngine, liveTap] in
            liveTap.stop()
            localEngine.stop()
            DispatchQueue.main.async { self.respond(reqId: reqId, value: ["ok": true]) }
        }
    }

    private func changePlayback(reqId: Int?, _ change: @escaping () throws -> Void) {
        engineQueue.async {
            do {
                try change()
                if let reqId {
                    DispatchQueue.main.async { self.respond(reqId: reqId, value: ["ok": true]) }
                }
            } catch {
                DispatchQueue.main.async { self.respondError(reqId: reqId, message: error.localizedDescription) }
            }
        }
    }

    // MARK: - JS -> Swift Message Router

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.request.url?.scheme == "encore",
              message.frameInfo.request.url?.host == "app",
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }
        let reqId = body["reqId"] as? Int
        let payload = body["payload"] as? [String: Any] ?? [:]

        switch action {
        case "stageLink":
            switch payload["command"] as? String {
            case "start": stageLink.start()
            case "stop": stageLink.stop()
            default: stageLink.command(payload)
            }
        case "challengeReady":
            challengeReady = true
            deliverPendingChallenge()

        case "legacySave":
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let result = Result { try LegacySave.read() }
                DispatchQueue.main.async { [weak self] in
                    switch result {
                    case .success(let values): self?.respond(reqId: reqId, value: values)
                    case .failure: self?.respondError(reqId: reqId, message: "Could not read the earlier Encore save.")
                    }
                }
            }

        case "getInitialState":
            let tracks = localEngine.getAllTracks()
            let apps = liveTap.listAudioApps()
            let ctrls = controllerManager.connectedControllersInfo()
            struct InitResp: Codable {
                let tracks: [TrackInfo]
                let audioApps: [AudioSourceApp]
                let controllers: [ControllerInfo]
                let platform: String
            }
            respond(reqId: reqId, value: InitResp(tracks: tracks, audioApps: apps, controllers: ctrls, platform: "macos-native"))

            readyForFiles = true
            handleOpenedAudioFiles(pendingAudioURLs)
            pendingAudioURLs.removeAll()

        case "startCalibrationTrack":
            guard window.isKeyWindow, !NSApp.isHidden else {
                respondError(reqId: reqId, message: "Encore is not in the foreground.")
                return
            }
            engineQueue.async { [localEngine] in
                do {
                    let start = try localEngine.startCalibrationTrack()
                    DispatchQueue.main.async {
                        self.respond(reqId: reqId, value: ["start": start, "hostTime": AudioClock.now])
                    }
                } catch {
                    DispatchQueue.main.async { self.respondError(reqId: reqId, message: error.localizedDescription) }
                }
            }

        case "stopCalibrationTrack":
            changePlayback(reqId: reqId) { [localEngine] in localEngine.stopCalibrationTrack() }

        case "previewLocalTrack":
            guard session.ticket == nil, window.isKeyWindow, !NSApp.isHidden,
                  let id = payload["trackId"] as? String else { return }
            changePlayback(reqId: reqId) { [localEngine] in try localEngine.previewLocalTrack(id) }

        case "stopLocalPreview":
            changePlayback(reqId: reqId) { [localEngine] in localEngine.stopLocalPreview() }

        case "removeLocalTrack":
            let id = payload["trackId"] as? String ?? ""
            changePlayback(reqId: reqId) { [localEngine] in
                guard try localEngine.removeLocalTrack(id) else { throw CocoaError(.fileNoSuchFile) }
            }

        case "listAudioApps":
            respond(reqId: reqId, value: liveTap.listAudioApps())

        case "previewNowPlaying":
            let visible = window.isVisible && !window.isMiniaturized && !NSApp.isHidden
            let source = visible && session.ticket == nil ? payload["sourceId"] as? String : nil
            if source == nil && session.ticket == nil { artworkTask?.cancel() }
            nowPlayingMonitor.previewNowPlaying(sourceId: source) { [weak self] info in
                self?.respond(reqId: reqId, value: info)
            }

        case "concertTicket":
            concertTicket.present(payload, in: window) { [weak self] result in
                self?.respond(reqId: reqId, value: result)
            }

        case "trackArtwork":
            artworkTask?.cancel()
            artworkTask = Task { @MainActor in
                let trackId = payload["trackId"] as? String
                let image: String
                if let trackId, trackId.hasPrefix("local-") {
                    image = await self.localEngine.artwork(for: trackId)
                } else {
                    image = await self.nowPlayingMonitor.artwork(
                        trackId: trackId, trackKey: payload["trackKey"] as? String,
                        app: payload["app"] as? String, album: payload["album"] as? String
                    )
                }
                self.respond(reqId: reqId, value: ["artwork": Task.isCancelled ? "" : image])
            }

        case "pickAudioFile":
            openAudioFileDialogWithCompletion { [weak self] tracks in
                self?.respond(reqId: reqId, value: tracks)
            }

        case "scanMusicFolder":
            let useDefaultMusic = payload["useDefaultMusic"] as? Bool ?? false
            if useDefaultMusic {
                let musicURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Music")
                Task { @MainActor in
                    let scanned = await localEngine.scanMusicFolder(url: musicURL)
                    respond(reqId: reqId, value: scanned)
                }
            } else {
                openMusicFolderDialogWithCompletion { [weak self] scanned in
                    self?.respond(reqId: reqId, value: scanned)
                }
            }

        case "getPermissionStatus":
            nowPlayingMonitor.getPermissionStatus { [weak self] status in
                self?.respond(reqId: reqId, value: status)
            }

        case "requestAutomation":
            let source = payload["sourceId"] as? String ?? ""
            nowPlayingMonitor.requestAutomation(sourceId: source) { [weak self] result in
                self?.respond(reqId: reqId, value: result)
            }

        case "fetchAppleMusicPlaylists":
            nowPlayingMonitor.fetchAppleMusicPlaylists { [weak self] resp in
                self?.respond(reqId: reqId, value: resp)
            }

        case "loadAppleMusicPlaylistTracks":
            let playlistId = payload["playlistId"] as? String ?? "__LIBRARY__"
            let playlistName = payload["playlistName"] as? String ?? "Apple Music"
            nowPlayingMonitor.loadAppleMusicPlaylistTracks(playlistId: playlistId, playlistName: playlistName) { [weak self] resp in
                self?.respond(reqId: reqId, value: resp)
            }

        case "playAppleMusicTrack":
            let pid = payload["persistentId"] as? String ?? ""
            nowPlayingMonitor.playAppleMusicTrack(persistentId: pid) { [weak self] resp in
                self?.respond(reqId: reqId, value: resp)
            }

        case "controlExternalPlayer":
            let app = payload["app"] as? String ?? ""
            let playerAction = payload["action"] as? String ?? ""
            nowPlayingMonitor.controlExternalPlayer(app: app, action: playerAction) { [weak self] result in
                self?.respond(reqId: reqId, value: result)
            }

        case "startLocalTrack":
            let trackId = payload["trackId"] as? String ?? "demo-midnight-alley"
            let filePath = payload["filePath"] as? String
            let inst = InstrumentFocus(rawValue: payload["instrument"] as? String ?? "guitar") ?? .guitar
            let diff = DifficultyLevel(rawValue: payload["difficulty"] as? String ?? "medium") ?? .medium
            let practice = payload["practice"] as? Bool ?? false
            let rate = Float(payload["playbackRate"] as? Double ?? 1.0)
            let startSec = payload["startTime"] as? Double ?? 0.0
            let loopStart = payload["loopStart"] as? Double
            let loopEnd = payload["loopEnd"] as? Double
            let countIn = !practice && payload["localCountIn"] as? Bool == true
            let enableBRE = (payload["enableBigRockEnding"] as? Bool ?? true) && !practice

            launch(reqId: reqId, mode: .local) { [localEngine] ticket in
                let chart = try localEngine.loadAndAnalyzeTrack(
                    trackId: trackId, fallbackFilePath: filePath, instrument: inst, difficulty: diff,
                    enableBigRockEnding: enableBRE, ticket: ticket
                )
                try ticket.check()
                try localEngine.play(from: startSec, rate: rate, loopStart: loopStart, loopEnd: loopEnd, countIn: countIn)
                return chart
            }

        case "startLiveTap":
            guard let sourceId = payload["sourceId"] as? String, !sourceId.isEmpty else {
                respondError(reqId: reqId, message: "Choose an audio source before starting.")
                return
            }
            let sourceName = payload["sourceName"] as? String ?? sourceId
            let exactSync = payload["exactSync"] as? Bool ?? true
            let lookahead = payload["lookaheadSeconds"] as? Double ?? 1.85
            let inst = InstrumentFocus(rawValue: payload["instrument"] as? String ?? "guitar") ?? .guitar
            let diff = DifficultyLevel(rawValue: payload["difficulty"] as? String ?? "medium") ?? .medium
            let dynamicInt = payload["dynamicIntensity"] as? Bool ?? false

            struct LiveResp: Codable {
                let ok: Bool
                let sourceId: String
                let sourceName: String
                let exactSync: Bool
                let sampleRate: Double
                let lookaheadSeconds: Double
            }
            launch(reqId: reqId, mode: .live, sourceId: sourceId) { [liveTap] ticket in
                try liveTap.start(
                    sourceId: sourceId, sourceName: sourceName, exactSync: exactSync, lookaheadSeconds: lookahead,
                    instrument: inst, difficulty: diff, dynamicIntensity: dynamicInt, ticket: ticket
                )
                return LiveResp(
                    ok: true, sourceId: sourceId, sourceName: sourceName, exactSync: exactSync,
                    sampleRate: liveTap.sampleRate, lookaheadSeconds: liveTap.lookaheadSeconds
                )
            }

        case "updateLiveSettings":
            let inst = InstrumentFocus(rawValue: payload["instrument"] as? String ?? "guitar") ?? .guitar
            let diff = DifficultyLevel(rawValue: payload["difficulty"] as? String ?? "medium") ?? .medium
            let dyn = payload["dynamicIntensity"] as? Bool
            changePlayback(reqId: reqId) { [liveTap] in
                liveTap.updateAnalysisSettings(instrument: inst, difficulty: diff, dynamicIntensity: dyn)
            }

        case "setDynamicHeat":
            let heat = Float(payload["heat"] as? Double ?? 0.0)
            changePlayback(reqId: reqId) { [liveTap] in liveTap.setDynamicHeat(heat) }

        case "setStemActive":
            let active = payload["active"] as? Bool ?? true
            changePlayback(reqId: reqId) { [localEngine] in localEngine.setStemActive(active) }

        case "setPracticeRate":
            let rate = Float(payload["rate"] as? Double ?? 1.0)
            changePlayback(reqId: reqId) { [localEngine] in localEngine.setPlaybackRate(rate) }

        case "setPracticeLoop":
            let start = payload["loopStart"] as? Double
            let end = payload["loopEnd"] as? Double
            let seekNow = payload["seekNow"] as? Bool ?? false
            changePlayback(reqId: reqId) { [localEngine] in
                localEngine.setPracticeLoop(start: start, end: end)
                if seekNow, let start { try localEngine.seek(to: start) }
            }

        case "seekTrack":
            let time = payload["time"] as? Double ?? 0.0
            changePlayback(reqId: reqId) { [localEngine] in try localEngine.seek(to: time) }

        case "pause", "resume":
            let mode = session.mode
            changePlayback(reqId: reqId) { [localEngine, liveTap] in
                if mode == .local {
                    if action == "pause" { localEngine.pause() }
                    else { try localEngine.resume() }
                } else if mode == .live {
                    if action == "pause" { liveTap.pause() }
                    else { liveTap.resume() }
                }
            }

        case "stop":
            stopPlayback(reqId: reqId)

        case "setVolume":
            let vol = Float(payload["volume"] as? Double ?? 0.92)
            changePlayback(reqId: reqId) { [localEngine, liveTap] in
                localEngine.setVolume(vol)
                liveTap.setVolume(vol)
            }

        case "setWhammy":
            let amount = Float(payload["amount"] as? Double ?? 0.0)
            changePlayback(reqId: reqId) { [localEngine, engineQueue] in localEngine.setWhammy(amount, on: engineQueue) }

        case "controllerFeedback":
            let feedback = ControllerFeedback(rawValue: payload["state"] as? String ?? "") ?? .off
            controllerManager.setFeedback(session.mode == nil ? .off : feedback)

        case "playSFX":
            let kind = payload["kind"] as? String ?? ""
            controllerManager.playHaptic(kind: kind == "breFinish" ? "starPower" : kind)
            let isLive = session.mode == .live
            changePlayback(reqId: reqId) { [localEngine, liveTap] in
                if isLive {
                    if kind == "miss" { liveTap.triggerMissDuck() }
                    return
                }
                switch kind {
                case "miss": localEngine.playMissSFX()
                case "starPower": localEngine.playStarPowerSFX()
                case "breFinish": localEngine.playBigRockFinishSFX()
                default: break
                }
            }

        case "openAudioPrivacySettings":
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                NSWorkspace.shared.open(url)
            }
            respond(reqId: reqId, value: ["ok": true])

        case "openAutomationPrivacySettings":
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation") {
                NSWorkspace.shared.open(url)
            }
            respond(reqId: reqId, value: ["ok": true])

        case "toggleFullscreen":
            window.toggleFullScreen(nil)
            respond(reqId: reqId, value: ["ok": true])

        default:
            respondError(reqId: reqId, message: "Unknown action: \(action)")
        }
    }

    // MARK: - Native File & Folder Pickers

    @objc private func openAudioFileDialog() {
        openAudioFileDialogWithCompletion { [weak self] tracks in
            guard let self = self, !tracks.isEmpty else { return }
            self.pushToJS(function: "__onNativeTracksImported", payload: tracks)
        }
    }

    @objc private func openMusicFolderDialog() {
        openMusicFolderDialogWithCompletion { [weak self] tracks in
            guard let self = self, !tracks.isEmpty else { return }
            self.pushToJS(function: "__onNativeFolderScanned", payload: tracks)
        }
    }

    private func openAudioFileDialogWithCompletion(_ completion: @escaping ([TrackInfo]) -> Void) {
        let panel = NSOpenPanel()
        panel.title = "Import Audio Tracks into Encore"
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [UTType.mp3, UTType.wav, UTType.mpeg4Audio, UTType.aiff, UTType.audio]
        panel.beginSheetModal(for: window) { [weak self] response in
            guard let self = self, response == .OK else { completion([]); return }
            let urls = panel.urls
            Task { @MainActor in completion(await self.registerURLs(urls)) }
        }
    }

    private func openMusicFolderDialogWithCompletion(_ completion: @escaping ([TrackInfo]) -> Void) {
        let panel = NSOpenPanel()
        panel.title = "Choose Music Folder for World Tour Campaign"
        panel.prompt = "Scan Folder"
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.beginSheetModal(for: window) { [weak self] response in
            guard let self = self, response == .OK, let folderURL = panel.url else { completion([]); return }
            Task { @MainActor in completion(await self.localEngine.scanMusicFolder(url: folderURL)) }
        }
    }

    private func handleImportedURLs(_ urls: [URL]) {
        Task { @MainActor in
            let imported = await registerURLs(urls)
            if !imported.isEmpty { pushToJS(function: "__onNativeTracksImported", payload: imported) }
        }
    }

    private func registerURLs(_ urls: [URL]) async -> [TrackInfo] {
        var added: [TrackInfo] = []
        for url in urls {
            if let info = try? await localEngine.registerLocalFile(url: url, quickScan: true) {
                added.append(info)
            }
        }
        return added
    }

    // MARK: - JS Bridge Serialization

    private func respond<T: Encodable>(reqId: Int?, value: T) {
        guard let reqId = reqId,
              let data = try? encoder.encode(value),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.__resolveNativeCall && window.__resolveNativeCall(\(reqId), \(json), null);"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func respondError(reqId: Int?, message: String) {
        guard let reqId = reqId else { return }
        let escaped = (try? JSONSerialization.data(withJSONObject: [message]))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "[\"Error\"]"
        let js = "window.__resolveNativeCall && window.__resolveNativeCall(\(reqId), null, (\(escaped))[0]);"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func pushToJS<T: Encodable>(function: String, payload: T) {
        guard let data = try? encoder.encode(payload),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.\(function) && window.\(function)(\(json));"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func captureWindowScreenshot(to path: String, mode: String) {
        let prepJS = "window.__encoreForceRender && window.__encoreForceRender('\(mode)');"
        webView.evaluateJavaScript(prepJS) { _, _ in
            let config = WKSnapshotConfiguration()
            config.rect = self.webView.bounds
            self.webView.takeSnapshot(with: config) { image, _ in
                if let image = image,
                   let tiff = image.tiffRepresentation,
                   let rep = NSBitmapImageRep(data: tiff),
                   let png = rep.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: path))
                }
                NSApp.terminate(nil)
            }
        }
    }
}

// MARK: - Entry Point

let app = NSApplication.shared
let headlessCapture = CommandLine.arguments.contains("--capture-screenshot") && !CommandLine.arguments.contains("--foreground")
app.setActivationPolicy(headlessCapture ? .accessory : .regular)
let delegate = EncoreAppDelegate()
app.delegate = delegate
app.run()
