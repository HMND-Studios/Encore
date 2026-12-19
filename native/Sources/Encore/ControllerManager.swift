import Foundation
import GameController
import CoreHaptics

enum ControllerFeedback: String, CaseIterable {
    case off, garage, club, theater, arena, stadium, overdrive, danger

    var color: GCColor? {
        switch self {
        case .off: return nil
        case .garage: return GCColor(red: 1, green: 0.43, blue: 0.07)
        case .club: return GCColor(red: 0.95, green: 0.23, blue: 0.46)
        case .theater: return GCColor(red: 1, green: 0.62, blue: 0.15)
        case .arena: return GCColor(red: 1, green: 0.27, blue: 0.04)
        case .stadium: return GCColor(red: 0.58, green: 0.36, blue: 1)
        case .overdrive: return GCColor(red: 0, green: 0.9, blue: 1)
        case .danger: return GCColor(red: 1, green: 0.02, blue: 0.11)
        }
    }

    // A short detent around the 22% fret threshold, then free travel.
    var resistance: GCDualSenseAdaptiveTrigger.PositionalResistiveStrengths? {
        guard self != .off else { return nil }
        return .init(values: (0, 0.13, 0.24, 0, 0, 0, 0, 0, 0, 0))
    }
}

/// Native macOS GameController manager (PlayStation, Xbox, Switch Pro) with low-latency edge events & CoreHaptics
final class ControllerManager {
    var onEvent: ((ControllerEventPayload) -> Void)?

    private var hapticsEngines: [ObjectIdentifier: CHHapticEngine] = [:]
    private let inputQueue = DispatchQueue(label: "com.hmndstudios.encore.controllers", qos: .userInteractive)
    private var deviceIDs: [ObjectIdentifier: String] = [:]
    private var feedback: ControllerFeedback = .off
    private var originalColors: [ObjectIdentifier: GCColor] = [:]

    // Each connection owns its own hysteresis and axis values, confined to inputQueue.
    private final class PadState {
        var buttons: [String: Bool] = [:]
        var lastWhammy: Float = 0
    }
    private var observers: [NSObjectProtocol] = []

    init() {
        GCController.shouldMonitorBackgroundEvents = false

        let connectObs = NotificationCenter.default.addObserver(
            forName: .GCControllerDidConnect,
            object: nil,
            queue: .main
        ) { [weak self] notif in
            guard let self = self, let controller = notif.object as? GCController else { return }
            self.attach(controller)
            self.emitStatus(type: "connected", deviceId: self.deviceIDs[ObjectIdentifier(controller)])
        }

        let disconnectObs = NotificationCenter.default.addObserver(
            forName: .GCControllerDidDisconnect,
            object: nil,
            queue: .main
        ) { [weak self] notif in
            guard let self = self, let controller = notif.object as? GCController else { return }
            let key = ObjectIdentifier(controller)
            self.apply(.off, to: controller)
            self.hapticsEngines.removeValue(forKey: key)
            let id = self.deviceIDs.removeValue(forKey: key)
            self.emitStatus(type: "disconnected", deviceId: id)
        }

        observers = [connectObs, disconnectObs]

        for controller in GCController.controllers() {
            attach(controller)
        }
    }

    deinit {
        for obs in observers {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    func setFeedback(_ next: ControllerFeedback) {
        guard next != feedback else { return }
        feedback = next
        for controller in GCController.controllers() {
            apply(next, to: controller)
        }
    }

    private func apply(_ state: ControllerFeedback, to controller: GCController) {
        // Encore targets macOS 15+. Other extended pads have ordinary triggers.
        guard let pad = controller.extendedGamepad as? GCDualSenseGamepad else { return }
        let key = ObjectIdentifier(controller)
        if let color = state.color, let light = controller.light {
            if originalColors[key] == nil { originalColors[key] = light.color }
            light.color = color
        } else if let original = originalColors.removeValue(forKey: key) {
            controller.light?.color = original
        }
        for trigger in [pad.leftTrigger, pad.rightTrigger] {
            if let resistance = state.resistance {
                trigger.setModeFeedback(resistiveStrengths: resistance)
            } else {
                trigger.setModeOff()
            }
        }
    }

    func connectedControllersInfo() -> [ControllerInfo] {
        return GCController.controllers().compactMap { ctrl in
            guard let id = deviceIDs[ObjectIdentifier(ctrl)] else { return nil }
            return ControllerInfo(
                id: id,
                name: ctrl.vendorName ?? "Game Controller",
                category: ctrl.productCategory,
                hasHaptics: ctrl.haptics != nil
            )
        }
    }

    private func emitStatus(type: String, deviceId: String?) {
        onEvent?(ControllerEventPayload(
            type: type,
            controllers: connectedControllersInfo(),
            button: nil,
            pressed: nil,
            value: nil,
            whammy: nil,
            deviceId: deviceId
        ))
    }

    private func attach(_ controller: GCController) {
        let key = ObjectIdentifier(controller)
        guard deviceIDs[key] == nil else { return }
        let id = UUID().uuidString
        deviceIDs[key] = id
        let padState = PadState()
        controller.handlerQueue = inputQueue
        apply(feedback, to: controller)

        // Prepare CoreHaptics engine if controller supports rumble/haptics
        if let haptics = controller.haptics,
           let engine = haptics.createEngine(withLocality: .default) {
            engine.resetHandler = { [weak engine] in
                try? engine?.start()
            }
            try? engine.start()
            hapticsEngines[key] = engine
        }

        guard let pad = controller.extendedGamepad else { return }

        // Stamp the edge before the main run loop or WebKit can delay delivery.
        let emit: (String?, Bool?, Float?, Float?) -> Void = { [weak self, weak controller] button, pressed, value, whammy in
            let hostTime = AudioClock.now - max(0, controller?.input.lastEventLatency ?? 0)
            DispatchQueue.main.async { [weak self] in
                guard let self, self.deviceIDs[key] == id else { return }
                self.onEvent?(ControllerEventPayload(
                    type: button == nil ? "axis" : "button",
                    controllers: self.connectedControllersInfo(),
                    button: button, pressed: pressed, value: value, whammy: whammy,
                    deviceId: id, hostTime: hostTime
                ))
            }
        }
        let fireButton: (String, Bool, Float) -> Void = { name, isPressed, val in
            guard padState.buttons[name, default: false] != isPressed else { return }
            padState.buttons[name] = isPressed
            emit(name, isPressed, val, nil)
        }

        // Fast hysteresis threshold on analog triggers for crisp L2/R2 fret feel
        pad.leftTrigger.valueChangedHandler = { _, value, _ in
            let prev = padState.buttons["L2"] ?? false
            let pressed = prev ? (value > 0.14) : (value > 0.22)
            fireButton("L2", pressed, value)
        }
        pad.rightTrigger.valueChangedHandler = { _, value, _ in
            let prev = padState.buttons["R2"] ?? false
            let pressed = prev ? (value > 0.14) : (value > 0.22)
            fireButton("R2", pressed, value)
        }

        pad.leftShoulder.pressedChangedHandler = { _, val, pressed in fireButton("L1", pressed, val) }
        pad.rightShoulder.pressedChangedHandler = { _, val, pressed in fireButton("R1", pressed, val) }
        pad.buttonA.pressedChangedHandler = { _, val, pressed in fireButton("A", pressed, val) }
        pad.buttonB.pressedChangedHandler = { _, val, pressed in fireButton("B", pressed, val) }
        pad.buttonX.pressedChangedHandler = { _, val, pressed in fireButton("X", pressed, val) }
        pad.buttonY.pressedChangedHandler = { _, val, pressed in fireButton("Y", pressed, val) }

        pad.dpad.up.pressedChangedHandler = { _, val, pressed in fireButton("DPadUp", pressed, val) }
        pad.dpad.down.pressedChangedHandler = { _, val, pressed in fireButton("DPadDown", pressed, val) }
        pad.dpad.left.pressedChangedHandler = { _, val, pressed in fireButton("DPadLeft", pressed, val) }
        pad.dpad.right.pressedChangedHandler = { _, val, pressed in fireButton("DPadRight", pressed, val) }

        pad.leftThumbstickButton?.pressedChangedHandler = { _, val, pressed in fireButton("L3", pressed, val) }
        pad.rightThumbstickButton?.pressedChangedHandler = { _, val, pressed in fireButton("R3", pressed, val) }
        pad.buttonMenu.pressedChangedHandler = { _, val, pressed in fireButton("Menu", pressed, val) }
        pad.buttonOptions?.pressedChangedHandler = { _, val, pressed in fireButton("Options", pressed, val) }

        // Left stick vertical can also strum in Strum Mode
        pad.leftThumbstick.valueChangedHandler = { _, _, yVal in
            let prevUp = padState.buttons["LeftStickUp"] ?? false
            let upNow = prevUp ? (yVal > 0.45) : (yVal > 0.65)
            fireButton("LeftStickUp", upNow, yVal)

            let prevDown = padState.buttons["LeftStickDown"] ?? false
            let downNow = prevDown ? (yVal < -0.45) : (yVal < -0.65)
            fireButton("LeftStickDown", downNow, -yVal)
        }

        // Right stick -> smooth analog Whammy Bar
        pad.rightThumbstick.valueChangedHandler = { _, xVal, yVal in
            let mag = min(1.0, sqrt(xVal * xVal + yVal * yVal))
            let whammy = mag > 0.16 ? min(1.0, (mag - 0.16) / 0.84) : 0.0
            if abs(whammy - padState.lastWhammy) > 0.03 || (whammy == 0 && padState.lastWhammy > 0) {
                padState.lastWhammy = whammy
                emit(nil, nil, nil, whammy)
            }
        }
    }

    /// Plays subtle tactile rumble on DualSense / Xbox controllers
    func playHaptic(kind: String) {
        guard !hapticsEngines.isEmpty else { return }
        let intensity: Float
        let sharpness: Float
        let duration: TimeInterval

        switch kind {
        case "hit":
            intensity = 0.32; sharpness = 0.7; duration = 0.045
        case "chord":
            intensity = 0.55; sharpness = 0.65; duration = 0.075
        case "starPower":
            intensity = 0.92; sharpness = 0.85; duration = 0.32
        case "miss":
            intensity = 0.42; sharpness = 0.18; duration = 0.10
        default:
            return
        }

        for (_, engine) in hapticsEngines {
            let pInt = CHHapticEventParameter(parameterID: .hapticIntensity, value: intensity)
            let pSharp = CHHapticEventParameter(parameterID: .hapticSharpness, value: sharpness)
            let event = CHHapticEvent(
                eventType: duration > 0.08 ? .hapticContinuous : .hapticTransient,
                parameters: [pInt, pSharp],
                relativeTime: 0,
                duration: duration
            )
            if let pattern = try? CHHapticPattern(events: [event], parameters: []),
               let player = try? engine.makePlayer(with: pattern) {
                try? player.start(atTime: CHHapticTimeImmediate)
            }
        }
    }
}
