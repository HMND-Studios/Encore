import Foundation
import Synchronization

/// Issued on the main thread, checked by the playback and Apple Event queues.
/// Cancellation takes effect even while an earlier load is still decoding.
final class PlaybackTicket: Sendable {
    private let cancelled = Atomic(false)

    var isCancelled: Bool { cancelled.load(ordering: .acquiring) }

    func cancel() { cancelled.store(true, ordering: .releasing) }

    func check() throws {
        if isCancelled { throw CancellationError() }
    }
}

/// Only the main thread admits launches, associates responses or changes modes.
/// Engine work is always queued in the order the bridge receives commands.
struct PlaybackSession {
    enum Mode { case local, live }
    private(set) var ticket: PlaybackTicket?
    private(set) var mode: Mode?

    mutating func begin() -> PlaybackTicket? {
        guard ticket == nil else { return nil }
        let next = PlaybackTicket()
        ticket = next
        return next
    }

    mutating func activate(_ mode: Mode, ticket: PlaybackTicket) -> Bool {
        guard self.ticket === ticket, !ticket.isCancelled else { return false }
        self.mode = mode
        return true
    }

    mutating func cancel() {
        ticket?.cancel()
        ticket = nil
        mode = nil
    }
}

/// AVAudioPlayerNode reports source frames, including speed changes. The
/// scheduled host-time anchor is a fallback until the first render arrives.
/// A resumed player retains its frame index, while a seek starts at frame zero.
struct LocalPlaybackClock {
    struct Render {
        let seconds: Double
        let hostTime: Double
    }

    private var sourceStart = 0.0
    private var anchorSong = 0.0
    private var anchorHost = 0.0
    private var rate = 1.0
    private(set) var paused = false

    mutating func schedule(from songTime: Double, at host: Double, rate: Float, paused: Bool = false) {
        sourceStart = songTime
        anchorSong = songTime
        anchorHost = host
        self.rate = Double(rate)
        self.paused = paused
    }

    func position(at now: Double, render: Render?) -> Double {
        guard !paused, now >= anchorHost else { return anchorSong }
        if let render, render.hostTime >= anchorHost {
            return max(anchorSong, sourceStart + render.seconds + (now - render.hostTime) * rate)
        }
        return anchorSong + (now - anchorHost) * rate
    }

    mutating func changeRate(_ value: Float, at now: Double, render: Render?) {
        anchorSong = position(at: now, render: render)
        anchorHost = max(now, anchorHost)
        rate = Double(value)
    }

    mutating func pause(at now: Double, render: Render?) {
        anchorSong = position(at: now, render: render)
        paused = true
    }

    mutating func resume(at host: Double) {
        anchorHost = host
        paused = false
    }
}
