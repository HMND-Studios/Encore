import Accelerate
import Foundation

/// Render once per song off the audio thread, reusing the same isolated parts
/// on every difficulty and playback speed.
enum HouseRenderer {
    static let sampleRate = 48_000.0

    struct Stems {
        var guitarL: [Float]
        var guitarR: [Float]
        var bass: [Float]
        var drumsL: [Float]
        var drumsR: [Float]
        var mono: [Float]

        init(count: Int) {
            guitarL = [Float](repeating: 0, count: count)
            guitarR = guitarL
            bass = guitarL
            drumsL = guitarL
            drumsR = guitarL
            mono = guitarL
        }

        mutating func normalize() {
            let count = vDSP_Length(mono.count)
            var right = [Float](repeating: 0, count: mono.count)
            vDSP_vadd(guitarL, 1, drumsL, 1, &mono, 1, count)
            vDSP_vadd(mono, 1, bass, 1, &mono, 1, count)
            vDSP_vadd(guitarR, 1, drumsR, 1, &right, 1, count)
            vDSP_vadd(right, 1, bass, 1, &right, 1, count)
            var peakL: Float = 0, peakR: Float = 0
            vDSP_maxmgv(mono, 1, &peakL, count)
            vDSP_maxmgv(right, 1, &peakR, count)
            // The same gain on all three instruments keeps muting reversible.
            var gain = 0.84 / max(0.01, peakL, peakR)
            vDSP_vadd(mono, 1, right, 1, &mono, 1, count)
            var monoGain = gain * 0.5
            vDSP_vsmul(mono, 1, &monoGain, &mono, 1, count)
            vDSP_vsmul(guitarL, 1, &gain, &guitarL, 1, count)
            vDSP_vsmul(guitarR, 1, &gain, &guitarR, 1, count)
            vDSP_vsmul(bass, 1, &gain, &bass, 1, count)
            vDSP_vsmul(drumsL, 1, &gain, &drumsL, 1, count)
            vDSP_vsmul(drumsR, 1, &gain, &drumsR, 1, count)
        }
    }

    private struct SampleKey: Hashable {
        let voice: HouseScore.Voice
        let midi: Int
    }

    static func render(_ score: HouseScore, ticket: PlaybackTicket? = nil) throws -> Stems {
        try ticket?.check()
        var stems = Stems(count: Int(score.track.duration * sampleRate))
        let framesPerBeat = score.beatSeconds * sampleRate
        // Render each unique pitch only to its longest written duration. The
        // scratch bank dies when the song is ready. Playback does no synthesis.
        var lengths: [SampleKey: Int] = [:]
        for event in score.events {
            let key = SampleKey(voice: event.voice, midi: event.midi)
            lengths[key] = max(lengths[key] ?? 0, Int(event.length * framesPerBeat))
        }
        var bank: [SampleKey: [Float]] = [:]
        for event in score.events {
            try ticket?.check()
            let voice = event.voice
            let key = SampleKey(voice: voice, midi: event.midi)
            if bank[key] == nil {
                let length = lengths[key] ?? 0
                bank[key] = length == 0 ? drum(voice)
                    : strings(voice, midi: event.midi, count: length, drive: score.drive)
            }
            guard let sample = bank[key] else { continue }
            let start = Int((event.beat * framesPerBeat).rounded())
            let length = event.length == 0 ? sample.count : Int(event.length * framesPerBeat)
            let gain = event.gain
            switch voice {
            case .lead:
                mix(sample, into: &stems.guitarL, at: start, count: length, gain: gain * 0.39)
                mix(sample, into: &stems.guitarR, at: start, count: length, gain: gain * 0.37)
                // Two quiet reflections leave the pick centered and give the
                // longer notes room without adding reverb to the backing.
                mix(sample, into: &stems.guitarL, at: start + 1_873, count: length, gain: gain * 0.044)
                mix(sample, into: &stems.guitarR, at: start + 3_271, count: length, gain: gain * 0.052)
            case .harmony:
                mix(sample, into: &stems.guitarL, at: start + 360, count: length, gain: gain * 0.096)
                mix(sample, into: &stems.guitarR, at: start + 360, count: length, gain: gain * 0.18)
            case .rhythm:
                mix(sample, into: &stems.guitarL, at: start, count: length, gain: gain * 0.29)
                mix(sample, into: &stems.guitarR, at: start + 547, count: length, gain: gain * 0.28)
            case .bass:
                mix(sample, into: &stems.bass, at: start, count: length, gain: gain * 0.38)
            default:
                let pan: Float
                switch voice {
                case .hat, .openHat: pan = 0.25
                case .rackTom, .crash: pan = -0.3
                case .floorTom: pan = 0.34
                default: pan = 0
                }
                mix(sample, into: &stems.drumsL, at: start, count: length, gain: gain * (1 - pan))
                mix(sample, into: &stems.drumsR, at: start, count: length, gain: gain * (1 + pan))
            }
        }
        try ticket?.check()
        stems.normalize()
        return stems
    }

    private static func mix(_ source: [Float], into output: inout [Float], at start: Int, count: Int, gain: Float) {
        let frames = min(count, source.count, output.count - start)
        guard frames > 0 else { return }
        let release = min(2_400, frames / 5)
        let body = frames - release
        var amplitude = gain
        output.withUnsafeMutableBufferPointer { samples in
            let destination = samples.baseAddress! + start
            vDSP_vsma(source, 1, &amplitude, destination, 1, destination, 1, vDSP_Length(body))
            // Release even when truncating a cached long note to a short mute.
            for frame in body..<frames {
                destination[frame] += source[frame] * gain * Float(frames - frame - 1) / Float(release)
            }
        }
    }

    private static func strings(_ voice: HouseScore.Voice, midi: Int, count: Int, drive: Float) -> [Float] {
        var sound = [Float](repeating: 0, count: count)
        let bass = voice == .bass
        let lead = voice == .lead
        let strings: [(offset: Double, volume: Float, delay: Int)] = voice == .rhythm
            ? [(0, 0.81, 0), (7.02, 0.54, 146), (11.97, 0.32, 278)] : [(0, 1, 0)]

        for string in strings where count > string.delay {
            let frequency = 440 * pow(2, (Double(midi - 69) + string.offset) / 12)
            let period = sampleRate / frequency
            let padding = Int(ceil(period * 1.004)) + 1
            let loss = Float(exp(-(bass ? 1.05 : 0.83) / frequency))
            var noise = Noise(seed: UInt32(midi * 83 + string.delay))
            // Fractional-delay plucked string. Pick near the bridge, then let
            // the high harmonics decay on successive trips along the string.
            var line = [Float](repeating: 0, count: count + padding)
            for frame in 0..<padding {
                let phase = 2 * Double.pi * Double(frame) / period
                let fundamental = sin(phase) + 0.34 * sin(phase * 2)
                let bite = 0.23 * sin(phase * 3) + 0.16 * sin(phase * 5) + 0.09 * sin(phase * 8)
                line[frame] = Float(fundamental + bite * (bass ? 0.34 : 1)) + noise.next() * (bass ? 0.015 : 0.14)
            }
            var vibrato: Double = 0
            let step = 2 * Double.pi * 5.3 / sampleRate
            var velocity = step
            for i in string.delay..<count {
                let frame = i - string.delay
                let write = frame + padding
                let t = Double(frame) / sampleRate
                let bend = lead ? vibrato * 0.004 * min(1, max(0, (t - 0.16) * 4)) : 0
                let tap = period * (1 + bend)
                let k = Int(tap)
                let mix = Float(tap - Double(k))
                let position = write - k
                let sample = line[position] * (1 - mix) + line[position - 1] * mix
                line[write] = sample * loss
                sound[i] += sample * string.volume * min(1, Float(frame) / 84)
                velocity -= vibrato * step * step
                vibrato += velocity
            }
        }

        let ampGain: Float = bass ? 1.18 : drive
        let tone: Float = bass ? 0.14 : (lead ? 0.39 : 0.31)
        var cabinet: Float = 0, low: Float = 0, dc: Float = 0
        for i in sound.indices {
            let input = sound[i] * ampGain
            let driven = input / (1 + 0.7 * abs(input))
            cabinet += tone * (driven - cabinet)
            low += tone * (cabinet - low)
            dc += 0.0015 * (low - dc)
            sound[i] = low - dc
        }
        return sound
    }

    private struct Noise {
        var seed: UInt32
        mutating func next() -> Float {
            seed = seed &* 1_664_525 &+ 1_013_904_223
            return Float(seed >> 8) / 8_388_608 - 1
        }
    }

    private static func drum(_ voice: HouseScore.Voice) -> [Float] {
        let seconds: Double
        switch voice {
        case .crash: seconds = 1.5
        case .openHat, .rackTom, .floorTom: seconds = 0.48
        case .hat, .stick: seconds = 0.1
        default: seconds = 0.32
        }
        var sample = [Float](repeating: 0, count: Int(seconds * sampleRate))
        var noise = Noise(seed: UInt32(sample.count + voice.rawValue * 103))
        var phase = 0.0
        var low: Float = 0, high: Float = 0
        for i in sample.indices {
            let t = Double(i) / sampleRate
            let raw = noise.next()
            low += (raw - low) * 0.21
            high += (raw - high) * 0.74
            let snap = Double(high - low)
            let amplitude: Double
            switch voice {
            case .kick:
                phase += (50 + 138 * exp(-42 * t)) * 2 * Double.pi / sampleRate
                amplitude = 0.49 * sin(phase) * exp(-13 * t) + 0.18 * snap * exp(-240 * t)
            case .snare:
                phase += (183 + 67 * exp(-39 * t)) * 2 * Double.pi / sampleRate
                amplitude = 0.29 * sin(phase) * exp(-23 * t) + 0.49 * snap * exp(-17 * t)
            case .rackTom, .floorTom:
                let base = voice == .rackTom ? 146.0 : 93.0
                phase += (base + 31 * exp(-27 * t)) * 2 * Double.pi / sampleRate
                amplitude = 0.38 * sin(phase) * exp(-11 * t) + 0.18 * snap * exp(-82 * t)
            case .stick:
                amplitude = (0.26 * sin(2 * Double.pi * 1_465 * t) + 0.32 * snap) * exp(-97 * t)
            default:
                let shimmer = Double(raw - low) * 0.68 + Double(raw - high)
                let decay = voice == .crash ? 3.2 : (voice == .openHat ? 10 : 52)
                amplitude = shimmer * (voice == .crash ? 0.23 : 0.15) * exp(-decay * t)
            }
            sample[i] = Float(amplitude) * min(1, Float(i) / 18)
        }
        return sample
    }
}
