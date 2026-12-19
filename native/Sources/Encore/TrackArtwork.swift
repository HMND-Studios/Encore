import AVFoundation
import ImageIO
import UniformTypeIdentifiers

/// Only resized, re-encoded artwork crosses the bridge. Keep source artwork
/// bytes and player-provided URLs out of the web view and saved library.
enum TrackArtwork {
    case embedded(URL)
    case music(Data)
    case spotify(String)

    func thumbnail() async -> String {
        guard !Task.isCancelled else { return "" }
        let data: Data?
        switch self {
        case .embedded(let file):
            guard file.isFileURL else { return "" }
            let asset = AVURLAsset(url: file)
            guard let metadata = try? await asset.load(.commonMetadata),
                  let item = metadata.first(where: { $0.commonKey == .commonKeyArtwork }),
                  !Task.isCancelled else { return "" }
            data = try? await item.load(.dataValue)
        case .music(let bytes):
            data = bytes
        case .spotify(let address):
            data = try? await Self.spotifyImage(address)
        }
        guard let data, !Task.isCancelled else { return "" }
        return Self.jpeg(data)
    }

    private static func jpeg(_ data: Data) -> String {
        guard !data.isEmpty, data.count <= 12 * 1024 * 1024,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = info[kCGImagePropertyPixelWidth] as? Int,
              let height = info[kCGImagePropertyPixelHeight] as? Int,
              (1...8192).contains(width), (1...8192).contains(height),
              width * height <= 36_000_000 else { return "" }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 640
        ]
        let output = NSMutableData()
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil)
        else { return "" }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.82] as CFDictionary)
        guard CGImageDestinationFinalize(destination), output.length <= 512 * 1024 else { return "" }
        return "data:image/jpeg;base64," + (output as Data).base64EncodedString()
    }

    static func spotifyURL(_ address: String) -> URL? {
        let prefix = "https://i.scdn.co/image/"
        let hash = address.dropFirst(prefix.count)
        guard address.hasPrefix(prefix), hash.count == 40, hash.allSatisfy({ $0.isASCII && $0.isHexDigit })
        else { return nil }
        return URL(string: address)
    }

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                        completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    static func spotifyImage(_ address: String, configuration config: URLSessionConfiguration = .ephemeral) async throws -> Data? {
        guard let url = spotifyURL(address) else { return nil }
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 3
        config.timeoutIntervalForResource = 5
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let limit = 2 * 1024 * 1024
        let (bytes, response) = try await session.bytes(from: url, delegate: NoRedirects())
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              response.mimeType?.hasPrefix("image/") == true,
              response.expectedContentLength <= limit else { return nil }
        var data = Data()
        for try await byte in bytes {
            guard data.count < limit, !Task.isCancelled else { return nil }
            data.append(byte)
        }
        return data
    }
}

extension LocalTrackEngine {
    // File scans can briefly hold the library lock while saving a batch.
    // Resolve the ID off the main thread, never accepting a path from JS.
    func artwork(for trackId: String) async -> String {
        guard !Task.isCancelled, let file = importedFileURL(for: trackId) else { return "" }
        return await TrackArtwork.embedded(file).thumbnail()
    }
}
