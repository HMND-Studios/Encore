import XCTest
import AVFoundation
import UniformTypeIdentifiers
@testable import Encore

final class LocalLibraryCraftTests: XCTestCase {
    private func folder() throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        addTeardownBlock { try FileManager.default.removeItem(at: dir) }
        return dir
    }

    private func wave(in dir: URL) throws -> URL {
        let url = dir.appendingPathComponent("Demo Artist - Test Hook.wav")
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 2))
        let file = try AVAudioFile(forWriting: url, settings: format.settings)
        let buffer = try LocalTrackEngine.clicks(count: 24, beat: 0.5)
        try file.write(from: buffer)
        return url
    }

    private func offlineEngine() throws -> LocalTrackEngine {
        let engine = AVAudioEngine()
        let player = LocalTrackEngine(loadLibrary: false, engine: engine)
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 2))
        try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 4096)
        return player
    }

    func testOpenWithOnlyAcceptsSupportedLocalAudio() throws {
        for ext in ["mp3", "M4A", "wav", "FLAC", "aac", "caf", "aif", "aiff"] {
            XCTAssertTrue(LocalTrackEngine.isAudioFile(URL(fileURLWithPath: "/Music/song." + ext)))
            XCTAssertNotNil(UTType(filenameExtension: ext))
        }
        for address in ["encore://challenge/song.mp3", "https://example.org/test.aac", "file:///ticket.png", "file:///music.mp3/"] {
            XCTAssertFalse(LocalTrackEngine.isAudioFile(try XCTUnwrap(URL(string: address))))
        }
    }

    func testID3ImportAndFolderScanPreferEmbeddedFields() async throws {
        let dir = try folder()
        let url = dir.appendingPathComponent("Wrong - Filename.mp3")
        var frames = Data()
        for (key, text) in [("TIT2", "Night Drive"), ("TPE1", "The Lights"), ("TALB", "Volume One"), ("TBPM", "137")] {
            let data = Data([0]) + Data(text.utf8)
            var length = UInt32(data.count).bigEndian
            frames += Data(key.utf8) + Data(bytes: &length, count: 4) + Data([0, 0]) + data
        }
        let size = [21, 14, 7, 0].map { UInt8((frames.count >> $0) & 127) }
        var audio = Data([73, 68, 51, 3, 0, 0]) + Data(size) + frames
        for _ in 0..<40 { audio += Data([0xff, 0xfb, 0x90, 0x64]) + Data(count: 413) }
        try audio.write(to: url)
        let engine = LocalTrackEngine(loadLibrary: false)
        let imported = try await engine.registerLocalFile(url: url)
        let scanned = await engine.scanMusicFolder(url: dir)
        XCTAssertEqual(scanned.count, 1)
        for track in [imported] + scanned {
            XCTAssertEqual(track.title, "Night Drive")
            XCTAssertEqual(track.artist, "The Lights")
            XCTAssertEqual(track.album, "Volume One")
            XCTAssertEqual(track.bpm, 137)
        }
    }

    func testNumericMP4TempoAndEmptyTitle() async {
        let bpm = AVMutableMetadataItem()
        bpm.identifier = .iTunesMetadataBeatsPerMin
        bpm.value = NSNumber(value: 129)
        let title = AVMutableMetadataItem()
        title.identifier = .commonIdentifierTitle
        title.value = "   " as NSString
        let tags = await LocalTrackEngine.Tags.parse([bpm, title])
        XCTAssertEqual(tags.bpm, 129)
        XCTAssertNil(tags.title)
        bpm.value = NSNumber(value: 0)
        let invalid = await LocalTrackEngine.Tags.parse([bpm])
        XCTAssertNil(invalid.bpm)
    }

    func testRemovingImportPersistsWithoutChangingAudioOrHouseSongs() async throws {
        let dir = try folder()
        let file = try wave(in: dir)
        let original = try Data(contentsOf: file)
        let library = dir.appendingPathComponent("library.json")
        let player = LocalTrackEngine(libraryURL: library)
        let song = try await player.registerLocalFile(url: file)
        XCTAssertEqual(song.artist, "Demo Artist")
        XCTAssertEqual(song.title, "Test Hook")
        XCTAssertNil(song.album)
        XCTAssertNotNil(song.previewStart)
        XCTAssertFalse(try player.removeLocalTrack("demo-midnight-alley"))
        let loaded = LocalTrackEngine(libraryURL: library)
        XCTAssertEqual(loaded.importedFileURL(for: song.id), file)
        XCTAssertTrue(try loaded.removeLocalTrack(song.id))
        XCTAssertFalse(try loaded.removeLocalTrack(song.id))
        XCTAssertNil(LocalTrackEngine(libraryURL: library).importedFileURL(for: song.id))
        XCTAssertEqual(try Data(contentsOf: file), original)
    }

    func testCalibrationPreviewAndLaunchOwnOneMenuPlayer() async throws {
        let player = try offlineEngine()
        let song = try await player.registerLocalFile(url: wave(in: folder()), quickScan: false)
        try player.previewLocalTrack(song.id)
        XCTAssertEqual(player.menuAudio, .preview(song.id))
        let before = AudioClock.now
        let start = try player.startCalibrationTrack()
        XCTAssertGreaterThanOrEqual(start - before, 0.59)
        player.stopLocalPreview()
        XCTAssertEqual(player.menuAudio, .calibration)
        player.stopCalibrationTrack()
        XCTAssertNil(player.menuAudio)
        try player.previewLocalTrack(song.id)
        player.pause()
        XCTAssertNil(player.menuAudio)
        _ = try player.startCalibrationTrack()
        _ = try player.loadAndAnalyzeTrack(trackId: song.id, instrument: .guitar, difficulty: .medium)
        XCTAssertNil(player.menuAudio)
        player.stop()
        try player.previewLocalTrack(song.id)
        XCTAssertTrue(try player.removeLocalTrack(song.id))
        XCTAssertNil(player.menuAudio)
        XCTAssertThrowsError(try player.loadAndAnalyzeTrack(trackId: song.id, instrument: .guitar, difficulty: .medium))
    }

    func testFourClicksUseNegativeTimeOnlyForImportsAndPreserveChart() async throws {
        let clicks = try LocalTrackEngine.clicks(count: 4, beat: 0.5)
        XCTAssertEqual(clicks.frameLength, 96_000)
        for i in 0..<4 {
            XCTAssertGreaterThan(abs(clicks.floatChannelData![0][i * 24000 + 12]), 0.2)
            XCTAssertEqual(clicks.floatChannelData![0][i * 24000 + 12000], 0)
        }
        let player = try offlineEngine()
        let song = try await player.registerLocalFile(url: wave(in: folder()))
        let chart = try player.loadAndAnalyzeTrack(trackId: song.id, instrument: .guitar, difficulty: .medium)
        let before = AudioClock.now
        try player.play(countIn: true)
        XCTAssertEqual(player.currentPlaybackTime(at: before), -240 / chart.track.bpm, accuracy: 0.0001)
        player.pause()
        XCTAssertLessThan(player.currentPlaybackTime(), 0)
        try player.resume()
        player.stop()
        try player.play()
        XCTAssertEqual(player.currentPlaybackTime(at: before), 0)
        _ = try player.loadAndAnalyzeTrack(trackId: "demo-midnight-alley", instrument: .guitar, difficulty: .medium)
        try player.play(countIn: true)
        XCTAssertEqual(player.currentPlaybackTime(at: before), 0)
        player.stop()
    }
}
