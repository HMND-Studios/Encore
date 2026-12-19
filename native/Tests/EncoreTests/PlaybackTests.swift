import XCTest
import AVFoundation
@testable import Encore

final class PlaybackTests: XCTestCase {
    func testOneInFlightLaunchAndStaleResponses() throws {
        var session = PlaybackSession()
        let old = try XCTUnwrap(session.begin())
        XCTAssertNil(session.begin())
        session.cancel()
        XCTAssertThrowsError(try old.check())
        let current = try XCTUnwrap(session.begin())
        XCTAssertFalse(session.activate(.live, ticket: old))
        XCTAssertNil(session.mode)
        XCTAssertTrue(session.activate(.local, ticket: current))
        XCTAssertNil(session.begin())
        session.cancel()
        XCTAssertTrue(current.isCancelled)
        XCTAssertNil(session.mode)
    }

    func testSourceAndTransportMustMatch() {
        XCTAssertNil(ExternalPlayer(rawValue: "system"))
        XCTAssertNil(ExternalPlayer(rawValue: "app:com.google.Chrome"))
        XCTAssertNil(ExternalPlayer(rawValue: "app:com.apple.Music.extra"))
        XCTAssertFalse(ExternalPlayer.music.accepts(app: "Spotify", action: "pause"))
        XCTAssertFalse(ExternalPlayer.spotify.accepts(app: "auto", action: "pause"))
        XCTAssertTrue(ExternalPlayer.spotify.accepts(app: "Spotify", action: "pause"))
        XCTAssertFalse(ExternalPlayer.spotify.accepts(app: "Spotify", action: "next"))
        let monitor = NowPlayingMonitor()
        monitor.select(sourceId: "app:com.google.Chrome", ticket: PlaybackTicket())
        var response: AppleMusicPlayResponse?
        monitor.controlExternalPlayer(app: "Spotify", action: "pause") { response = $0 }
        XCTAssertEqual(response?.ok, false)
    }

    func testPlaybackClockReanchorsAtRatePauseResumeAndSeek() {
        var clock = LocalPlaybackClock()
        clock.schedule(from: 2, at: 10, rate: 1)
        XCTAssertEqual(clock.position(at: 9.99, render: nil), 2)
        clock.changeRate(0.5, at: 11, render: .init(seconds: 1, hostTime: 11))
        XCTAssertEqual(clock.position(at: 12, render: nil), 3.5)
        // Source frames already advance by 0.5 seconds for each host second.
        let block = LocalPlaybackClock.Render(seconds: 1.45, hostTime: 11.9)
        XCTAssertEqual(clock.position(at: 12, render: block), 3.5, accuracy: 0.000001)
        clock.pause(at: 12, render: block)
        XCTAssertEqual(clock.position(at: 80, render: nil), 3.5, accuracy: 0.000001)
        clock.resume(at: 81)
        XCTAssertEqual(clock.position(at: 81.5, render: block), 3.75, accuracy: 0.000001)
        XCTAssertEqual(clock.position(at: 82, render: .init(seconds: 2, hostTime: 82)), 4)
        clock.schedule(from: 37, at: 85, rate: 1, paused: true)
        XCTAssertEqual(clock.position(at: 86, render: nil), 37)
        clock.resume(at: 90)
        XCTAssertEqual(clock.position(at: 91, render: .init(seconds: 1, hostTime: 91)), 38)
    }

    func testHostScheduleUsesSecondsAndWhammyUsesSongTime() {
        let host = mach_absolute_time()
        let scheduled = AudioClock.schedule(after: 0.015, from: host)
        XCTAssertEqual(AVAudioTime.seconds(forHostTime: scheduled.hostTime - host), 0.015, accuracy: 0.000001)
        XCTAssertEqual(AudioClock.now, ProcessInfo.processInfo.systemUptime, accuracy: 0.01)
        let pitch = LocalTrackEngine.whammyPitch(at: 1.0, depth: 0.5)
        for fps in [30, 60, 120] {
            for frame in 0..<fps {
                _ = LocalTrackEngine.whammyPitch(at: Double(frame) / Double(fps), depth: 0.5)
            }
            XCTAssertEqual(LocalTrackEngine.whammyPitch(at: 1.0, depth: 0.5), pitch)
        }
        XCTAssertNotEqual(LocalTrackEngine.whammyPitch(at: 0.9, depth: 0.5), pitch)
        XCTAssertEqual(LocalTrackEngine.whammyPitch(at: 1, depth: 0), 0)
    }

    /// Generate the real charts without loading a personal library or playing audio.
    func testHouseChartsRespectLaneCountTailDurationAndOpeningProgression() throws {
        let engine = LocalTrackEngine(loadLibrary: false)
        let levels: [DifficultyLevel] = [.easy, .medium, .hard, .hard, .expert]
        var density: [Double] = []
        for (demo, difficulty) in zip(LocalTrackEngine.builtInDemos, levels) {
            for (instrument, level) in [(InstrumentFocus.guitar, difficulty), (.full, .easy)] {
                let chart = try engine.loadAndAnalyzeTrack(
                    trackId: demo.info.id, instrument: instrument, difficulty: level
                )
                let duration = chart.track.duration
                XCTAssertFalse(chart.notes.isEmpty)
                XCTAssertTrue(chart.notes.allSatisfy {
                    (0..<level.laneCount).contains($0.lane) && $0.time >= 0 && $0.duration >= 0
                        && $0.time + $0.duration <= duration + 0.000001
                })
                XCTAssertTrue(chart.sections.allSatisfy { $0.endTime <= duration && $0.endTime > $0.startTime })
                let cues = Dictionary(grouping: chart.notes, by: \.time)
                XCTAssertTrue(cues.values.allSatisfy { $0.count <= level.maxChordSize })
                if instrument == .guitar {
                    let rate = Double(cues.count) / duration
                    density.append(rate)
                    print("\(demo.info.title) • \(cues.count) cues, \(rate) per second")
                    if level == .medium {
                        let chords = cues.filter { $0.value.count > 1 }.keys.sorted()
                        XCTAssertTrue(chart.notes.contains { $0.lane == 3 })
                        XCTAssertGreaterThan(try XCTUnwrap(chords.first), 7)
                        XCTAssertGreaterThan(chords.count, 1)
                    }
                }
            }
        }
        XCTAssertEqual(density.count, levels.count)
        XCTAssertGreaterThan(density[1], density[0])
        XCTAssertLessThan(density[1], density[0] * 1.65)
    }
}
