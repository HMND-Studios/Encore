import AppKit
import XCTest
@testable import Encore

final class ConcertTicketTests: XCTestCase {
    func testChallengeLinksValidateHouseRulesAndScoreCheckpoints() throws {
        let prefix = "encore://challenge/"
        let code = "E1-1000011-8000"
        let trace = "-P0.10.20.30.40.50.60.70.80.90.100.110.120.130.140"
        for valid in [code, "E2-1130011-25", code + trace] {
            let url = try XCTUnwrap(URL(string: prefix + valid.lowercased()))
            XCTAssertEqual(ConcertTicket.challengeCode(from: url), valid)
        }
        for invalid in ["https://challenge/" + code, "encore://app/" + code, "encore://x@challenge/" + code,
                        prefix + code + "?a", prefix + code + "#b", prefix + code + "/", prefix + "%45" + code.dropFirst(),
                        prefix + "E1-1130011-100", prefix + "E2-1000011-100", prefix + "E1-1000411-100",
                        prefix + "E1-1000011-0", prefix + "E1-1000011-100000000", prefix + code + "-P1.2",
                        prefix + code + trace + "00", prefix + code + trace.replacingOccurrences(of: ".10.", with: ".99.")] {
            XCTAssertNil(ConcertTicket.challengeCode(from: try XCTUnwrap(URL(string: String(invalid)))), String(invalid))
        }
    }

    func testTicketTextChunkSurvivesValidationWithoutRelaxingImageLimits() throws {
        // tEXt, EncoreChallenge\0E1-1000011-8000, CRC32 32dc313c.
        let chunk = try XCTUnwrap(Data(base64Encoded: "AAAAH3RFWHRFbmNvcmVDaGFsbGVuZ2UARTEtMTAwMDAxMS04MDAwMtwxPA=="))
        for width in [1440, 1439] {
            var png = try XCTUnwrap(Data(base64Encoded: picture(width: width)))
            png.insert(contentsOf: chunk, at: png.count - 12)
            let ticket = ConcertTicket(["action": "save", "text": "Encore", "png": png.base64EncodedString()])
            if width == 1440 { XCTAssertEqual(ticket?.png, png) }
            else { XCTAssertNil(ticket) }
        }
        XCTAssertNil(ConcertTicket(["action": "copy", "text": "Encore", "png": String(repeating: "A", count: 7_000_004)]))
    }

    func testRejectsUnknownOrOversizedMessagesAndInvalidImages() throws {
        XCTAssertNil(ConcertTicket(["action": "writeFile", "text": "Encore"]))
        XCTAssertNil(ConcertTicket(["action": "text", "text": String(repeating: "a", count: 513)]))
        XCTAssertNil(ConcertTicket(["action": "copy", "text": "Encore", "png": "Y292ZXI="]))
        XCTAssertNil(ConcertTicket(["action": "share", "text": "Encore", "png": try picture(width: 32)]))
    }

    func testTicketExportUsesOnlyProvidedPasteboard() throws {
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let text = "Encore · Midnight Alley · 10,000"
        let caption = try XCTUnwrap(ConcertTicket(["action": "text", "text": text]))
        XCTAssertTrue(caption.copy(to: board))
        XCTAssertEqual(board.string(forType: .string), text)
        let image = try picture(width: 1440)
        for verb in ["save", "share", "copy"] {
            let ticket = try XCTUnwrap(ConcertTicket(["action": verb, "text": text, "png": image]))
            XCTAssertEqual(ticket.png?.base64EncodedString(), image)
            if verb == "copy" {
                XCTAssertTrue(ticket.copy(to: board))
                XCTAssertEqual(board.data(forType: .png), ticket.png)
            }
        }
    }

    private func picture(width: Int) throws -> String {
        let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: 800,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        return try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).base64EncodedString()
    }
}
