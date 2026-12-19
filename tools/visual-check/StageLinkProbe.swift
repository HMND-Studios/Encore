import Foundation
import Network
import WebKit

/// A loopback-only phone. Time one real TCP edge through the Swift receiver,
/// WebKit, P1's rhythm queue and the applied echo, all on one monotonic clock.
@MainActor final class StageLinkProbe: NSObject, WKScriptMessageHandler {
    private let view: WKWebView
    private let lane: Int
    private var connection: NWConnection?
    private var parser = FrameParser()
    private var elapsed: Double?
    private var status: StageStatus?
    private lazy var server: StageLinkServer = StageLinkServer { [weak self] event in
        guard let self, let data = try? JSONEncoder().encode(event),
              let json = String(data: data, encoding: .utf8) else { return }
        view.evaluateJavaScript("window.__onNativeStageLink(\(json))", completionHandler: nil)
        if event.type == .invite { self.server.command(["command": "accept"]) }
        if let port = event.port, let code = event.code { connect(port, code) }
    }

    init(view: WKWebView, lane: Int) {
        self.view = view
        self.lane = lane
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if let payload = message.body as? [String: Any] { server.command(payload) }
    }

    private func connect(_ port: UInt16, _ code: String) {
        let options = NWProtocolTCP.Options()
        options.noDelay = true
        let client = NWConnection(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!,
                                  using: NWParameters(tls: nil, tcp: options))
        connection = client
        client.start(queue: .main)
        send(.hello(protocolVersion: 1))
        send(.joinRequest(roomCode: code, playerName: "Probe", requestedSlot: .playerOne))
        read()
    }

    private func send(_ message: StageMessage) {
        connection?.send(content: try? StageLinkProtocol.frame(message), completion: .idempotent)
    }

    private func read() {
        connection?.receive(minimumIncompleteLength: 1, maximumLength: Frame.maxBytes) { [weak self] data, _, done, error in
            // NWConnection was started on .main.
            MainActor.assumeIsolated {
                guard let self, let data, let bodies = try? self.parser.consume(data) else { return }
                for body in bodies {
                    switch try? StageLinkProtocol.decode(body) {
                    case .macStatus(let state): self.status = state
                    case .ping(let seq, let t): self.send(StageHeartbeat.reply(seq: seq, t1: t, at: AudioClock.now * 1000))
                    case .applied(let t): self.elapsed = AudioClock.now * 1000 - t
                    default: break
                    }
                }
                if !done && error == nil { self.read() }
            }
        }
    }

    func run() async throws {
        let controller = view.configuration.userContentController
        controller.add(self, name: "stageProbe")
        defer {
            controller.removeScriptMessageHandler(forName: "stageProbe")
            connection?.cancel()
            server.stop()
        }
        server.start(advertise: false)
        var sent = false
        for _ in 0..<250 {
            try await Task.sleep(for: .milliseconds(20))
            guard let status, status.slot == .playerOne, status.state == .playing else { continue }
            if !sent {
                send(.input(.init(seq: 1, slot: .playerOne, kind: .tapFret, lane: lane,
                                  pressed: true, timestampMs: AudioClock.now * 1000)))
                sent = true
            }
            if let elapsed, status.score > 0 {
                print(String(format: "Stage Link localhost input → P1 hit → echo %.2f ms, score %d", elapsed, status.score))
                return
            }
        }
        throw NSError(domain: "StageLinkProbe", code: 1, userInfo: [
            NSLocalizedDescriptionKey: "No scored echo. Status \(String(describing: status)), elapsed \(String(describing: elapsed))"
        ])
    }
}
