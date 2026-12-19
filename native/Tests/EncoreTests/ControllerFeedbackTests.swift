import XCTest
import GameController
@testable import Encore

final class ControllerFeedbackTests: XCTestCase {
    func testStagePaletteAndReset() throws {
        XCTAssertNil(ControllerFeedback.off.color)
        let garage = try XCTUnwrap(ControllerFeedback.garage.color)
        XCTAssertGreaterThan(garage.red, garage.green)
        XCTAssertGreaterThan(garage.green, garage.blue)
        let power = try XCTUnwrap(ControllerFeedback.overdrive.color)
        XCTAssertEqual(power.red, 0)
        XCTAssertGreaterThan(power.green, 0.8)
        XCTAssertEqual(power.blue, 1)
        let low = try XCTUnwrap(ControllerFeedback.danger.color)
        XCTAssertEqual(low.red, 1)
        XCTAssertLessThan(low.green, 0.1)
        XCTAssertLessThan(low.blue, 0.2)
    }

    func testTriggerClickIsLocalToFretPressAndDisabledInMenus() throws {
        XCTAssertNil(ControllerFeedback.off.resistance)
        for state in ControllerFeedback.allCases where state != .off {
            XCTAssertNotNil(state.color)
            let curve = try XCTUnwrap(state.resistance).values
            XCTAssertEqual(curve.0, 0)
            XCTAssertGreaterThan(curve.2, curve.1)
            XCTAssertLessThan(curve.2, 0.3)
            XCTAssertEqual([curve.3, curve.4, curve.5, curve.6, curve.7, curve.8, curve.9], Array(repeating: 0, count: 7))
        }
    }
}
