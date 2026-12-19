import Foundation
import SQLite3

/// The old, non-sandboxed Mac build used WebKit's default per-bundle data store.
/// Read only Encore's own keys. Never copy a WebKit directory, write to the
/// source, or package user data. The native library already uses a stable path.
enum LegacySave {
    private static let keys: Set<String> = [
        "encore_campaign_v1", "encore_highscores_v1", "encore_highscores_v2",
        "encore_bindings_v1", "encore_ui_prefs_v1", "encore_soundcheck_v1", "encore_menu_sounds_v1",
    ]

    static func read(library: URL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library")) throws -> [String: String] {
        let store = library.appendingPathComponent("WebKit/com.personal.encore/WebsiteData/Default")
        let files = FileManager.default
        guard files.fileExists(atPath: store.path) else { return [:] }
        // A first-party local origin has identical top-level and client hashes.
        for origin in try files.contentsOfDirectory(at: store, includingPropertiesForKeys: nil,
                                                     options: .skipsHiddenFiles) {
            let db = origin.appendingPathComponent(origin.lastPathComponent)
                .appendingPathComponent("LocalStorage/localstorage.sqlite3")
            guard files.fileExists(atPath: db.path),
                  db.resolvingSymlinksInPath().path.hasPrefix(store.resolvingSymlinksInPath().path + "/") else { continue }
            let values = try readDatabase(db)
            if !values.isEmpty { return values }
        }
        return [:]
    }

    private static func readDatabase(_ url: URL) throws -> [String: String] {
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(url.path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else {
            throw CocoaError(.fileReadNoPermission)
        }
        sqlite3_busy_timeout(db, 750)
        var query: OpaquePointer?
        defer { sqlite3_finalize(query) }
        guard sqlite3_prepare_v2(db, "SELECT key, value FROM ItemTable", -1, &query, nil) == SQLITE_OK else {
            throw CocoaError(.fileReadCorruptFile)
        }
        var result: [String: String] = [:]
        while true {
            switch sqlite3_step(query) {
            case SQLITE_DONE: return result
            case SQLITE_ROW:
                guard let raw = sqlite3_column_text(query, 0) else { continue }
                let key = String(cString: raw)
                guard keys.contains(key) else { continue }
                let encoding: String.Encoding = sqlite3_column_type(query, 1) == SQLITE_TEXT ? .utf8 : .utf16LittleEndian
                guard let bytes = sqlite3_column_blob(query, 1) else { continue }
                let count = Int(sqlite3_column_bytes(query, 1))
                guard count <= 10 * 1024 * 1024,
                      let value = String(data: Data(bytes: bytes, count: count), encoding: encoding) else { continue }
                result[key] = value
            default: throw CocoaError(.fileReadUnknown)
            }
        }
    }
}
