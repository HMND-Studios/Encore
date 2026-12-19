import Foundation
import AppKit
import CoreAudio
import AudioToolbox
import AVFoundation

/// Every successful acquisition is paired with its release immediately.
/// Start the muting input last so it is always stopped first, even on error.
final class TapResources {
    private var releases: [() -> Void] = []

    func acquire(_ release: @escaping () -> Void) { releases.append(release) }

    func stop() {
        while let release = releases.popLast() { release() }
    }

    deinit { stop() }
}

/// Accessed on the serial playback queue. The audio callbacks hold only their
/// session's LiveAudioBuffers, never this manager or an analyzer.
final class ProcessAudioTapManager {
    private var resources: TapResources?
    private var playbackEngine: AVAudioEngine?
    private var buffers: LiveAudioBuffers?
    private var analyzer: LiveStreamAnalyzer?
    private var analysisWorker: LiveAnalysisWorker?

    private(set) var sampleRate: Double = 48000
    private(set) var lookaheadSeconds: Double = 1.85
    private var sourceId = ""
    private var sourceObjects: [AudioObjectID] = []
    private var outputUID: String?
    private var lastSourceCheck = 0.0
    private var lastCaptureTime = 0.0
    private var lastPosition = 0
    private var pausedSongTime: Double?
    private var outputGain: Float = 1

    deinit { stop() }

    // MARK: - CoreAudio Property Helpers

    private static func getPropertyData<T>(
        objectID: AudioObjectID,
        selector: AudioObjectPropertySelector,
        scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal,
        element: AudioObjectPropertyElement = kAudioObjectPropertyElementMain,
        defaultValue: T
    ) -> T? {
        var address = AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: element)
        guard AudioObjectHasProperty(objectID, &address) else { return nil }
        var value = defaultValue
        var size = UInt32(MemoryLayout<T>.size)
        let status = withUnsafeMutableBytes(of: &value) { rawBuf in
            AudioObjectGetPropertyData(objectID, &address, 0, nil, &size, rawBuf.baseAddress!)
        }
        return status == noErr ? value : nil
    }

    private static func getCFStringProperty(
        objectID: AudioObjectID,
        selector: AudioObjectPropertySelector
    ) -> String? {
        var address = AudioObjectPropertyAddress(
            mSelector: selector,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        guard AudioObjectHasProperty(objectID, &address) else { return nil }
        var cfStr: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = AudioObjectGetPropertyData(objectID, &address, 0, nil, &size, &cfStr)
        guard status == noErr, let str = cfStr?.takeRetainedValue() else { return nil }
        return str as String
    }

    private static func getProcessObjectIDs() -> [AudioObjectID] {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyProcessObjectList,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr, size > 0 else {
            return []
        }
        let count = Int(size) / MemoryLayout<AudioObjectID>.size
        var list = [AudioObjectID](repeating: 0, count: count)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &list) == noErr else {
            return []
        }
        return list
    }

    private static func getDefaultOutputDeviceUID() -> String? {
        guard let deviceID: AudioDeviceID = getPropertyData(
            objectID: AudioObjectID(kAudioObjectSystemObject),
            selector: kAudioHardwarePropertyDefaultOutputDevice,
            defaultValue: AudioDeviceID(0)
        ), deviceID != 0 else { return nil }
        return getCFStringProperty(objectID: deviceID, selector: kAudioDevicePropertyDeviceUID)
    }

    private static func encodeIconPNG(_ image: NSImage?) -> String? {
        guard let image = image else { return nil }
        let targetSize = NSSize(width: 48, height: 48)
        let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: Int(targetSize.width),
            pixelsHigh: Int(targetSize.height),
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        )
        guard let rep = rep else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        image.draw(in: NSRect(origin: .zero, size: targetSize), from: .zero, operation: .copy, fraction: 1.0)
        NSGraphicsContext.restoreGraphicsState()
        guard let pngData = rep.representation(using: .png, properties: [:]) else { return nil }
        return "data:image/png;base64," + pngData.base64EncodedString()
    }

    /// Maps helper bundle IDs (e.g. Chrome/Spotify/Safari helpers) back to the main user-facing app
    private static func canonicalBundleID(_ bundleId: String) -> String {
        let lower = bundleId.lowercased()
        for app in ["com.google.Chrome", "com.spotify.client", "com.apple.Safari", "company.thebrowser.Browser",
                    "com.brave.Browser", "org.mozilla.firefox", "com.apple.Music", "com.tidal.desktop"] {
            let id = app.lowercased()
            if lower == id || lower.hasPrefix(id + ".helper") { return app }
        }
        return bundleId
    }

    private static func sourceObjects(for source: String) -> [AudioObjectID] {
        getProcessObjectIDs().filter { object in
            guard let pid: pid_t = getPropertyData(objectID: object, selector: kAudioProcessPropertyPID, defaultValue: 0),
                  pid > 0, pid != getpid() else { return false }
            let raw = getCFStringProperty(objectID: object, selector: kAudioProcessPropertyBundleID) ?? ""
            return source == (raw.isEmpty ? "pid:\(pid)" : "app:\(canonicalBundleID(raw))")
        }
    }

    // MARK: - List Mac Audio Sources

    func listAudioApps() -> [AudioSourceApp] {
        let myPID = getpid()
        let processIDs = Self.getProcessObjectIDs()
        let runningApps = NSWorkspace.shared.runningApplications

        var grouped: [String: (name: String, bundleId: String, pid: Int32, objectIDs: [AudioObjectID], isPlaying: Bool, icon: String?)] = [:]

        for objID in processIDs {
            guard let pid: pid_t = Self.getPropertyData(objectID: objID, selector: kAudioProcessPropertyPID, defaultValue: 0),
                  pid > 0, pid != myPID else { continue }

            let rawBundle = Self.getCFStringProperty(objectID: objID, selector: kAudioProcessPropertyBundleID) ?? ""
            let isOutputRunning: UInt32 = Self.getPropertyData(objectID: objID, selector: kAudioProcessPropertyIsRunningOutput, defaultValue: 0) ?? 0
            let playing = isOutputRunning != 0

            let canonBundle = Self.canonicalBundleID(rawBundle)
            let matchedApp = runningApps.first(where: { $0.processIdentifier == pid })
                ?? runningApps.first(where: { ($0.bundleIdentifier ?? "").caseInsensitiveCompare(canonBundle) == .orderedSame })

            // Skip obscure headless Apple audio daemons unless actively outputting audio
            let name = matchedApp?.localizedName ?? (canonBundle.split(separator: ".").last.map(String.init) ?? "Process \(pid)")
            if matchedApp == nil && !playing { continue }
            if canonBundle.hasPrefix("com.apple.") && matchedApp?.activationPolicy != .regular && !playing { continue }

            let key = canonBundle.isEmpty ? "pid:\(pid)" : "app:\(canonBundle)"
            if var existing = grouped[key] {
                existing.objectIDs.append(objID)
                existing.isPlaying = existing.isPlaying || playing
                grouped[key] = existing
            } else {
                let iconB64 = Self.encodeIconPNG(matchedApp?.icon)
                grouped[key] = (
                    name: name,
                    bundleId: canonBundle,
                    pid: pid,
                    objectIDs: [objID],
                    isPlaying: playing,
                    icon: iconB64
                )
            }
        }

        // Also offer common music apps if running even before they spin up an audio stream
        let preferredMusicBundles = [
            "com.spotify.client", "com.apple.Music", "com.google.Chrome",
            "com.apple.Safari", "company.thebrowser.Browser", "org.mozilla.firefox",
            "com.brave.Browser", "com.tidal.desktop", "org.videolan.vlc"
        ]
        for app in runningApps {
            guard let b = app.bundleIdentifier, preferredMusicBundles.contains(b) else { continue }
            let key = "app:\(b)"
            if grouped[key] == nil {
                grouped[key] = (
                    name: app.localizedName ?? b,
                    bundleId: b,
                    pid: app.processIdentifier,
                    objectIDs: [],
                    isPlaying: false,
                    icon: Self.encodeIconPNG(app.icon)
                )
            }
        }

        var results: [AudioSourceApp] = []
        let sortedEntries = grouped.sorted { a, b in
            if a.value.isPlaying != b.value.isPlaying {
                return a.value.isPlaying && !b.value.isPlaying
            }
            return a.value.name.localizedCaseInsensitiveCompare(b.value.name) == .orderedAscending
        }

        for (key, entry) in sortedEntries {
            results.append(AudioSourceApp(
                id: key,
                name: entry.name,
                bundleId: entry.bundleId,
                pid: entry.pid,
                processObjectID: entry.objectIDs.first ?? 0,
                isPlayingAudio: entry.isPlaying,
                isSystemWide: false,
                iconBase64: entry.icon
            ))
        }

        // Keep the broader capture scope separate from the active apps.
        results.append(
            AudioSourceApp(
                id: "system",
                name: "All Mac System Audio",
                bundleId: "system.global",
                pid: 0,
                processObjectID: 0,
                isPlayingAudio: grouped.values.contains(where: { $0.isPlaying }),
                isSystemWide: true,
                iconBase64: nil
            )
        )

        return results
    }

    private func myOwnCoreAudioProcessIDs() -> [AudioObjectID] {
        let myPID = getpid()
        return Self.getProcessObjectIDs().filter { objID in
            let pid: pid_t = Self.getPropertyData(objectID: objID, selector: kAudioProcessPropertyPID, defaultValue: 0) ?? 0
            return pid == myPID
        }
    }

    // Older SDKs expose only process IDs. On macOS 26 a running Music
    // app can be selected even before its first track opens an audio stream.
    private static func armedTap(for player: ExternalPlayer?) -> CATapDescription? {
        #if compiler(>=6.2)
        if #available(macOS 26, *), let player,
           !NSRunningApplication.runningApplications(withBundleIdentifier: player.bundleID).isEmpty {
            let description = CATapDescription(stereoMixdownOfProcesses: [])
            description.bundleIDs = [player.bundleID]
            return description
        }
        #endif
        return nil
    }

    // MARK: - Start / Stop Process Tap

    func start(
        sourceId: String,
        sourceName: String,
        exactSync: Bool,
        lookaheadSeconds: Double,
        instrument: InstrumentFocus,
        difficulty: DifficultyLevel,
        dynamicIntensity: Bool = false,
        ticket: PlaybackTicket = PlaybackTicket()
    ) throws {
        stop()
        try ticket.check()
        guard !sourceId.isEmpty, lookaheadSeconds.isFinite, (0.1...5).contains(lookaheadSeconds) else {
            throw Self.failure("Choose an audio source and a valid delay.")
        }
        let setup = TapResources()
        defer { if resources == nil { setup.stop() } }

        let tapDesc: CATapDescription
        var objects: [AudioObjectID] = []
        if sourceId == "system" {
            let exclude = myOwnCoreAudioProcessIDs()
            tapDesc = CATapDescription(stereoGlobalTapButExcludeProcesses: exclude)
            var excludesEncore = !exclude.isEmpty
            #if compiler(>=6.2)
            if #available(macOS 26, *) {
                tapDesc.bundleIDs = [Bundle.main.bundleIdentifier ?? "com.hmndstudios.encore"]
                excludesEncore = true
            }
            #endif
            if exactSync && !excludesEncore {
                throw Self.failure("Encore could not exclude its own output. Choose a single audio app or retry.")
            }
        } else {
            let player = ExternalPlayer(rawValue: sourceId)
            var armed: CATapDescription?
            let deadline = AudioClock.now + 2.6
            repeat {
                try ticket.check()
                objects = Self.sourceObjects(for: sourceId)
                if !objects.isEmpty { break }
                armed = Self.armedTap(for: player)
                if armed != nil { break }
                Thread.sleep(forTimeInterval: 0.1)
            } while AudioClock.now < deadline

            if !objects.isEmpty {
                tapDesc = CATapDescription(stereoMixdownOfProcesses: objects)
            } else if let armed {
                tapDesc = armed
            } else {
                throw Self.failure("\(sourceName) isn't available. Start a song in that app and try again.")
            }
        }
        try ticket.check()

        let tapUUID = UUID()
        tapDesc.name = "Encore Live Tap"
        tapDesc.uuid = tapUUID
        tapDesc.isPrivate = true
        tapDesc.muteBehavior = exactSync ? .mutedWhenTapped : .unmuted

        var createdTapID: AudioObjectID = kAudioObjectUnknown
        let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &createdTapID)
        if createdTapID != kAudioObjectUnknown {
            setup.acquire { [createdTapID] in AudioHardwareDestroyProcessTap(createdTapID) }
        }
        guard tapStatus == noErr, createdTapID != kAudioObjectUnknown else {
            throw NSError(
                domain: "Encore.AudioTap",
                code: Int(tapStatus),
                userInfo: [
                    NSLocalizedDescriptionKey: "Could not create macOS System Audio Tap (OSStatus \(tapStatus)). Make sure Encore is allowed in System Settings → Privacy & Security → Screen & System Audio Recording."
                ]
            )
        }
        try ticket.check()
        guard let asbd: AudioStreamBasicDescription = Self.getPropertyData(
            objectID: createdTapID, selector: kAudioTapPropertyFormat, defaultValue: AudioStreamBasicDescription()
        ), (8000...384000).contains(asbd.mSampleRate),
           asbd.mFormatID == kAudioFormatLinearPCM, asbd.mBitsPerChannel == 32,
           asbd.mChannelsPerFrame == 2, asbd.mFormatFlags & kAudioFormatFlagIsFloat != 0 else {
            throw Self.failure("The selected source did not provide stereo floating-point audio.")
        }
        let sampleRate = asbd.mSampleRate

        // Create private Aggregate Audio Device referencing our Process Tap
        guard let defaultOutputUID = Self.getDefaultOutputDeviceUID() else {
            throw NSError(
                domain: "Encore.AudioTap",
                code: -1,
                userInfo: [NSLocalizedDescriptionKey: "No default Mac audio output device found."]
            )
        }

        let aggUID = "com.encore.agg.\(UUID().uuidString)"
        let aggDesc: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Encore Live Capture",
            kAudioAggregateDeviceUIDKey: aggUID,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            // Music starts only after capture succeeds. Waiting for its first
            // sample here would block both the play and cancel commands.
            kAudioAggregateDeviceTapAutoStartKey: false,
            // Only the process tap belongs in the capture graph. Speaker
            // playback uses a separate engine, never a hardware input.
            kAudioAggregateDeviceTapListKey: [
                [
                    kAudioSubTapUIDKey: tapUUID.uuidString,
                    kAudioSubTapDriftCompensationKey: true
                ]
            ]
        ]

        var aggID: AudioObjectID = kAudioObjectUnknown
        let aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &aggID)
        if aggID != kAudioObjectUnknown {
            setup.acquire { [aggID] in AudioHardwareDestroyAggregateDevice(aggID) }
        }
        guard aggStatus == noErr, aggID != kAudioObjectUnknown else {
            throw NSError(
                domain: "Encore.AudioTap",
                code: Int(aggStatus),
                userInfo: [NSLocalizedDescriptionKey: "Failed to create CoreAudio aggregate tap device (OSStatus \(aggStatus))."]
            )
        }
        try ticket.check()
        let delay = exactSync ? Int((lookaheadSeconds * sampleRate).rounded()) : 0
        let buffers = LiveAudioBuffers(sampleRate: sampleRate, delayFrames: delay)
        buffers.gain.store(outputGain, ordering: .relaxed)
        let analyzer = LiveStreamAnalyzer(
            sampleRate: sampleRate, instrument: instrument, difficulty: difficulty,
            exactSync: exactSync, lookaheadSeconds: lookaheadSeconds
        )
        analyzer.dynamicIntensity = dynamicIntensity

        var procID: AudioDeviceIOProcID?
        let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&procID, aggID, nil) { _, input, _, _, _ in
            buffers.capture(input)
        }
        if let procID {
            setup.acquire { [aggID] in AudioDeviceDestroyIOProcID(aggID, procID) }
        }
        guard ioStatus == noErr, let procID else {
            throw Self.failure("Failed to attach CoreAudio capture (OSStatus \(ioStatus)).")
        }

        // Prepare the silent output before muting anything. If engine.start()
        // fails, the tap has never been read and every resource rolls back.
        var engine: AVAudioEngine?
        if exactSync {
            engine = try Self.startPlayback(buffers: buffers, sampleRate: sampleRate, setup: setup)
        }
        try ticket.check()
        let startStatus = AudioDeviceStart(aggID, procID)
        setup.acquire { [aggID] in AudioDeviceStop(aggID, procID) }
        guard startStatus == noErr else {
            throw Self.failure("Could not start capture (OSStatus \(startStatus)). Check System Audio Recording permission.")
        }
        try ticket.check()

        self.resources = setup
        self.playbackEngine = engine
        self.sampleRate = sampleRate
        self.lookaheadSeconds = lookaheadSeconds
        self.buffers = buffers
        self.analyzer = analyzer
        self.analysisWorker = LiveAnalysisWorker(buffers: buffers, analyzer: analyzer, sampleRate: sampleRate)
        self.sourceId = sourceId
        self.sourceObjects = objects
        self.outputUID = defaultOutputUID
        self.lastSourceCheck = AudioClock.now
        self.lastCaptureTime = lastSourceCheck
        self.lastPosition = 0
    }

    private static func failure(_ message: String) -> NSError {
        NSError(domain: "Encore.AudioTap", code: -1, userInfo: [NSLocalizedDescriptionKey: message])
    }

    private static func startPlayback(buffers: LiveAudioBuffers, sampleRate: Double, setup: TapResources) throws -> AVAudioEngine {
        let engine = AVAudioEngine()
        guard let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 2) else {
            throw failure("Invalid playback audio format.")
        }
        let source = AVAudioSourceNode(format: format) { _, timestamp, frameCount, output -> OSStatus in
            let list = UnsafeMutableAudioBufferListPointer(output)
            guard list.count == 2, let left = list[0].mData?.assumingMemoryBound(to: Float.self),
                  let right = list[1].mData?.assumingMemoryBound(to: Float.self) else { return kAudio_ParamError }
            let host = timestamp.pointee.mFlags.contains(.hostTimeValid) ? timestamp.pointee.mHostTime : mach_absolute_time()
            buffers.render(left: left, right: right, count: Int(frameCount), host: host)
            return noErr
        }
        engine.attach(source)
        setup.acquire {
            engine.stop()
            engine.detach(source)
        }
        engine.connect(source, to: engine.mainMixerNode, format: format)
        engine.prepare()
        try engine.start()
        return engine
    }

    func updateAnalysisSettings(instrument: InstrumentFocus, difficulty: DifficultyLevel, dynamicIntensity: Bool? = nil) {
        analyzer?.updateSettings(instrument: instrument, difficulty: difficulty, dynamicIntensity: dynamicIntensity)
    }

    func setDynamicHeat(_ heat: Float) { analyzer?.setDynamicHeat(heat) }

    func triggerMissDuck() {
        buffers?.duckUntil.store(AudioClock.schedule(after: 0.14).hostTime, ordering: .relaxed)
    }

    func setVolume(_ vol: Float) {
        outputGain = max(0, min(1.5, vol))
        buffers?.gain.store(outputGain, ordering: .relaxed)
    }

    func pause() {
        guard let buffers, pausedSongTime == nil else { return }
        buffers.paused.store(true, ordering: .releasing)
        pausedSongTime = buffers.playbackTime(at: AudioClock.now)
    }

    func resume() {
        guard let buffers, pausedSongTime != nil else { return }
        lastCaptureTime = AudioClock.now
        pausedSongTime = nil
        buffers.paused.store(false, ordering: .releasing)
    }

    private func interruption(at now: Double, buffers: LiveAudioBuffers) -> String? {
        if buffers.overflow.load(ordering: .acquiring) || playbackEngine?.isRunning == false {
            return "Audio output stopped. Check your speakers and start again."
        }
        if buffers.capturedFrames != lastPosition {
            lastPosition = buffers.capturedFrames
            lastCaptureTime = now
        } else if pausedSongTime == nil, now - lastCaptureTime > (lastPosition == 0 ? 6 : 3) {
            return "Audio capture stopped. Check System Audio Recording access and the selected app."
        }
        guard now - lastSourceCheck > 1 else { return nil }
        lastSourceCheck = now
        if Self.getDefaultOutputDeviceUID() != outputUID {
            return "The Mac audio output changed. Select your source again."
        }
        if sourceId != "system" {
            let available: Bool
            if sourceObjects.isEmpty, let player = ExternalPlayer(rawValue: sourceId) {
                available = !NSRunningApplication.runningApplications(withBundleIdentifier: player.bundleID).isEmpty
            } else {
                available = !Set(Self.sourceObjects(for: sourceId)).isDisjoint(with: sourceObjects)
            }
            if !available { return "The selected audio source disconnected. Select it again to restart." }
        }
        return nil
    }

    func collectTelemetry() -> TelemetryPayload {
        guard let buffers, let analyzer else {
            return TelemetryPayload(
                mode: "idle", isPlaying: false, songTime: 0, duration: 0, bpm: 120, beatPhase: 0,
                energy: 0, peakLevel: 0, bufferFill: 0, spectrum: [], newNotes: [], newBeatLines: [],
                finished: false, playbackRate: 1
            )
        }

        let error = interruption(at: AudioClock.now, buffers: buffers)
        let paused = pausedSongTime != nil
        let drained = analyzer.drainPending(preserve: paused)
        let now = AudioClock.now
        let songTime = pausedSongTime ?? buffers.playbackTime(at: now)
        let period = 60.0 / max(72, drained.bpm)
        let phase = (songTime / period).truncatingRemainder(dividingBy: 1)
        let fill = buffers.delay == 0 ? 1 : min(1, Float(buffers.capturedFrames) / Float(buffers.delay))
        if error != nil { stop() }
        return TelemetryPayload(
            mode: "live", isPlaying: !paused && error == nil, songTime: songTime, duration: 0,
            bpm: drained.bpm, beatPhase: phase < 0 ? phase + 1 : phase,
            energy: paused ? 0 : drained.energy, peakLevel: paused ? 0 : drained.peak,
            bufferFill: fill, spectrum: drained.spectrum,
            newNotes: paused ? [] : drained.notes, newBeatLines: paused ? [] : drained.beatLines,
            finished: error != nil, playbackRate: 1, hostTime: now, error: error,
            audioUnderruns: buffers.underruns.load(ordering: .relaxed),
            droppedAnalysisFrames: buffers.droppedAnalysisFrames.load(ordering: .relaxed)
        )
    }

    func stop() {
        resources?.stop()
        resources = nil
        playbackEngine = nil
        analysisWorker = nil
        analyzer = nil
        buffers = nil
        pausedSongTime = nil
    }
}
