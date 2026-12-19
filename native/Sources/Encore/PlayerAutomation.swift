import Foundation
import AppKit
import Carbon

protocol PlayerAutomation {
    typealias Reply = (descriptor: NSAppleEventDescriptor?, errorNumber: Int, errorMessage: String?)
    func isAppRunning(bundleID: String) -> Bool
    func determineAutomationPermission(bundleID: String, askUserIfNeeded: Bool) -> String
    func executeAppleScript(_ source: String) -> Reply
}

struct AppleEventAutomation: PlayerAutomation {
    func isAppRunning(bundleID: String) -> Bool {
        return NSWorkspace.shared.runningApplications.contains { $0.bundleIdentifier == bundleID }
    }

    // MARK: - Native macOS Automation Permission Flow (TCC)

    /// Checks or explicitly prompts macOS TCC Automation permission for a target app bundle ID.
    /// Must NEVER be called with `askUserIfNeeded: true` on the main thread.
    func determineAutomationPermission(bundleID: String, askUserIfNeeded: Bool) -> String {
        if askUserIfNeeded && !isAppRunning(bundleID: bundleID) {
            launchAppInBackground(bundleID: bundleID)
            let deadline = AudioClock.now + 3.5
            while !isAppRunning(bundleID: bundleID) && AudioClock.now < deadline {
                Thread.sleep(forTimeInterval: 0.1)
            }
            // Brief settle for Apple Events port registration after fresh launch
            Thread.sleep(forTimeInterval: 0.35)
        }

        var targetDesc = AEAddressDesc()
        let createErr = bundleID.withCString { ptr in
            AECreateDesc(typeApplicationBundleID, ptr, strlen(ptr), &targetDesc)
        }
        guard createErr == noErr else { return "error" }
        defer { AEDisposeDesc(&targetDesc) }

        let status = AEDeterminePermissionToAutomateTarget(&targetDesc, typeWildCard, typeWildCard, askUserIfNeeded)
        switch status {
        case noErr:
            return "authorized"
        case OSStatus(errAEEventNotPermitted): // -1743
            return "denied"
        case OSStatus(errAEEventWouldRequireUserConsent): // -1744
            return "notDetermined"
        case OSStatus(procNotFound): // -600
            return "appNotRunning"
        default:
            return "error"
        }
    }

    private func launchAppInBackground(bundleID: String) {
        guard let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else { return }
        let sem = DispatchSemaphore(value: 0)
        let config = NSWorkspace.OpenConfiguration()
        config.activates = false
        config.hides = false
        NSWorkspace.shared.openApplication(at: appURL, configuration: config) { _, _ in
            sem.signal()
        }
        _ = sem.wait(timeout: .now() + 2.5)
    }

    /// Executes AppleScript in-process under Encore's own signed code identity (must run on `scriptQueue`)
    func executeAppleScript(_ source: String) -> Reply {
        guard let script = NSAppleScript(source: source) else {
            return (nil, -1, "Failed to initialize AppleScript.")
        }
        var errorDict: NSDictionary?
        let descriptor = script.executeAndReturnError(&errorDict)
        if let err = errorDict {
            let code = (err[NSAppleScript.errorNumber] as? Int) ?? -1
            let msg = (err[NSAppleScript.errorMessage] as? String) ?? "AppleScript execution failed (\(code))."
            return (nil, code, msg)
        }
        return (descriptor, 0, nil)
    }
}
