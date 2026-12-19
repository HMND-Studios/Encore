import Foundation
import Network

struct StageEvent: Encodable {
    enum Kind: String, Encodable {
        case hosting, waiting, stopped, invite, cancelInvite, connected, slot, input, releaseAll, lost, rtt
    }
    let type: Kind
    var hostApproved: Bool?
    var code: String?
    var name: String?
    var slot: StageSlot?
    var input: StageInput?
    var hostTime: Double?
    var receivedAt: Double?
    var rtt: Double?
    var reason: String?
    var port: UInt16?
}

struct StageAttempts {
    private var failures = [String: [Double]]()
    private var declined = [String: Double]()

    mutating func rejection(for candidate: String?, code: String, address: String, now: Double) -> String? {
        declined = declined.filter { now - $0.value < 10 }
        guard let candidate else {
            return declined[address] == nil ? nil : "Invitation declined. Wait 10 seconds."
        }
        failures = failures.filter { now - ($0.value.last ?? 0) < 30 }
        failures[address]?.removeAll { now - $0 >= 30 }
        guard (failures[address]?.count ?? 0) < 5 else { return "Too many attempts. Wait 30 seconds." }
        guard candidate == code else {
            failures[address, default: []].append(now)
            return StageLinkProtocol.wrong
        }
        failures[address] = nil
        return nil
    }

    mutating func decline(_ address: String, now: Double) { declined[address] = now }
}

/// Listener, peers, heartbeat and parser state are exclusively owned by queue.
/// The bridge receives ordered events on main, including release before loss.
final class StageLinkServer: @unchecked Sendable {
    private final class Peer {
        let link: NWConnection
        var parser = FrameParser()
        var hello = false
        var name = ""
        var slot = StageSlot.playerTwo
        var lastSeq = 0
        var heartbeat = StageHeartbeat(at: AudioClock.now * 1000)
        var invitationDeadline: Double?
        let address: String

        init(_ link: NWConnection) {
            self.link = link
            if case .hostPort(let host, _) = link.endpoint { address = String(describing: host) }
            else { address = String(describing: link.endpoint) }
        }

        func send(_ message: StageMessage, final: Bool = false) {
            guard let data = try? StageLinkProtocol.frame(message) else { return link.cancel() }
            link.send(content: data, completion: .contentProcessed { [link] error in
                if final || error != nil { link.cancel() }
            })
        }
    }

    private let queue = DispatchQueue(label: "Encore.StageLink", qos: .userInteractive)
    private let callback: (StageEvent) -> Void
    private let name: String
    private let invitationDuration: Double
    private var listener: NWListener?
    private var timer: DispatchSourceTimer?
    private var peers = [ObjectIdentifier: Peer]()
    private var active: Peer?
    private var invitation: Peer?
    private var code = ""
    private var status = StageStatus()
    private var attempts = StageAttempts()

    init(name: String = "Encore Mac", invitationDuration: Double = 30, callback: @escaping (StageEvent) -> Void) {
        self.name = (1...63).contains(name.utf8.count) ? name : "Encore Mac"
        self.invitationDuration = invitationDuration
        self.callback = callback
    }

    private func emit(_ event: StageEvent) {
        DispatchQueue.main.async { [callback] in callback(event) }
    }

    func start(advertise: Bool = true) {
        queue.async { [self] in
            guard listener == nil else { return }
            let options = NWProtocolTCP.Options()
            options.noDelay = true
            let params = NWParameters(tls: nil, tcp: options)
            params.includePeerToPeer = true
            if !advertise { params.requiredInterfaceType = .loopback }
            do {
                let host = try NWListener(using: params)
                listener = host
                code = String(format: "%04d", Int.random(in: 0...9999))
                attempts = StageAttempts()
                if advertise { host.service = .init(name: name, type: StageLinkProtocol.service) }
                host.newConnectionHandler = { [weak self, weak host] connection in
                    guard let self, let host, listener === host else { return connection.cancel() }
                    attach(connection)
                }
                host.stateUpdateHandler = { [weak self, weak host] state in
                    guard let self, let host, listener === host else { return }
                    switch state {
                    case .ready: emit(.init(type: .hosting, code: code, name: name, port: host.port?.rawValue))
                    case .failed: shutdown("Check Local Network access and try again.")
                    case .waiting: emit(.init(type: .waiting, reason: "Waiting for Local Network access…"))
                    default: break
                    }
                }
                host.start(queue: queue)
                let clock = DispatchSource.makeTimerSource(queue: queue)
                clock.schedule(deadline: .now(), repeating: .milliseconds(250))
                clock.setEventHandler { [weak self] in self?.heartbeat() }
                timer = clock
                clock.resume()
            } catch { shutdown(error.localizedDescription) }
        }
    }

    func stop(synchronously: Bool = false) {
        if synchronously { queue.sync { self.shutdown(nil) } }
        else { queue.async { self.shutdown(nil) } }
    }

    private func shutdown(_ reason: String?) {
        timer?.cancel()
        timer = nil
        listener?.cancel()
        listener = nil
        for peer in peers.values { remove(peer) }
        emit(.init(type: .stopped, reason: reason))
    }

    private func attach(_ link: NWConnection) {
        guard peers.count < 8 else { return link.cancel() }
        let peer = Peer(link)
        peers[ObjectIdentifier(peer)] = peer
        link.stateUpdateHandler = { [weak self, weak peer] state in
            guard let self, let peer, peers[ObjectIdentifier(peer)] != nil else { return }
            switch state {
            case .ready: read(peer)
            case .failed, .cancelled: remove(peer)
            default: break
            }
        }
        link.start(queue: queue)
    }

    private func read(_ peer: Peer) {
        peer.link.receive(minimumIncompleteLength: 1, maximumLength: Frame.maxBytes) { [weak self, weak peer] data, _, done, error in
            guard let self, let peer, peers[ObjectIdentifier(peer)] != nil else { return }
            do {
                for body in try peer.parser.consume(data ?? Data()) {
                    guard let message = try StageLinkProtocol.knownMessage(body) else { continue }
                    handle(message, peer)
                    guard peers[ObjectIdentifier(peer)] != nil else { return }
                }
            } catch Frame.Failure.incompatibleVersion { return remove(peer, reject: StageLinkProtocol.incompatible) }
            catch { return remove(peer) }
            if done || error != nil { remove(peer) } else { read(peer) }
        }
    }

    private func remove(_ peer: Peer, reject: String? = nil) {
        guard peers.removeValue(forKey: ObjectIdentifier(peer)) != nil else { return }
        if active === peer {
            emit(.init(type: .releaseAll))
            active = nil
            emit(.init(type: .lost))
        }
        if invitation === peer {
            invitation = nil
            emit(.init(type: .cancelInvite))
        }
        if let reject {
            peer.send(.joinResponse(accepted: false, reason: reject, macName: name,
                                    assignedSlot: peer.slot, macSessionInfo: nil), final: true)
            queue.asyncAfter(deadline: .now() + 1) { peer.link.cancel() }
        } else { peer.link.cancel() }
    }

    private func handle(_ message: StageMessage, _ peer: Peer) {
        let now = AudioClock.now
        guard peer === active else {
            switch message {
            case .hello(let version) where !peer.hello:
                guard version == StageLinkProtocol.version else { return remove(peer, reject: StageLinkProtocol.incompatible) }
                peer.hello = true
            case .joinRequest(let candidate, let player, let slot) where peer.hello && peer !== invitation:
                guard active == nil else { return remove(peer, reject: StageLinkProtocol.full) }
                peer.name = String(player.prefix(36))
                peer.slot = slot
                if let reason = attempts.rejection(for: candidate, code: code, address: peer.address, now: now) {
                    return remove(peer, reject: reason)
                }
                // A reconnect with a code cannot bypass the mid-show switch guard.
                if candidate != nil && !(slot == .playerOne && status.state.requiresHostApproval) {
                    accept(peer)
                } else if invitation == nil {
                    invitation = peer
                    peer.invitationDeadline = now + invitationDuration
                    peer.send(.invitationPending)
                    emit(.init(type: .invite, name: peer.name, slot: slot))
                } else { remove(peer, reject: StageLinkProtocol.full) }
            default: remove(peer)
            }
            return
        }
        switch message {
        case .input(let input) where input.seq > peer.lastSeq && input.valid && input.slot == peer.slot:
            peer.lastSeq = input.seq
            let time = peer.heartbeat.localTime(for: input.timestampMs, at: now * 1000)
            emit(.init(type: .input, slot: peer.slot, input: input, hostTime: time / 1000, receivedAt: now))
        case .releaseAll(let seq) where seq > peer.lastSeq:
            peer.lastSeq = seq
            emit(.init(type: .releaseAll))
        case .slotSwitch(let slot):
            if slot == .playerOne && peer.slot == .playerTwo && status.state.requiresHostApproval {
                peer.send(.slotSwitch(slot: peer.slot))
            } else { assign(slot, hostApproved: false) }
        case .ping(let seq, let t):
            peer.send(StageHeartbeat.reply(seq: seq, t1: t, at: now * 1000))
        case .pong(let seq, let t, let peerMs):
            if let rtt = peer.heartbeat.record(seq: seq, t1: t, peerMs: peerMs, at: now * 1000) {
                emit(.init(type: .rtt, rtt: rtt))
            }
        default: break
        }
    }

    private func accept(_ peer: Peer) {
        if let pending = invitation, pending !== peer { remove(pending, reject: StageLinkProtocol.full) }
        invitation = nil
        active = peer
        peer.heartbeat = StageHeartbeat(at: AudioClock.now * 1000)
        status.slot = peer.slot
        peer.send(.joinResponse(accepted: true, reason: nil, macName: name,
                                assignedSlot: peer.slot, macSessionInfo: status))
        emit(.init(type: .connected, name: peer.name, slot: peer.slot))
    }

    private func assign(_ slot: StageSlot, hostApproved: Bool = true) {
        guard let peer = active else { return }
        emit(.init(type: .releaseAll))
        peer.slot = slot
        status.slot = slot
        peer.send(.slotSwitch(slot: slot))
        emit(.init(type: .slot, hostApproved: hostApproved, slot: slot))
    }

    private func heartbeat() {
        let now = AudioClock.now
        for peer in peers.values {
            if peer === invitation {
                // Give the host a full response window after pausing or finishing.
                if status.state == .playing { peer.invitationDeadline = now + invitationDuration }
                else if let deadline = peer.invitationDeadline, now >= deadline {
                    remove(peer, reject: "Invitation expired")
                }
            } else if peer.heartbeat.expired(at: now * 1000) { remove(peer) }
            else if peer === active, let ping = peer.heartbeat.ping(at: now * 1000) { peer.send(ping) }
        }
    }

    func command(_ payload: [String: Any]) {
        queue.async { [self] in
            switch payload["command"] as? String {
            case "accept": if let peer = invitation { accept(peer) }
            case "decline":
                if let peer = invitation {
                    attempts.decline(peer.address, now: AudioClock.now)
                    remove(peer, reject: "Mac declined the invitation")
                }
            case "disconnect": if let peer = active { remove(peer) }
            case "slot": if let slot = StageSlot(rawValue: payload["slot"] as? String ?? "") { assign(slot) }
            case "status":
                guard let json = try? JSONSerialization.data(withJSONObject: payload),
                      var next = try? JSONDecoder().decode(StageStatus.self, from: json) else { return }
                next.slot = active?.slot ?? next.slot
                next.songTitle = String(next.songTitle.prefix(160))
                status = next
                active?.send(.macStatus(next))
            case "applied":
                if let ms = payload["timestampMs"] as? Double {
                    active?.send(.applied(timestampMs: ms))
                }
            default: break
            }
        }
    }
}
