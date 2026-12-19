import XCTest
@testable import Encore

final class FullMixTests: XCTestCase {
    private func check(_ notes: [ChartNote], _ name: String) {
        let gaps = zip(notes, notes.dropFirst()).map { $1.time - $0.time }
        let chords = gaps.filter { $0 == 0 }.count
        print("Medium Full Mix · \(name) · \(notes.count) frets, \(chords) doubles, \(gaps.filter { $0 < 0.40 }.count) fast transitions")
        XCTAssertGreaterThan(notes.count, 10, name)
        XCTAssertTrue(notes.allSatisfy { (0..<4).contains($0.lane) }, name)
        XCTAssertTrue(zip(notes, notes.dropFirst()).allSatisfy { a, b in
            b.time - a.time >= 0.399 && b.time - a.time - a.duration >= 0.13 && abs(a.lane - b.lane) <= 2
        }, name)
    }

    func testHouseTourAndPractice() {
        for demo in LocalTrackEngine.builtInDemos {
            let score = HouseScore(demo)
            let play = score.chart(for: .full, difficulty: .medium, ending: true)
            check(play.notes, demo.info.title)
            XCTAssertEqual(Set(play.notes.map(\.lane)), Set(0...3), demo.info.title)
            XCTAssertTrue(play.notes.contains { $0.isStarPower })
            XCTAssertEqual(play.notes.last?.time, play.bigRockEnding?.finishNoteTime)
            let practice = score.chart(for: .full, difficulty: .medium, ending: false)
            check(practice.notes, demo.info.title + " practice")
            XCTAssertTrue(play.notes.count < score.chart(for: .full, difficulty: .hard, ending: true).notes.count)
        }
    }

    func testDenseImportAndBothLivePathsAtMaximumHeat() throws {
        let rate = 24_000
        // Six attacks per second. Alternate the pitch register and keep
        // enough signal between transients to exercise sustained Live input.
        let samples: [Float] = (0..<(rate * 32)).map { frame in
            let t = Double(frame % 4000) / Double(rate)
            let hz = (frame / 4000).isMultiple(of: 2) ? 260.0 : 1450.0
            return Float((0.2 + 0.7 * exp(-50 * t)) * sin(2 * .pi * hz * t))
        }
        let song = LocalTrackEngine.builtInDemos[0].info
        let offline = try AudioAnalyzer.analyzeOfflineTrack(monoSamples: samples, sampleRate: Double(rate),
            trackBase: song, instrument: .full, difficulty: .medium, knownBPM: 180)
        check(offline.notes, "Import")
        for exact in [true, false] {
            let analyzer = LiveStreamAnalyzer(sampleRate: Double(rate), instrument: .full,
                difficulty: .medium, exactSync: exact, lookaheadSeconds: 1.65)
            analyzer.dynamicIntensity = true
            analyzer.setDynamicHeat(1)
            var notes: [ChartNote] = []
            for end in stride(from: 512, through: samples.count, by: 512) {
                analyzer.pushMonoSamples(Array(samples[(end - 512)..<end]),
                    currentPlaybackTime: Double(end) / Double(rate))
                notes.append(contentsOf: analyzer.drainPending().notes)
            }
            check(notes, exact ? "Exact Sync" : "Unmuted")
        }
    }
}
