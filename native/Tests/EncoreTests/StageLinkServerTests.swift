import XCTest
import Network
@testable import Encore

final class StageLinkServerTests: XCTestCase {
    func testSharedSchemaMatchesEncoreCore() throws {
        // Standalone builds use the fixed v1 fixture. When both checkouts
        // exist, also catch drift in any case, associated value or frame.
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let core = root.deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("EncoreiOS/Packages/EncoreCore/Sources/EncoreCore")
        if FileManager.default.fileExists(atPath: core.path) {
            for file in ["Frame.swift", "StageLinkProtocol.swift"] {
                XCTAssertEqual(try Data(contentsOf: core.appendingPathComponent(file)),
                               try Data(contentsOf: root.appendingPathComponent("Sources/Encore/" + file)))
            }
        }
        let fixture = #"{"version":1,"message":{"input":{"_0":{"kind":"tapFret","slot":"playerTwo","seq":1,"lane":0,"pressed":true,"timestampMs":12}}}}"#
        let edge = StageMessage.input(.init(seq: 1, slot: .playerTwo, kind: .tapFret, lane: 0,
                                            pressed: true, timestampMs: 12))
        XCTAssertEqual(try StageLinkProtocol.decode(Data(fixture.utf8)), edge)
        let data = try StageLinkProtocol.frame(edge)
        var parser = FrameParser()
        XCTAssertTrue(try parser.consume(data.prefix(3)).isEmpty)
        XCTAssertEqual(try parser.consume(data.dropFirst(3) + data).map(StageLinkProtocol.decode), [edge, edge])
    }

    func testLimitsAndVersion() throws {
        for n in [0, 4097, -1] { XCTAssertThrowsError(try Frame.header(for: n)) }
        XCTAssertEqual(try Frame.length(Data([0, 0, 16, 0])), 4096)
        XCTAssertThrowsError(try StageLinkProtocol.decode(Data(#"{"version":8}"#.utf8)))
        XCTAssertFalse(StageInput(seq: 1, slot: .playerTwo, kind: .whammy, whammy: 4, timestampMs: 0).valid)
    }

    func testRateLimit() {
        var attempts = StageAttempts()
        for _ in 0..<5 {
            XCTAssertEqual(attempts.rejection(for: "123", code: "0123", address: "A", now: 0), StageLinkProtocol.wrong)
        }
        XCTAssertNotNil(attempts.rejection(for: "0123", code: "0123", address: "A", now: 29))
        XCTAssertNil(attempts.rejection(for: "0123", code: "0123", address: "B", now: 29))
        XCTAssertNil(attempts.rejection(for: "0123", code: "0123", address: "A", now: 30))
        attempts.decline("A", now: 30)
        XCTAssertNotNil(attempts.rejection(for: nil, code: "0123", address: "A", now: 31))
        XCTAssertNil(attempts.rejection(for: nil, code: "0123", address: "B", now: 31))
        XCTAssertNil(attempts.rejection(for: nil, code: "0123", address: "A", now: 40))
    }

    func testLocalhostRoundTripAndHeartbeatLoss() throws {
        let listening = expectation(description: "listening")
        let applied = expectation(description: "P2 input")
        let released = expectation(description: "releaseAll")
        let lost = expectation(description: "lost")
        var host = StageEvent(type: .waiting)
        let server = StageLinkServer { event in
            switch event.type {
            case .hosting: host = event; listening.fulfill()
            case .input:
                XCTAssertEqual(event.input?.slot, .playerTwo)
                XCTAssertEqual(event.input?.lane, 3)
                applied.fulfill()
            case .releaseAll: released.fulfill()
            case .lost: lost.fulfill()
            default: break
            }
        }
        server.start(advertise: false)
        defer { server.stop() }
        wait(for: [listening], timeout: 4)
        let port = try XCTUnwrap(host.port.flatMap(NWEndpoint.Port.init(rawValue:)))
        func join(_ code: String?, rejection: String?, version: Int = 1) throws -> NWConnection {
            let connection = NWConnection(host: "127.0.0.1", port: port, using: .tcp)
            let reply = expectation(description: "join response")
            connection.start(queue: DispatchQueue(label: "StageLinkTests"))
            let handshake = try StageLinkProtocol.frame(.hello(protocolVersion: version))
                + StageLinkProtocol.frame(.joinRequest(roomCode: code, playerName: "QA", requestedSlot: .playerTwo))
            connection.send(content: handshake, completion: .idempotent)
            connection.receive(minimumIncompleteLength: 4, maximumLength: 4) { header, _, _, _ in
                guard let header, let size = try? Frame.length(header) else { return XCTFail("Missing header") }
                connection.receive(minimumIncompleteLength: size, maximumLength: size) { body, _, _, _ in
                    guard let body, case .joinResponse(let accepted, let reason, _, let slot, _) =
                            try? StageLinkProtocol.decode(body) else { return XCTFail("Missing response") }
                    XCTAssertEqual(accepted, rejection == nil)
                    XCTAssertEqual(reason, rejection)
                    XCTAssertEqual(slot, .playerTwo)
                    reply.fulfill()
                }
            }
            wait(for: [reply], timeout: 2)
            return connection
        }
        try join(host.code, rejection: StageLinkProtocol.incompatible, version: 9).cancel()
        try join("bad", rejection: StageLinkProtocol.wrong).cancel()
        let phone = try join(host.code, rejection: nil)
        defer { phone.cancel() }
        try join(host.code, rejection: StageLinkProtocol.full).cancel()
        phone.send(content: try StageLinkProtocol.frame(.input(.init(seq: 1, slot: .playerTwo, kind: .fret,
                                                                       lane: 3, pressed: true, timestampMs: 1))),
                   completion: .idempotent)
        // Stay connected but never pong. The listener must release the hold.
        wait(for: [applied, released, lost], timeout: 5, enforceOrder: true)
    }

    func testInvitationRequiresApprovalAndOldSlotCannotCrossOver() throws {
        let listening = expectation(description: "listening")
        let invite = expectation(description: "pending invitation")
        let connected = expectation(description: "accepted as P2")
        let released = expectation(description: "released before switch and after close")
        let switched = expectation(description: "P1")
        let action = expectation(description: "only P1 edge")
        let lost = expectation(description: "TCP closed")
        var port: UInt16?
        var approved = false
        var releases = 0
        let server = StageLinkServer { event in
            switch event.type {
            case .hosting: port = event.port; listening.fulfill()
            case .invite: invite.fulfill()
            case .connected:
                XCTAssertTrue(approved)
                XCTAssertEqual(event.slot, .playerTwo)
                connected.fulfill()
            case .releaseAll:
                releases += 1
                if releases == 1 { released.fulfill() }
            case .slot:
                XCTAssertEqual(event.slot, .playerOne)
                switched.fulfill()
            case .input:
                XCTAssertEqual(event.input?.seq, 2)
                XCTAssertEqual(event.slot, .playerOne)
                action.fulfill()
            case .lost:
                XCTAssertEqual(releases, 2)
                lost.fulfill()
            default: break
            }
        }
        server.start(advertise: false)
        defer { server.stop() }
        wait(for: [listening], timeout: 4)
        let peer = NWConnection(host: "127.0.0.1", port: try XCTUnwrap(port.flatMap(NWEndpoint.Port.init(rawValue:))), using: .tcp)
        peer.start(queue: DispatchQueue(label: "StageInvitation"))
        let hello = try StageLinkProtocol.frame(.hello(protocolVersion: 1))
        let request = try StageLinkProtocol.frame(.joinRequest(roomCode: nil, playerName: "QA", requestedSlot: .playerTwo))
        peer.send(content: hello + request, completion: .idempotent)
        wait(for: [invite], timeout: 2)
        approved = true
        server.command(["command": "accept"])
        wait(for: [connected], timeout: 2)
        let change = try StageLinkProtocol.frame(.slotSwitch(slot: .playerOne))
        let stale = try StageLinkProtocol.frame(.input(.init(seq: 1, slot: .playerTwo, kind: .starPower, timestampMs: 10)))
        let valid = try StageLinkProtocol.frame(.input(.init(seq: 2, slot: .playerOne, kind: .starPower, timestampMs: 11)))
        peer.send(content: change + stale + valid + valid, completion: .idempotent)
        wait(for: [released, switched, action], timeout: 2, enforceOrder: true)
        peer.cancel()
        wait(for: [lost], timeout: 2)
    }
    func testMinimumRTTAndTimestampBounds() {
        var clock = StageHeartbeat(at: 1000)
        XCTAssertEqual(clock.localTime(for: 1, at: 1000), 1000)
        _ = clock.ping(at: 1000)
        clock.record(seq: 1, t1: 1000, peerMs: 2000, at: 1040)
        XCTAssertEqual(clock.localTime(for: 2000, at: 1050), 1020)
        _ = clock.ping(at: 1500)
        clock.record(seq: 2, t1: 1500, peerMs: 2502, at: 1504)
        _ = clock.ping(at: 2000)
        clock.record(seq: 3, t1: 2000, peerMs: 3010, at: 2100)
        XCTAssertEqual(clock.localTime(for: 3070, at: 2100), 2070)
        XCTAssertEqual(clock.localTime(for: 3500, at: 2100), 2100)
        XCTAssertEqual(clock.localTime(for: 2800, at: 2100), 2020)
        XCTAssertNil(clock.record(seq: 3, t1: 2000, peerMs: 3010, at: 3100))
        XCTAssertTrue(clock.expired(at: 4600))
    }

    private func listen(duration: Double = 30) throws -> (StageLinkServer, NWConnection, String) {
        let ready = expectation(description: "Loopback listener")
        var host: StageEvent?
        let server = StageLinkServer(invitationDuration: duration) { event in
            if event.type == .hosting { host = event; ready.fulfill() }
        }
        server.start(advertise: false)
        wait(for: [ready], timeout: 4)
        let port = try XCTUnwrap(host?.port.flatMap(NWEndpoint.Port.init(rawValue:)))
        let client = NWConnection(host: "127.0.0.1", port: port, using: .tcp)
        client.start(queue: .main)
        return (server, client, try XCTUnwrap(host?.code))
    }

    private func nextMessage(_ client: NWConnection) throws -> StageMessage {
        let reply = expectation(description: "Stage Link message")
        final class Reply: @unchecked Sendable { var message: StageMessage? }
        let result = Reply()
        client.receive(minimumIncompleteLength: 4, maximumLength: 4) { header, _, _, _ in
            guard let header, let size = try? Frame.length(header) else { reply.fulfill(); return }
            client.receive(minimumIncompleteLength: size, maximumLength: size) { body, _, _, _ in
                if let body { result.message = try? StageLinkProtocol.decode(body) }
                reply.fulfill()
            }
        }
        wait(for: [reply], timeout: 2)
        let message = try XCTUnwrap(result.message)
        if case .ping(let seq, let t) = message {
            client.send(content: try StageLinkProtocol.frame(StageHeartbeat.reply(seq: seq, t1: t, at: t)), completion: .idempotent)
            return try nextMessage(client)
        }
        return message
    }

    func testStatusCommandSurvivesFractionalAndMissingFieldsAndBlocksTakeover() throws {
        let (server, client, code) = try listen()
        defer { client.cancel(); server.stop(synchronously: true) }
        let future = Data(#"{"version":1,"message":{"future":{}}}"#.utf8)
        var bytes = try StageLinkProtocol.frame(.hello(protocolVersion: 1))
        bytes += try Frame.header(for: future.count) + future
        bytes += try StageLinkProtocol.frame(.joinRequest(roomCode: code, playerName: "QA", requestedSlot: .playerTwo))
        client.send(content: bytes, completion: .idempotent)
        guard case .joinResponse(true, _, _, .playerTwo, _) = try nextMessage(client) else { return XCTFail("Join failed") }
        for (state, playerPaused) in [("playing", false), ("paused", true), ("paused", false), ("future", false)] {
            server.command(["command": "status", "state": state, "playerPaused": playerPaused,
                            "score": 24.6, "lanes": 3.2,
                            "streak": 5.1, "multiplier": 1.9, "inputMode": "future", "new": "value"])
            guard case .macStatus(let status) = try nextMessage(client) else { return XCTFail("Status missing") }
            XCTAssertEqual(status.state, StageState(rawValue: state) ?? .unknown)
            XCTAssertEqual(status.playerPaused, playerPaused)
            XCTAssertEqual(status.inputMode, .unknown)
            XCTAssertEqual(status.songTitle, "")
            XCTAssertEqual(status.rock, 1)
            XCTAssertEqual([status.score, status.lanes, status.streak, status.multiplier], [25, 3, 5, 2])
            client.send(content: try StageLinkProtocol.frame(.slotSwitch(slot: .playerOne)), completion: .idempotent)
            XCTAssertEqual(try nextMessage(client), .slotSwitch(slot: .playerTwo))
        }
        server.command(["command": "slot", "slot": "playerOne"])
        XCTAssertEqual(try nextMessage(client), .slotSwitch(slot: .playerOne))
    }

    func testExpiredInvitationCarriesExplicitReason() throws {
        let (server, client, _) = try listen(duration: 0.05)
        defer { client.cancel(); server.stop(synchronously: true) }
        let bytes = try StageLinkProtocol.frame(.hello(protocolVersion: 1))
            + StageLinkProtocol.frame(.joinRequest(roomCode: nil, playerName: "QA", requestedSlot: .playerTwo))
        client.send(content: bytes, completion: .idempotent)
        XCTAssertEqual(try nextMessage(client), .invitationPending)
        guard case .joinResponse(false, let reason, _, _, _) = try nextMessage(client) else {
            return XCTFail("Needed a rejection before TCP close")
        }
        XCTAssertEqual(reason, "Invitation expired")
    }
}
