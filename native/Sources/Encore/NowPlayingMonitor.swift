import Foundation

/// Only these exact selections may read metadata or send transport commands.
enum ExternalPlayer: String {
    case music = "app:com.apple.Music"
    case spotify = "app:com.spotify.client"

    var name: String { self == .music ? "Apple Music" : "Spotify" }
    var bundleID: String { String(rawValue.dropFirst(4)) }
    var trackID: String { self == .music ? "persistent ID" : "id" }

    func accepts(app: String, action: String) -> Bool {
        app == name && ["pause", "play", "resume"].contains(action)
    }
}

final class NowPlayingMonitor {
    private let automation: PlayerAutomation

    init(automation: PlayerAutomation = AppleEventAutomation()) {
        self.automation = automation
    }

    private let scriptQueue = DispatchQueue(label: "com.hmndstudios.encore.applescript", qos: .userInitiated)
    private var timer: Timer?
    private struct Selection {
        let player: ExternalPlayer
        let ticket: PlaybackTicket
        var info: NowPlayingInfo?
    }
    private var selected: Selection?
    // A menu selection can own a cover, never a transport command or a playback timer.
    private var preview: Selection?
    private var polling = false
    // Access only on scriptQueue. A fresh session cannot inherit a prior pause.
    private var confirmedPause: (ticket: PlaybackTicket, track: String)?
    var onNowPlayingChanged: ((NowPlayingInfo?) -> Void)?

    private static let appleMusicBundleID = ExternalPlayer.music.bundleID
    private static let spotifyBundleID = ExternalPlayer.spotify.bundleID

    func select(sourceId: String, ticket: PlaybackTicket) {
        stop()
        guard let player = ExternalPlayer(rawValue: sourceId) else { return }
        selected = Selection(player: player, ticket: ticket)
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            self?.pollAsync()
        }
        RunLoop.main.add(timer!, forMode: .common)
        pollAsync()
    }

    func stop() {
        stopPreview()
        timer?.invalidate()
        timer = nil
        let wasPlaying = selected?.info != nil
        selected = nil
        polling = false
        if wasPlaying { onNowPlayingChanged?(nil) }
    }

    private func stopPreview() {
        preview?.ticket.cancel()
        preview = nil
    }

    /// One read per visible-menu request. Passing nil invalidates outstanding reads
    /// immediately, including a selection that is switched away and back again.
    func previewNowPlaying(sourceId: String?, completion: @escaping (NowPlayingInfo?) -> Void) {
        guard selected == nil, let sourceId, let player = ExternalPlayer(rawValue: sourceId) else {
            stopPreview()
            completion(nil)
            return
        }
        if preview?.player != player {
            stopPreview()
            preview = Selection(player: player, ticket: PlaybackTicket())
        }
        guard let ticket = preview?.ticket else { completion(nil); return }
        scriptQueue.async {
            let info = self.fetchNowPlayingIfAuthorized(player, ticket: ticket)
            DispatchQueue.main.async {
                guard self.preview?.ticket === ticket else { completion(nil); return }
                self.preview?.info = info
                completion(info)
            }
        }
    }

    func pollAsync() {
        guard let selected, !polling else { return }
        let ticket = selected.ticket
        polling = true
        scriptQueue.async { [weak self] in
            guard let self, !ticket.isCancelled else { return }
            let info = self.fetchNowPlayingIfAuthorized(selected.player, ticket: ticket)
            DispatchQueue.main.async {
                guard self.selected?.ticket === ticket, !ticket.isCancelled else { return }
                self.polling = false
                if info != self.selected?.info {
                    self.selected?.info = info
                    self.onNowPlayingChanged?(info)
                }
            }
        }
    }

    func getPermissionStatus(completion: @escaping (PermissionStatusPayload) -> Void) {
        scriptQueue.async { [weak self] in
            guard let self = self else { return }
            let musicRun = self.automation.isAppRunning(bundleID: Self.appleMusicBundleID)
            let spotRun = self.automation.isAppRunning(bundleID: Self.spotifyBundleID)
            let musicPerm = musicRun
                ? self.automation.determineAutomationPermission(bundleID: Self.appleMusicBundleID, askUserIfNeeded: false)
                : "appNotRunning"
            let spotPerm = spotRun
                ? self.automation.determineAutomationPermission(bundleID: Self.spotifyBundleID, askUserIfNeeded: false)
                : "appNotRunning"
            let payload = PermissionStatusPayload(
                appleMusicAutomation: musicPerm,
                spotifyAutomation: spotPerm,
                musicRunning: musicRun,
                spotifyRunning: spotRun
            )
            DispatchQueue.main.async {
                completion(payload)
            }
        }
    }

    /// Called only by an explicit Connect / Play action, never from a timer.
    func requestAutomation(sourceId: String, completion: @escaping (AppleMusicPlayResponse) -> Void) {
        guard let player = ExternalPlayer(rawValue: sourceId) else {
            completion(.init(ok: false, permissionStatus: "error", error: "Choose Apple Music or Spotify."))
            return
        }
        scriptQueue.async {
            let status = self.automation.determineAutomationPermission(bundleID: player.bundleID, askUserIfNeeded: true)
            let granted = status == "authorized"
            let message = status == "appNotRunning"
                ? "Open \(player.name) and try again."
                : "Allow Encore to control \(player.name) in System Settings → Privacy & Security → Automation."
            DispatchQueue.main.async {
                completion(.init(ok: granted, permissionStatus: status, error: granted ? nil : message))
            }
        }
    }

    private func isAuthorized(_ player: ExternalPlayer) -> Bool {
        automation.isAppRunning(bundleID: player.bundleID)
            && automation.determineAutomationPermission(bundleID: player.bundleID, askUserIfNeeded: false) == "authorized"
    }

    /// Only request a cover on selection. Keep image decoding and network I/O
    /// off both the player control queue and the main thread.
    @MainActor
    func artwork(trackId: String?, trackKey: String?, app: String?, album: String?) async -> String {
        let player: ExternalPlayer
        let query: String
        let live: NowPlayingInfo?
        let ticket: PlaybackTicket?
        if let trackId {
            let id = trackId.dropFirst(3)
            guard preview == nil, selected == nil || selected?.player == .music,
                  trackId.hasPrefix("am-"), (1...16).contains(id.count),
                  id.allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return "" }
            player = .music
            live = nil
            ticket = nil
            query = """
            set songRef to first track of library playlist 1 whose persistent ID is "\(id)"
            return raw data of artwork 1 of songRef
            """
        } else {
            guard let selection = selected ?? preview, !selection.ticket.isCancelled,
                  let info = selection.info, info.app == app, info.album == album,
                  info.trackKey == trackKey, info.sourceId == selection.player.rawValue else { return "" }
            player = selection.player
            live = info
            ticket = selection.ticket
            let cover = player == .music ? "raw data of artwork 1 of songRef" : "artwork url of songRef"
            query = """
            if player state is not playing then return missing value
            set songRef to current track
            return {name of songRef, artist of songRef, album of songRef, \(cover)}
            """
        }

        let pending = PlaybackTicket()
        let source: TrackArtwork? = await withTaskCancellationHandler {
            await withCheckedContinuation { reply in
                readArtwork(player, query: query, live: live, ticket: ticket, pending: pending) {
                    reply.resume(returning: $0)
                }
            }
        } onCancel: {
            pending.cancel()
        }

        func stillSelected() -> Bool {
            guard !Task.isCancelled else { return false }
            guard let ticket else { return true }
            let selection = selected ?? preview
            return !ticket.isCancelled && selection?.ticket === ticket
                && selection?.info?.trackKey == trackKey && selection?.info?.album == album
        }
        guard let source, stillSelected() else { return "" }
        let image = await source.thumbnail()
        return stillSelected() ? image : ""
    }

    private func readArtwork(_ player: ExternalPlayer, query: String, live: NowPlayingInfo?,
                             ticket: PlaybackTicket?, pending: PlaybackTicket,
                             completion: @escaping (TrackArtwork?) -> Void) {
        scriptQueue.async {
            var source: TrackArtwork?
            defer { completion(source) }
            guard !pending.isCancelled, ticket?.isCancelled != true, self.isAuthorized(player) else { return }
            let script = """
            with timeout of 1 second
                if application id "\(player.bundleID)" is not running then return missing value
                tell application id "\(player.bundleID)"
                    \(query)
                end tell
            end timeout
            """
            guard !pending.isCancelled, ticket?.isCancelled != true else { return }
            let (root, code, _) = self.automation.executeAppleScript(script)
            guard code == 0, let root else { return }
            guard let live else { source = .music(root.data); return }
            guard root.numberOfItems == 4, root.atIndex(1)?.stringValue == live.title,
                  root.atIndex(3)?.stringValue == live.album, let cover = root.atIndex(4) else { return }
            let artist = root.atIndex(2)?.stringValue ?? ""
            guard (artist.isEmpty && player == .music ? player.name : artist) == live.artist else { return }
            source = player == .music ? .music(cover.data) : .spotify(cover.stringValue ?? "")
        }
    }

    private func fetchNowPlayingIfAuthorized(_ player: ExternalPlayer, ticket: PlaybackTicket) -> NowPlayingInfo? {
        guard !ticket.isCancelled, isAuthorized(player) else { return nil }
        let duration = player == .spotify ? "(duration of current track) / 1000.0" : "duration of current track"
        let script = """
        with timeout of 2 seconds
            if application id "\(player.bundleID)" is not running then return {}
            tell application id "\(player.bundleID)"
                if player state is not playing then return {}
                return {name of current track, artist of current track, album of current track, \(duration), player position}
            end tell
        end timeout
        """
        guard !ticket.isCancelled else { return nil }
        let (desc, code, _) = automation.executeAppleScript(script)
        guard code == 0, let root = desc, root.numberOfItems >= 5,
              let title = root.atIndex(1)?.stringValue, !title.isEmpty else { return nil }
        let rawArtist = root.atIndex(2)?.stringValue ?? ""
        let artist = rawArtist.isEmpty && player == .music ? player.name : rawArtist
        return NowPlayingInfo(
            app: player.name, title: title, artist: artist,
            album: root.atIndex(3)?.stringValue ?? "",
            duration: root.atIndex(4)?.doubleValue ?? 0,
            position: root.atIndex(5)?.doubleValue ?? 0,
            isPlaying: true,
            trackKey: "live::\(artist.lowercased())::\(title.lowercased())",
            sourceId: player.rawValue
        )
    }

    // MARK: - Instant Two-Step Apple Music Playlist Connection

    func fetchAppleMusicPlaylists(completion: @escaping (AppleMusicPlaylistsResponse) -> Void) {
        scriptQueue.async { [weak self] in
            guard let self = self else { return }
            let resp = self.fetchAppleMusicPlaylistsSync()
            DispatchQueue.main.async {
                completion(resp)
            }
        }
    }

    private func fetchAppleMusicPlaylistsSync() -> AppleMusicPlaylistsResponse {
        let perm = automation.determineAutomationPermission(bundleID: Self.appleMusicBundleID, askUserIfNeeded: true)
        if perm == "denied" {
            return AppleMusicPlaylistsResponse(
                ok: false,
                permissionStatus: "denied",
                error: "macOS denied Automation access to Apple Music. Open System Settings → Privacy & Security → Automation → Encore, enable Music, then click Try Again.",
                playlists: []
            )
        }
        if perm == "appNotRunning" {
            return AppleMusicPlaylistsResponse(
                ok: false,
                permissionStatus: "appNotRunning",
                error: "Apple Music could not be launched automatically. Open the Music app on your Mac and click Try Again.",
                playlists: []
            )
        }
        if perm != "authorized" {
            return AppleMusicPlaylistsResponse(
                ok: false,
                permissionStatus: perm,
                error: "Apple Music Automation permission wasn't granted yet. Click Open Automation Settings or Try Again and press Allow.",
                playlists: []
            )
        }

        let headerScript = """
        tell application "Music"
            set pNames to {}
            set pPids to {}
            set pCounts to {}
            try
                set libCount to count of tracks of library playlist 1
                if libCount > 0 then
                    set end of pNames to "Apple Music Library (All Songs)"
                    set end of pPids to "__LIBRARY__"
                    set end of pCounts to libCount
                end if
            end try
            repeat with p in user playlists
                try
                    set c to count of tracks of p
                    if c > 0 then
                        set end of pNames to (name of p as text)
                        set end of pPids to (persistent ID of p as text)
                        set end of pCounts to c
                    end if
                end try
            end repeat
            return {pNames, pPids, pCounts}
        end tell
        """

        let (desc, code, errMsg) = automation.executeAppleScript(headerScript)
        if code == -1743 {
            return AppleMusicPlaylistsResponse(
                ok: false,
                permissionStatus: "denied",
                error: "macOS denied Automation access to Apple Music (-1743). Enable Music under System Settings → Privacy & Security → Automation → Encore.",
                playlists: []
            )
        }
        guard code == 0, let root = desc, root.numberOfItems == 3,
              let namesDesc = root.atIndex(1),
              let pidsDesc = root.atIndex(2),
              let countsDesc = root.atIndex(3) else {
            return AppleMusicPlaylistsResponse(
                ok: false,
                permissionStatus: "error",
                error: errMsg ?? "Could not read Apple Music playlists.",
                playlists: []
            )
        }

        let total = min(namesDesc.numberOfItems, min(pidsDesc.numberOfItems, countsDesc.numberOfItems))
        var headers: [AppleMusicPlaylistHeader] = []
        var seenPids = Set<String>()
        for i in 1...max(1, total) where i <= total {
            let name = namesDesc.atIndex(i)?.stringValue ?? "Playlist"
            let pid = pidsDesc.atIndex(i)?.stringValue ?? ""
            let count = Int(countsDesc.atIndex(i)?.int32Value ?? 0)
            guard !pid.isEmpty, count > 0, !seenPids.contains(pid) else { continue }
            seenPids.insert(pid)
            headers.append(AppleMusicPlaylistHeader(
                id: pid,
                name: name,
                trackCount: count,
                isLibrary: pid == "__LIBRARY__"
            ))
        }

        if headers.isEmpty {
            return AppleMusicPlaylistsResponse(
                ok: false,
                permissionStatus: "authorized",
                error: "Connected to Apple Music, but no tracks were found in your library or playlists yet.",
                playlists: []
            )
        }

        return AppleMusicPlaylistsResponse(
            ok: true,
            permissionStatus: "authorized",
            error: nil,
            playlists: headers
        )
    }

    func loadAppleMusicPlaylistTracks(playlistId: String, playlistName: String, completion: @escaping (AppleMusicTracksResponse) -> Void) {
        scriptQueue.async { [weak self] in
            guard let self = self else { return }
            let resp = self.loadAppleMusicPlaylistTracksSync(playlistId: playlistId, playlistName: playlistName)
            DispatchQueue.main.async {
                completion(resp)
            }
        }
    }

    private func loadAppleMusicPlaylistTracksSync(playlistId: String, playlistName: String) -> AppleMusicTracksResponse {
        let perm = automation.determineAutomationPermission(bundleID: Self.appleMusicBundleID, askUserIfNeeded: true)
        guard perm == "authorized" else {
            return AppleMusicTracksResponse(
                ok: false,
                permissionStatus: perm,
                error: perm == "denied"
                    ? "macOS denied Automation access to Apple Music. Enable Music under System Settings → Privacy & Security → Automation → Encore."
                    : "Apple Music permission is required to load playlist tracks.",
                playlistName: playlistName,
                tracks: []
            )
        }

        let targetLine: String
        if playlistId == "__LIBRARY__" {
            targetLine = "set p to library playlist 1"
        } else {
            let safePid = playlistId.filter { $0.isHexDigit }
            guard !safePid.isEmpty else {
                return AppleMusicTracksResponse(ok: false, permissionStatus: "authorized", error: "Invalid playlist ID.", playlistName: playlistName, tracks: [])
            }
            targetLine = "set p to first user playlist whose persistent ID is \"\(safePid)\""
        }

        // Fast batch AppleEvent fetch (~0.07s) — grabs up to 60 tracks without per-track IPC loops!
        let trackScript = """
        tell application "Music"
            \(targetLine)
            set c to count of tracks of p
            if c is 0 then return {{}, {}, {}, {}, {}, {}}
            if c is 1 then
                set tr to track 1 of p
                return {{name of tr as text}, {artist of tr as text}, {duration of tr}, {bpm of tr}, {genre of tr as text}, {persistent ID of tr as text}}
            end if
            set maxTake to 200
            if c < maxTake then set maxTake to c
            return {name of tracks 1 thru maxTake of p, artist of tracks 1 thru maxTake of p, duration of tracks 1 thru maxTake of p, bpm of tracks 1 thru maxTake of p, genre of tracks 1 thru maxTake of p, persistent ID of tracks 1 thru maxTake of p}
        end tell
        """

        let (desc, code, errMsg) = automation.executeAppleScript(trackScript)
        if code == -1743 {
            return AppleMusicTracksResponse(
                ok: false,
                permissionStatus: "denied",
                error: "macOS denied Automation access to Apple Music (-1743).",
                playlistName: playlistName,
                tracks: []
            )
        }
        guard code == 0, let root = desc, root.numberOfItems == 6,
              let namesDesc = root.atIndex(1),
              let artistsDesc = root.atIndex(2),
              let dursDesc = root.atIndex(3),
              let bpmsDesc = root.atIndex(4),
              let genresDesc = root.atIndex(5),
              let pidsDesc = root.atIndex(6) else {
            return AppleMusicTracksResponse(
                ok: false,
                permissionStatus: "error",
                error: errMsg ?? "Could not read tracks from Apple Music playlist.",
                playlistName: playlistName,
                tracks: []
            )
        }

        let count = namesDesc.numberOfItems
        var tracks: [TrackInfo] = []
        for i in 1...max(1, count) where i <= count {
            let title = namesDesc.atIndex(i)?.stringValue ?? ""
            let pid = pidsDesc.atIndex(i)?.stringValue ?? ""
            guard !title.isEmpty, !pid.isEmpty else { continue }
            let artist = artistsDesc.atIndex(i)?.stringValue ?? ""
            let dur = dursDesc.atIndex(i)?.doubleValue ?? 180.0
            let rawBpm = bpmsDesc.atIndex(i)?.doubleValue ?? 0.0
            let genre = genresDesc.atIndex(i)?.stringValue ?? ""

            let (rating, tier, estBpm) = Self.estimateStreamingShredRating(bpm: rawBpm, genre: genre, title: title, duration: dur)
            tracks.append(TrackInfo(
                id: "am-\(pid)",
                title: title,
                artist: artist.isEmpty ? "Apple Music" : artist,
                subtitle: "\(genre.isEmpty ? "Apple Music" : genre) • Shred \(String(format: "%.1f", rating))/10",
                duration: dur > 0 ? dur : 180.0,
                bpm: estBpm,
                sourceType: "apple_music",
                filePath: nil,
                shredRating: rating,
                recommendedTier: tier,
                persistentId: pid
            ))
        }

        return AppleMusicTracksResponse(
            ok: !tracks.isEmpty,
            permissionStatus: "authorized",
            error: tracks.isEmpty ? "Selected playlist had no playable tracks." : nil,
            playlistName: playlistName,
            tracks: tracks
        )
    }

    func playAppleMusicTrack(persistentId: String, completion: @escaping (AppleMusicPlayResponse) -> Void) {
        guard let selected, selected.player == .music else {
            completion(.init(ok: false, permissionStatus: "error", error: "Select Apple Music before starting playback."))
            return
        }
        let ticket = selected.ticket
        scriptQueue.async {
            let resp = self.playAppleMusicTrackSync(persistentId: persistentId, ticket: ticket)
            DispatchQueue.main.async {
                completion(resp)
                if resp.ok && !ticket.isCancelled { self.pollAsync() }
            }
        }
    }

    private func playAppleMusicTrackSync(persistentId: String, ticket: PlaybackTicket) -> AppleMusicPlayResponse {
        let safePid = persistentId.filter { $0.isHexDigit }
        guard !safePid.isEmpty, safePid == persistentId, !ticket.isCancelled else {
            return AppleMusicPlayResponse(ok: false, permissionStatus: "authorized", error: "Missing Apple Music track ID.")
        }

        let perm = automation.determineAutomationPermission(bundleID: Self.appleMusicBundleID, askUserIfNeeded: false)
        guard perm == "authorized", !ticket.isCancelled else {
            return AppleMusicPlayResponse(
                ok: false,
                permissionStatus: perm,
                error: perm == "denied"
                    ? "macOS denied Automation access to Apple Music. Enable Music under System Settings → Privacy & Security → Automation → Encore."
                    : "Allow Apple Music Automation permission to auto-play Tour songs."
            )
        }

        let script = """
        with timeout of 5 seconds
        tell application "Music"
            set matches to (every track of library playlist 1 whose persistent ID is "\(safePid)")
            if (count of matches) > 0 then
                play item 1 of matches
                return "OK"
            end if
            repeat with p in user playlists
                try
                    set pMatches to (every track of p whose persistent ID is "\(safePid)")
                    if (count of pMatches) > 0 then
                        play item 1 of pMatches
                        return "OK"
                    end if
                end try
            end repeat
            return "NOT_FOUND"
        end tell
        end timeout
        """
        let (desc, code, errMsg) = automation.executeAppleScript(script)
        if code == -1743 {
            return AppleMusicPlayResponse(
                ok: false,
                permissionStatus: "denied",
                error: "macOS denied Automation access to Apple Music (-1743). Enable Music in System Settings → Privacy & Security → Automation → Encore."
            )
        }
        guard code == 0 else {
            return AppleMusicPlayResponse(ok: false, permissionStatus: "error", error: errMsg ?? "Could not start playback in Apple Music.")
        }
        let val = desc?.stringValue ?? ""
        if val == "OK", !ticket.isCancelled {
            return AppleMusicPlayResponse(ok: true, permissionStatus: "authorized", error: nil)
        }
        return AppleMusicPlayResponse(
            ok: false,
            permissionStatus: "authorized",
            error: "Track wasn't found in your Apple Music library (it may have been removed or need iCloud sync)."
        )
    }

    func controlExternalPlayer(app: String, action: String, completion: @escaping (AppleMusicPlayResponse) -> Void) {
        guard let selected, selected.player.accepts(app: app, action: action) else {
            completion(.init(ok: false, permissionStatus: "error", error: "The selected source does not match the requested player."))
            return
        }
        scriptQueue.async {
            let result = self.control(selected.player, ticket: selected.ticket, pause: action == "pause")
            DispatchQueue.main.async { completion(result) }
        }
    }

    private func control(_ player: ExternalPlayer, ticket: PlaybackTicket, pause: Bool) -> AppleMusicPlayResponse {
        guard !ticket.isCancelled, isAuthorized(player) else {
            return .init(ok: false, permissionStatus: "denied", error: "Check \(player.name) and Automation access.")
        }
        // A paused player might belong to someone else. Only undo our own
        // confirmed transition, on the same track and in the same session.
        var match = ""
        if !pause {
            guard let previous = confirmedPause, previous.ticket === ticket else {
                return .init(ok: false, permissionStatus: "authorized", error: "Encore did not pause this track.")
            }
            let track = previous.track.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
            match = "if trackKey is not \"\(track)\" then return \"\""
        }
        let script = """
        with timeout of 2 seconds
            tell application id "\(player.bundleID)"
                if player state is not \(pause ? "playing" : "paused") then return ""
                set trackKey to (\(player.trackID) of current track as text)
                \(match)
                \(pause ? "pause" : "play")
                repeat 8 times
                    if player state is \(pause ? "paused" : "playing") then
                        if (\(player.trackID) of current track as text) is trackKey then return trackKey
                        return ""
                    end if
                    delay 0.04
                end repeat
                return ""
            end tell
        end timeout
        """
        guard !ticket.isCancelled else {
            return .init(ok: false, permissionStatus: "error", error: "Playback ended.")
        }
        let (desc, code, message) = automation.executeAppleScript(script)
        guard code == 0, let track = desc?.stringValue, !track.isEmpty, !ticket.isCancelled else {
            return .init(ok: false, permissionStatus: code == -1743 ? "denied" : "error",
                         error: message ?? "\(player.name) did not confirm \(pause ? "pause" : "play").")
        }
        confirmedPause = pause ? (ticket, track) : nil
        return .init(ok: true, permissionStatus: "authorized", error: nil)
    }

    /// Also allow searching/sampling evenly across huge Apple Music playlists (> 60 tracks)
    private static func estimateStreamingShredRating(bpm: Double, genre: String, title: String, duration: Double) -> (Double, Int, Double) {
        let g = genre.lowercased()
        var genreBonus = 0.0
        var fallbackBpm = 118.0
        if g.contains("metal") || g.contains("thrash") || g.contains("punk") || g.contains("hardcore") {
            genreBonus = 2.6; fallbackBpm = 156.0
        } else if g.contains("hard rock") || g.contains("grunge") || g.contains("alternative") || g.contains("rock") {
            genreBonus = 1.6; fallbackBpm = 132.0
        } else if g.contains("electronic") || g.contains("dance") || g.contains("hip") || g.contains("pop") {
            genreBonus = 0.9; fallbackBpm = 124.0
        } else if g.contains("acoustic") || g.contains("folk") || g.contains("ambient") || g.contains("jazz") || g.contains("soul") {
            genreBonus = -0.8; fallbackBpm = 96.0
        }

        let effectiveBpm = bpm >= 60 ? bpm : fallbackBpm
        let bpmScore = max(1.0, min(6.5, (effectiveBpm - 72.0) / 16.5))
        let durScore = duration > 260 ? 0.6 : 0.2
        let tie = Double(abs(title.hashValue % 15)) * 0.08
        let rating = max(1.2, min(9.9, 1.8 + bpmScore + genreBonus + durScore + tie))
        let tier = max(1, min(5, Int(ceil(rating / 2.0))))
        return (rating, tier, effectiveBpm)
    }
}
