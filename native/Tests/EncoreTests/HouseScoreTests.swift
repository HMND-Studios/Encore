import Accelerate
import XCTest
@testable import Encore

final class HouseScoreTests: XCTestCase {
    private let demos = LocalTrackEngine.builtInDemos

    func testOpeningCallAnswerAndFirstHold() throws {
        let score = HouseScore(demos[0])
        let beat = 60.0 / 104.0
        let riff = score.events.filter { $0.voice == .lead && $0.beat < 12 }
        XCTAssertEqual(riff.map(\.midi), [52, 55, 57, 59, 57, 55, 52])
        XCTAssertEqual(riff.map(\.beat), [4, 5, 6, 8, 9, 10, 11])
        for instrument in [InstrumentFocus.guitar, .full] {
            let chart = score.chart(for: instrument, difficulty: .easy, ending: true)
            let opening = chart.notes.prefix(7)
            XCTAssertEqual(opening.map(\.time), riff.map { $0.beat * beat })
            XCTAssertEqual(opening.map(\.lane), [0, 1, 2, 2, 2, 1, 0])
            let hold = try XCTUnwrap(opening.first { $0.duration > 0 })
            XCTAssertEqual(hold.time, 6 * beat, accuracy: 0.0001)
            XCTAssertEqual(hold.duration, 1.6 * beat, accuracy: 0.0001)
            let chorus = try XCTUnwrap(chart.sections.first { $0.name == "Chorus" })
            XCTAssertEqual(chorus.startTime, 36 * beat, accuracy: 0.0001)
            let ending = try XCTUnwrap(chart.bigRockEnding)
            XCTAssertEqual(ending.startTime, 88 * beat, accuracy: 0.0001)
            XCTAssertEqual(ending.finishNoteTime, 96 * beat, accuracy: 0.0001)
            XCTAssertEqual(chart.notes.last?.lane, 1)
        }
    }

    func testTourBuildsDensityAndIntroducesEachFret() {
        let levels: [DifficultyLevel] = [.easy, .medium, .hard, .hard, .expert]
        var previousDensity: Double = 0
        for (demo, level) in zip(demos, levels) {
            let chart = HouseScore(demo).chart(for: .guitar, difficulty: level, ending: true)
            let times = Set(chart.notes.map(\.time)).sorted()
            let density = Double(times.count) / chart.track.duration
            XCTAssertGreaterThan(density, previousDensity, demo.info.title)
            XCTAssertEqual(Set(chart.notes.map(\.lane)), Set(0..<level.laneCount), demo.info.title)
            if level == .medium {
                let gaps = zip(times, times.dropFirst()).map { $1 - $0 }
                XCTAssertTrue(gaps.contains { $0 < 0.33 })
                XCTAssertFalse(zip(gaps, gaps.dropFirst()).contains { $0 < 0.33 && $1 < 0.33 })
            }
            previousDensity = density
        }
    }

    func testChartsFollowTheRecordedPartAndPracticeKeepsTheOutro() throws {
        for demo in demos {
            let score = HouseScore(demo)
            let measure = 4 * score.beatSeconds
            XCTAssertEqual(score.sections.first?.startTime, 0)
            XCTAssertEqual(score.sections.last?.endTime, demo.info.duration)
            for (a, b) in zip(score.sections, score.sections.dropFirst()) {
                XCTAssertEqual(a.endTime, b.startTime, accuracy: 0.0001)
            }
            for instrument in InstrumentFocus.allCases {
                let onsets = Set(score.events.filter { event in
                    guard event.fret >= 0 else { return false }
                    switch instrument {
                    case .guitar: return event.voice == .lead
                    case .bass: return event.voice == .bass
                    case .drums: return event.voice != .lead && event.voice != .bass
                    case .full: return true
                    }
                }.map { $0.beat * score.beatSeconds })

                for level in DifficultyLevel.allCases {
                    let chart = score.chart(for: instrument, difficulty: level, ending: true)
                    let practice = score.chart(for: instrument, difficulty: level, ending: false)
                    let label = "\(demo.info.title) \(instrument) \(level)"
                    let window = try XCTUnwrap(chart.bigRockEnding)
                    XCTAssertNil(practice.bigRockEnding)
                    XCTAssertEqual(chart.notes.first?.time, measure)
                    XCTAssertEqual(chart.notes.last?.time, window.finishNoteTime)
                    XCTAssertEqual(chart.beatLines.last?.time, window.finishNoteTime)
                    XCTAssertTrue(practice.notes.contains { $0.time >= window.startTime && $0.time < window.endTime }, label)
                    XCTAssertFalse(chart.notes.contains { $0.time >= window.startTime && $0.time < window.finishNoteTime }, label)
                    XCTAssertTrue(chart.notes.filter { $0.time < window.startTime }.contains { $0.isStarPower }, label)
                    XCTAssertEqual(chart.notes.map(\.id), Array(1...chart.notes.count), label)
                    for notes in [chart.notes, practice.notes] {
                        XCTAssertTrue(notes.allSatisfy {
                            onsets.contains($0.time) && (0..<level.laneCount).contains($0.lane)
                                && $0.time + $0.duration < chart.track.duration
                                && (instrument != .drums || $0.duration == 0)
                        }, label)
                        XCTAssertTrue(zip(notes, notes.dropFirst()).allSatisfy { first, next in
                            let delta = next.time - first.time
                            return delta == 0 ? first.lane < next.lane
                                : delta >= level.minNoteGap && first.duration <= delta
                        }, label)
                    }
                }
            }
        }
    }

    func testOpeningAudioHasIsolatedStemsHeadroomAndATail() throws {
        let score = HouseScore(demos[0])
        let stems = try HouseRenderer.render(score)
        let rate = HouseRenderer.sampleRate
        let count = Int(score.track.duration * rate)
        let first = Int((4 * score.beatSeconds * rate).rounded())
        let finish = Int((Double(score.finishBeat) * score.beatSeconds * rate).rounded())
        XCTAssertEqual(stems.mono.count, count)
        XCTAssertTrue(stems.guitarL[..<first].allSatisfy { $0 == 0 })
        XCTAssertTrue(stems.bass[..<first].allSatisfy { $0 == 0 })
        XCTAssertTrue(stems.drumsL[..<first].contains { abs($0) > 0.01 })
        XCTAssertTrue(stems.guitarL[first..<(first + 480)].contains { abs($0) > 0.01 })
        XCTAssertTrue(stems.bass[first..<(first + 480)].contains { abs($0) > 0.01 })
        XCTAssertTrue(stems.mono[(finish + 48_000)...].contains { abs($0) > 0.01 })
        XCTAssertEqual(stems.mono.last, 0)

        var peak: Float = 0
        for (guitar, drums) in [(stems.guitarL, stems.drumsL), (stems.guitarR, stems.drumsR)] {
            let mix = vDSP.add(vDSP.add(guitar, stems.bass), drums)
            let value = vDSP.maximumMagnitude(mix)
            peak = max(peak, value)
        }
        XCTAssertEqual(peak, 0.84, accuracy: 0.001)
        for frame in stride(from: 0, to: count, by: 773) {
            let guitar = stems.guitarL[frame] + stems.guitarR[frame]
            let drums = stems.drumsL[frame] + stems.drumsR[frame]
            let expected = 0.5 * (guitar + drums) + stems.bass[frame]
            XCTAssertEqual(stems.mono[frame], expected, accuracy: 0.0001)
        }
    }

    func testCancelledRenderReturnsNoPartialAudio() {
        let ticket = PlaybackTicket()
        ticket.cancel()
        XCTAssertThrowsError(try HouseRenderer.render(HouseScore(demos[0]), ticket: ticket)) {
            XCTAssertTrue($0 is CancellationError)
        }
    }
}
