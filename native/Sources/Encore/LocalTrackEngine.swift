import Foundation
import AVFoundation
import Accelerate
import Synchronization

/// Offline track preparation and synchronized two-stem playback for Tour and Practice.
final class LocalTrackEngine {
    struct DemoSpec {
        let info: TrackInfo
        let arrangement: HouseScore.Arrangement
    }

    static let builtInDemos: [DemoSpec] = [
        DemoSpec(
            info: TrackInfo(
                id: "demo-midnight-alley",
                title: "Midnight Alley",
                artist: "Encore House Band",
                subtitle: "Garage Blues Rock • Tier 1 Opener",
                duration: 58.0,
                bpm: 104.0,
                sourceType: "demo",
                filePath: nil,
                shredRating: 2.2,
                recommendedTier: 1,
                persistentId: nil
            ),
            arrangement: HouseScore.midnight
        ),
        DemoSpec(
            info: TrackInfo(
                id: "demo-neon-voltage",
                title: "Neon Voltage",
                artist: "Encore House Band",
                subtitle: "Underground Club Rock • Driving Riffs",
                duration: 62.0,
                bpm: 124.0,
                sourceType: "demo",
                filePath: nil,
                shredRating: 4.1,
                recommendedTier: 2,
                persistentId: nil
            ),
            arrangement: HouseScore.neon
        ),
        DemoSpec(
            info: TrackInfo(
                id: "demo-velvet-thunder",
                title: "Velvet Thunder",
                artist: "Encore House Band",
                subtitle: "Grand Theater Anthem • Soaring Sustains",
                duration: 64.0,
                bpm: 134.0,
                sourceType: "demo",
                filePath: nil,
                shredRating: 5.9,
                recommendedTier: 3,
                persistentId: nil
            ),
            arrangement: HouseScore.velvet
        ),
        DemoSpec(
            info: TrackInfo(
                id: "demo-cinder-chrome",
                title: "Cinder & Chrome",
                artist: "Encore House Band",
                subtitle: "Arena Heavy Rock • Power Chords & Solos",
                duration: 66.0,
                bpm: 144.0,
                sourceType: "demo",
                filePath: nil,
                shredRating: 7.6,
                recommendedTier: 4,
                persistentId: nil
            ),
            arrangement: HouseScore.cinder
        ),
        DemoSpec(
            info: TrackInfo(
                id: "demo-overdrive-apex",
                title: "Overdrive Apex",
                artist: "Encore House Band",
                subtitle: "Stadium Headliner • Shred Metal Encore",
                duration: 60.0,
                bpm: 166.0,
                sourceType: "demo",
                filePath: nil,
                shredRating: 9.5,
                recommendedTier: 5,
                persistentId: nil
            ),
            arrangement: HouseScore.apex
        )
    ]

    // Loaded track PCM & Stems
    private var loadedTrackId: String?
    private var loadedTrackInfo: TrackInfo?
    private var loadedStemInstrument: InstrumentFocus?
    private var sampleRate: Double = 48000.0
    private var origLeft: [Float] = []
    private var origRight: [Float] = []
    private var monoFull: [Float] = []

    private var house: (score: HouseScore, stems: HouseRenderer.Stems)?

    // Active dual-stem buffers (stem + backing == full mix!)
    private var activeStemBuffer: AVAudioPCMBuffer?
    private var activeBackingBuffer: AVAudioPCMBuffer?

    private var currentBPM: Double = 120.0
    private var currentBeatPhase: Double = 0.0

    // Dual-stem synchronized playback audio graph:
    // stem -> stemWhammyUnit (guitar-only whammy) -> bandMixerNode
    // backing -> bandMixerNode
    // bandMixerNode -> speedRateUnit (Practice rate) -> masterMixerNode
    // sfx -> masterMixerNode -> mainMixerNode
    private let engine: AVAudioEngine
    private let stemPlayerNode = AVAudioPlayerNode()
    private let stemWhammyUnit = AVAudioUnitTimePitch()
    private let backingPlayerNode = AVAudioPlayerNode()
    private let bandMixerNode = AVAudioMixerNode()
    private let speedRateUnit = AVAudioUnitTimePitch()
    private let masterMixerNode = AVAudioMixerNode()
    private let sfxPlayerNode = AVAudioPlayerNode()
    private let menuPlayer = AVAudioPlayerNode()
    enum MenuAudio: Equatable { case calibration, preview(String) }
    private(set) var menuAudio: MenuAudio?
    private var engineReady = false

    private(set) var isPlaying = false
    private var clock = LocalPlaybackClock()
    private var isPaused: Bool { clock.paused }
    private var masterVolume: Float = 0.92
    private var sfxVolume: Float = 0.65
    private(set) var playbackRate: Float = 1.0
    private var whammyTimer: DispatchSourceTimer?
    private var whammyDepth: Float = 0.0
    private var stemMuted: Bool = false

    // Practice A-B Loop
    private var practiceLoopStart: Double?
    private var practiceLoopEnd: Double?

    // Pre-synthesized SFX buffers
    private var missClunkBuffer: AVAudioPCMBuffer?
    private var starPowerBuffer: AVAudioPCMBuffer?
    private var breFinishBuffer: AVAudioPCMBuffer?

    // Real-time visual FFT for local track playback
    private var visualFFT = FFTProcessor(fftSize: 2048, sampleRate: 48000.0)
    // File scans run independently of playback. Only the resulting library
    // snapshot is shared with the bridge and the engine queue.
    private let library = Mutex<[TrackInfo]>([])
    private var importedTracks: [TrackInfo] { library.withLock { $0 } }

    private let libraryURL: URL?

    init(loadLibrary: Bool = true, libraryURL: URL? = nil, engine: AVAudioEngine = AVAudioEngine()) {
        self.engine = engine
        self.libraryURL = libraryURL ?? (loadLibrary ? Self.libraryStorageURL : nil)
        setupAudioGraph()
        buildSFXBuffers()
        if loadLibrary { loadPersistedLibrary() }
    }

    deinit { whammyTimer?.cancel() }

    static func stableTrackID(for url: URL) -> String {
        let normalized = url.standardizedFileURL.path
        var hash: UInt64 = 14695981039346656037 // FNV-1a 64-bit offset basis
        for byte in normalized.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 1099511628211
        }
        return String(format: "local-%016llx", hash)
    }

    private static var libraryStorageURL: URL {
        let appSup = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support")
        let dir = appSup.appendingPathComponent("Encore", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("library.json")
    }

    private func loadPersistedLibrary() {
        guard let libraryURL, let data = try? Data(contentsOf: libraryURL),
              let saved = try? JSONDecoder().decode([TrackInfo].self, from: data) else { return }
        let available = saved.filter { tr in
            guard let p = tr.filePath else { return false }
            return FileManager.default.fileExists(atPath: p)
        }
        library.withLock { $0 = available }
    }

    private func savePersistedLibrary(_ tracks: [TrackInfo]) throws {
        guard let libraryURL else { return }
        try JSONEncoder().encode(tracks).write(to: libraryURL, options: .atomic)
    }

    private func setupAudioGraph() {
        engine.attach(stemPlayerNode)
        engine.attach(stemWhammyUnit)
        engine.attach(backingPlayerNode)
        engine.attach(bandMixerNode)
        engine.attach(speedRateUnit)
        engine.attach(masterMixerNode)
        engine.attach(sfxPlayerNode)
        engine.attach(menuPlayer)

        let format = AVAudioFormat(standardFormatWithSampleRate: 48000.0, channels: 2)!
        engine.connect(stemPlayerNode, to: stemWhammyUnit, format: format)
        engine.connect(stemWhammyUnit, to: bandMixerNode, format: format)
        engine.connect(backingPlayerNode, to: bandMixerNode, format: format)
        engine.connect(bandMixerNode, to: speedRateUnit, format: format)
        engine.connect(speedRateUnit, to: masterMixerNode, format: format)
        engine.connect(sfxPlayerNode, to: masterMixerNode, format: format)
        engine.connect(menuPlayer, to: masterMixerNode, format: format)
        engine.connect(masterMixerNode, to: engine.mainMixerNode, format: format)

        masterMixerNode.outputVolume = masterVolume
        bandMixerNode.outputVolume = 1.0
        stemPlayerNode.volume = 1.0
        backingPlayerNode.volume = 1.0
        sfxPlayerNode.volume = sfxVolume
        stemWhammyUnit.rate = 1.0
        stemWhammyUnit.pitch = 0.0
        speedRateUnit.rate = 1.0
        speedRateUnit.pitch = 0.0
        engineReady = true
    }

    private func ensureEngineRunning() throws {
        guard engineReady else { return }
        if !engine.isRunning {
            engine.prepare()
            try engine.start()
        }
    }

    func getAllTracks() -> [TrackInfo] {
        return Self.builtInDemos.map { $0.info } + importedTracks
    }

    func importedFileURL(for trackId: String) -> URL? {
        guard let path = importedTracks.first(where: { $0.id == trackId && $0.sourceType == "local" })?.filePath
        else { return nil }
        return URL(fileURLWithPath: path)
    }

    private static let audioExtensions: Set<String> = ["mp3", "m4a", "wav", "flac", "aiff", "aif", "aac", "caf"]

    static func isAudioFile(_ url: URL) -> Bool {
        url.isFileURL && !url.hasDirectoryPath && audioExtensions.contains(url.pathExtension.lowercased())
    }

    struct Tags {
        var title: String?
        var artist: String?
        var album: String?
        var bpm: Double?

        static func read(_ url: URL) async -> Tags {
            let asset = AVURLAsset(url: url)
            return await parse((try? await asset.load(.metadata)) ?? [])
        }

        static func parse(_ items: [AVMetadataItem]) async -> Tags {
            var tags = Tags()
            for item in items {
                if item.identifier == .id3MetadataBeatsPerMinute || item.identifier == .iTunesMetadataBeatsPerMin {
                    let string = try? await item.load(.stringValue)?.trimmingCharacters(in: .whitespacesAndNewlines)
                    let number = try? await item.load(.numberValue)?.doubleValue
                    if let bpm = string.flatMap(Double.init) ?? number, (20...400).contains(bpm) {
                        tags.bpm = bpm
                    }
                    continue
                }
                guard let key = item.commonKey, [.commonKeyTitle, .commonKeyArtist, .commonKeyAlbumName].contains(key),
                      let value = try? await item.load(.stringValue)?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !value.isEmpty else { continue }
                switch key {
                case .commonKeyTitle: tags.title = value
                case .commonKeyArtist: tags.artist = value
                case .commonKeyAlbumName: tags.album = value
                default: break
                }
            }
            return tags
        }
    }

    private static func trackInfo(url: URL, tags: Tags, quickScan: Bool) throws -> TrackInfo {
        let stdURL = url.standardizedFileURL
        let file = try AVAudioFile(forReading: stdURL)
        let base = stdURL.deletingPathExtension().lastPathComponent
        let parts = base.components(separatedBy: " - ")
        let artist = parts.count > 1 ? parts[0].trimmingCharacters(in: .whitespaces) : "Local Library"
        let title = parts.count > 1 ? parts.dropFirst().joined(separator: " - ").trimmingCharacters(in: .whitespaces) : base
        let scan = quickScan ? AudioAnalyzer.quickShredAnalysis(url: stdURL) : nil
        let shred = scan?.shredRating ?? 5
        return TrackInfo(
            id: stableTrackID(for: stdURL),
            title: tags.title ?? title,
            artist: tags.artist ?? artist,
            subtitle: "\(stdURL.pathExtension.uppercased()) • Shred \(String(format: "%.1f", shred))/10",
            duration: Double(file.length) / file.processingFormat.sampleRate,
            bpm: tags.bpm ?? scan?.bpm ?? 120,
            sourceType: "local",
            filePath: stdURL.path,
            shredRating: shred,
            recommendedTier: scan?.tier ?? 3,
            persistentId: nil,
            album: tags.album,
            taggedBPM: tags.bpm,
            previewStart: scan?.previewStart
        )
    }

    private func addToLibrary(_ added: [TrackInfo]) throws {
        let paths = Set(added.compactMap(\.filePath))
        try library.withLock { tracks in
            let updated = added + tracks.filter { !paths.contains($0.filePath ?? "") }
            try savePersistedLibrary(updated)
            tracks = updated
        }
    }

    func registerLocalFile(url: URL, quickScan: Bool = true) async throws -> TrackInfo {
        let info = try await Self.trackInfo(url: url, tags: Tags.read(url), quickScan: quickScan)
        try addToLibrary([info])
        return info
    }

    /// Forget the library entry only. Never mutate the source file or score history.
    func removeLocalTrack(_ id: String) throws -> Bool {
        let removed = try library.withLock { tracks in
            guard let index = tracks.firstIndex(where: { $0.id == id && $0.sourceType == "local" }) else { return false }
            var updated = tracks
            updated.remove(at: index)
            try savePersistedLibrary(updated)
            tracks = updated
            return true
        }
        if removed {
            if menuAudio == .preview(id) { stopLocalPreview() }
            // A new file at the same path has the same ID. Re-decode it on the next launch.
            if loadedTrackId == id { loadedTrackId = nil }
        }
        return removed
    }

    private static func audioFiles(in url: URL, limit: Int) -> [URL] {
        var urls: [URL] = []
        if let enumerator = FileManager.default.enumerator(
            at: url, includingPropertiesForKeys: [.isRegularFileKey],
            options: [.skipsHiddenFiles, .skipsPackageDescendants]
        ) {
            for case let file as URL in enumerator where isAudioFile(file) {
                urls.append(file)
                if urls.count >= limit { break }
            }
        }
        return urls
    }

    func scanMusicFolder(url: URL, maxFiles: Int = 80) async -> [TrackInfo] {
        let files = Self.audioFiles(in: url, limit: maxFiles)
        var results: [TrackInfo] = []
        // Bound concurrent AVAssets and FFT workers on large library scans.
        for start in stride(from: 0, to: files.count, by: 4) {
            await withTaskGroup(of: TrackInfo?.self) { group in
                for file in files[start...].prefix(4) {
                    group.addTask { try? await Self.trackInfo(url: file, tags: Tags.read(file), quickScan: true) }
                }
                for await case let info? in group { results.append(info) }
            }
        }
        guard !results.isEmpty else { return [] }
        results.sort { $0.id < $1.id }
        do { try addToLibrary(results) } catch { return [] }
        return results.sorted { $0.shredRating < $1.shredRating }
    }

    /// Loads track, builds phase-accurate separated stem + backing buffers, and generates chart + sections + BRE
    func loadAndAnalyzeTrack(
        trackId: String,
        fallbackFilePath: String? = nil,
        instrument: InstrumentFocus,
        difficulty: DifficultyLevel,
        enableBigRockEnding: Bool = true,
        ticket: PlaybackTicket? = nil
    ) throws -> ChartPayload {
        try ticket?.check()
        stop()

        if loadedTrackId != trackId {
            if let demo = Self.builtInDemos.first(where: { $0.info.id == trackId }) {
                let score = HouseScore(demo)
                let stems = try HouseRenderer.render(score, ticket: ticket)
                house = (score, stems)
                loadedTrackInfo = demo.info
                sampleRate = HouseRenderer.sampleRate
                visualFFT = FFTProcessor(fftSize: 2048, sampleRate: sampleRate)
                monoFull = stems.mono
                origLeft = []
                origRight = []
            } else if let local = importedTracks.first(where: { $0.id == trackId || (fallbackFilePath != nil && $0.filePath == fallbackFilePath) }), let path = local.filePath {
                try decodeLocalAudioFile(url: URL(fileURLWithPath: path), info: local)
            } else if let path = fallbackFilePath, FileManager.default.fileExists(atPath: path) {
                // Legacy Tour references may still be playable without re-adding a removed file.
                let registered = try Self.trackInfo(url: URL(fileURLWithPath: path), tags: Tags(), quickScan: false)
                try decodeLocalAudioFile(url: URL(fileURLWithPath: path), info: registered)
            } else {
                throw NSError(domain: "Encore.LocalTrack", code: 404, userInfo: [NSLocalizedDescriptionKey: "Track not found: \(trackId)"])
            }
            loadedTrackId = trackId
            loadedStemInstrument = nil
        }

        try ticket?.check()
        guard let info = loadedTrackInfo else {
            throw NSError(domain: "Encore.LocalTrack", code: 500, userInfo: [NSLocalizedDescriptionKey: "Track failed to load."])
        }

        // Build dual-stem buffers for authentic "Miss Mutes the Guitar" playback!
        if loadedStemInstrument != instrument {
            try prepareSeparatedStemBuffers(for: instrument, ticket: ticket)
            loadedStemInstrument = instrument
        }

        try ticket?.check()
        if let house {
            currentBPM = house.score.track.bpm
            currentBeatPhase = 0
            return house.score.chart(for: instrument, difficulty: difficulty, ending: enableBigRockEnding)
        }

        let chart = try AudioAnalyzer.analyzeOfflineTrack(
            monoSamples: monoFull,
            sampleRate: sampleRate,
            trackBase: info,
            instrument: instrument,
            difficulty: difficulty,
            knownBPM: info.taggedBPM,
            enableBigRockEnding: enableBigRockEnding,
            stemSeparated: true,
            ticket: ticket
        )

        try ticket?.check()
        self.currentBPM = chart.track.bpm
        self.currentBeatPhase = chart.beatLines.first?.time ?? 0.0
        self.loadedTrackInfo = chart.track

        library.withLock { tracks in
            if let idx = tracks.firstIndex(where: { $0.id == trackId }) {
                tracks[idx] = chart.track
            }
        }

        return chart
    }

    private func makeStereoPCMBuffer(left: [Float], right: [Float]) -> AVAudioPCMBuffer? {
        let count = min(left.count, right.count)
        guard count > 0, let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 2),
              let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)) else {
            return nil
        }
        buf.frameLength = AVAudioFrameCount(count)
        buf.floatChannelData![0].update(from: left, count: count)
        buf.floatChannelData![1].update(from: right, count: count)
        return buf
    }

    private func prepareSeparatedStemBuffers(for instrument: InstrumentFocus, ticket: PlaybackTicket?) throws {
        if let stems = house?.stems {
            // Add the other two parts directly into the playback buffer. The
            // house mix needs neither a stored stereo master nor a separation pass.
            typealias Stereo = (left: [Float], right: [Float])
            let guitar = (stems.guitarL, stems.guitarR)
            let drums = (stems.drumsL, stems.drumsR)
            let bass = (stems.bass, stems.bass)
            let player: Stereo, first: Stereo, second: Stereo
            switch instrument {
            case .guitar, .full: (player, first, second) = (guitar, drums, bass)
            case .bass: (player, first, second) = (bass, guitar, drums)
            case .drums: (player, first, second) = (drums, guitar, bass)
            }
            guard let stem = makeStereoPCMBuffer(left: player.left, right: player.right),
                  let backing = AVAudioPCMBuffer(pcmFormat: stem.format, frameCapacity: stem.frameLength),
                  let channels = backing.floatChannelData else {
                throw NSError(domain: "Encore.LocalTrack", code: 500,
                              userInfo: [NSLocalizedDescriptionKey: "Could not allocate playback buffers."])
            }
            backing.frameLength = stem.frameLength
            let count = vDSP_Length(stem.frameLength)
            vDSP_vadd(first.left, 1, second.left, 1, channels[0], 1, count)
            vDSP_vadd(first.right, 1, second.right, 1, channels[1], 1, count)
            activeStemBuffer = stem
            activeBackingBuffer = backing
            return
        }

        // Imported local audio files use the existing STFT separation.
        let sep = try AudioAnalyzer.separateInstrumentStem(
            left: origLeft,
            right: origRight,
            sampleRate: sampleRate,
            instrument: instrument,
            ticket: ticket
        )
        activeStemBuffer = makeStereoPCMBuffer(left: sep.stemL, right: sep.stemR)
        activeBackingBuffer = makeStereoPCMBuffer(left: sep.backingL, right: sep.backingR)
    }

    // MARK: - Menu audio and count-in

    /// PCM clicks use the playback graph's 48 kHz clock, never a wall-clock timer.
    static func clicks(count: Int, beat: Double, warmup: Int = 0) throws -> AVAudioPCMBuffer {
        let rate = 48_000.0
        let length = AVAudioFrameCount((Double(count) * beat * rate).rounded())
        guard let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: length),
              let channels = buffer.floatChannelData else { throw CocoaError(.fileReadUnknown) }
        buffer.frameLength = length
        channels[0].initialize(repeating: 0, count: Int(length))
        for i in 0..<count {
            let offset = Int((Double(i) * beat * rate).rounded())
            let pitch = i < warmup ? 540.0 : 920.0
            for frame in 0..<min(3360, Int(length) - offset) {
                let t = Double(frame) / rate
                channels[0][offset + frame] = Float(0.32 * sin(2 * .pi * pitch * t) * exp(-98 * t))
            }
        }
        channels[1].update(from: channels[0], count: Int(length))
        return buffer
    }

    func startCalibrationTrack() throws -> Double {
        guard !isPlaying else { throw CocoaError(.userCancelled) }
        stopMenuAudio()
        let buffer = try Self.clicks(count: 10, beat: 0.6, warmup: 2)
        try ensureEngineRunning()
        menuPlayer.scheduleBuffer(buffer)
        let start = AudioClock.schedule(after: 0.6)
        menuPlayer.play(at: start)
        menuAudio = .calibration
        return AVAudioTime.seconds(forHostTime: start.hostTime)
    }

    func stopCalibrationTrack() {
        if menuAudio == .calibration { stopMenuAudio() }
    }

    func stopLocalPreview() {
        if case .preview = menuAudio { stopMenuAudio() }
    }

    func stopMenuAudio() {
        menuPlayer.stop()
        menuAudio = nil
    }

    func previewLocalTrack(_ id: String) throws {
        guard !isPlaying, !isPaused, menuAudio != .calibration,
              let track = importedTracks.first(where: { $0.id == id }),
              let path = track.filePath else { return }
        stopLocalPreview()
        let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
        let rate = file.processingFormat.sampleRate
        let hook = track.previewStart ?? track.duration * 0.35
        file.framePosition = max(0, min(file.length - Int64(rate * 10), Int64(rate * hook)))
        let buffer = try Self.stereoPCM(file, frames: min(file.length - file.framePosition, Int64(rate * 10)))
        let frames = Int(buffer.frameLength)
        for channel in 0..<2 {
            let samples = buffer.floatChannelData![channel]
            for i in 0..<frames {
                samples[i] *= 0.52 * min(1, Float(i) / 24000, Float(frames - i) / 18000)
            }
        }
        try ensureEngineRunning()
        menuPlayer.scheduleBuffer(buffer)
        menuPlayer.play()
        menuAudio = .preview(id)
    }

    // MARK: - Playback, Practice Speed, Loop & Authentic Miss-Mute

    func play(from seconds: Double = 0.0, rate: Float = 1.0, loopStart: Double? = nil, loopEnd: Double? = nil, startPaused: Bool = false, countIn: Bool = false) throws {
        guard let stemBuf = activeStemBuffer, let backBuf = activeBackingBuffer else {
            throw NSError(domain: "Encore.LocalTrack", code: 400, userInfo: [NSLocalizedDescriptionKey: "No track loaded."])
        }
        try ensureEngineRunning()

        stemPlayerNode.stop()
        backingPlayerNode.stop()

        self.playbackRate = max(0.5, min(1.25, rate))
        setPracticeLoop(start: loopStart, end: loopEnd)
        self.stemMuted = false

        speedRateUnit.rate = self.playbackRate
        speedRateUnit.pitch = 0
        stemWhammyUnit.pitch = 0
        masterMixerNode.outputVolume = masterVolume
        stemPlayerNode.volume = 1.0
        backingPlayerNode.volume = 1.0

        let startFrame = AVAudioFramePosition(max(0, min(Double(stemBuf.frameLength - 1), seconds * sampleRate)))
        let remainingFrames = AVAudioFrameCount(max(1, Int64(stemBuf.frameLength) - startFrame))

        func sliceBuffer(_ srcBuf: AVAudioPCMBuffer) -> AVAudioPCMBuffer {
            if startFrame == 0 { return srcBuf }
            guard let sub = AVAudioPCMBuffer(pcmFormat: srcBuf.format, frameCapacity: remainingFrames) else { return srcBuf }
            sub.frameLength = remainingFrames
            for ch in 0..<Int(srcBuf.format.channelCount) {
                if let src = srcBuf.floatChannelData?[ch], let dst = sub.floatChannelData?[ch] {
                    dst.update(from: src.advanced(by: Int(startFrame)), count: Int(remainingFrames))
                }
            }
            return sub
        }

        var preRoll = 0.0
        if countIn, loadedTrackInfo?.sourceType == "local", startFrame == 0, !startPaused {
            // Queue equal-length lead-ins so both players (and the render clock)
            // cross song zero on the same sample, even across pause and resume.
            let clicks = try Self.clicks(count: 4, beat: 60 / currentBPM)
            guard let silence = AVAudioPCMBuffer(pcmFormat: clicks.format, frameCapacity: clicks.frameLength)
            else { throw CocoaError(.fileReadUnknown) }
            silence.frameLength = clicks.frameLength
            for channel in 0..<2 { silence.floatChannelData![channel].initialize(repeating: 0, count: Int(silence.frameLength)) }
            stemPlayerNode.scheduleBuffer(silence)
            backingPlayerNode.scheduleBuffer(clicks)
            preRoll = Double(clicks.frameLength) / clicks.format.sampleRate
        }
        let schedStem = sliceBuffer(stemBuf)
        let schedBack = sliceBuffer(backBuf)
        stemPlayerNode.scheduleBuffer(schedStem, at: nil, options: [], completionHandler: nil)
        backingPlayerNode.scheduleBuffer(schedBack, at: nil, options: [], completionHandler: nil)

        // Start BOTH players at the exact same host time so stem + backing stay phase-locked!
        let syncTime = AudioClock.schedule(after: 0.015)
        if !startPaused {
            stemPlayerNode.play(at: syncTime)
            backingPlayerNode.play(at: syncTime)
        }
        clock.schedule(from: Double(startFrame) / sampleRate - preRoll,
                       at: AVAudioTime.seconds(forHostTime: syncTime.hostTime),
                       rate: playbackRate, paused: startPaused)
        isPlaying = !startPaused
    }

    private func currentRender() -> LocalPlaybackClock.Render? {
        guard let nodeTime = backingPlayerNode.lastRenderTime,
              nodeTime.isSampleTimeValid, nodeTime.isHostTimeValid,
              let player = backingPlayerNode.playerTime(forNodeTime: nodeTime),
              player.sampleTime >= 0, player.sampleRate > 0 else { return nil }
        return .init(seconds: Double(player.sampleTime) / player.sampleRate,
                     hostTime: AVAudioTime.seconds(forHostTime: nodeTime.hostTime))
    }

    func seek(to seconds: Double) throws {
        guard isPaused || isPlaying else { return }
        try play(from: seconds, rate: playbackRate, loopStart: practiceLoopStart,
                 loopEnd: practiceLoopEnd, startPaused: isPaused)
    }

    func setPlaybackRate(_ rate: Float) {
        guard isPlaying || isPaused else { return }
        let clamped = max(0.5, min(1.25, rate))
        clock.changeRate(clamped, at: AudioClock.now, render: currentRender())
        playbackRate = clamped
        speedRateUnit.rate = clamped
    }

    func setPracticeLoop(start: Double?, end: Double?) {
        let duration = loadedTrackInfo?.duration ?? 0
        if let start, let end, start >= 0, min(duration, end) > start + 1 {
            practiceLoopStart = start
            practiceLoopEnd = min(duration, end)
        } else {
            practiceLoopStart = nil
            practiceLoopEnd = nil
        }
    }

    /// Authentic Guitar Hero Miss-Mutes-Guitar stem control!
    func setStemActive(_ active: Bool) {
        let shouldMute = !active
        guard shouldMute != stemMuted else { return }
        stemMuted = shouldMute
        stemPlayerNode.volume = active ? 1.0 : 0.05
    }

    func pause() {
        stopMenuAudio()
        guard isPlaying else { return }
        clock.pause(at: AudioClock.now, render: currentRender())
        stemPlayerNode.pause()
        backingPlayerNode.pause()
        isPlaying = false
    }

    func resume() throws {
        stopMenuAudio()
        guard isPaused else { return }
        try ensureEngineRunning()
        let syncTime = AudioClock.schedule(after: 0.015)
        clock.resume(at: AVAudioTime.seconds(forHostTime: syncTime.hostTime))
        stemPlayerNode.play(at: syncTime)
        backingPlayerNode.play(at: syncTime)
        isPlaying = true
    }

    func stop() {
        stopMenuAudio()
        whammyTimer?.cancel()
        whammyTimer = nil
        whammyDepth = 0
        sfxPlayerNode.stop()
        stemPlayerNode.stop()
        backingPlayerNode.stop()
        stemWhammyUnit.pitch = 0
        speedRateUnit.pitch = 0
        speedRateUnit.rate = 1.0
        stemPlayerNode.volume = 1.0
        backingPlayerNode.volume = 1.0
        stemMuted = false
        practiceLoopStart = nil
        practiceLoopEnd = nil
        isPlaying = false
        clock = LocalPlaybackClock()
    }

    func setVolume(_ vol: Float) {
        masterVolume = max(0, min(1.5, vol))
        masterMixerNode.outputVolume = masterVolume
    }

    static func whammyPitch(at seconds: Double, depth: Float) -> Float {
        guard depth >= 0.04 else { return 0 }
        return (Float(sin(seconds * 21.6)) * 85 - 44) * depth
    }

    func setWhammy(_ amount: Float, on queue: DispatchQueue) {
        whammyDepth = max(0, min(1, amount))
        guard isPlaying, whammyDepth >= 0.04 else {
            whammyTimer?.cancel()
            whammyTimer = nil
            stemWhammyUnit.pitch = 0
            return
        }
        guard whammyTimer == nil else { return }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: .milliseconds(8))
        timer.setEventHandler { [weak self] in
            guard let self, self.isPlaying else { return }
            self.stemWhammyUnit.pitch = Self.whammyPitch(at: self.currentPlaybackTime(), depth: self.whammyDepth)
        }
        timer.resume()
        whammyTimer = timer
    }

    func playMissSFX() {
        guard (try? ensureEngineRunning()) != nil else { return }
        if let buf = missClunkBuffer {
            sfxPlayerNode.scheduleBuffer(buf, at: nil, options: [], completionHandler: nil)
            if !sfxPlayerNode.isPlaying { sfxPlayerNode.play() }
        }
    }

    func playStarPowerSFX() {
        guard (try? ensureEngineRunning()) != nil else { return }
        if let buf = starPowerBuffer {
            sfxPlayerNode.scheduleBuffer(buf, at: nil, options: [], completionHandler: nil)
            if !sfxPlayerNode.isPlaying { sfxPlayerNode.play() }
        }
    }

    func playBigRockFinishSFX() {
        guard (try? ensureEngineRunning()) != nil else { return }
        if let buf = breFinishBuffer {
            sfxPlayerNode.scheduleBuffer(buf, at: nil, options: [], completionHandler: nil)
            if !sfxPlayerNode.isPlaying { sfxPlayerNode.play() }
        }
    }

    func currentPlaybackTime(at now: Double = AudioClock.now) -> Double {
        guard isPlaying || isPaused else { return 0 }
        return clock.position(at: now, render: isPlaying ? currentRender() : nil)
    }

    func collectTelemetry() -> TelemetryPayload {
        let duration = loadedTrackInfo?.duration ?? 0
        let now = AudioClock.now
        var t = currentPlaybackTime(at: now)

        // Practice Riff Repeater A-B auto-loop
        if isPlaying, let ls = practiceLoopStart, let le = practiceLoopEnd, le > ls + 1.0, t >= le {
            do {
                try play(from: ls, rate: playbackRate, loopStart: ls, loopEnd: le)
                t = ls
            } catch {
                stop()
                return TelemetryPayload(mode: "local", isPlaying: false, songTime: t, duration: duration,
                    bpm: currentBPM, beatPhase: 0, energy: 0, peakLevel: 0, bufferFill: 0, spectrum: [],
                    newNotes: [], newBeatLines: [], finished: true, playbackRate: playbackRate,
                    hostTime: now, error: error.localizedDescription)
            }
        }

        let finished = isPlaying && practiceLoopEnd == nil && duration > 0 && t >= duration
        if finished {
            stop()
        }

        var spectrum = [Float](repeating: 0, count: 32)
        var energy: Float = 0
        if isPlaying && t >= 0 && !monoFull.isEmpty {
            let centerSample = Int(t * sampleRate)
            let startIdx = max(0, min(monoFull.count - 2048, centerSample - 1024))
            if startIdx >= 0 && startIdx + 2048 <= monoFull.count {
                monoFull.withUnsafeBufferPointer { ptr in
                    let base = ptr.baseAddress!.advanced(by: startIdx)
                    spectrum = visualFFT.computeVisualSpectrumOnly(samples: base)
                    var rms: Float = 0
                    vDSP_rmsqv(base, 1, &rms, 2048)
                    energy = min(1.0, rms * 3.4)
                }
            }
        }

        let beatPeriod = 60.0 / max(72.0, currentBPM)
        let rel = t - currentBeatPhase
        let beatPhase = ((rel.truncatingRemainder(dividingBy: beatPeriod)) + beatPeriod).truncatingRemainder(dividingBy: beatPeriod) / beatPeriod

        return TelemetryPayload(
            mode: (isPlaying || isPaused || finished) ? "local" : "idle",
            isPlaying: isPlaying,
            songTime: min(t, duration),
            duration: duration,
            bpm: currentBPM,
            beatPhase: beatPhase,
            energy: energy,
            peakLevel: energy,
            bufferFill: 1.0,
            spectrum: spectrum,
            newNotes: [],
            newBeatLines: [],
            finished: finished,
            playbackRate: playbackRate,
            hostTime: now
        )
    }

    // MARK: - Decode Local Audio File

    private static func stereoPCM(_ file: AVAudioFile, frames: AVAudioFramePosition) throws -> AVAudioPCMBuffer {
        let targetSR = 48000.0
        guard let targetFormat = AVAudioFormat(standardFormatWithSampleRate: targetSR, channels: 2) else {
            throw NSError(domain: "Encore.Decode", code: -1, userInfo: [NSLocalizedDescriptionKey: "Failed to build output format."])
        }

        let srcFormat = file.processingFormat
        guard frames > 0, let srcFrames = AVAudioFrameCount(exactly: frames) else {
            throw NSError(domain: "Encore.Decode", code: -2, userInfo: [NSLocalizedDescriptionKey: "Invalid audio track length."])
        }
        guard let srcBuffer = AVAudioPCMBuffer(pcmFormat: srcFormat, frameCapacity: srcFrames) else {
            throw NSError(domain: "Encore.Decode", code: -2, userInfo: [NSLocalizedDescriptionKey: "Could not allocate decode buffer."])
        }
        try file.read(into: srcBuffer, frameCount: srcFrames)

        let ratio = targetSR / srcFormat.sampleRate
        guard let outCapacity = AVAudioFrameCount(exactly: ceil(Double(srcBuffer.frameLength) * ratio) + 1024) else {
            throw NSError(domain: "Encore.Decode", code: -3, userInfo: [NSLocalizedDescriptionKey: "The audio track is too long to resample."])
        }
        guard let outBuffer = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCapacity) else {
            throw NSError(domain: "Encore.Decode", code: -3, userInfo: [NSLocalizedDescriptionKey: "Could not allocate resampled buffer."])
        }

        if srcFormat.sampleRate == targetSR && srcFormat.channelCount == 2 && srcFormat.commonFormat == .pcmFormatFloat32 && !srcFormat.isInterleaved {
            outBuffer.frameLength = srcBuffer.frameLength
            for ch in 0..<2 {
                outBuffer.floatChannelData![ch].update(from: srcBuffer.floatChannelData![ch], count: Int(srcBuffer.frameLength))
            }
        } else if let converter = AVAudioConverter(from: srcFormat, to: targetFormat) {
            var consumed = false
            var convError: NSError?
            converter.convert(to: outBuffer, error: &convError) { _, outStatus in
                if consumed {
                    outStatus.pointee = .endOfStream
                    return nil
                }
                consumed = true
                outStatus.pointee = .haveData
                return srcBuffer
            }
            if let err = convError { throw err }
        }

        return outBuffer
    }

    private func decodeLocalAudioFile(url: URL, info: TrackInfo) throws {
        let file = try AVAudioFile(forReading: url)
        let outBuffer = try Self.stereoPCM(file, frames: file.length)
        let targetSR = outBuffer.format.sampleRate
        let frames = Int(outBuffer.frameLength)
        guard frames > 0 else {
            throw NSError(domain: "Encore.Decode", code: -4, userInfo: [NSLocalizedDescriptionKey: "The file contains no playable audio."])
        }
        var lArr = [Float](repeating: 0, count: frames)
        var rArr = [Float](repeating: 0, count: frames)
        var mono = [Float](repeating: 0, count: frames)
        if let pL = outBuffer.floatChannelData?[0], let pR = outBuffer.floatChannelData?[1] {
            for i in 0..<frames {
                let l = pL[i]
                let r = pR[i]
                lArr[i] = l
                rArr[i] = r
                mono[i] = 0.5 * (l + r)
            }
        }

        self.sampleRate = targetSR
        self.visualFFT = FFTProcessor(fftSize: 2048, sampleRate: targetSR)
        self.origLeft = lArr
        self.origRight = rArr
        self.monoFull = mono
        self.house = nil
        self.loadedTrackInfo = TrackInfo(
            id: info.id,
            title: info.title,
            artist: info.artist,
            subtitle: info.subtitle,
            duration: Double(frames) / targetSR,
            bpm: info.bpm,
            sourceType: "local",
            filePath: info.filePath,
            shredRating: info.shredRating,
            recommendedTier: info.recommendedTier,
            persistentId: nil,
            album: info.album,
            taggedBPM: info.taggedBPM,
            previewStart: info.previewStart
        )
    }

    // MARK: - Pre-Synthesized Rock SFX

    private func buildSFXBuffers() {
        let sr = 48000.0
        let format = AVAudioFormat(standardFormatWithSampleRate: sr, channels: 2)!

        // 1. Muted-string guitar clunk on miss
        let missFrames = Int(0.11 * sr)
        if let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(missFrames)) {
            buf.frameLength = AVAudioFrameCount(missFrames)
            let l = buf.floatChannelData![0]
            let r = buf.floatChannelData![1]
            var seed: UInt32 = 12345
            for i in 0..<missFrames {
                let t = Double(i) / sr
                seed = seed &* 1664525 &+ 1013904223
                let noise = (Float(seed & 0xFFFF) / 32768.0 - 1.0) * 0.35
                let thud = Float(sin(2.0 * Double.pi * (115.0 - 45.0 * t * 6.0) * t)) * 0.55
                let env = Float(exp(-t * 38.0))
                let s = (noise + thud) * env * 0.42
                l[i] = s; r[i] = s
            }
            self.missClunkBuffer = buf
        }

        // 2. Electric Star Power overdrive surge + crowd roar
        let spFrames = Int(1.25 * sr)
        if let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(spFrames)) {
            buf.frameLength = AVAudioFrameCount(spFrames)
            let l = buf.floatChannelData![0]
            let r = buf.floatChannelData![1]
            var seed: UInt32 = 98765
            var phase = 0.0
            var lpL: Float = 0, lpR: Float = 0
            for i in 0..<spFrames {
                let t = Double(i) / sr
                let env = Float(min(1.0, t / 0.035) * exp(-t * 2.1))
                let freq = 220.0 * pow(2.0, min(1.5, t * 2.4))
                phase += freq / sr
                let synth = (Float(sin(2.0 * Double.pi * phase)) + 0.5 * Float(sin(3.0 * Double.pi * phase))) * 0.36
                seed = seed &* 1664525 &+ 1013904223
                let nL = Float(seed & 0xFFFF) / 32768.0 - 1.0
                seed = seed &* 1664525 &+ 1013904223
                let nR = Float(seed & 0xFFFF) / 32768.0 - 1.0
                lpL = lpL * 0.86 + nL * 0.14
                lpR = lpR * 0.86 + nR * 0.14
                l[i] = tanhf((synth + lpL * 0.65) * 1.4) * env * 0.55
                r[i] = tanhf((synth + lpR * 0.65) * 1.4) * env * 0.55
            }
            self.starPowerBuffer = buf
        }

        // 3. Big Rock Ending Crash + Stadium Pyro Roar
        let breFrames = Int(1.8 * sr)
        if let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(breFrames)) {
            buf.frameLength = AVAudioFrameCount(breFrames)
            let l = buf.floatChannelData![0]
            let r = buf.floatChannelData![1]
            var seed: UInt32 = 77777
            var prevN: Float = 0
            var lpL: Float = 0, lpR: Float = 0
            for i in 0..<breFrames {
                let t = Double(i) / sr
                seed = seed &* 1664525 &+ 1013904223
                let raw = Float(seed & 0xFFFF) / 32768.0 - 1.0
                let crash = (raw - prevN * 0.78) * Float(exp(-t * 2.2)) * 0.55
                prevN = raw
                let boom = Float(sin(2.0 * Double.pi * (88.0 * exp(-t * 4.5)) * t)) * Float(exp(-t * 3.8)) * 0.65
                seed = seed &* 1664525 &+ 1013904223
                let cL = Float(seed & 0xFFFF) / 32768.0 - 1.0
                seed = seed &* 1664525 &+ 1013904223
                let cR = Float(seed & 0xFFFF) / 32768.0 - 1.0
                lpL = lpL * 0.88 + cL * 0.12
                lpR = lpR * 0.88 + cR * 0.12
                let cheerEnv = Float(min(1.0, t / 0.12) * exp(-t * 1.1))
                l[i] = tanhf((crash + boom + lpL * cheerEnv * 0.7) * 1.15) * 0.62
                r[i] = tanhf((crash + boom + lpR * cheerEnv * 0.7) * 1.15) * 0.62
            }
            self.breFinishBuffer = buf
        }
    }
}
