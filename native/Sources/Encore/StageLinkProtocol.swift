import Foundation

// Keep this file and Frame.swift identical in EncoreCore and Encore Mac.
// v1 uses one keyed case per message. Unknown payload keys are additive.
public enum StageSlot: String, Codable, Sendable { case playerOne, playerTwo }
public enum StageKind: String, Codable, Sendable { case fret, tapFret, strum, whammy, starPower, pause }

public enum StageState: String, Codable, Sendable {
    case menu, soundcheck, loading, playing, paused, resuming, stopping, results, unknown
    public init(from decoder: Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
    public var requiresHostApproval: Bool {
        switch self {
        case .menu, .results: false
        default: true
        }
    }
}

public enum StageInputMode: String, Codable, Sendable {
    case tap, strum, unknown
    public init(from decoder: Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
}

public struct StageStatus: Codable, Equatable, Sendable {
    public var songTitle = ""
    public var state: StageState = .menu
    /// True only while P2 is taking a break and the Mac is still playing.
    public var playerPaused = false
    public var slot: StageSlot = .playerTwo
    public var lanes = 5
    public var score = 0
    public var streak = 0
    public var multiplier = 1
    public var rock = 1.0
    public var starPowerCharge = 0.0
    public var starPowerActive = false
    public var bandOverdrive = false
    public var inputMode: StageInputMode = .tap
    public init() {}

    public init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        func integer(_ key: CodingKeys, default fallback: Int) throws -> Int {
            guard let value = try fields.decodeIfPresent(Double.self, forKey: key) else { return fallback }
            return Int(exactly: value.rounded()) ?? fallback
        }
        songTitle = try fields.decodeIfPresent(String.self, forKey: .songTitle) ?? songTitle
        state = try fields.decodeIfPresent(StageState.self, forKey: .state) ?? state
        playerPaused = try fields.decodeIfPresent(Bool.self, forKey: .playerPaused) ?? false
        slot = try fields.decodeIfPresent(StageSlot.self, forKey: .slot) ?? slot
        lanes = try integer(.lanes, default: lanes)
        score = try integer(.score, default: score)
        streak = try integer(.streak, default: streak)
        multiplier = try integer(.multiplier, default: multiplier)
        rock = try fields.decodeIfPresent(Double.self, forKey: .rock) ?? rock
        starPowerCharge = try fields.decodeIfPresent(Double.self, forKey: .starPowerCharge) ?? starPowerCharge
        starPowerActive = try fields.decodeIfPresent(Bool.self, forKey: .starPowerActive) ?? starPowerActive
        bandOverdrive = try fields.decodeIfPresent(Bool.self, forKey: .bandOverdrive) ?? bandOverdrive
        inputMode = try fields.decodeIfPresent(StageInputMode.self, forKey: .inputMode) ?? inputMode
    }
}

public struct StageInput: Codable, Equatable, Sendable {
    public let seq: Int
    // Never reinterpret an in-flight P2 edge as P1 after a host-side switch.
    public let slot: StageSlot
    public let kind: StageKind
    public let lane: Int?
    public let pressed: Bool?
    public let whammy: Double?
    public let timestampMs: Double

    public init(seq: Int, slot: StageSlot, kind: StageKind, lane: Int? = nil,
                pressed: Bool? = nil, whammy: Double? = nil, timestampMs: Double) {
        self.seq = seq
        self.slot = slot
        self.kind = kind
        self.lane = lane
        self.pressed = pressed
        self.whammy = whammy
        self.timestampMs = timestampMs
    }

    public var valid: Bool {
        guard seq > 0, timestampMs.isFinite else { return false }
        switch kind {
        case .fret, .tapFret: return (0..<5).contains(lane ?? -1) && pressed != nil
        case .strum: return pressed != nil
        case .whammy: return (0...1).contains(whammy ?? -1)
        default: return true
        }
    }
}

public enum StageMessage: Codable, Equatable, Sendable {
    case hello(protocolVersion: Int)
    case invitationPending
    case joinRequest(roomCode: String?, playerName: String, requestedSlot: StageSlot)
    case joinResponse(accepted: Bool, reason: String?, macName: String, assignedSlot: StageSlot, macSessionInfo: StageStatus?)
    case input(StageInput)
    case releaseAll(seq: Int)
    case slotSwitch(slot: StageSlot)
    case macStatus(StageStatus)
    case ping(seq: Int, t1: Double)
    case pong(seq: Int, t1: Double, peerMs: Double? = nil)
    case applied(timestampMs: Double)
}

public enum StageLinkProtocol {
    public static let service = "_encore-stage._tcp"
    public static let version = 1
    public static let timeoutMs = 2500.0
    public static let full = "Stage Link already connected"
    public static let wrong = "Wrong Mac code"
    public static let incompatible = "Incompatible Stage Link version"
    private struct Envelope: Codable {
        let version: Int
        let message: StageMessage
        enum CodingKeys: CodingKey { case version, message }
        init(_ message: StageMessage) {
            version = StageLinkProtocol.version
            self.message = message
        }
        init(from decoder: Decoder) throws {
            let box = try decoder.container(keyedBy: CodingKeys.self)
            version = try box.decode(Int.self, forKey: .version)
            guard version == StageLinkProtocol.version else { throw Frame.Failure.incompatibleVersion }
            message = try box.decode(StageMessage.self, forKey: .message)
        }
    }

    public static func frame(_ message: StageMessage) throws -> Data {
        let body = try JSONEncoder().encode(Envelope(message))
        return try Frame.header(for: body.count) + body
    }

    public static func decode(_ body: Data) throws -> StageMessage {
        guard (1...Frame.maxBytes).contains(body.count) else { throw Frame.Failure.invalidLength }
        return try JSONDecoder().decode(Envelope.self, from: body).message
    }

    /// Only skip a complete, bounded body. A corrupt length loses framing
    /// and a different protocol version requires a new handshake.
    public static func knownMessage(_ body: Data) throws -> StageMessage? {
        do { return try decode(body) }
        catch is DecodingError { return nil }
    }
}

/// Monotonic milliseconds at both ends. Only a matched, single-use pong
/// refreshes liveness. Prefer the least delayed sample for clock conversion.
public struct StageHeartbeat: Sendable {
    private var lastPong: Double
    private var lastPing = -Double.infinity
    private var lastPublished = -Double.infinity
    private var sequence = 0
    private var pending = [Int: Double]()
    private var minimum = Double.infinity
    private var offset: Double?
    public private(set) var rtt: Double?

    public init(at now: Double) { lastPong = now }

    public func expired(at now: Double) -> Bool { now - lastPong >= StageLinkProtocol.timeoutMs }

    public mutating func ping(at now: Double) -> StageMessage? {
        guard now - lastPing >= 500 else { return nil }
        lastPing = now
        sequence += 1
        pending = pending.filter { now - $0.value < StageLinkProtocol.timeoutMs }
        pending[sequence] = now
        return .ping(seq: sequence, t1: now)
    }

    public static func reply(seq: Int, t1: Double, at now: Double) -> StageMessage {
        .pong(seq: seq, t1: t1, peerMs: now)
    }

    /// Return a display update at most once per second.
    @discardableResult
    public mutating func record(seq: Int, t1: Double, peerMs: Double?, at now: Double) -> Double? {
        let delay = now - t1
        guard pending[seq] == t1, delay >= 0, delay < StageLinkProtocol.timeoutMs else { return nil }
        pending[seq] = nil
        lastPong = now
        if let peerMs, peerMs.isFinite, delay < minimum {
            minimum = delay
            offset = t1 + delay / 2 - peerMs
        }
        guard now - lastPublished >= 1000 else { return nil }
        lastPublished = now
        rtt = delay
        return delay
    }

    public func localTime(for peerMs: Double, at now: Double) -> Double {
        guard let offset, peerMs.isFinite else { return now }
        return max(now - 80, min(now, peerMs + offset))
    }
}
