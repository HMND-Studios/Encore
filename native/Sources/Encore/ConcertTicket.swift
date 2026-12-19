import AppKit
import ImageIO
import UniformTypeIdentifiers

// Accept a rendered ticket only. Neither destinations nor URLs cross this bridge.
struct ConcertTicket {
    // Mirror the House-only grammar in ConcertTicket.js. Match the literal URL
    // so credentials, ports, query strings and encoded path separators fail.
    static func challengeCode(from url: URL) -> String? {
        let prefix = "encore://challenge/"
        let raw = url.absoluteString
        guard raw.utf8.count <= prefix.utf8.count + 160, raw.utf8.allSatisfy({ $0 < 128 }),
              raw.lowercased().hasPrefix(prefix) else { return nil }
        let code = String(raw.dropFirst(prefix.count)).uppercased()
        let fields = code.split(separator: "-", omittingEmptySubsequences: false)
        guard fields.count == 3 || fields.count == 4, fields[0] == "E1" || fields[0] == "E2",
              fields[1].wholeMatch(of: #/[1-5][0-3][0-3][01][0-4][01][01]/#) != nil,
              fields[2].wholeMatch(of: #/[1-9][0-9]{0,7}/#) != nil, let score = Int(fields[2]) else { return nil }
        let setup = Array(fields[1])
        guard (setup[1] == "1" && setup[2] == "3") == (fields[0] == "E2"),
              !(setup[4] == "4" && setup[5] == "1") else { return nil }
        if fields.count == 4 {
            let points = fields[3].dropFirst().split(separator: ".", omittingEmptySubsequences: false)
            guard fields[3].first == "P", points.count == 15 else { return nil }
            var previous = 0
            for point in points {
                guard point.wholeMatch(of: #/0|[1-9][0-9]{0,7}/#) != nil,
                      let value = Int(point), value >= previous, value <= score else { return nil }
                previous = value
            }
        }
        return code
    }

    enum Action: String { case copy, save, share, text }
    let action: Action
    let text: String
    let png: Data?

    init?(_ payload: [String: Any]) {
        guard let verb = payload["action"] as? String, let action = Action(rawValue: verb),
              let text = payload["text"] as? String, !text.isEmpty, text.utf16.count <= 512 else { return nil }
        self.action = action
        self.text = text
        if action == .text {
            png = nil
            return
        }
        guard let encoded = payload["png"] as? String, encoded.utf8.count <= 7_000_000,
              let bytes = Data(base64Encoded: encoded),
              let src = CGImageSourceCreateWithData(bytes as CFData, nil),
              CGImageSourceGetType(src) as String? == UTType.png.identifier,
              CGImageSourceGetCount(src) == 1,
              let info = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
              info[kCGImagePropertyPixelWidth] as? Int == 1440,
              info[kCGImagePropertyPixelHeight] as? Int == 800,
              CGImageSourceGetStatusAtIndex(src, 0) == .statusComplete,
              CGImageSourceCreateImageAtIndex(src, 0, nil) != nil else { return nil }
        png = bytes
    }

    func copy(to pasteboard: NSPasteboard) -> Bool {
        pasteboard.clearContents()
        if let png { return pasteboard.setData(png, forType: .png) }
        return pasteboard.setString(text, forType: .string)
    }
}

@MainActor
final class ConcertTicketPresenter: NSObject, @preconcurrency NSSharingServicePickerDelegate {
    struct Reply: Encodable {
        var ok = false
        var cancelled = false
        var error: String?
    }
    private var picker: NSSharingServicePicker?
    private var reply: ((Reply) -> Void)?

    func present(_ payload: [String: Any], in window: NSWindow, completion: @escaping (Reply) -> Void) {
        guard picker == nil, window.attachedSheet == nil, let view = window.contentView else {
            return completion(Reply(error: "Finish the open dialog first."))
        }
        guard let ticket = ConcertTicket(payload) else {
            return completion(Reply(error: "Could not read this ticket. Try opening it again."))
        }
        switch ticket.action {
        case .copy, .text:
            completion(ticket.copy(to: .general) ? Reply(ok: true) : Reply(error: "Could not copy the ticket."))
        case .save:
            let panel = NSSavePanel()
            panel.nameFieldStringValue = "Encore Ticket.png"
            panel.allowedContentTypes = [.png]
            panel.beginSheetModal(for: window) { result in
                guard result == .OK, let url = panel.url, let png = ticket.png else {
                    return completion(Reply(cancelled: true))
                }
                do {
                    try png.write(to: url, options: .atomic)
                    completion(Reply(ok: true))
                } catch {
                    completion(Reply(error: "Could not save the ticket. Try another folder."))
                }
            }
        case .share:
            // Passing NSImage allows AppKit to re-encode the pixels and
            // discard the challenge text chunk. Offer the original PNG.
            let image = NSPasteboardItem()
            guard let png = ticket.png, image.setData(png, forType: .png) else {
                return completion(Reply(error: "Could not open the ticket image."))
            }
            let menu = NSSharingServicePicker(items: [image, ticket.text])
            picker = menu
            reply = completion
            menu.delegate = self
            let anchor = NSRect(x: view.bounds.midX, y: view.bounds.height * 0.2, width: 1, height: 1)
            menu.show(relativeTo: anchor, of: view, preferredEdge: .maxY)
        }
    }

    func sharingServicePicker(_ sharingServicePicker: NSSharingServicePicker, didChoose service: NSSharingService?) {
        let callback = reply
        picker = nil
        reply = nil
        // The user still controls sending in the chosen service.
        callback?(Reply(ok: service != nil, cancelled: service == nil))
    }
}
