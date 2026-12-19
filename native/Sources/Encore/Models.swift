import Foundation
import AVFoundation

/// Monotonic seconds on the same timebase as AVAudioTime and Core Audio.
enum AudioClock {
    static var now: Double { AVAudioTime.seconds(forHostTime: mach_absolute_time()) }

    static func schedule(after seconds: Double, from host: UInt64 = mach_absolute_time()) -> AVAudioTime {
        AVAudioTime(hostTime: host + AVAudioTime.hostTime(forSeconds: seconds))
    }
}

enum InstrumentFocus: String, Codable, CaseIterable {
    case guitar
    case bass
    case drums
    case full
}

enum DifficultyLevel: String, Codable, CaseIterable {
    case easy
    case medium
    case hard
    case expert

    // With all instruments feeding one chart, drum transients can fill
    // every gap in the melody. Teach four lanes before combining frets.
    func singleBeatMix(_ instrument: InstrumentFocus) -> Bool {
        self == .medium && instrument == .full
    }

    func playableLane(_ lane: Int, after previous: Int, instrument: InstrumentFocus) -> Int {
        guard singleBeatMix(instrument) else { return lane }
        return min(previous + 2, max(previous - 2, lane))
    }

    func finaleFrets(_ instrument: InstrumentFocus) -> [Int] {
        if !allowChords || singleBeatMix(instrument) { return [1] }
        return maxChordSize == 3 ? [0, 2, 4] : [0, laneCount - 1]
    }

    var laneCount: Int {
        switch self {
        case .easy: return 3
        case .medium: return 4
        case .hard, .expert: return 5
        }
    }

    var minNoteGap: Double {
        switch self {
        case .easy: return 0.36
        case .medium: return 0.23
        case .hard: return 0.145
        case .expert: return 0.090
        }
    }

    var thresholdMultiplier: Float {
        switch self {
        case .easy: return 1.85
        case .medium: return 1.45
        case .hard: return 1.18
        case .expert: return 0.94
        }
    }

    var defaultLookaheadSeconds: Double {
        switch self {
        case .easy: return 1.95
        case .medium: return 1.65
        case .hard: return 1.40
        case .expert: return 1.18
        }
    }

    var allowChords: Bool {
        self != .easy
    }

    var maxChordSize: Int {
        switch self {
        case .easy: return 1
        case .medium: return 2
        case .hard: return 2
        case .expert: return 3
        }
    }

    var allowHopo: Bool {
        self == .hard || self == .expert
    }
}

struct AudioSourceApp: Codable {
    let id: String
    let name: String
    let bundleId: String
    let pid: Int32
    let processObjectID: UInt32
    let isPlayingAudio: Bool
    let isSystemWide: Bool
    let iconBase64: String?
}

struct ChartNote: Codable {
    let id: Int
    let time: Double
    let lane: Int
    let duration: Double
    let isHopo: Bool
    let isStarPower: Bool
    var endsPhrase: Bool? = nil
}

struct BeatLine: Codable {
    let time: Double
    let isMeasure: Bool
}

struct SongSection: Codable {
    let id: String
    let name: String
    let startTime: Double
    let endTime: Double
    let intensity: Double
}

struct BigRockWindow: Codable {
    let startTime: Double
    let endTime: Double
    let finishNoteTime: Double
}

struct TrackInfo: Codable {
    let id: String
    let title: String
    let artist: String
    let subtitle: String
    let duration: Double
    let bpm: Double
    let sourceType: String // "demo" | "local" | "live" | "apple_music"
    let filePath: String?
    let shredRating: Double
    let recommendedTier: Int // 1..5
    let persistentId: String?
    var album: String? = nil
    var taggedBPM: Double? = nil
    var previewStart: Double? = nil
}

struct ChartPayload: Codable {
    let track: TrackInfo
    let instrument: String
    let difficulty: String
    let notes: [ChartNote]
    let beatLines: [BeatLine]
    let sections: [SongSection]
    let bigRockEnding: BigRockWindow?
    let stemSeparated: Bool
}

struct TelemetryPayload: Codable {
    let mode: String // "idle" | "local" | "live"
    let isPlaying: Bool
    let songTime: Double
    let duration: Double
    let bpm: Double
    let beatPhase: Double
    let energy: Float
    let peakLevel: Float
    let bufferFill: Float
    let spectrum: [Float]
    let newNotes: [ChartNote]
    let newBeatLines: [BeatLine]
    let finished: Bool
    let playbackRate: Float
    var hostTime: Double = AudioClock.now
    var error: String?
    var audioUnderruns: Int = 0
    var droppedAnalysisFrames: Int = 0
}

struct ControllerInfo: Codable {
    let id: String
    let name: String
    let category: String
    let hasHaptics: Bool
}

struct ControllerEventPayload: Codable {
    let type: String // "connected" | "disconnected" | "button" | "axis"
    let controllers: [ControllerInfo]
    let button: String?
    let pressed: Bool?
    let value: Float?
    let whammy: Float?
    var deviceId: String?
    var hostTime: Double = AudioClock.now
}

struct NowPlayingInfo: Codable, Equatable {
    let app: String       // "Spotify" | "Apple Music"
    let title: String
    let artist: String
    let album: String
    let duration: Double
    let position: Double
    let isPlaying: Bool
    let trackKey: String
    let sourceId: String
}

struct AppleMusicPlaylistHeader: Codable {
    let id: String
    let name: String
    let trackCount: Int
    let isLibrary: Bool
}

struct AppleMusicPlaylistsResponse: Codable {
    let ok: Bool
    let permissionStatus: String // "authorized" | "denied" | "notDetermined" | "appNotRunning" | "error"
    let error: String?
    let playlists: [AppleMusicPlaylistHeader]
}

struct AppleMusicTracksResponse: Codable {
    let ok: Bool
    let permissionStatus: String
    let error: String?
    let playlistName: String
    let tracks: [TrackInfo]
}

struct AppleMusicPlayResponse: Codable {
    let ok: Bool
    let permissionStatus: String
    let error: String?
}

struct PermissionStatusPayload: Codable {
    let appleMusicAutomation: String
    let spotifyAutomation: String
    let musicRunning: Bool
    let spotifyRunning: Bool
}
