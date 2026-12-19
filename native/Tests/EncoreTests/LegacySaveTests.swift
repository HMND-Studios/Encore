import XCTest
import SQLite3
@testable import Encore

final class LegacySaveTests: XCTestCase {
    func testOldWebKitStoreIsReadOnlyAndLimitedToGameData() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        XCTAssertTrue(try LegacySave.read(library: root).isEmpty)
        let folder = root.appendingPathComponent("WebKit/com.personal.encore/WebsiteData/Default/origin/origin/LocalStorage")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let file = folder.appendingPathComponent("localstorage.sqlite3")
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(file.path, &db), SQLITE_OK)
        defer { sqlite3_close(db) }
        let value = #"{"title":"Live 🎸","cash":350}"#
        let hex = value.utf16.map { String(format: "%02x%02x", $0 & 255, $0 >> 8) }.joined()
        XCTAssertEqual(sqlite3_exec(db, """
            CREATE TABLE ItemTable (key TEXT, value BLOB);
            INSERT INTO ItemTable VALUES ('encore_campaign_v1',x'\(hex)');
            INSERT INTO ItemTable VALUES ('encore_menu_sounds_v1','off');
            INSERT INTO ItemTable VALUES ('unrelated','hidden');
            """, nil, nil, nil), SQLITE_OK)
        let before = try Data(contentsOf: file)
        XCTAssertEqual(try LegacySave.read(library: root),
                       ["encore_campaign_v1": value, "encore_menu_sounds_v1": "off"])
        XCTAssertEqual(try Data(contentsOf: file), before)
    }
}
