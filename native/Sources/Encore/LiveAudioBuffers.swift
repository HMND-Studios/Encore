import Foundation
import Synchronization
import AudioToolbox
import AVFoundation

/// Single-producer, single-consumer storage. A producer publishes a whole block
/// only after writing it. The consumer frees slots only after copying them.
/// Neither Core Audio callback allocates memory or waits for another thread.
private final class AudioRing<Frame: BitwiseCopyable> {
    let frames: UnsafeMutablePointer<Frame>
    let capacity: Int
    let written = Atomic(0)
    let consumed = Atomic(0)

    init(capacity: Int, empty: Frame) {
        self.capacity = capacity
        frames = .allocate(capacity: capacity)
        frames.initialize(repeating: empty, count: capacity)
    }

    deinit {
        frames.deinitialize(count: capacity)
        frames.deallocate()
    }

    func reserve(_ count: Int) -> Int? {
        let start = written.load(ordering: .relaxed)
        let free = capacity - (start - consumed.load(ordering: .acquiring))
        return count <= free ? start : nil
    }
}

private struct MonoFrame: BitwiseCopyable {
    var sample: Float
    var position: Int
}

/// The tap is the sole producer. Analysis can fall behind or drop work without
/// consuming the delayed playback samples or blocking speaker output.
final class LiveAudioBuffers {
    private let stereo: AudioRing<SIMD2<Float>>?
    private let mono: AudioRing<MonoFrame>
    private let captured = Atomic(0)
    private let played = Atomic(0)
    private let offset = Atomic<Double>(0)
    private let secondsPerTick = AVAudioTime.seconds(forHostTime: 1_000_000) / 1_000_000
    private let rate: Double
    let delay: Int
    let paused = Atomic(false)
    let gain = Atomic<Float>(1)
    let duckUntil = Atomic<UInt64>(0)
    let underruns = Atomic(0)
    let droppedAnalysisFrames = Atomic(0)
    let overflow = Atomic(false)

    init(sampleRate: Double, delayFrames: Int) {
        rate = sampleRate
        delay = delayFrames
        stereo = delayFrames > 0
            ? AudioRing(capacity: delayFrames + Int(sampleRate), empty: .zero)
            : nil
        mono = AudioRing(capacity: max(4096, Int(sampleRate * 0.25)), empty: MonoFrame(sample: 0, position: 0))
    }

    /// Accept only a single stereo tap, either planar or interleaved.
    func capture(_ input: UnsafePointer<AudioBufferList>) {
        let list = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
        let n = list.count
        guard n == 1 || n == 2 else { return }
        let last = list[n - 1]
        guard let p = last.mData?.assumingMemoryBound(to: Float.self) else { return }
        if n == 2 {
            let first = list[n - 2]
            guard first.mNumberChannels == 1, last.mNumberChannels == 1,
                  let l = first.mData?.assumingMemoryBound(to: Float.self) else { return }
            let frames = Int(min(first.mDataByteSize, last.mDataByteSize)) / MemoryLayout<Float>.size
            capture(left: l, right: p, stride: 1, count: frames)
        } else if last.mNumberChannels == 2 {
            let frames = Int(last.mDataByteSize) / (2 * MemoryLayout<Float>.size)
            capture(left: p, right: p + 1, stride: 2, count: frames)
        }
    }

    func capture(left: UnsafePointer<Float>, right: UnsafePointer<Float>, stride: Int, count: Int) {
        guard count > 0, !paused.load(ordering: .acquiring) else { return }
        let position = captured.load(ordering: .relaxed)
        if let stereo {
            guard let start = stereo.reserve(count) else {
                overflow.store(true, ordering: .releasing)
                return
            }
            for i in 0..<count {
                stereo.frames[(start + i) % stereo.capacity] = SIMD2(left[i * stride], right[i * stride])
            }
            stereo.written.store(start + count, ordering: .releasing)
        }
        if let start = mono.reserve(count) {
            for i in 0..<count {
                mono.frames[(start + i) % mono.capacity] = MonoFrame(
                    sample: 0.5 * (left[i * stride] + right[i * stride]), position: position + i
                )
            }
            mono.written.store(start + count, ordering: .releasing)
        } else {
            droppedAnalysisFrames.wrappingAdd(count, ordering: .relaxed)
        }
        captured.store(position + count, ordering: .releasing)
    }

    func render(left: UnsafeMutablePointer<Float>, right: UnsafeMutablePointer<Float>, count: Int, host: UInt64) {
        left.update(repeating: 0, count: count)
        right.update(repeating: 0, count: count)
        guard let stereo, !paused.load(ordering: .acquiring) else { return }
        let end = stereo.written.load(ordering: .acquiring)
        var start = stereo.consumed.load(ordering: .relaxed)
        // Emit the first sample exactly after the requested delay, including
        // when the end of prefill is in the middle of a render quantum.
        let leading = start == 0 ? min(count, max(0, delay + count - end)) : 0
        guard leading < count else { return }
        if start > 0, end - start > delay + count + Int(rate * 0.035) {
            start = end - delay - count
        }
        let available = min(count - leading, end - start)
        if available < count - leading { underruns.wrappingAdd(1, ordering: .relaxed) }
        let volume = gain.load(ordering: .relaxed) * (host < duckUntil.load(ordering: .relaxed) ? 0.62 : 1)
        for i in 0..<available {
            let sample = stereo.frames[(start + i) % stereo.capacity]
            left[leading + i] = sample.x * volume
            right[leading + i] = sample.y * volume
        }
        stereo.consumed.store(start + available, ordering: .releasing)
        if available > 0 {
            offset.store(Double(start - leading) / rate - Double(host) * secondsPerTick, ordering: .relaxed)
            played.store(start + available, ordering: .releasing)
        }
    }

    var capturedFrames: Int { captured.load(ordering: .acquiring) }

    func playbackTime(at hostTime: Double) -> Double {
        if delay == 0 { return Double(capturedFrames) / rate }
        let position = played.load(ordering: .acquiring)
        if position == 0 { return Double(min(0, capturedFrames - delay)) / rate }
        return min(Double(position) / rate, hostTime + offset.load(ordering: .relaxed))
    }

    /// Worker-only. Absolute positions preserve timestamps across dropped
    /// analysis blocks. Do not splice discontinuous audio into one FFT window.
    func drainAnalysis(into block: inout [Float]) -> Int? {
        let start = mono.consumed.load(ordering: .relaxed)
        let end = start + block.count
        guard end <= mono.written.load(ordering: .acquiring) else { return nil }
        let first = mono.frames[start % mono.capacity].position
        for i in block.indices {
            let frame = mono.frames[(start + i) % mono.capacity]
            if frame.position != first + i {
                mono.consumed.store(start + i, ordering: .releasing)
                droppedAnalysisFrames.wrappingAdd(i, ordering: .relaxed)
                return nil
            }
            block[i] = frame.sample
        }
        mono.consumed.store(end, ordering: .releasing)
        return first
    }
}

final class LiveAnalysisWorker {
    private let timer: DispatchSourceTimer

    init(buffers: LiveAudioBuffers, analyzer: LiveStreamAnalyzer, sampleRate: Double) {
        let queue = DispatchQueue(label: "com.hmndstudios.encore.live-analysis", qos: .userInitiated)
        timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: .milliseconds(5), leeway: .milliseconds(1))
        var block = [Float](repeating: 0, count: 512)
        var expected = 0
        timer.setEventHandler {
            // Bound catch-up work, even on a high sample rate device.
            for _ in 0..<8 {
                guard let first = buffers.drainAnalysis(into: &block) else { return }
                let contiguous = first == expected
                expected = first + block.count
                let time = Double(expected - buffers.delay) / sampleRate
                analyzer.pushMonoSamples(block, currentPlaybackTime: time, contiguous: contiguous)
            }
        }
        timer.resume()
    }

    deinit { timer.cancel() }
}
