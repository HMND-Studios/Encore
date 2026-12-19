import XCTest
@testable import Encore

/// Exercises selection, permission and acknowledgement without opening a player
/// or sending Apple Events from the test process.
final class PlayerTests: XCTestCase {
    private final class Player: PlayerAutomation {
        var permission = "authorized"
        var checks: [String] = []
        var onCheck: (() -> Void)?
        var prompts: [String] = []
        var scripts: [String] = []
        var replies: [String] = []

        func isAppRunning(bundleID: String) -> Bool { true }

        func determineAutomationPermission(bundleID: String, askUserIfNeeded: Bool) -> String {
            checks.append(bundleID)
            onCheck?()
            if askUserIfNeeded { prompts.append(bundleID) }
            return permission
        }

        func executeAppleScript(_ source: String) -> Reply {
            scripts.append(source)
            if source.contains("player position") {
                let track = NSAppleEventDescriptor.list()
                for value in ["Encore", "Band", "Record", "180", "12"] {
                    track.insert(NSAppleEventDescriptor(string: value), at: track.numberOfItems + 1)
                }
                return (track, 0, nil)
            }
            guard !replies.isEmpty else { return (nil, -1, "Unexpected command") }
            return (NSAppleEventDescriptor(string: replies.removeFirst()), 0, nil)
        }
    }

    func testPreviewNeverPromptsOrReadsAnUnapprovedPlayer() {
        let player = Player()
        let monitor = NowPlayingMonitor(automation: player)
        defer { monitor.stop() }
        for status in ["denied", "notDetermined", "appNotRunning"] {
            player.permission = status
            let done = expectation(description: status)
            monitor.previewNowPlaying(sourceId: ExternalPlayer.spotify.rawValue) {
                XCTAssertNil($0)
                done.fulfill()
            }
            wait(for: [done], timeout: 2)
        }
        for source in ["system", "app:com.apple.Safari", nil] {
            monitor.previewNowPlaying(sourceId: source) { XCTAssertNil($0) }
        }
        XCTAssertEqual(player.checks, Array(repeating: ExternalPlayer.spotify.bundleID, count: 3))
        XCTAssertTrue(player.prompts.isEmpty)
        XCTAssertTrue(player.scripts.isEmpty)
    }

    func testPreviewSwitchAndStopCancelPendingReadsWithoutOwningPlayback() throws {
        for switching in [true, false] {
            let player = Player()
            let monitor = NowPlayingMonitor(automation: player)
            defer { monitor.stop() }
            monitor.onNowPlayingChanged = { _ in XCTFail("Preview leaked into gameplay") }
            let checking = expectation(description: "Checking Music access")
            let resume = DispatchSemaphore(value: 0)
            player.onCheck = {
                player.onCheck = nil
                checking.fulfill()
                _ = resume.wait(timeout: .now() + 2)
            }
            let cancelled = expectation(description: "Stale read discarded")
            monitor.previewNowPlaying(sourceId: ExternalPlayer.music.rawValue) {
                XCTAssertNil($0)
                cancelled.fulfill()
            }
            wait(for: [checking], timeout: 2)
            let next = expectation(description: "Only the newest selection may report")
            if switching {
                monitor.previewNowPlaying(sourceId: ExternalPlayer.spotify.rawValue) { info in
                    XCTAssertEqual(info?.sourceId, ExternalPlayer.spotify.rawValue)
                    XCTAssertEqual(info?.trackKey, "live::band::encore")
                    next.fulfill()
                }
            } else {
                monitor.stop()
                next.fulfill()
            }
            resume.signal()
            wait(for: [cancelled, next], timeout: 2)
            monitor.pollAsync()
            XCTAssertFalse(try command("pause", monitor: monitor).ok)
            XCTAssertEqual(player.scripts.count, switching ? 1 : 0)
            XCTAssertTrue(player.scripts.allSatisfy { $0.contains("com.spotify.client") && $0.contains("player position") })
            XCTAssertTrue(player.prompts.isEmpty)
        }
    }

    @MainActor
    func testPreviewRechecksPermissionAndRejectsStaleCoverRequests() async {
        let player = Player()
        let monitor = NowPlayingMonitor(automation: player)
        defer { monitor.stop() }
        func preview(_ source: ExternalPlayer?) async {
            await withCheckedContinuation { done in
                monitor.previewNowPlaying(sourceId: source?.rawValue) { _ in done.resume() }
            }
        }
        func requestMusicCover() async {
            _ = await monitor.artwork(trackId: nil, trackKey: "live::band::encore", app: "Apple Music", album: "Record")
        }
        await preview(.music)
        await requestMusicCover()
        XCTAssertEqual(player.scripts.count, 2)
        XCTAssertTrue(player.scripts.last?.contains("raw data of artwork") == true)
        player.permission = "denied"
        await requestMusicCover()
        XCTAssertEqual(player.scripts.count, 2)
        player.permission = "authorized"
        await preview(.spotify)
        await requestMusicCover()
        await preview(nil)
        await requestMusicCover()
        XCTAssertEqual(player.scripts.count, 3)
        XCTAssertEqual(player.checks, Array(repeating: ExternalPlayer.music.bundleID, count: 3) + [ExternalPlayer.spotify.bundleID])
        XCTAssertTrue(player.prompts.isEmpty)
    }

    private func command(_ action: String, monitor: NowPlayingMonitor) throws -> AppleMusicPlayResponse {
        let done = expectation(description: action)
        var reply: AppleMusicPlayResponse?
        monitor.controlExternalPlayer(app: "Spotify", action: action) {
            reply = $0
            done.fulfill()
        }
        wait(for: [done], timeout: 2)
        return try XCTUnwrap(reply)
    }

    func testDeniedAutomationNeverSendsCommandsOrPromptsWhilePolling() throws {
        let player = Player()
        player.permission = "denied"
        let monitor = NowPlayingMonitor(automation: player)
        defer { monitor.stop() }
        monitor.select(sourceId: ExternalPlayer.spotify.rawValue, ticket: PlaybackTicket())
        XCTAssertFalse(try command("pause", monitor: monitor).ok)
        XCTAssertTrue(player.prompts.isEmpty)
        let done = expectation(description: "permission")
        monitor.requestAutomation(sourceId: ExternalPlayer.spotify.rawValue) {
            XCTAssertFalse($0.ok)
            XCTAssertEqual($0.permissionStatus, "denied")
            done.fulfill()
        }
        wait(for: [done], timeout: 2)
        XCTAssertEqual(player.prompts, ["com.spotify.client"])
        XCTAssertTrue(player.scripts.isEmpty)
    }

    func testOnlyConfirmedPauseCanResumeSameTrackAndSession() throws {
        let player = Player()
        player.replies = ["", "song-1", "song-1", "song-2"]
        let monitor = NowPlayingMonitor(automation: player)
        defer { monitor.stop() }
        let ticket = PlaybackTicket()
        monitor.select(sourceId: ExternalPlayer.spotify.rawValue, ticket: ticket)
        XCTAssertFalse(try command("pause", monitor: monitor).ok)
        XCTAssertFalse(try command("play", monitor: monitor).ok)
        XCTAssertTrue(try command("pause", monitor: monitor).ok)
        XCTAssertTrue(try command("play", monitor: monitor).ok)
        XCTAssertTrue(player.scripts.contains { $0.contains("if trackKey is not \"song-1\"") })
        XCTAssertFalse(try command("play", monitor: monitor).ok)
        XCTAssertTrue(try command("pause", monitor: monitor).ok)
        ticket.cancel()
        monitor.select(sourceId: ExternalPlayer.spotify.rawValue, ticket: PlaybackTicket())
        XCTAssertFalse(try command("play", monitor: monitor).ok)
        XCTAssertTrue(player.scripts.allSatisfy { $0.contains("com.spotify.client") })
        XCTAssertTrue(player.replies.isEmpty)
        XCTAssertTrue(player.prompts.isEmpty)
    }
}
