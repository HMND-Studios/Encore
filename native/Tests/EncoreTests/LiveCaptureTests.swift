import XCTest
import AVFoundation
@testable import Encore

final class LiveCaptureTests: XCTestCase {
    func testRollbackReleasesEachResourceOnceInReverseOrder() {
        enum Failure: Error { case injected }
        for stopAfter in 1...5 {
            var released: [Int] = []
            func failingSetup() throws {
                let setup = TapResources()
                for index in 1...5 {
                    setup.acquire { released.append(index) }
                    if index == stopAfter { throw Failure.injected }
                }
            }
            XCTAssertThrowsError(try failingSetup())
            XCTAssertEqual(released, Array((1...stopAfter).reversed()))
        }
        let tap = ProcessAudioTapManager()
        let ticket = PlaybackTicket()
        ticket.cancel()
        XCTAssertThrowsError(try tap.start(sourceId: "system", sourceName: "Test", exactSync: true,
            lookaheadSeconds: 2, instrument: .guitar, difficulty: .easy, ticket: ticket))
        tap.stop()
        XCTAssertEqual(tap.collectTelemetry().mode, "idle")
    }

    func testSilentPrefillImpulseWrapAndBoundedAnalysisBacklog() {
        let delay = 96_000
        let size = 512
        let ring = LiveAudioBuffers(sampleRate: 48_000, delayFrames: delay)
        var samples = [Float](repeating: 0, count: size)
        var left = samples
        var right = samples
        var heard: [Int] = []
        // Leave the analysis worker stalled for many ring revolutions.
        for block in 0..<1_500 {
            samples[180] = block.isMultiple(of: 300) ? 1 : 0
            ring.capture(left: samples, right: samples, stride: 1, count: size)
            let host = AVAudioTime.hostTime(forSeconds: Double(block * size) / 48_000)
            ring.render(left: &left, right: &right, count: size, host: host)
            XCTAssertEqual(left, right)
            for i in left.indices where left[i] != 0 { heard.append(block * size + i) }
        }
        XCTAssertEqual(heard, (0..<5).map { delay + 180 + $0 * 300 * size })
        XCTAssertEqual(ring.underruns.load(ordering: .relaxed), 0)
        XCTAssertFalse(ring.overflow.load(ordering: .relaxed))
        XCTAssertGreaterThan(ring.droppedAnalysisFrames.load(ordering: .relaxed), 0)
        var count = 0
        while ring.drainAnalysis(into: &samples) != nil { count += size }
        XCTAssertLessThanOrEqual(count, 12_000)
        ring.capture(left: samples, right: samples, stride: 1, count: size)
        XCTAssertEqual(ring.drainAnalysis(into: &samples), 1_500 * size)
    }

    func testTenMinutesOfPlanarAudioStayOnTheSampleClock() throws {
        let rate = 44_100.0
        let delay = Int(1.85 * rate)
        let ring = LiveAudioBuffers(sampleRate: rate, delayFrames: delay)
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2))
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 700))
        buffer.frameLength = 700
        let channels = try XCTUnwrap(buffer.floatChannelData)
        channels[0].update(repeating: 0.5, count: 700)
        channels[1].update(repeating: -0.25, count: 700)
        var left = [Float](repeating: 0, count: 700)
        var right = left
        var mono = left
        XCTAssertEqual(ring.playbackTime(at: 100), -1.85, accuracy: 1 / rate)
        for i in 0..<(600 * 63) {
            let host = AVAudioTime.hostTime(forSeconds: 100 + Double(i) / 63)
            ring.capture(buffer.audioBufferList)
            ring.render(left: &left, right: &right, count: 700, host: host)
            XCTAssertEqual(ring.drainAnalysis(into: &mono), i * 700)
        }
        XCTAssertEqual(ring.playbackTime(at: 700), 600 - 1.85, accuracy: 1 / rate)
        XCTAssertEqual(left[699], 0.5)
        XCTAssertEqual(right[699], -0.25)
        XCTAssertEqual(mono[699], 0.125)
        XCTAssertEqual(ring.underruns.load(ordering: .relaxed), 0)
        XCTAssertEqual(ring.droppedAnalysisFrames.load(ordering: .relaxed), 0)
    }

    func testInterleavedStereoPauseAndUnderrun() {
        let ring = LiveAudioBuffers(sampleRate: 48_000, delayFrames: 2)
        let data: [Float] = [1, -1, 2, -2, 3, -3, 4, -4]
        func push() {
            data.withUnsafeBufferPointer {
                ring.capture(left: $0.baseAddress!, right: $0.baseAddress! + 1, stride: 2, count: 4)
            }
        }
        var left = [Float](repeating: 9, count: 4)
        var right = left
        push()
        ring.render(left: &left, right: &right, count: 4, host: 0)
        XCTAssertEqual(left, [0, 0, 1, 2])
        XCTAssertEqual(right, [0, 0, -1, -2])
        ring.paused.store(true, ordering: .releasing)
        push()
        ring.render(left: &left, right: &right, count: 4, host: 0)
        XCTAssertEqual(left, [0, 0, 0, 0])
        XCTAssertEqual(ring.capturedFrames, 4)
        ring.paused.store(false, ordering: .releasing)
        ring.render(left: &left, right: &right, count: 4, host: 0)
        XCTAssertEqual(left, [3, 4, 0, 0])
        XCTAssertEqual(ring.underruns.load(ordering: .relaxed), 1)
    }

    func testSparseFifteenMinuteStreamWithoutConsumerKeepsRecentBeats() {
        let analyzer = LiveStreamAnalyzer(sampleRate: 48_000, instrument: .full, difficulty: .easy,
                                          exactSync: true, lookaheadSeconds: 2)
        let silence = [Float](repeating: 0, count: 2048)
        for beat in 0..<1800 {
            analyzer.pushMonoSamples(silence, currentPlaybackTime: Double(beat) * 0.5)
        }
        let paused = analyzer.drainPending(preserve: true)
        let results = analyzer.drainPending()
        XCTAssertTrue(results.notes.isEmpty)
        XCTAssertEqual(paused.beatLines.count, results.beatLines.count)
        XCTAssertTrue((1...8).contains(results.beatLines.count))
        XCTAssertTrue(results.beatLines.allSatisfy { $0.time >= 898.5 })
        XCTAssertTrue(analyzer.drainPending().beatLines.isEmpty)
    }
}
