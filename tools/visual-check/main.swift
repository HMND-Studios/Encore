import AppKit
import WebKit

// Load production assets and real house charts. No persistent profile, native
// messaging handler, playing audio, Music access or capture permissions.
let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let destination = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
if CommandLine.arguments.contains("--with-music") {
    try exportHouseSet(to: destination)
}
let engine = LocalTrackEngine(loadLibrary: false)
let levels: [DifficultyLevel] = [.easy, .medium, .hard, .hard, .expert]
let charts = try zip(LocalTrackEngine.builtInDemos, levels).map { demo, level in
    try engine.loadAndAnalyzeTrack(trackId: demo.info.id, instrument: .guitar, difficulty: level)
}
let data = try JSONSerialization.jsonObject(with: JSONEncoder().encode(charts))
let mix = HouseScore(LocalTrackEngine.builtInDemos[1]).chart(for: .full, difficulty: .medium, ending: true)
let mixData = try JSONSerialization.jsonObject(with: JSONEncoder().encode(mix))
let opener = HouseScore(LocalTrackEngine.builtInDemos[0]).chart(for: .guitar, difficulty: .hard, ending: true)
let openerData = try JSONSerialization.jsonObject(with: JSONEncoder().encode(opener))
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let foreground = CommandLine.arguments.contains("--foreground")
let activity = ProcessInfo.processInfo.beginActivity(
    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
    reason: "Encore automated visual verification"
)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.preferences.inactiveSchedulingPolicy = .none
config.mediaTypesRequiringUserActionForPlayback = []
config.setURLSchemeHandler(EncoreSchemeHandler(webRootURL: folder), forURLScheme: "encore")
let probe = """
window.errors = [];
const report = (...args) => errors.push(args.join(" "));
window.addEventListener("error", e => report(e.message || e.target.src), true);
window.addEventListener("unhandledrejection", e => report(e.reason));
console.error = report;
"""
config.userContentController.addUserScript(WKUserScript(source: probe, injectionTime: .atDocumentStart, forMainFrameOnly: true))
// Snapshot tests keep rendering even if another window covers the harness.
// Otherwise WebKit pauses requestAnimationFrame midway through the replay.
final class SnapshotWindow: NSWindow {
    override var occlusionState: NSWindow.OcclusionState { .visible }
}
let window = SnapshotWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                      styleMask: .borderless, backing: .buffered, defer: false)
let view = WKWebView(frame: window.contentView!.bounds, configuration: config)
window.contentView = view
window.hasShadow = false
if !foreground {
    // Keep WebKit unoccluded for WebGL/rAF and WKSnapshot without taking over the desktop or clicks.
    window.isOpaque = false
    window.alphaValue = 0.001
    window.ignoresMouseEvents = true
    window.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
}
window.center()
// Keep WebKit drawing when running on a shared desktop with overlapping windows.
if ProcessInfo.processInfo.environment["ENCORE_VISUAL_FOREGROUND"] == "1" {
    window.level = .floating
    window.ignoresMouseEvents = true
    window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
}
window.orderFrontRegardless()

@MainActor func evaluate(_ script: String, _ args: [String: Any] = [:]) async throws -> Any? {
    try await view.callAsyncJavaScript(script, arguments: args, in: nil, contentWorld: .page)
}

Task { @MainActor in
    do {
        view.load(URLRequest(url: URL(string: "encore://app/index.html")!))
        for _ in 0..<120 {
            try await Task.sleep(for: .milliseconds(125))
            if try await evaluate("return !!window.__onNativeTelemetry || !!window.errors?.length") as? Bool == true { break }
        }
        let script = try String(contentsOfFile: "tools/visual-check/walkthrough.js", encoding: .utf8)
        let coverData = try Data(contentsOf: folder.appendingPathComponent("assets/thumb-venue-club.jpg"))
        let file = folder.appendingPathComponent("artwork-test.mp3")
        try audioFixture(cover: coverData, mime: "image/jpeg").write(to: file)
        let artwork = await TrackArtwork.embedded(file).thumbnail()
        let plan = try await evaluate(script, ["charts": data, "mediumMix": mixData, "hardOpener": openerData, "fixtureCover": artwork]) as! [String]
        let hud = ["hud-solo", "hud-bonus", "hud-danger", "hud-gold", "hud-results",
                   "small-hud-solo", "small-hud-bonus", "small-hud-danger"]
        let controls = ["controls-", "small-controls-"].flatMap { prefix in
            ["tour", "presets", "gamepad", "practice", "ranked", "club"].map { prefix + $0 }
        }
        let liveStates = ["live-denied", "live-preview", "live-no-art", "live-idle", "live-lock", "live-next", "live-unranked"]
        let live = liveStates + liveStates.map { "small-" + $0 }
        let craft = ["craft-", "small-craft-"].flatMap { prefix in
            ["songs", "favorites", "untagged", "drop", "calibration", "count-in", "active", "broken", "surge", "reduced"].map { prefix + $0 }
        }
        let results = ["results2-", "small-results2-"].flatMap { prefix in
            ["empty", "breakdown", "practice", "behind", "ahead", "challenge", "dense", "live"].map { prefix + $0 }
        }
        let stage = ["stage2-", "small-stage2-"].flatMap { prefix in
            ["locked", "rig", "band", "equipped", "pyro", "sparks", "cryo", "confetti", "laser", "reduced", "show",
             "foil-copper", "export-copper", "foil-obsidian-gold", "export-obsidian-gold",
             "foil-holographic", "export-holographic"].map { prefix + $0 }
        }
        let fx = ["fx2-", "small-fx2-"].flatMap { prefix in
            let skins = ["rosewood", "maple", "obsidian", "gold", "carbon"]
            return (["vault", "packs", "trim"] + skins + skins.map { $0 + "-plain" } + ["ready", "miss", "reduced"])
                .map { prefix + $0 }
        }
        let link = ["link-", "small-link-"].flatMap { prefix in
            ["lobby", "remote", "practice", "play", "loss", "results"].map { prefix + $0 }
        }
        let steps = CommandLine.arguments.contains("--link") ? link
            : CommandLine.arguments.contains("--stage") ? stage
            : CommandLine.arguments.contains("--fx") ? fx
            : CommandLine.arguments.contains("--craft") ? craft
            : CommandLine.arguments.contains("--results") ? results
            : CommandLine.arguments.contains("--hud") ? hud
            : CommandLine.arguments.contains("--controls") ? controls
            : CommandLine.arguments.contains("--live") ? live
            : CommandLine.arguments.contains("--perf") ? ["stadium", "performance", "balanced", "ultra"]
            : plan + hud + controls + live + craft + results + stage + fx + link
        for step in steps {
            if ["link-lobby", "small-link-lobby", "stage2-locked", "small-stage2-locked", "fx2-vault", "small-fx2-vault",
                "small", "tour", "small-ticket", "challenge", "small-hud-solo",
                "craft-songs", "small-craft-songs", "controls-tour", "small-controls-tour",
                "live-denied", "small-live-denied", "results2-empty", "small-results2-empty"].contains(step) {
                window.setContentSize(step.hasPrefix("small") ? NSSize(width: 1024, height: 680) : NSSize(width: 1440, height: 900))
                window.center()
            }
            let report = try await evaluate("return await window.check(step)", ["step": step])
            if step == "ticket" || step.hasSuffix("results2-practice") || step.contains("stage2-export-") {
                guard let payload = try await evaluate("return window.printedTicket") as? [String: Any],
                      let data = ConcertTicket(payload)?.png else {
                    throw NSError(domain: "Ticket validation", code: 1)
                }
                try data.write(to: destination.appendingPathComponent(step == "ticket" ? "sample-ticket.png" : step + "-ticket.png"))
            }
            print(step, report ?? "")
            let snap = WKSnapshotConfiguration()
            snap.rect = view.bounds
            snap.snapshotWidth = NSNumber(value: view.bounds.width / window.backingScaleFactor)
            let image = try await view.takeSnapshot(configuration: snap)
            let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
            try rep.representation(using: .png, properties: [:])!.write(to: destination.appendingPathComponent(step + ".png"))
        }
        if steps.contains("link-lobby") {
            let lane = try await evaluate("return await window.prepareStageProbe()") as! Int
            try await StageLinkProbe(view: view, lane: lane).run()
        }
        exit(0)
    } catch {
        print("WebKit check failed", (error as NSError).userInfo)
        print("Page errors", (try? await evaluate("return window.errors")) ?? "")
        exit(1)
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 300) { exit(2) }
app.run()
