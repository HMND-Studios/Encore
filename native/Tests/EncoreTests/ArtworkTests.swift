import XCTest
import ImageIO
import UniformTypeIdentifiers
@testable import Encore

final class ArtworkTests: XCTestCase {
    private func png() throws -> Data {
        let context = try XCTUnwrap(CGContext(data: nil, width: 1280, height: 960, bitsPerComponent: 8,
                                             bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                             bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        let data = NSMutableData()
        let writer = try XCTUnwrap(CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(writer, try XCTUnwrap(context.makeImage()), nil)
        XCTAssertTrue(CGImageDestinationFinalize(writer))
        return data as Data
    }

    func testEmbeddedPictureIsReadFromAudioAndResized() async throws {
        let audio = audioFixture(cover: try png(), mime: "image/png")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).mp3")
        try audio.write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let thumbnail = await TrackArtwork.embedded(url).thumbnail()
        let prefix = "data:image/jpeg;base64,"
        XCTAssertTrue(thumbnail.hasPrefix(prefix))
        let jpeg = try XCTUnwrap(Data(base64Encoded: String(thumbnail.dropFirst(prefix.count))))
        let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
        XCTAssertEqual(CGImageSourceGetType(source) as String?, UTType.jpeg.identifier)
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        XCTAssertEqual(image.width, 640)
        XCTAssertEqual(image.height, 480)
    }

    func testUnsupportedImagesAndSpotifyURLsFallBack() async {
        for data in [Data(), Data("not a cover".utf8), Data(count: 12 * 1024 * 1024 + 1)] {
            let image = await TrackArtwork.music(data).thumbnail()
            XCTAssertEqual(image, "")
        }
        let hash = String(repeating: "a1", count: 20)
        let valid = "https://i.scdn.co/image/" + hash
        XCTAssertEqual(TrackArtwork.spotifyURL(valid)?.absoluteString, valid)
        for invalid in ["http://i.scdn.co/image/" + hash, "https://i.scdn.co.example.com/image/" + hash,
                        "https://i.scdn.co@other.test/image/" + hash, valid + "?q=1", valid + "/other", "file:///"] {
            XCTAssertNil(TrackArtwork.spotifyURL(invalid))
        }
    }

    private final class CoverResponse: URLProtocol {
        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func startLoading() {
            let url = request.url!
            let oversized = url.lastPathComponent.hasPrefix("b")
            let headers = ["Content-Type": "image/jpeg", "Content-Length": oversized ? "3000000" : "3"]
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: headers)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data([1, 2, 3]))
            client?.urlProtocolDidFinishLoading(self)
        }
        override func stopLoading() {}
    }

    func testSpotifyDownloadUsesBoundedPrivateSession() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [CoverResponse.self]
        let prefix = "https://i.scdn.co/image/"
        let bytes = try await TrackArtwork.spotifyImage(prefix + String(repeating: "a", count: 40), configuration: config)
        XCTAssertEqual(bytes, Data([1, 2, 3]))
        XCTAssertFalse(config.httpShouldSetCookies)
        XCTAssertNil(config.httpCookieStorage)
        XCTAssertNil(config.urlCache)
        XCTAssertLessThanOrEqual(config.timeoutIntervalForResource, 5)
        let oversized = try await TrackArtwork.spotifyImage(prefix + String(repeating: "b", count: 40), configuration: config)
        XCTAssertNil(oversized)
    }

    private final class Player: PlayerAutomation {
        var authorized = false
        var scripts: [String] = []
        var cover: NSAppleEventDescriptor?
        func isAppRunning(bundleID: String) -> Bool { true }
        func determineAutomationPermission(bundleID: String, askUserIfNeeded: Bool) -> String {
            XCTAssertFalse(askUserIfNeeded)
            return authorized ? "authorized" : "denied"
        }
        func executeAppleScript(_ source: String) -> Reply {
            scripts.append(source)
            if source.contains("player position") {
                return (Self.list(["Song", "Band", "Album", "180", "10"]), 0, nil)
            }
            return (cover, 0, nil)
        }
        static func list(_ values: [String]) -> NSAppleEventDescriptor {
            let result = NSAppleEventDescriptor.list()
            for (index, value) in values.enumerated() {
                result.insert(NSAppleEventDescriptor(string: value), at: index + 1)
            }
            return result
        }
    }

    @MainActor
    func testMusicLibraryRequiresAuthorizationAndValidPersistentID() async throws {
        let player = Player()
        let monitor = NowPlayingMonitor(automation: player)
        func read(_ id: String) async -> String {
            await monitor.artwork(trackId: id, trackKey: nil, app: nil, album: nil)
        }
        let denied = await read("am-12AB")
        XCTAssertEqual(denied, "")
        player.authorized = true
        for id in ["am-", "am-1234\"", "am-12345678901234567", "demo-midnight-alley"] {
            let invalid = await read(id)
            XCTAssertEqual(invalid, "")
        }
        XCTAssertTrue(player.scripts.isEmpty)
        player.cover = NSAppleEventDescriptor(descriptorType: typeData, data: try png())
        let result = await read("am-12AB")
        XCTAssertTrue(result.hasPrefix("data:image/jpeg;base64,"))
        XCTAssertEqual(player.scripts.count, 1)
        XCTAssertTrue(player.scripts.first?.contains("persistent ID is \"12AB\"") == true)
    }

    @MainActor
    func testLiveArtworkRequiresMatchingSelectionAndCurrentPlayerMetadata() async throws {
        let player = Player()
        player.authorized = true
        let monitor = NowPlayingMonitor(automation: player)
        let ticket = PlaybackTicket()
        let polled = expectation(description: "Now Playing")
        monitor.onNowPlayingChanged = { info in if info != nil { polled.fulfill() } }
        monitor.select(sourceId: ExternalPlayer.music.rawValue, ticket: ticket)
        defer { monitor.stop() }
        await fulfillment(of: [polled], timeout: 2)
        func read(_ app: String = "Apple Music", _ album: String = "Album") async -> String {
            await monitor.artwork(trackId: nil, trackKey: "live::band::song", app: app, album: album)
        }
        let otherPlayer = await read("Spotify")
        let otherAlbum = await read("Apple Music", "Other")
        XCTAssertEqual(otherPlayer, "")
        XCTAssertEqual(otherAlbum, "")
        XCTAssertEqual(player.scripts.count, 1)
        let data = try XCTUnwrap(NSAppleEventDescriptor(descriptorType: typeData, data: try png()))
        for title in ["New song", "Song"] {
            let result = Player.list([title, "Band", "Album"])
            result.insert(data, at: 4)
            player.cover = result
            let image = await read()
            XCTAssertEqual(image.isEmpty, title != "Song")
        }
        ticket.cancel()
        let obsolete = await read()
        XCTAssertEqual(obsolete, "")
    }
}
