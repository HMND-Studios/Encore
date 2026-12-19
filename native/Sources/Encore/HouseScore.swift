import Foundation

/// One score drives the native stems, fret chart, timing grid and practice loops.
/// Beats are quarter notes, with a bar of sticks before the first playable note.
struct HouseScore {
    enum Voice: Int {
        case lead, harmony, rhythm, bass, kick, snare, stick, hat, openHat, crash, rackTom, floorTom
    }

    struct Event {
        let voice: Voice
        let beat: Double
        let length: Double
        let midi: Int
        let gain: Float
        let fret: Int
        let accent: Bool
        let star: Bool
    }

    enum Section: String {
        case riff = "Opening Riff", verse = "Verse", chorus = "Chorus", breakDown = "Breakdown"
        case solo = "Guitar Solo", reprise = "Last Chorus", finale = "Finale"
    }

    // Each two-bar phrase carries its own five-fret fingering. Pitches are
    // semitones above the tonic. The bass and rhythm guitar follow the changes.
    typealias Pick = (beat: Double, pitch: Int, length: Double, fret: Int)
    typealias Stroke = (beat: Double, length: Double)
    typealias Bass = (beat: Double, pitch: Int, length: Double)
    typealias Part = (section: Section, changes: [Int])

    struct Arrangement {
        let tonic: Int
        let drive: Float
        let form: [Part]
        let riff: [Pick]
        let verse: [Pick]
        let chorus: [Pick]
        let solo: [Pick]
        let rhythm: [Stroke]
        let bass: [Bass]
        let kicks: [Double]
        let halfTime: Bool
        var harmonicMinor = false
    }

    let track: TrackInfo
    let drive: Float
    let beatSeconds: Double
    private(set) var events: [Event] = []
    private(set) var sections: [SongSection] = []
    private(set) var finishBeat = 0

    init(_ demo: LocalTrackEngine.DemoSpec) {
        let song = demo.arrangement
        track = demo.info
        drive = song.drive
        beatSeconds = 60 / track.bpm
        for beat in 0..<4 {
            add(.stick, at: Double(beat), gain: beat == 3 ? 1 : 0.7)
        }

        var bar = 1
        for (section, changes) in song.form {
            let finale = section == .finale
            let chorus = section == .chorus || section == .reprise
            let intensity: Double
            let phrase: [Pick]
            switch section {
            case .riff: intensity = 0.55; phrase = song.riff
            case .verse: intensity = 0.65; phrase = song.verse
            case .chorus, .reprise: intensity = 0.9; phrase = song.chorus
            case .breakDown: intensity = 0.4; phrase = song.riff
            case .solo, .finale: intensity = 1; phrase = song.solo
            }
            let start = Double(bar * 4)
            let end = start + Double(changes.count * 4)
            sections.append(SongSection(
                id: "sec-\(sections.count)", name: section.rawValue,
                startTime: bar == 1 ? 0 : start * beatSeconds,
                endTime: finale ? track.duration : end * beatSeconds, intensity: intensity
            ))

            for (index, change) in changes.enumerated() {
                let downbeat = Double(bar * 4)
                let lastBar = index == changes.count - 1
                let stop = finale && lastBar
                let star = (section == .chorus || section == .solo) && index < 2
                let stripped = section == .breakDown || (bar == 1 && track.recommendedTier == 1)
                let root = song.tonic + change
                let offset = Double(index % 2 * 4)
                let lowSolo = section == .solo && changes.count > 4 && index < 2
                // Leave the final beat empty so the whole band can hit together.
                let cutoff = stop ? 3.0 : 4.0
                for note in phrase where note.beat >= offset && note.beat < offset + cutoff {
                    let beat = note.beat - offset
                    let pitch = song.tonic + (lowSolo ? 0 : 12) + note.pitch
                    let chord = beat == 0 && (chorus || (section == .verse && index % 2 == 0))
                    let length = min(note.length, end - downbeat - beat - (finale ? 1 : 0))
                    let gain: Float = beat == 0 ? 1 : (beat.rounded() == beat ? 0.91 : 0.79)
                    add(.lead, at: downbeat + beat, length: length, midi: pitch, gain: gain,
                        fret: note.fret, accent: chord, star: star)
                    // The second guitar answers every other bar, then joins
                    // the entire reprise in diatonic thirds.
                    if section == .reprise || (chorus && index % 2 == 1) {
                        let degree = note.pitch % 12
                        let majorThird = degree == 3 || degree == 8 || degree == 10
                            || (degree == 7 && song.harmonicMinor)
                        add(.harmony, at: downbeat + beat, length: length,
                            midi: pitch + (majorThird ? 4 : 3), gain: gain)
                    }
                }
                if !stripped {
                    let strums: [Stroke] = chorus ? [(0, 1.4), (1.5, 0.35), (2, 1.65)] : song.rhythm
                    for stroke in strums where stroke.beat < cutoff {
                        let gain: Float = chorus ? 1 : (stroke.beat == 0 ? 0.8 : 0.63)
                        add(.rhythm, at: downbeat + stroke.beat, length: min(cutoff - stroke.beat, stroke.length),
                            midi: root, gain: gain)
                    }
                }

                let bass: [Bass] = stripped ? [(0, 0, 1.55), (2, 7, 1.45)] : song.bass
                for note in bass where note.beat < cutoff {
                    let lane = note.pitch == 0 ? min(3, change / 3) : (note.pitch >= 10 ? 4 : 3)
                    add(.bass, at: downbeat + note.beat, length: min(cutoff - note.beat, note.length),
                        midi: root - 12 + note.pitch, gain: note.beat == 0 ? 1 : 0.84, fret: lane, star: star)
                }

                let halfTime = stripped || (song.halfTime && !chorus && section != .solo)
                let fill = lastBar && !stripped
                let kicks = stripped ? [0.0] : song.kicks
                // Write the snare first to preserve the backbeat even when a
                // four-on-the-floor kick lands on the same subdivision.
                for beat in halfTime ? [2.0] : [1.0, 3.0] where !fill || beat < 2.5 {
                    add(.snare, at: downbeat + beat, gain: stripped ? 0.65 : 1, fret: 2, star: star)
                }
                for beat in kicks where beat < (fill ? 2.5 : 4) {
                    add(.kick, at: downbeat + beat, gain: beat == 0 ? 1 : 0.81, fret: 0, star: star)
                }
                if index == 0 && !stripped {
                    add(.crash, at: downbeat, gain: chorus ? 1 : 0.72, fret: 4, star: star)
                }
                for step in 0..<(fill ? 5 : 8) where !stripped || step % 2 == 0 {
                    let open = step == 7 && (chorus || index % 2 == 1)
                    add(open ? .openHat : .hat, at: downbeat + Double(step) * 0.5,
                        gain: step % 2 == 0 ? 0.83 : 0.55, fret: open ? 4 : 1, star: star)
                }
                if fill {
                    add(.rackTom, at: downbeat + 2.5, gain: 0.83, fret: 3, star: star)
                    if !stop {
                        add(.floorTom, at: downbeat + 3, gain: 1, fret: 4, star: star)
                        add(.snare, at: downbeat + 3.5, gain: 0.8, fret: 2, star: star)
                    }
                }
                bar += 1
            }
        }

        finishBeat = bar * 4
        let finish = Double(finishBeat)
        let ring = (track.duration / beatSeconds - finish) * 0.94
        add(.rhythm, at: finish, length: ring, midi: song.tonic, gain: 1.2)
        add(.lead, at: finish, length: ring, midi: song.tonic + 24, gain: 0.95, fret: 2)
        add(.bass, at: finish, length: ring, midi: song.tonic - 12, gain: 1, fret: 0)
        add(.kick, at: finish, gain: 1, fret: 0)
        add(.crash, at: finish, gain: 1.15, fret: 4)
        events.sort { $0.beat < $1.beat }
    }

    private mutating func add(_ voice: Voice, at beat: Double, length: Double = 0, midi: Int = 0,
                              gain: Float, fret: Int = -1, accent: Bool = false, star: Bool = false) {
        events.append(Event(voice: voice, beat: beat, length: length, midi: midi, gain: gain,
                            fret: fret, accent: accent, star: star))
    }
}

extension HouseScore {
    // E minor. A bare call on three strings, a falling answer, then the band
    // takes the same figure up an octave over A and G in the first chorus.
    static let midnight = Arrangement(
        tonic: 40, drive: 1.35,
        form: [(.riff, [0, 0, 5, 0]), (.verse, [0, 5, 0, 7]), (.chorus, [5, 3, 5, 7]),
               (.breakDown, [0]), (.solo, [0, 5, 0, 7]), (.reprise, [5, 3, 5, 7]), (.finale, [0, 7])],
        riff: [(0, 0, 0.68, 0), (1, 3, 0.68, 2), (2, 5, 1.6, 3),
               (4, 7, 0.68, 4), (5, 5, 0.68, 3), (6, 3, 0.68, 2), (7, 0, 0.68, 0)],
        verse: [(0, 0, 0.5, 0), (1, 0, 0.37, 0), (1.5, 3, 0.38, 1), (2, 5, 0.72, 2), (3, 7, 0.7, 3),
                (4, 10, 0.72, 4), (5, 7, 0.7, 3), (6, 5, 0.45, 2), (6.5, 3, 0.35, 1), (7, 0, 0.76, 0)],
        chorus: [(0, 12, 0.68, 1), (1, 15, 0.68, 2), (2, 17, 1.58, 3),
                 (4, 19, 0.78, 4), (5, 15, 0.71, 2), (6, 12, 0.75, 1), (7, 10, 0.8, 0)],
        solo: [(0, 7, 0.38, 0), (0.5, 10, 0.38, 1), (1, 12, 0.68, 2), (2, 15, 0.33, 3),
               (2.5, 12, 0.31, 2), (3, 17, 1.55, 4), (5, 15, 0.65, 3), (6, 12, 0.4, 2),
               (6.5, 10, 0.38, 1), (7, 7, 0.65, 0)],
        rhythm: [(0, 0.75), (1.5, 0.34), (2, 0.58), (3.5, 0.29)],
        bass: [(0, 0, 0.8), (1, 7, 0.37), (1.5, 9, 0.35), (2, 10, 0.76), (3, 7, 0.7)],
        kicks: [0, 2, 2.5], halfTime: false
    )

    // E minor. Off-beat guitar chops, octave jumps and a four-on-the-floor kick.
    static let neon = Arrangement(
        tonic: 40, drive: 1.65,
        form: [(.riff, [0, 10, 0, 10]), (.verse, [0, 3, 5, 3, 0, 3, 5, 7]),
               (.chorus, [8, 10, 8, 10]), (.breakDown, [0, 10]), (.solo, [0, 10, 0, 7]),
               (.reprise, [8, 10, 8, 10, 8, 10]), (.finale, [0, 7])],
        riff: [(0, 0, 0.35, 0), (0.5, 12, 0.35, 4), (1, 7, 0.63, 2), (2, 10, 0.35, 3),
               (2.5, 7, 0.35, 2), (3, 3, 0.65, 1), (4, 10, 0.66, 3), (5, 5, 0.34, 1),
               (5.5, 7, 0.35, 2), (6, 10, 0.34, 3), (7, 12, 0.66, 4)],
        verse: [(0, 0, 0.31, 0), (0.5, 7, 0.36, 2), (1, 12, 0.62, 4), (2, 7, 0.34, 2),
                (2.5, 3, 0.3, 1), (3, 0, 0.72, 0), (4, 3, 0.3, 1), (4.5, 10, 0.38, 3),
                (5, 7, 0.63, 2), (6, 3, 0.72, 1), (7, 10, 0.35, 3), (7.5, 7, 0.3, 2)],
        chorus: [(0, 12, 1.28, 2), (1.5, 15, 0.32, 3), (2, 19, 0.78, 4), (3, 15, 0.66, 3),
                 (4, 14, 0.7, 2), (5, 10, 0.38, 1), (5.5, 12, 0.32, 2), (6, 10, 0.6, 1), (7, 5, 0.75, 0)],
        solo: [(0, 12, 0.3, 0), (0.5, 19, 0.32, 2), (1, 24, 0.72, 4), (2, 22, 0.32, 3),
               (2.5, 19, 0.3, 2), (3, 15, 0.35, 1), (3.5, 19, 0.32, 2), (4, 22, 1.3, 3),
               (5.5, 19, 0.32, 2), (6, 15, 0.33, 1), (6.5, 14, 0.29, 0), (7, 19, 0.8, 2)],
        rhythm: [(0, 0.25), (0.5, 0.27), (1.5, 0.31), (2.5, 0.28), (3.5, 0.36)],
        bass: [(0, 0, 0.34), (0.5, 12, 0.35), (1.5, 7, 0.38), (2, 0, 0.42), (2.5, 12, 0.36), (3.5, 7, 0.35)],
        kicks: [0, 1, 2, 3], halfTime: false
    )

    // G minor. The long note crosses the barline while the bass changes under
    // it. The half-time verse gives way to a full backbeat at the chorus.
    static let velvet = Arrangement(
        tonic: 43, drive: 1.48,
        form: [(.riff, [0, 8, 0, 8]), (.verse, [0, 3, 0, 3, 5, 10]),
               (.chorus, [8, 10, 8, 10, 8, 10]), (.breakDown, [0, 8, 5]),
               (.solo, [0, 10, 0, 10, 3, 10]), (.reprise, [8, 10, 8, 10, 8, 10]), (.finale, [0, 10])],
        riff: [(0, 7, 1.65, 1), (2, 10, 0.64, 3), (3, 12, 1.65, 4), (5, 10, 0.68, 3), (6, 7, 1.6, 1)],
        verse: [(0, 0, 0.76, 0), (1, 3, 0.37, 1), (1.5, 5, 0.32, 2), (2, 7, 0.77, 3),
                (3, 5, 0.35, 2), (3.5, 7, 0.38, 3), (4, 10, 1.25, 4), (5.5, 7, 0.33, 3),
                (6, 5, 0.65, 2), (7, 3, 0.62, 1)],
        chorus: [(0, 12, 1.25, 1), (1.5, 14, 0.35, 2), (2, 15, 0.76, 2), (3, 17, 0.82, 3),
                 (4, 17, 1.25, 3), (5.5, 15, 0.34, 2), (6, 14, 0.68, 1), (7, 10, 0.35, 0), (7.5, 12, 0.33, 1)],
        solo: [(0, 12, 0.38, 0), (0.5, 14, 0.35, 1), (1, 15, 0.72, 2), (2, 17, 0.39, 3),
               (2.5, 19, 0.39, 4), (3, 15, 0.69, 2), (4, 17, 0.42, 3), (4.5, 15, 0.41, 2),
               (5, 14, 0.66, 1), (6, 10, 0.37, 0), (6.5, 14, 0.36, 1), (7, 17, 0.71, 3)],
        rhythm: [(0, 1.65), (2, 0.8), (3, 0.78)],
        bass: [(0, 0, 1.36), (1.5, 7, 0.4), (2, 12, 0.79), (3, 7, 0.79)],
        kicks: [0, 1.5, 3.5], halfTime: true
    )

    // Drop D. Tight palm mutes and a tritone slide over a displaced kick.
    static let cinder = Arrangement(
        tonic: 38, drive: 2.35,
        form: [(.riff, [0, 0, 0, 0]), (.verse, [0, 8, 0, 8, 0, 8, 5, 10]),
               (.chorus, [3, 10, 3, 10, 3, 10]), (.breakDown, [0, 0, 0]),
               (.solo, [0, 8, 0, 8, 0, 8, 5, 10]), (.reprise, [3, 10, 3, 10, 3, 10]), (.finale, [0, 10])],
        riff: [(0, 0, 0.3, 0), (0.5, 0, 0.3, 0), (1, 6, 0.32, 2), (1.5, 7, 0.66, 3),
               (2.5, 0, 0.28, 0), (3, 3, 0.65, 1), (4, 0, 0.28, 0), (4.5, 0, 0.28, 0),
               (5, 10, 0.36, 4), (5.5, 7, 0.38, 3), (6, 6, 0.35, 2), (6.5, 3, 0.38, 1), (7, 0, 0.76, 0)],
        verse: [(0, 0, 0.29, 0), (0.5, 3, 0.31, 1), (1, 0, 0.27, 0), (1.5, 5, 0.65, 2),
                (2.5, 3, 0.3, 1), (3, 0, 0.28, 0), (3.5, 0, 0.26, 0), (4, 8, 0.7, 4),
                (5, 7, 0.29, 3), (5.5, 5, 0.35, 2), (6, 3, 0.72, 1), (7, 0, 0.31, 0), (7.5, 3, 0.29, 1)],
        chorus: [(0, 15, 1.31, 3), (1.5, 12, 0.35, 2), (2, 10, 0.6, 1), (3, 7, 0.37, 0), (3.5, 10, 0.41, 1),
                 (4, 17, 1.3, 4), (5.5, 14, 0.36, 3), (6, 12, 0.36, 2), (6.5, 10, 0.3, 1), (7, 5, 0.75, 0)],
        solo: [(0, 12, 0.35, 1), (0.5, 15, 0.32, 2), (1, 18, 0.39, 3), (1.5, 19, 0.33, 4),
               (2, 18, 0.39, 3), (2.5, 15, 0.35, 2), (3, 12, 0.38, 1), (3.5, 10, 0.39, 0),
               (4, 15, 0.68, 2), (5, 12, 0.36, 1), (5.5, 10, 0.39, 0), (6, 12, 0.36, 1),
               (6.5, 15, 0.38, 2), (7, 20, 0.78, 4)],
        rhythm: [(0, 0.27), (0.5, 0.26), (1.5, 0.64), (2.5, 0.27), (3, 0.38), (3.5, 0.29)],
        bass: [(0, 0, 0.34), (0.5, 0, 0.36), (1.5, 12, 0.64), (2.5, 0, 0.28), (3, 7, 0.37), (3.5, 0, 0.32)],
        kicks: [0, 0.5, 1.5, 2.5, 3.5], halfTime: true
    )

    // A harmonic minor. A galloping low A against a rising arpeggio. The E
    // turnaround keeps the raised seventh before the final tonic.
    static let apex = Arrangement(
        tonic: 45, drive: 2.1,
        form: [(.riff, [0, 7, 0, 7]), (.verse, [0, 5, 0, 5, 0, 5, 8, 7]),
               (.chorus, [8, 7, 8, 7, 8, 7, 8, 7]), (.breakDown, [0, 7, 0]),
               (.solo, [0, 7, 0, 7, 0, 7, 0, 7]), (.reprise, [8, 7, 8, 7, 8, 7]), (.finale, [0, 7])],
        riff: [(0, 0, 0.32, 0), (0.5, 7, 0.32, 1), (1, 12, 0.31, 3), (1.5, 15, 0.32, 4),
               (2, 14, 0.31, 3), (2.5, 11, 0.32, 2), (3, 7, 0.65, 1),
               (4, 7, 0.38, 1), (4.5, 11, 0.36, 2), (5, 14, 0.35, 3), (5.5, 19, 0.41, 4),
               (6, 14, 0.36, 3), (6.5, 11, 0.35, 2), (7, 7, 0.36, 1), (7.5, 2, 0.38, 0)],
        verse: [(0, 0, 0.31, 0), (0.5, 0, 0.17, 0), (0.75, 2, 0.17, 1), (1, 3, 0.36, 2),
                (1.5, 7, 0.36, 4), (2, 5, 0.32, 3), (2.5, 3, 0.38, 2), (3, 2, 0.32, 1),
                (3.5, 0, 0.31, 0), (4, 5, 0.35, 2), (4.5, 8, 0.36, 3), (5, 12, 0.68, 4),
                (6, 8, 0.34, 3), (6.5, 5, 0.38, 2), (7, 3, 0.39, 1), (7.5, 2, 0.32, 0)],
        chorus: [(0, 12, 1.45, 1), (1.5, 15, 0.38, 2), (2, 17, 0.38, 3), (2.5, 20, 0.39, 4),
                 (3, 17, 0.38, 3), (3.5, 15, 0.33, 2), (4, 14, 1.28, 2), (5.5, 11, 0.38, 1),
                 (6, 7, 0.4, 0), (6.5, 11, 0.34, 1), (7, 14, 0.34, 2), (7.5, 19, 0.32, 4)],
        solo: [(0, 12, 0.35, 0), (0.5, 15, 0.17, 1), (0.75, 17, 0.17, 2), (1, 19, 0.4, 3),
               (1.5, 24, 0.39, 4), (2, 19, 0.36, 3), (2.5, 17, 0.2, 2), (2.75, 15, 0.18, 1),
               (3, 12, 0.68, 0), (4, 11, 0.38, 0), (4.5, 14, 0.38, 1), (5, 19, 0.38, 3),
               (5.5, 23, 0.39, 4), (6, 20, 0.37, 3), (6.5, 19, 0.18, 2), (6.75, 17, 0.16, 1),
               (7, 14, 0.38, 0), (7.5, 19, 0.37, 2)],
        rhythm: [(0, 0.37), (0.5, 0.16), (0.75, 0.16), (1, 0.38), (2, 0.38), (2.5, 0.19), (2.75, 0.16), (3, 0.66)],
        bass: [(0, 0, 0.36), (0.5, 0, 0.17), (0.75, 0, 0.16), (1, 7, 0.37), (1.5, 0, 0.32),
               (2, 12, 0.36), (2.5, 0, 0.18), (2.75, 0, 0.17), (3, 7, 0.38), (3.5, 0, 0.38)],
        kicks: [0, 0.5, 0.75, 1.5, 2, 2.5, 2.75, 3.5], halfTime: false, harmonicMinor: true
    )
}

extension HouseScore {
    func chart(for instrument: InstrumentFocus, difficulty: DifficultyLevel, ending: Bool) -> ChartPayload {
        let finish = Double(finishBeat)
        let window = BigRockWindow(startTime: (finish - 8) * beatSeconds,
                                   endTime: (finish - 1) * beatSeconds,
                                   finishNoteTime: finish * beatSeconds)
        let cutoff = ending ? window.startTime : window.finishNoteTime
        let club = difficulty == .medium && track.recommendedTier == 2
        let singleBeats = difficulty.singleBeatMix(instrument)
        var cues: [Event] = []
        for event in events where event.fret >= 0 && event.beat * beatSeconds < cutoff {
            let previous = cues.last
            let gap = event.beat - (previous?.beat ?? -10)
            guard gap * beatSeconds >= difficulty.minNoteGap else { continue }

            switch instrument {
            case .guitar: guard event.voice == .lead else { continue }
            case .bass: guard event.voice == .bass else { continue }
            case .drums:
                // Kick, snare and toms are written before hats on shared beats.
                guard event.voice != .lead && event.voice != .bass else { continue }
            case .full:
                // Let the kit answer in the gaps between melodic phrases.
                if event.voice != .lead {
                    guard event.voice == .kick || event.voice == .snare,
                          gap >= (previous?.length ?? 0) + 0.3 else { continue }
                }
            }

            // The first four Club bars introduce the fourth fret without chords.
            // Then teach one quick pickup every other bar, with space to recover.
            let onBeat = event.beat.rounded() == event.beat
            if singleBeats {
                // Follow real downbeats and leave breathing room at the end
                // of each two-bar phrase. Fast songs settle into half time.
                guard onBeat, gap * beatSeconds >= 0.40, Int(event.beat) % 8 != 7 else { continue }
            }
            if club {
                if !onBeat {
                    let bar = Int(event.beat / 4)
                    guard bar >= 6 && bar % 2 == 0 && event.beat == Double(bar * 4) + 0.5 else { continue }
                }
                if cues.count >= 2 && event.beat - cues[cues.count - 2].beat <= 1 { continue }
            }
            if difficulty == .easy && !onBeat {
                guard gap >= 1.5 else { continue }
            }
            cues.append(event)
        }

        var notes: [ChartNote] = []
        for (index, cue) in cues.enumerated() {
            let time = cue.beat * beatSeconds
            let next = index + 1 < cues.count ? cues[index + 1].beat * beatSeconds : cutoff
            let hold = cue.length >= 1 ? min(cue.length * beatSeconds, next - time - 0.14) : 0
            let duration = hold >= 0.3 ? hold : 0
            let lane: Int
            switch difficulty {
            case .easy: lane = [0, 0, 1, 2, 2][cue.fret]
            case .medium:
                let target = singleBeats ? min(3, cue.fret) : [0, 1, 2, 2, 3][cue.fret]
                lane = difficulty.playableLane(target, after: notes.last?.lane ?? 1, instrument: instrument)
            case .hard, .expert: lane = cue.fret
            }
            var lanes = [lane]
            if !singleBeats && cue.accent && difficulty.allowChords && cue.beat >= 20 {
                lanes.append(lane + 2 < difficulty.laneCount ? lane + 2 : lane - 2)
                lanes.sort()
            }

            let previous = notes.last
            let hopo = difficulty.allowHopo && instrument != .drums && lanes.count == 1
                && duration == 0 && previous?.lane != lane && time - (previous?.time ?? -1) < 0.23
            for fret in lanes {
                notes.append(ChartNote(id: notes.count + 1, time: time, lane: fret, duration: duration,
                                       isHopo: hopo, isStarPower: cue.star))
            }
        }

        // Practice plays the written outro. Ranked play leaves its first two
        // bars free. Both land on the same audible band hit.
        for lane in difficulty.finaleFrets(instrument) {
            notes.append(ChartNote(id: notes.count + 1, time: window.finishNoteTime, lane: lane,
                                   duration: instrument == .drums ? 0 : 0.75, isHopo: false, isStarPower: true))
        }
        let lines = (0...finishBeat).map {
            BeatLine(time: Double($0) * beatSeconds, isMeasure: $0 % 4 == 0)
        }
        return ChartPayload(track: track, instrument: instrument.rawValue, difficulty: difficulty.rawValue,
                            notes: notes, beatLines: lines, sections: sections,
                            bigRockEnding: ending ? window : nil, stemSeparated: true)
    }
}
