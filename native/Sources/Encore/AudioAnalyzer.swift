import Foundation
import Accelerate
import AVFoundation

struct SpectralFrame {
    let time: Double
    let rms: Float
    let subBassFlux: Float
    let bassFlux: Float
    let lowMidFlux: Float
    let guitarFlux: Float
    let highFlux: Float
    let fullFlux: Float
    let bassEnergy: Float
    let guitarEnergy: Float
    let drumEnergy: Float
    let fullEnergy: Float
    let harmonicity: Float // 0 = noise/percussive, 1 = tonal/harmonic
    let guitarPitchNorm: Float // 0..1 log pitch within guitar range
    let bassPitchNorm: Float   // 0..1 log pitch within bass range
    let fullPitchNorm: Float   // 0..1 log pitch across melody
    let drumLaneHint: Int      // 0=Kick, 1=Snare, 2=Hat, 3=Tom, 4=Crash
}

final class FFTProcessor {
    let fftSize: Int
    let halfSize: Int
    let log2n: vDSP_Length
    let sampleRate: Double

    private let fftSetup: FFTSetup
    private var window: [Float]
    private var windowed: [Float]
    private var realBuf: [Float]
    private var imagBuf: [Float]
    private var mags: [Float]
    private var prevMags: [Float]
    private var visualBins: [Float]
    private var visualBandRanges: [(Int, Int)]

    init(fftSize: Int = 2048, sampleRate: Double = 48000.0) {
        self.fftSize = fftSize
        self.halfSize = fftSize / 2
        self.log2n = vDSP_Length(round(log2(Double(fftSize))))
        self.sampleRate = sampleRate
        self.fftSetup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2))!

        self.window = [Float](repeating: 0, count: fftSize)
        self.windowed = [Float](repeating: 0, count: fftSize)
        vDSP_hann_window(&self.window, vDSP_Length(fftSize), Int32(vDSP_HANN_NORM))

        self.realBuf = [Float](repeating: 0, count: halfSize)
        self.imagBuf = [Float](repeating: 0, count: halfSize)
        self.mags = [Float](repeating: 0, count: halfSize)
        self.prevMags = [Float](repeating: 0, count: halfSize)
        self.visualBins = [Float](repeating: 0, count: 32)

        // Precompute 32 log-spaced visual EQ frequency ranges (40Hz..16kHz)
        let minFreq = 40.0
        let maxFreq = min(16000.0, sampleRate * 0.48)
        let binHz = sampleRate / Double(fftSize)
        var ranges: [(Int, Int)] = []
        for i in 0..<32 {
            let f0 = minFreq * pow(maxFreq / minFreq, Double(i) / 32.0)
            let f1 = minFreq * pow(maxFreq / minFreq, Double(i + 1) / 32.0)
            let b0 = max(1, min(halfSize - 1, Int(floor(f0 / binHz))))
            let b1 = max(b0 + 1, min(halfSize, Int(ceil(f1 / binHz))))
            ranges.append((b0, b1))
        }
        self.visualBandRanges = ranges
    }

    deinit {
        vDSP_destroy_fftsetup(fftSetup)
    }

    func reset() {
        prevMags = [Float](repeating: 0, count: halfSize)
        visualBins = [Float](repeating: 0, count: 32)
    }

    private func binForHz(_ hz: Double) -> Int {
        let binHz = sampleRate / Double(fftSize)
        return max(1, min(halfSize - 1, Int(round(hz / binHz))))
    }

    func process(samples: UnsafePointer<Float>, time: Double, updateVisualSpectrum: Bool = false) -> (SpectralFrame, [Float]) {
        // Compute RMS
        var rms: Float = 0
        vDSP_rmsqv(samples, 1, &rms, vDSP_Length(fftSize))

        // Apply Hann window and pack into split complex
        vDSP_vmul(samples, 1, window, 1, &windowed, 1, vDSP_Length(fftSize))

        realBuf.withUnsafeMutableBufferPointer { rPtr in
            imagBuf.withUnsafeMutableBufferPointer { iPtr in
                var split = DSPSplitComplex(realp: rPtr.baseAddress!, imagp: iPtr.baseAddress!)
                windowed.withUnsafeBufferPointer { wPtr in
                    wPtr.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: halfSize) { cPtr in
                        vDSP_ctoz(cPtr, 2, &split, 1, vDSP_Length(halfSize))
                    }
                }
                vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(FFT_FORWARD))
                vDSP_zvmags(&split, 1, &mags, 1, vDSP_Length(halfSize))
            }
        }

        // Convert squared magnitudes to amplitude magnitudes
        var scale = Float(1.0 / Double(fftSize))
        vDSP_vsmul(mags, 1, &scale, &mags, 1, vDSP_Length(halfSize))
        var count = Int32(halfSize)
        vvsqrtf(&mags, mags, &count)

        let b42 = binForHz(42)
        let b135 = binForHz(135)
        let b160 = binForHz(160)
        let b290 = binForHz(290)
        let b450 = binForHz(450)
        let b4800 = binForHz(4800)
        let b6000 = binForHz(6000)
        let b14500 = binForHz(14500)

        var subBassFlux: Float = 0
        var bassFlux: Float = 0
        var lowMidFlux: Float = 0
        var guitarFlux: Float = 0
        var highFlux: Float = 0
        var fullFlux: Float = 0

        var subBassEnergy: Float = 0
        var bassEnergy: Float = 0
        var lowMidEnergy: Float = 0
        var guitarEnergy: Float = 0
        var highEnergy: Float = 0
        var fullEnergy: Float = 0

        var guitarWeightedFreq: Float = 0
        var guitarWeightSum: Float = 1e-6
        var bassWeightedFreq: Float = 0
        var bassWeightSum: Float = 1e-6
        var fullWeightedFreq: Float = 0
        var fullWeightSum: Float = 1e-6

        var logSumGuitar: Float = 0
        var arithSumGuitar: Float = 1e-6
        var guitarBinCount: Float = 0

        // Emphasize harmonic peaks for pitch tracking
        var peakGuitarBin = b290
        var peakGuitarVal: Float = 0
        var peakBassBin = b42
        var peakBassVal: Float = 0

        let binHz = Float(sampleRate / Double(fftSize))

        for k in 1..<b14500 {
            let m = mags[k]
            let prev = prevMags[k]
            // Log-compressed positive flux (Klapuri-style onset strength)
            let logM = log1pf(m * 18.0)
            let logPrev = log1pf(prev * 18.0)
            let diff = max(0, logM - logPrev)
            let hz = Float(k) * binHz

            fullFlux += diff
            fullEnergy += m

            if k >= b42 && k <= b135 {
                subBassFlux += diff
                subBassEnergy += m
            }
            if k >= b42 && k <= b290 {
                bassFlux += diff
                bassEnergy += m
                let w = m * m
                bassWeightedFreq += log2f(max(hz, 40)) * w
                bassWeightSum += w
                if m > peakBassVal {
                    peakBassVal = m
                    peakBassBin = k
                }
            }
            if k >= b160 && k <= b450 {
                lowMidFlux += diff
                lowMidEnergy += m
            }
            if k >= b290 && k <= b4800 {
                guitarFlux += diff
                guitarEnergy += m
                let w = m * m
                guitarWeightedFreq += log2f(max(hz, 260)) * w
                guitarWeightSum += w
                logSumGuitar += logf(max(m, 1e-6))
                arithSumGuitar += m
                guitarBinCount += 1
                if m > peakGuitarVal {
                    peakGuitarVal = m
                    peakGuitarBin = k
                }
            }
            if k >= b6000 && k < b14500 {
                highFlux += diff
                highEnergy += m
            }
            if k >= b160 && k <= b4800 {
                let w = m * m
                fullWeightedFreq += log2f(max(hz, 120)) * w
                fullWeightSum += w
            }
        }

        // Normalize flux values by bin widths so bands are comparable
        subBassFlux /= Float(max(1, b135 - b42))
        bassFlux /= Float(max(1, b290 - b42))
        lowMidFlux /= Float(max(1, b450 - b160))
        guitarFlux /= Float(max(1, b4800 - b290))
        highFlux /= Float(max(1, b14500 - b6000))
        fullFlux /= Float(max(1, b14500 - 1))

        // Harmonicity from spectral flatness in guitar range
        let geoMean = expf(logSumGuitar / max(1, guitarBinCount))
        let arithMean = arithSumGuitar / max(1, guitarBinCount)
        let flatness = min(1.0, geoMean / max(arithMean, 1e-6))
        let harmonicity = max(0.0, min(1.0, 1.0 - flatness * 1.45))

        // Blend dominant peak + centroid for expressive pitch lane tracking
        let peakGuitarLog = log2f(max(Float(peakGuitarBin) * binHz, 260))
        let centGuitarLog = guitarWeightedFreq / guitarWeightSum
        let gLog = peakGuitarLog * 0.55 + centGuitarLog * 0.45
        let guitarPitchNorm = max(0, min(1, (gLog - log2f(280)) / (log2f(3200) - log2f(280))))

        let peakBassLog = log2f(max(Float(peakBassBin) * binHz, 45))
        let centBassLog = bassWeightedFreq / bassWeightSum
        let bLog = peakBassLog * 0.6 + centBassLog * 0.4
        let bassPitchNorm = max(0, min(1, (bLog - log2f(48)) / (log2f(260) - log2f(48))))

        let centFullLog = fullWeightedFreq / fullWeightSum
        let fullPitchNorm = max(0, min(1, (centFullLog - log2f(180)) / (log2f(2800) - log2f(180))))

        // Drum kit classification from transient band ratios
        let snareScore = lowMidFlux * 0.9 + guitarFlux * 0.55 * (1.0 - harmonicity * 0.6)
        let kickScore = subBassFlux * 1.35
        let hatScore = highFlux * 1.35
        let tomScore = lowMidFlux * 1.1 * harmonicity
        let crashScore = (highFlux * 0.8 + guitarFlux * 0.5) * (highEnergy > 0.04 ? 1.25 : 0.6)

        var drumLane = 0
        var bestDrum = kickScore
        if snareScore > bestDrum { bestDrum = snareScore; drumLane = 1 }
        if hatScore > bestDrum { bestDrum = hatScore; drumLane = 2 }
        if tomScore > bestDrum { bestDrum = tomScore; drumLane = 3 }
        if crashScore > bestDrum && highFlux > 0.08 { drumLane = 4 }

        // Optional visual spectrum update (32 log bands)
        if updateVisualSpectrum {
            for i in 0..<32 {
                let (b0, b1) = visualBandRanges[i]
                var peak: Float = 0
                for k in b0..<b1 {
                    if mags[k] > peak { peak = mags[k] }
                }
                // Perceptual compression + mild high-freq boost so treble dances nicely
                let boost = 1.0 + Float(i) * 0.065
                let norm = min(1.0, log1pf(peak * 36.0 * boost) / 3.4)
                if norm > visualBins[i] {
                    visualBins[i] = visualBins[i] * 0.35 + norm * 0.65
                } else {
                    visualBins[i] = visualBins[i] * 0.82 + norm * 0.18
                }
            }
        }

        // Save previous magnitudes
        prevMags.withUnsafeMutableBufferPointer { dst in
            mags.withUnsafeBufferPointer { src in
                dst.baseAddress!.update(from: src.baseAddress!, count: halfSize)
            }
        }

        let frame = SpectralFrame(
            time: time,
            rms: rms,
            subBassFlux: subBassFlux,
            bassFlux: bassFlux,
            lowMidFlux: lowMidFlux,
            guitarFlux: guitarFlux,
            highFlux: highFlux,
            fullFlux: fullFlux,
            bassEnergy: bassEnergy / Float(max(1, b290 - b42)),
            guitarEnergy: guitarEnergy / Float(max(1, b4800 - b290)),
            drumEnergy: (subBassEnergy + lowMidEnergy + highEnergy) / Float(max(1, b14500)),
            fullEnergy: fullEnergy / Float(max(1, b14500)),
            harmonicity: harmonicity,
            guitarPitchNorm: guitarPitchNorm,
            bassPitchNorm: bassPitchNorm,
            fullPitchNorm: fullPitchNorm,
            drumLaneHint: drumLane
        )
        return (frame, visualBins)
    }

    func computeVisualSpectrumOnly(samples: UnsafePointer<Float>) -> [Float] {
        vDSP_vmul(samples, 1, window, 1, &windowed, 1, vDSP_Length(fftSize))
        realBuf.withUnsafeMutableBufferPointer { rPtr in
            imagBuf.withUnsafeMutableBufferPointer { iPtr in
                var split = DSPSplitComplex(realp: rPtr.baseAddress!, imagp: iPtr.baseAddress!)
                windowed.withUnsafeBufferPointer { wPtr in
                    wPtr.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: halfSize) { cPtr in
                        vDSP_ctoz(cPtr, 2, &split, 1, vDSP_Length(halfSize))
                    }
                }
                vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(FFT_FORWARD))
                vDSP_zvmags(&split, 1, &mags, 1, vDSP_Length(halfSize))
            }
        }
        var scale = Float(1.0 / Double(fftSize))
        vDSP_vsmul(mags, 1, &scale, &mags, 1, vDSP_Length(halfSize))
        var count = Int32(halfSize)
        vvsqrtf(&mags, mags, &count)

        for i in 0..<32 {
            let (b0, b1) = visualBandRanges[i]
            var peak: Float = 0
            for k in b0..<b1 {
                if mags[k] > peak { peak = mags[k] }
            }
            let boost = 1.0 + Float(i) * 0.065
            let norm = min(1.0, log1pf(peak * 38.0 * boost) / 3.4)
            if norm > visualBins[i] {
                visualBins[i] = visualBins[i] * 0.3 + norm * 0.7
            } else {
                visualBins[i] = visualBins[i] * 0.8 + norm * 0.2
            }
        }
        return visualBins
    }
}

enum AudioAnalyzer {
    static func onsetStrength(for frame: SpectralFrame, instrument: InstrumentFocus) -> Float {
        switch instrument {
        case .guitar:
            // Reward harmonic guitar attacks while suppressing pure cymbal/kick bleed
            let harmonicWeight: Float = 0.45 + 0.85 * frame.harmonicity
            return (frame.guitarFlux * 1.15 + frame.lowMidFlux * 0.35) * harmonicWeight
        case .bass:
            return frame.bassFlux * 1.2 + frame.subBassFlux * 0.45
        case .drums:
            // Emphasize sharp transient attacks across kick, snare, hats
            let percWeight: Float = 1.25 - 0.45 * frame.harmonicity
            return (frame.subBassFlux * 0.95 + frame.lowMidFlux * 0.85 + frame.highFlux * 0.85) * percWeight
        case .full:
            return frame.fullFlux * 1.0 + frame.guitarFlux * 0.45 + frame.subBassFlux * 0.35
        }
    }

    static func bandEnergy(for frame: SpectralFrame, instrument: InstrumentFocus) -> Float {
        switch instrument {
        case .guitar: return frame.guitarEnergy
        case .bass: return frame.bassEnergy
        case .drums: return frame.drumEnergy
        case .full: return frame.fullEnergy
        }
    }

    static func rawPitchValue(for frame: SpectralFrame, instrument: InstrumentFocus) -> Float {
        switch instrument {
        case .guitar: return frame.guitarPitchNorm
        case .bass: return frame.bassPitchNorm
        case .full: return frame.fullPitchNorm * 0.65 + frame.guitarPitchNorm * 0.35
        case .drums: return Float(frame.drumLaneHint) / 4.0
        }
    }

    static func pitchLane(
        for frame: SpectralFrame,
        instrument: InstrumentFocus,
        laneCount: Int,
        prevLane: Int,
        prevPitch: Float,
        pitchLo: Float = 0.0,
        pitchHi: Float = 1.0,
        sameLaneRun: Int = 0
    ) -> (Int, Float) {
        if instrument == .drums {
            return (min(laneCount - 1, frame.drumLaneHint), Float(frame.drumLaneHint) / 4.0)
        }
        let raw = rawPitchValue(for: frame, instrument: instrument)
        let span = max(0.14, pitchHi - pitchLo)
        let pitch = max(0, min(1, (raw - pitchLo) / span))

        // Smooth melodic mapping across full lane width
        let targetLane = max(0, min(laneCount - 1, Int(floor(pitch * Float(laneCount) * 0.999))))
        let pitchDelta = pitch - prevPitch

        var lane = targetLane
        if abs(pitchDelta) < 0.04 && abs(targetLane - prevLane) <= 1 && sameLaneRun < 3 {
            // Very similar pitch -> anchor briefly on previous lane for authentic riff chugging
            lane = prevLane
        } else if abs(targetLane - prevLane) > 2 && abs(pitchDelta) < 0.32 {
            // Smooth giant leaps unless the pitch truly jumped an octave+
            lane = prevLane + (targetLane > prevLane ? 2 : -2)
        }
        // Prevent monotonous 5+ identical single-lane runs unless pitch is locked dead-flat
        if lane == prevLane && sameLaneRun >= 4 && abs(pitchDelta) > 0.015 {
            lane = (lane + (pitchDelta >= 0 ? 1 : -1) + laneCount) % laneCount
        }
        lane = max(0, min(laneCount - 1, lane))
        return (lane, pitch)
    }

    /// Estimates BPM & beat phase from an onset envelope sampled at hopDuration seconds
    static func estimateTempo(onsetEnv: [Float], hopDuration: Double) -> (bpm: Double, phase: Double) {
        let n = onsetEnv.count
        guard n > 120 else { return (120.0, 0.0) }

        // Remove mean
        var mean: Float = 0
        vDSP_meanv(onsetEnv, 1, &mean, vDSP_Length(n))
        var centered = [Float](repeating: 0, count: n)
        var negMean = -mean
        vDSP_vsadd(onsetEnv, 1, &negMean, &centered, 1, vDSP_Length(n))
        for i in 0..<n { if centered[i] < 0 { centered[i] = 0 } }

        let minLag = max(10, Int(round((60.0 / 186.0) / hopDuration)))
        let maxLag = min(n / 2, Int(round((60.0 / 74.0) / hopDuration)))
        guard maxLag > minLag else { return (120.0, 0.0) }

        var bestLag = minLag
        var bestScore: Float = -1
        for lag in minLag...maxLag {
            var sum: Float = 0
            let limit = n - lag
            // Stride by 2 for ultra-fast autocorrelation
            var i = 0
            while i < limit {
                sum += centered[i] * centered[i + lag]
                i += 2
            }
            let bpmCandidate = 60.0 / (Double(lag) * hopDuration)
            // Mild perceptual preference centered around classic rock 122 BPM (avoids half/double time errors)
            let prior = Float(exp(-0.5 * pow((log2(bpmCandidate / 122.0)) / 0.45, 2.0)))
            let score = (sum / Float(max(1, limit))) * prior
            if score > bestScore {
                bestScore = score
                bestLag = lag
            }
        }

        let rawBPM = 60.0 / (Double(bestLag) * hopDuration)
        let bpm = max(72.0, min(188.0, (rawBPM * 2.0).rounded() / 2.0))
        let beatPeriod = 60.0 / bpm

        // Find best beat phase offset (0..<beatPeriod)
        let phaseSteps = 32
        var bestPhase = 0.0
        var bestPhaseScore: Float = -1
        for s in 0..<phaseSteps {
            let candidatePhase = (Double(s) / Double(phaseSteps)) * beatPeriod
            var score: Float = 0
            var t = candidatePhase
            let totalDuration = Double(n) * hopDuration
            while t < totalDuration {
                let idx = Int(round(t / hopDuration))
                if idx >= 0 && idx < n {
                    score += centered[idx]
                }
                t += beatPeriod
            }
            if score > bestPhaseScore {
                bestPhaseScore = score
                bestPhase = candidatePhase
            }
        }
        return (bpm, bestPhase)
    }

    /// Generates a full playable Guitar Hero chart from decoded mono PCM audio
    static func analyzeOfflineTrack(
        monoSamples: [Float],
        sampleRate: Double,
        trackBase: TrackInfo,
        instrument: InstrumentFocus,
        difficulty: DifficultyLevel,
        knownBPM: Double? = nil,
        enableBigRockEnding: Bool = true,
        stemSeparated: Bool = true,
        ticket: PlaybackTicket? = nil
    ) throws -> ChartPayload {
        let fftSize = 2048
        let hopSize = 512
        let hopDuration = Double(hopSize) / sampleRate
        let fft = FFTProcessor(fftSize: fftSize, sampleRate: sampleRate)

        var frames: [SpectralFrame] = []
        frames.reserveCapacity(monoSamples.count / hopSize + 1)

        var offset = 0
        try monoSamples.withUnsafeBufferPointer { buf in
            guard let base = buf.baseAddress else { return }
            while offset + fftSize <= monoSamples.count {
                try ticket?.check()
                let time = Double(offset + fftSize / 2) / sampleRate
                let (frame, _) = fft.process(samples: base.advanced(by: offset), time: time, updateVisualSpectrum: false)
                frames.append(frame)
                offset += hopSize
            }
        }

        let duration = Double(monoSamples.count) / sampleRate
        guard frames.count > 20 else {
            return ChartPayload(
                track: trackBase,
                instrument: instrument.rawValue,
                difficulty: difficulty.rawValue,
                notes: [],
                beatLines: [],
                sections: [],
                bigRockEnding: nil,
                stemSeparated: stemSeparated
            )
        }

        // Compute instrument-specific onset envelope & overall beat envelope
        let instEnv = frames.map { onsetStrength(for: $0, instrument: instrument) }
        let beatEnv = frames.map { onsetStrength(for: $0, instrument: .full) }

        let (detectedBPM, beatPhase) = estimateTempo(onsetEnv: beatEnv, hopDuration: hopDuration)
        let bpm = knownBPM ?? detectedBPM
        let beatPeriod = 60.0 / bpm

        // Generate BeatLines across the entire track
        var beatLines: [BeatLine] = []
        var beatTime = beatPhase
        var beatIdx = 0
        while beatTime < duration {
            if beatTime >= 0.05 {
                beatLines.append(BeatLine(time: beatTime, isMeasure: beatIdx % 4 == 0))
            }
            beatTime += beatPeriod
            beatIdx += 1
        }

        // Compute global RMS & onset statistics for adaptive thresholding
        var maxEnv: Float = 1e-5
        var meanEnv: Float = 0
        vDSP_maxv(instEnv, 1, &maxEnv, vDSP_Length(instEnv.count))
        vDSP_meanv(instEnv, 1, &meanEnv, vDSP_Length(instEnv.count))

        let halfWin = 34 // ~0.36s each side
        let floorThreshold = max(meanEnv * 0.55, maxEnv * 0.06)

        struct RawPeak {
            let frameIndex: Int
            let time: Double
            let strength: Float
            let energy: Float
        }

        var peaks: [RawPeak] = []
        // Let the Club opener teach the fourth fret before adding chords.
        // Keep later Medium charts at full density.
        let clubOpener = difficulty == .medium && trackBase.recommendedTier == 2
        let singleBeats = difficulty.singleBeatMix(instrument)
        let theaterOpener = difficulty == .hard && trackBase.recommendedTier == 3
        var lastPeakTime = -10.0

        for i in 2..<(frames.count - 2) {
            let val = instEnv[i]
            guard val > floorThreshold, frames[i].rms > 0.008 else { continue }
            // Must be local peak within +/- 2 frames
            guard val >= instEnv[i - 1], val >= instEnv[i + 1], val > instEnv[i - 2], val >= instEnv[i + 2] else { continue }

            // Local adaptive mean
            let lo = max(0, i - halfWin)
            let hi = min(frames.count - 1, i + halfWin)
            var localSum: Float = 0
            for j in lo...hi { localSum += instEnv[j] }
            let localMean = localSum / Float(hi - lo + 1)

            let thresh = max(floorThreshold, localMean * difficulty.thresholdMultiplier)
            guard val >= thresh else { continue }

            let t = frames[i].time
            guard t >= 0.65, t < duration - 0.35 else { continue }

            // Introduce short runs with a recovery beat. Club gets pairs
            // and Theater gets triples before the faster Arena set.
            var minGap = difficulty.minNoteGap
            if singleBeats {
                // Each onset can move by up to 22 ms during beat alignment.
                minGap = max(0.445, beatPeriod * 0.85)
            } else if clubOpener && (t < beatPeriod * 16 || (peaks.count >= 2
                && lastPeakTime - peaks[peaks.count - 2].time < beatPeriod * 0.75)) {
                minGap = 0.33
            } else if theaterOpener && peaks.count >= 3
                && lastPeakTime - peaks[peaks.count - 3].time < beatPeriod * 1.35 {
                minGap = 0.30
            }

            if t - lastPeakTime < minGap {
                // Keep stronger peak if within gap window
                if let last = peaks.last, val > last.strength * 1.15 {
                    peaks.removeLast()
                    peaks.append(RawPeak(frameIndex: i, time: t, strength: val, energy: bandEnergy(for: frames[i], instrument: instrument)))
                    lastPeakTime = t
                }
                continue
            }

            peaks.append(RawPeak(frameIndex: i, time: t, strength: val, energy: bandEnergy(for: frames[i], instrument: instrument)))
            lastPeakTime = t
        }

        // Convert peaks into musical 5-lane Guitar Hero ChartNotes (lanes, chords, sustains, HOPOs, Star Power)
        var notes: [ChartNote] = []
        var nextId = 1
        var prevLane = 1
        var prevPitch: Float = 0.4
        var prevNoteTime = -10.0
        var nextChordTime = clubOpener ? beatPeriod * 16 : 0
        let laneCount = difficulty.laneCount

        // Determine Star Power phrase windows (~every 18-24s during high-energy sections)
        var starPowerPeakIndices = Set<Int>()
        var nextSPTime = 11.0
        var pIdx = 0
        while pIdx < peaks.count {
            let pk = peaks[pIdx]
            let remaining = peaks.count - pIdx
            if pk.time >= nextSPTime && pk.strength >= meanEnv * 1.4 && remaining >= 5 {
                let phraseLen = min(8, remaining)
                for k in 0..<phraseLen {
                    starPowerPeakIndices.insert(pIdx + k)
                }
                nextSPTime = peaks[pIdx + phraseLen - 1].time + 19.0
                pIdx += phraseLen
                continue
            }
            pIdx += 1
        }

        // Adaptive per-song pitch range (10th to 92nd percentile) so every song uses all 3/4/5 lanes naturally!
        let peakPitches = peaks.map { rawPitchValue(for: frames[$0.frameIndex], instrument: instrument) }.sorted()
        let pitchLo: Float = peakPitches.isEmpty ? 0.0 : peakPitches[Int(Double(peakPitches.count - 1) * 0.10)]
        let pitchHi: Float = peakPitches.isEmpty ? 1.0 : max(pitchLo + 0.16, peakPitches[Int(Double(peakPitches.count - 1) * 0.92)])

        var sameLaneRun = 0
        for idx in 0..<peaks.count {
            let pk = peaks[idx]
            let frame = frames[pk.frameIndex]
            let (targetLane, pitch) = pitchLane(
                for: frame,
                instrument: instrument,
                laneCount: laneCount,
                prevLane: prevLane,
                prevPitch: prevPitch,
                pitchLo: pitchLo,
                pitchHi: pitchHi,
                sameLaneRun: sameLaneRun
            )
            let lane = difficulty.playableLane(targetLane, after: prevLane, instrument: instrument)
            sameLaneRun = (lane == prevLane) ? (sameLaneRun + 1) : 0

            // Quantize slightly toward beat subdivisions (16th-note grid) only when very close (<24ms) so groove feels tight!
            let sixteenth = beatPeriod / 4.0
            let rel = pk.time - beatPhase
            let nearestGrid = beatPhase + round(rel / sixteenth) * sixteenth
            let noteTime = abs(nearestGrid - pk.time) < 0.022 ? nearestGrid : pk.time

            // Check sustain duration: scan forward until energy drops below 48% of onset or next peak approaches
            let nextPeakTime = (idx + 1 < peaks.count) ? peaks[idx + 1].time : duration
            var sustainDuration = 0.0
            if instrument != .drums && (nextPeakTime - noteTime) >= 0.42 {
                let startEnergy = max(pk.energy, 1e-4)
                var endFrame = pk.frameIndex
                let maxScanFrame = min(frames.count - 1, pk.frameIndex + Int((min(3.0, nextPeakTime - noteTime - 0.14)) / hopDuration))
                if maxScanFrame > pk.frameIndex + 22 {
                    var f = pk.frameIndex + 6
                    while f <= maxScanFrame {
                        let e = bandEnergy(for: frames[f], instrument: instrument)
                        if e < startEnergy * 0.42 {
                            break
                        }
                        endFrame = f
                        f += 1
                    }
                    let candDur = frames[endFrame].time - noteTime
                    if candDur >= 0.30 {
                        sustainDuration = min(candDur, nextPeakTime - noteTime - (singleBeats ? 0.18 : 0.14))
                    }
                }
            }

            // Decide if this peak should be a Power Chord (strong accents on Medium/Hard/Expert)
            let isStrongAccent = pk.strength > meanEnv * 2.55 && frame.rms > 0.08
            let isMegaAccent = pk.strength > meanEnv * 3.35 && frame.rms > 0.13
            var chordLanes = [lane]

            if !singleBeats && difficulty.allowChords && instrument != .bass && isStrongAccent
                && noteTime >= nextChordTime && (noteTime - prevNoteTime) > 0.22 {
                if clubOpener { nextChordTime = noteTime + beatPeriod * 4 }
                let secondLane: Int
                if lane + 2 < laneCount {
                    secondLane = lane + 2
                } else if lane - 2 >= 0 {
                    secondLane = lane - 2
                } else {
                    secondLane = (lane + 1) % laneCount
                }
                chordLanes.append(secondLane)

                if difficulty.maxChordSize >= 3 && isMegaAccent && laneCount >= 5 {
                    let thirdLane = (lane == 0) ? 4 : (lane == 4 ? 0 : (lane < 2 ? 4 : 0))
                    if !chordLanes.contains(thirdLane) {
                        chordLanes.append(thirdLane)
                    }
                }
                chordLanes.sort()
            }

            // HOPO detection: fast single-note melodic transition in Hard/Expert
            let isHopo = difficulty.allowHopo
                && chordLanes.count == 1
                && sustainDuration == 0
                && lane != prevLane
                && (noteTime - prevNoteTime) > 0.06
                && (noteTime - prevNoteTime) <= 0.195

            let isSP = starPowerPeakIndices.contains(idx)

            for cl in chordLanes {
                notes.append(ChartNote(
                    id: nextId,
                    time: noteTime,
                    lane: cl,
                    duration: sustainDuration,
                    isHopo: isHopo,
                    isStarPower: isSP
                ))
                nextId += 1
            }

            prevLane = lane
            prevPitch = pitch
            prevNoteTime = noteTime
        }

        // Optional Big Rock Ending (climax free-shred finale on songs >= 30s)
        var breWindow: BigRockWindow? = nil
        if enableBigRockEnding && duration >= 30.0 && notes.count >= 25 {
            let finishTime = max(duration - 1.35, (notes.last?.time ?? (duration - 1.5)))
            let breDur = min(4.2, max(2.8, beatPeriod * 8.0))
            let breStart = max(duration * 0.72, finishTime - breDur - 0.55)
            let breEnd = finishTime - 0.50
            if breEnd - breStart >= 2.2 {
                // Remove regular notes inside the free-shred zone and add a big finale Crash chord!
                notes.removeAll { $0.time >= breStart - 0.08 && $0.time <= finishTime + 0.15 }
                for cl in difficulty.finaleFrets(instrument) {
                    notes.append(ChartNote(
                        id: nextId,
                        time: finishTime,
                        lane: cl,
                        duration: min(0.75, max(0, duration - finishTime)),
                        isHopo: false,
                        isStarPower: true
                    ))
                    nextId += 1
                }
                notes.sort { $0.time < $1.time }
                breWindow = BigRockWindow(startTime: breStart, endTime: breEnd, finishNoteTime: finishTime)
            }
        }

        // Detect musical sections for Practice Riff Repeater
        let sections = detectSongSections(frames: frames, duration: duration, bpm: bpm, bre: breWindow)

        // Compute objective Shred Rating (1.0 .. 10.0) & Recommended Tour Tier (1..5)
        let notesPerSec = Double(notes.count) / max(10.0, duration)
        let bpmScore = max(0.0, min(3.8, (bpm - 84.0) / 22.0))
        let densityScore = max(0.0, min(4.6, notesPerSec * 1.15))
        let energyAvg = Double(frames.reduce(0) { $0 + $1.guitarEnergy } / Float(max(1, frames.count)))
        let energyScore = min(1.8, energyAvg * 18.0)
        let computedShred = max(1.2, min(9.9, 1.0 + bpmScore + densityScore + energyScore))
        let shred = trackBase.shredRating > 0 ? trackBase.shredRating : computedShred
        let tier = trackBase.recommendedTier > 0 ? trackBase.recommendedTier : max(1, min(5, Int(ceil(shred / 2.0))))

        let updatedTrack = TrackInfo(
            id: trackBase.id,
            title: trackBase.title,
            artist: trackBase.artist,
            subtitle: trackBase.subtitle,
            duration: duration,
            bpm: bpm,
            sourceType: trackBase.sourceType,
            filePath: trackBase.filePath,
            shredRating: (shred * 10.0).rounded() / 10.0,
            recommendedTier: tier,
            persistentId: trackBase.persistentId,
            album: trackBase.album,
            taggedBPM: trackBase.taggedBPM,
            previewStart: trackBase.previewStart
        )

        return ChartPayload(
            track: updatedTrack,
            instrument: instrument.rawValue,
            difficulty: difficulty.rawValue,
            notes: notes,
            beatLines: beatLines,
            sections: sections,
            bigRockEnding: breWindow,
            stemSeparated: stemSeparated
        )
    }

    /// Detects musical sections (Intro, Verse, Chorus, Guitar Solo, Bridge, Finale) for Practice Mode
    static func detectSongSections(frames: [SpectralFrame], duration: Double, bpm: Double, bre: BigRockWindow?) -> [SongSection] {
        guard duration > 12, !frames.isEmpty else {
            return [SongSection(id: "sec-0", name: "Full Track", startTime: 0, endTime: max(0, duration), intensity: 0.6)]
        }
        let barSec = (60.0 / max(72.0, bpm)) * 4.0
        let targetBars = duration > 150 ? 12.0 : 8.0
        let secLen = max(8.0, min(24.0, barSec * targetBars))
        let count = max(3, min(10, Int(round(duration / secLen))))
        let step = duration / Double(count)

        struct RawSec {
            let start: Double
            let end: Double
            let energy: Double
            let guitarPeak: Double
        }

        var rawSecs: [RawSec] = []
        for i in 0..<count {
            let s = Double(i) * step
            let e = (i == count - 1) ? duration : Double(i + 1) * step
            var sumE = 0.0
            var sumG = 0.0
            var n = 0
            for f in frames where f.time >= s && f.time < e {
                sumE += Double(f.rms)
                sumG += Double(f.guitarFlux * (0.4 + 0.6 * f.harmonicity))
                n += 1
            }
            rawSecs.append(RawSec(
                start: s,
                end: e,
                energy: n > 0 ? sumE / Double(n) : 0.1,
                guitarPeak: n > 0 ? sumG / Double(n) : 0.05
            ))
        }

        let maxE = max(0.01, rawSecs.map(\.energy).max() ?? 0.2)
        // Find the peak guitar-shred section in the second half to label "Guitar Solo"
        var soloIdx = -1
        var bestSolo = -1.0
        for i in max(1, count / 2)..<max(1, count - 1) {
            if rawSecs[i].guitarPeak > bestSolo {
                bestSolo = rawSecs[i].guitarPeak
                soloIdx = i
            }
        }

        var sections: [SongSection] = []
        var verseNum = 1
        var chorusNum = 1
        for (i, rs) in rawSecs.enumerated() {
            let normE = min(1.0, rs.energy / maxE)
            let name: String
            if i == 0 {
                name = "Intro"
            } else if i == count - 1 {
                name = bre != nil ? "Finale & Big Rock Ending" : "Outro"
            } else if i == soloIdx {
                name = "Guitar Solo"
            } else if normE >= 0.78 {
                name = "Chorus \(chorusNum)"
                chorusNum += 1
            } else if i == count - 2 && normE < 0.65 {
                name = "Bridge"
            } else {
                name = "Verse \(verseNum)"
                verseNum += 1
            }
            sections.append(SongSection(
                id: "sec-\(i)",
                name: name,
                startTime: rs.start,
                endTime: rs.end,
                intensity: normE
            ))
        }
        return sections
    }

    /// Fast 3-slice audio scanner for building a World Tour Campaign from a user's Mac music folder
    static func quickShredAnalysis(url: URL) -> (bpm: Double, duration: Double, shredRating: Double, tier: Int, previewStart: Double)? {
        guard let file = try? AVAudioFile(forReading: url) else { return nil }
        let sr = file.processingFormat.sampleRate
        guard sr > 8000, file.length > Int64(sr * 8) else { return nil }
        let duration = Double(file.length) / sr
        let sliceFrames = AVAudioFrameCount(min(Double(file.length), sr * 5.0))
        let fractions = [0.22, 0.50, 0.74]
        var hook = (start: duration * 0.35, energy: Float.zero)

        var allEnv: [Float] = []
        var guitarEnergies: [Float] = []
        var peakFluxes: [Float] = []
        let fft = FFTProcessor(fftSize: 2048, sampleRate: sr)
        let hop = 512

        for frac in fractions {
            let startPos = AVAudioFramePosition(max(0, min(Double(file.length) - Double(sliceFrames), Double(file.length) * frac)))
            file.framePosition = startPos
            guard let buf = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: sliceFrames) else { continue }
            do { try file.read(into: buf, frameCount: sliceFrames) } catch { continue }

            let framesRead = Int(buf.frameLength)
            guard framesRead >= 2048 else { continue }
            var mono = [Float](repeating: 0, count: framesRead)
            let ch = Int(buf.format.channelCount)
            if let data = buf.floatChannelData {
                if ch >= 2 {
                    for i in 0..<framesRead { mono[i] = 0.5 * (data[0][i] + data[1][i]) }
                } else {
                    for i in 0..<framesRead { mono[i] = data[0][i] }
                }
            }

            // Use the strongest sampled passage as a hook without decoding the whole song.
            var rms: Float = 0
            vDSP_rmsqv(mono, 1, &rms, vDSP_Length(framesRead))
            if rms > hook.energy { hook = (Double(startPos) / sr, rms) }
            fft.reset()
            var offset = 0
            mono.withUnsafeBufferPointer { ptr in
                guard let base = ptr.baseAddress else { return }
                while offset + 2048 <= framesRead {
                    let (frame, _) = fft.process(samples: base.advanced(by: offset), time: Double(offset) / sr, updateVisualSpectrum: false)
                    let sFull = onsetStrength(for: frame, instrument: .full)
                    let sGtr = onsetStrength(for: frame, instrument: .guitar)
                    allEnv.append(sFull)
                    guitarEnergies.append(frame.guitarEnergy)
                    peakFluxes.append(sGtr)
                    offset += hop
                }
            }
        }

        guard allEnv.count > 80 else { return nil }
        let (bpm, _) = estimateTempo(onsetEnv: allEnv, hopDuration: Double(hop) / sr)

        // Count energetic onset peaks across our sampled 15 seconds
        var meanG: Float = 0
        vDSP_meanv(peakFluxes, 1, &meanG, vDSP_Length(peakFluxes.count))
        var peakCount = 0
        for i in 1..<(peakFluxes.count - 1) {
            if peakFluxes[i] > max(0.035, meanG * 1.45) && peakFluxes[i] >= peakFluxes[i - 1] && peakFluxes[i] >= peakFluxes[i + 1] {
                peakCount += 1
            }
        }
        let sampledSeconds = Double(peakFluxes.count) * (Double(hop) / sr)
        let onsetRate = Double(peakCount) / max(3.0, sampledSeconds)

        var avgGuitarEnergy: Float = 0
        vDSP_meanv(guitarEnergies, 1, &avgGuitarEnergy, vDSP_Length(guitarEnergies.count))

        let bpmScore = max(0.0, min(3.8, (bpm - 80.0) / 22.0))
        let onsetScore = max(0.0, min(4.2, onsetRate * 0.72))
        let energyScore = max(0.0, min(1.8, Double(avgGuitarEnergy) * 20.0))
        let rating = max(1.2, min(9.9, ((1.0 + bpmScore + onsetScore + energyScore) * 10.0).rounded() / 10.0))
        let tier = max(1, min(5, Int(ceil(rating / 2.0))))
        return (bpm, duration, rating, tier, hook.start)
    }

    /// Phase-accurate STFT/ISTFT instrument stem separator for local audio files.
    /// Guarantees `stem + backing == original` so normal play is 100% transparent,
    /// while missing a note cleanly drops ONLY the target instrument stem!
    static func separateInstrumentStem(
        left: [Float],
        right: [Float],
        sampleRate: Double,
        instrument: InstrumentFocus,
        ticket: PlaybackTicket? = nil
    ) throws -> (stemL: [Float], stemR: [Float], backingL: [Float], backingR: [Float]) {
        let count = min(left.count, right.count)
        let fftSize = 2048
        let half = fftSize / 2
        let hop = fftSize / 2 // 50% overlap Hann window sums identically to 1.0!
        guard count > fftSize * 2 else {
            return (left, right, [Float](repeating: 0, count: count), [Float](repeating: 0, count: count))
        }

        let log2n = vDSP_Length(round(log2(Double(fftSize))))
        guard let setup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2)) else {
            return (left, right, [Float](repeating: 0, count: count), [Float](repeating: 0, count: count))
        }
        defer { vDSP_destroy_fftsetup(setup) }

        // Exact COLA Hann window for 50% overlap-add
        var window = [Float](repeating: 0, count: fftSize)
        vDSP_hann_window(&window, vDSP_Length(fftSize), Int32(vDSP_HANN_NORM))

        let binHz = Float(sampleRate / Double(fftSize))
        // Precompute smooth per-bin frequency weights for target instrument
        var freqMask = [Float](repeating: 0, count: half)
        for k in 1..<half {
            let hz = Float(k) * binHz
            switch instrument {
            case .guitar:
                // Smooth bandpass 240Hz .. 4800Hz (keeps kick/bass < 200Hz & cymbal air > 5.8kHz in backing!)
                let lo = min(1.0, max(0.0, (hz - 190.0) / 140.0))
                let hi = min(1.0, max(0.0, (5800.0 - hz) / 1400.0))
                freqMask[k] = lo * hi * 0.90
            case .bass:
                // Low-end fundamental + warm 2nd harmonic 35Hz .. 310Hz
                let lo = min(1.0, max(0.0, (hz - 30.0) / 25.0))
                let hi = min(1.0, max(0.0, (360.0 - hz) / 110.0))
                freqMask[k] = lo * hi * 0.92
            case .drums:
                // Percussive kick + snare snap + cymbal brilliance mask
                let kick = (hz >= 40 && hz <= 135) ? Float(0.88) : 0
                let snare = (hz >= 170 && hz <= 420) ? Float(0.75) : 0
                let top = min(1.0, max(0.0, (hz - 4200.0) / 1800.0)) * 0.85
                freqMask[k] = max(kick, max(snare, top))
            case .full:
                // Lead/melody focus 220Hz .. 4200Hz
                let lo = min(1.0, max(0.0, (hz - 180.0) / 120.0))
                let hi = min(1.0, max(0.0, (4800.0 - hz) / 1200.0))
                freqMask[k] = lo * hi * 0.82
            }
        }

        func filterChannel(_ input: [Float]) throws -> [Float] {
            var output = [Float](repeating: 0, count: count)
            var frameBuf = [Float](repeating: 0, count: fftSize)
            var real = [Float](repeating: 0, count: half)
            var imag = [Float](repeating: 0, count: half)
            var prevMag = [Float](repeating: 0, count: half)
            var outFrame = [Float](repeating: 0, count: fftSize)
            let invScale = Float(1.0 / Double(2 * fftSize)) // vDSP_fft_zrip roundtrip scaling

            var pos = 0
            while pos + fftSize <= count {
                try ticket?.check()
                // Window input frame
                input.withUnsafeBufferPointer { src in
                    vDSP_vmul(src.baseAddress!.advanced(by: pos), 1, window, 1, &frameBuf, 1, vDSP_Length(fftSize))
                }

                real.withUnsafeMutableBufferPointer { rPtr in
                    imag.withUnsafeMutableBufferPointer { iPtr in
                        var split = DSPSplitComplex(realp: rPtr.baseAddress!, imagp: iPtr.baseAddress!)
                        frameBuf.withUnsafeBufferPointer { fPtr in
                            fPtr.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: half) { cPtr in
                                vDSP_ctoz(cPtr, 2, &split, 1, vDSP_Length(half))
                            }
                        }
                        vDSP_fft_zrip(setup, &split, 1, log2n, FFTDirection(FFT_FORWARD))

                        // Apply smooth harmonic/percussive spectral mask per bin
                        rPtr[0] = 0
                        iPtr[0] = 0
                        for k in 1..<half {
                            let re = rPtr[k]
                            let im = iPtr[k]
                            let mag = sqrtf(re * re + im * im)
                            let prev = prevMag[k]
                            prevMag[k] = prev * 0.55 + mag * 0.45

                            var mask = freqMask[k]
                            if instrument == .guitar || instrument == .bass {
                                // Reward harmonic stability (suppress pure transient drum bleed into guitar stem!)
                                let fluxRatio = abs(mag - prev) / max(mag + prev, 1e-5)
                                let harmonicBias = max(0.35, min(1.0, 1.08 - fluxRatio * 0.72))
                                mask *= harmonicBias
                            } else if instrument == .drums {
                                // Reward sharp transient attacks so vocals/guitar stay in backing!
                                let fluxRatio = max(0, mag - prev) / max(mag, 1e-5)
                                let percBias = max(0.18, min(1.0, 0.25 + fluxRatio * 1.35))
                                mask *= percBias
                            }
                            rPtr[k] = re * mask
                            iPtr[k] = im * mask
                        }

                        vDSP_fft_zrip(setup, &split, 1, log2n, FFTDirection(FFT_INVERSE))
                        outFrame.withUnsafeMutableBufferPointer { oPtr in
                            oPtr.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: half) { cPtr in
                                vDSP_ztoc(&split, 1, cPtr, 2, vDSP_Length(half))
                            }
                        }
                    }
                }

                // Overlap-add into output buffer
                for i in 0..<fftSize {
                    output[pos + i] += outFrame[i] * invScale
                }
                pos += hop
            }
            return output
        }

        let stemL = try filterChannel(left)
        let stemR = try filterChannel(right)
        var backingL = [Float](repeating: 0, count: count)
        var backingR = [Float](repeating: 0, count: count)
        for i in 0..<count {
            backingL[i] = left[i] - stemL[i]
            backingR[i] = right[i] - stemR[i]
        }
        return (stemL, stemR, backingL, backingR)
    }
}

/// Real-time streaming analyzer for Live Mac Audio Capture (CoreAudio Process Tap)
final class LiveStreamAnalyzer {
    private let fftSize = 2048
    private let hopSize = 512
    private let sampleRate: Double
    private let hopDuration: Double
    private let fft: FFTProcessor

    var instrument: InstrumentFocus
    var difficulty: DifficultyLevel
    var exactSync: Bool
    var lookaheadSeconds: Double
    var dynamicIntensity: Bool = false
    var dynamicHeat: Float = 0.0 // 0..1 escalates live note density & excitement!

    // Audio sample accumulator for hops
    private var sampleQueue: [Float] = []

    // Rolling spectral frame history for 0.24s micro-lookahead peak & sustain confirmation
    private var frameHistory: [SpectralFrame] = []
    private var strengthHistory: [Float] = []
    private var onsetEnvHistory: [Float] = []
    private let microLookaheadFrames: Int

    // Note emission state
    private var nextNoteId = 10000
    private var lastNoteTime = -10.0
    private var prevLane = 1
    private var prevPitch: Float = 0.45
    private var sameLaneRun = 0
    private var livePitchHistory: [Float] = []
    private var starPowerCounter = 0
    private var starPowerRemaining = 0

    // Live BPM tracking & beat line generation
    private(set) var currentBPM: Double = 120.0
    private var beatPhaseOrigin: Double = 0.0
    private var lastEmittedBeatTime: Double = 0.0
    private var beatIndex: Int = 0
    private var lastTempoUpdateTime: Double = 0.0

    // Unmuted predictive beat scheduler
    private var nextPredictiveBeatTime: Double = 0.0

    // Latest visual telemetry
    private(set) var latestSpectrum: [Float] = [Float](repeating: 0, count: 32)
    private(set) var latestEnergy: Float = 0
    private(set) var latestPeak: Float = 0

    // Pending outputs drained by telemetry timer
    private var pendingNotes: [ChartNote] = []
    private var pendingBeatLines: [BeatLine] = []
    private let lock = NSLock()

    init(sampleRate: Double, instrument: InstrumentFocus, difficulty: DifficultyLevel, exactSync: Bool, lookaheadSeconds: Double) {
        self.sampleRate = sampleRate
        self.hopDuration = Double(hopSize) / sampleRate
        self.microLookaheadFrames = max(3, Int((0.235 * sampleRate / Double(hopSize)).rounded()))
        self.fft = FFTProcessor(fftSize: fftSize, sampleRate: sampleRate)
        self.instrument = instrument
        self.difficulty = difficulty
        self.exactSync = exactSync
        self.lookaheadSeconds = lookaheadSeconds
        self.sampleQueue.reserveCapacity(fftSize * 4)
    }

    func updateSettings(instrument: InstrumentFocus, difficulty: DifficultyLevel, dynamicIntensity: Bool? = nil) {
        lock.lock()
        self.instrument = instrument
        self.difficulty = difficulty
        if let dyn = dynamicIntensity { self.dynamicIntensity = dyn }
        lock.unlock()
    }

    func setDynamicHeat(_ heat: Float) {
        lock.lock()
        self.dynamicHeat = max(0, min(1, heat))
        lock.unlock()
    }

    func drainPending(preserve: Bool = false) -> (notes: [ChartNote], beatLines: [BeatLine], spectrum: [Float], energy: Float, peak: Float, bpm: Double) {
        lock.lock()
        let n = pendingNotes
        let b = pendingBeatLines
        let s = latestSpectrum
        let e = latestEnergy
        let p = latestPeak
        let bpm = currentBPM
        if !preserve {
            pendingNotes.removeAll(keepingCapacity: true)
            pendingBeatLines.removeAll(keepingCapacity: true)
        }
        lock.unlock()
        return (n, b, s, e, p, bpm)
    }

    /// Push mono audio samples captured at `captureClockTime` (end of block)
    func pushMonoSamples(_ samples: [Float], currentPlaybackTime: Double, contiguous: Bool = true) {
        lock.lock()
        defer { lock.unlock() }

        var blockPeak: Float = 0
        for x in samples {
            let ax = abs(x)
            if ax > blockPeak { blockPeak = ax }
        }
        latestPeak = latestPeak * 0.72 + blockPeak * 0.28

        if !contiguous {
            sampleQueue.removeAll(keepingCapacity: true)
            frameHistory.removeAll(keepingCapacity: true)
            strengthHistory.removeAll(keepingCapacity: true)
            onsetEnvHistory.removeAll(keepingCapacity: true)
            fft.reset()
            lastEmittedBeatTime = max(currentPlaybackTime + 0.4, lastEmittedBeatTime)
        }
        // Pending beats are independent of note density. A long stall or a
        // quiet source cannot grow the output collections indefinitely.
        let cutoff = currentPlaybackTime - 1
        if let first = pendingBeatLines.first, first.time < cutoff {
            pendingBeatLines.removeAll { $0.time < cutoff }
        }
        if let first = pendingNotes.first, first.time < cutoff {
            pendingNotes.removeAll { $0.time + $0.duration < cutoff }
        }
        sampleQueue.append(contentsOf: samples)
        let captureEnd = currentPlaybackTime + (exactSync ? lookaheadSeconds : 0)
        while sampleQueue.count >= fftSize {
            // Stamp each FFT at its center sample, independent of how many
            // input blocks the worker processed on this wakeup.
            let captureTime = captureEnd - Double(sampleQueue.count - fftSize / 2) / sampleRate

            let (frame, spectrum) = sampleQueue.withUnsafeBufferPointer { ptr in
                fft.process(samples: ptr.baseAddress!, time: captureTime, updateVisualSpectrum: true)
            }
            sampleQueue.removeFirst(hopSize)

            latestSpectrum = spectrum
            latestEnergy = min(1.0, frame.rms * 3.8)

            let strength = AudioAnalyzer.onsetStrength(for: frame, instrument: instrument)
            let beatStrength = AudioAnalyzer.onsetStrength(for: frame, instrument: .full)

            frameHistory.append(frame)
            strengthHistory.append(strength)
            onsetEnvHistory.append(beatStrength)

            // Keep bounded rolling history (~10s for live BPM estimation)
            if onsetEnvHistory.count > 950 {
                onsetEnvHistory.removeFirst(onsetEnvHistory.count - 950)
            }
            let historyLimit = max(160, microLookaheadFrames + 80)
            if frameHistory.count > historyLimit {
                frameHistory.removeFirst(frameHistory.count - historyLimit)
                strengthHistory.removeFirst(strengthHistory.count - historyLimit)
            }

            // Update live BPM roughly every 2.2 seconds when audio is active
            if captureTime - lastTempoUpdateTime > 2.2 && onsetEnvHistory.count > 220 && latestEnergy > 0.04 {
                let (estBPM, _) = AudioAnalyzer.estimateTempo(onsetEnv: onsetEnvHistory, hopDuration: hopDuration)
                // Smoothly gravitate BPM so highway beat grid stays rock steady
                if abs(estBPM - currentBPM) < 18 {
                    currentBPM = currentBPM * 0.65 + estBPM * 0.35
                } else {
                    currentBPM = estBPM
                }
                lastTempoUpdateTime = captureTime
            }

            // Emit scrolling beat lines up to `currentPlaybackTime + lookaheadSeconds + 0.3`
            let beatPeriod = 60.0 / max(72.0, currentBPM)
            if lastEmittedBeatTime <= 0.01 || lastEmittedBeatTime < cutoff {
                lastEmittedBeatTime = max(currentPlaybackTime + 0.4, beatPhaseOrigin)
            }
            let beatHorizon = currentPlaybackTime + lookaheadSeconds + 0.35
            while lastEmittedBeatTime < beatHorizon {
                pendingBeatLines.append(BeatLine(time: lastEmittedBeatTime, isMeasure: beatIndex % 4 == 0))
                lastEmittedBeatTime += beatPeriod
                beatIndex += 1
            }

            if exactSync {
                evaluateExactSyncPeak()
            } else {
                evaluatePredictiveUnmutedNote(currentTime: currentPlaybackTime, latestFrame: frame, beatPeriod: beatPeriod)
            }
        }
    }

    private func evaluateExactSyncPeak() {
        // Inspect the candidate frame `microLookaheadFrames` (~0.235s) ago!
        // Because we look ~0.235s ahead inside the ~1.85s delay buffer, we know:
        // 1. Whether it's a true local maximum (zero double-triggers)
        // 2. Whether the note sustains cleanly after impact!
        guard frameHistory.count > microLookaheadFrames + 8 else { return }
        let idx = frameHistory.count - 1 - microLookaheadFrames
        let val = strengthHistory[idx]
        let frame = frameHistory[idx]

        guard frame.rms > 0.012 else { return }
        guard val >= strengthHistory[idx - 1], val >= strengthHistory[idx + 1],
              val > strengthHistory[idx - 2], val >= strengthHistory[idx + 2] else { return }

        // Local adaptive baseline over preceding ~0.8s (modulated by Dynamic Intensity Heat!)
        let lo = max(0, idx - 72)
        var sum: Float = 0
        for j in lo..<idx { sum += strengthHistory[j] }
        let localMean = sum / Float(max(1, idx - lo))
        let heatThreshScale: Float = dynamicIntensity ? (1.14 - dynamicHeat * 0.28) : 1.0
        let heatGapScale: Double = dynamicIntensity ? (1.14 - Double(dynamicHeat) * 0.30) : 1.0
        let thresh = max(0.028, localMean * difficulty.thresholdMultiplier * 1.06 * heatThreshScale)
        guard val >= thresh else { return }

        let noteTime = frame.time
        let singleBeats = difficulty.singleBeatMix(instrument)
        let spacing = singleBeats ? max(0.42, 0.85 * 60 / currentBPM) : difficulty.minNoteGap * heatGapScale
        guard noteTime - lastNoteTime >= spacing else { return }

        // Determine lane from instrument focus with rolling adaptive pitch normalization
        let rawP = AudioAnalyzer.rawPitchValue(for: frame, instrument: instrument)
        livePitchHistory.append(rawP)
        if livePitchHistory.count > 64 { livePitchHistory.removeFirst() }
        let sortedP = livePitchHistory.sorted()
        let pLo: Float = sortedP.count >= 8 ? sortedP[Int(Double(sortedP.count - 1) * 0.12)] : 0.08
        let pHi: Float = sortedP.count >= 8 ? max(pLo + 0.16, sortedP[Int(Double(sortedP.count - 1) * 0.88)]) : 0.85

        let laneCount = difficulty.laneCount
        let (targetLane, pitch) = AudioAnalyzer.pitchLane(
            for: frame,
            instrument: instrument,
            laneCount: laneCount,
            prevLane: prevLane,
            prevPitch: prevPitch,
            pitchLo: pLo,
            pitchHi: pHi,
            sameLaneRun: sameLaneRun
        )
        let lane = difficulty.playableLane(targetLane, after: prevLane, instrument: instrument)
        sameLaneRun = (lane == prevLane) ? (sameLaneRun + 1) : 0

        // Check if energy sustains across our micro-lookahead window!
        var sustainDuration = 0.0
        if !singleBeats && instrument != .drums {
            let startEnergy = max(AudioAnalyzer.bandEnergy(for: frame, instrument: instrument), 1e-4)
            var sustainedFrames = 0
            for k in (idx + 3)..<frameHistory.count {
                if AudioAnalyzer.bandEnergy(for: frameHistory[k], instrument: instrument) > startEnergy * 0.50 {
                    sustainedFrames += 1
                } else {
                    break
                }
            }
            if sustainedFrames >= 16 {
                // Estimate musical sustain length cleanly (0.38s .. 0.65s)
                sustainDuration = min(0.68, Double(sustainedFrames) * hopDuration * 2.1)
            }
        }

        // Power chords on big peaks
        var chordLanes = [lane]
        if !singleBeats && difficulty.allowChords && instrument != .bass && val > localMean * 2.5 && frame.rms > 0.08 && (noteTime - lastNoteTime) > 0.25 {
            let second = (lane + 2 < laneCount) ? lane + 2 : max(0, lane - 2)
            if second != lane { chordLanes.append(second) }
            chordLanes.sort()
        }

        let isHopo = difficulty.allowHopo
            && chordLanes.count == 1
            && sustainDuration == 0
            && lane != prevLane
            && (noteTime - lastNoteTime) <= 0.195

        // Periodic Star Power phrases every ~24 notes
        starPowerCounter += 1
        var isSP = false
        if starPowerRemaining > 0 {
            isSP = true
            starPowerRemaining -= 1
        } else if starPowerCounter >= 24 && val > localMean * 1.45 {
            starPowerCounter = 0
            starPowerRemaining = 6
            isSP = true
        }

        for cl in chordLanes {
            pendingNotes.append(ChartNote(
                id: nextNoteId,
                time: noteTime,
                lane: cl,
                duration: sustainDuration,
                isHopo: isHopo,
                isStarPower: isSP,
                endsPhrase: isSP && starPowerRemaining == 0 && cl == chordLanes.last ? true : nil
            ))
            nextNoteId += 1
        }

        lastNoteTime = noteTime
        prevLane = lane
        prevPitch = pitch
    }

    private func evaluatePredictiveUnmutedNote(currentTime: Double, latestFrame: SpectralFrame, beatPeriod: Double) {
        // Unmuted zero-delay mode: schedules musical notes onto upcoming beats `lookaheadSeconds` ahead
        // driven by real-time audio energy and pitch register!
        guard latestFrame.rms > 0.015 else { return }
        let targetTime = currentTime + lookaheadSeconds
        let subdiv: Double
        switch difficulty {
        case .easy: subdiv = beatPeriod
        case .medium: subdiv = difficulty.singleBeatMix(instrument) ? beatPeriod : beatPeriod * 0.5
        case .hard: subdiv = beatPeriod * 0.5
        case .expert: subdiv = beatPeriod * 0.25
        }
        if nextPredictiveBeatTime < targetTime - subdiv {
            nextPredictiveBeatTime = targetTime
        }
        guard targetTime >= nextPredictiveBeatTime else { return }
        if difficulty.singleBeatMix(instrument) && nextPredictiveBeatTime - lastNoteTime < 0.40 {
            nextPredictiveBeatTime += subdiv
            return
        }

        let strength = AudioAnalyzer.onsetStrength(for: latestFrame, instrument: instrument)
        let energyGate: Float = difficulty == .expert ? 0.025 : (difficulty == .hard ? 0.04 : 0.06)
        if strength > energyGate || latestFrame.rms > 0.065 {
            let rawP = AudioAnalyzer.rawPitchValue(for: latestFrame, instrument: instrument)
            livePitchHistory.append(rawP)
            if livePitchHistory.count > 64 { livePitchHistory.removeFirst() }
            let sortedP = livePitchHistory.sorted()
            let pLo: Float = sortedP.count >= 8 ? sortedP[Int(Double(sortedP.count - 1) * 0.12)] : 0.08
            let pHi: Float = sortedP.count >= 8 ? max(pLo + 0.16, sortedP[Int(Double(sortedP.count - 1) * 0.88)]) : 0.85

            let laneCount = difficulty.laneCount
            let (targetLane, pitch) = AudioAnalyzer.pitchLane(
                for: latestFrame,
                instrument: instrument,
                laneCount: laneCount,
                prevLane: prevLane,
                prevPitch: prevPitch,
                pitchLo: pLo,
                pitchHi: pHi,
                sameLaneRun: sameLaneRun
            )
            let lane = difficulty.playableLane(targetLane, after: prevLane, instrument: instrument)
            sameLaneRun = (lane == prevLane) ? (sameLaneRun + 1) : 0
            starPowerCounter += 1
            var isSP = false
            if starPowerRemaining > 0 {
                isSP = true
                starPowerRemaining -= 1
            } else if starPowerCounter >= 22 {
                starPowerCounter = 0
                starPowerRemaining = 5
                isSP = true
            }
            let isHopo = difficulty.allowHopo && lane != prevLane && (nextPredictiveBeatTime - lastNoteTime) <= 0.20
            pendingNotes.append(ChartNote(
                id: nextNoteId,
                time: nextPredictiveBeatTime,
                lane: lane,
                duration: 0,
                isHopo: isHopo,
                isStarPower: isSP,
                endsPhrase: isSP && starPowerRemaining == 0 ? true : nil
            ))
            nextNoteId += 1
            lastNoteTime = nextPredictiveBeatTime
            prevLane = lane
            prevPitch = pitch
        }
        nextPredictiveBeatTime += subdiv
    }
}
