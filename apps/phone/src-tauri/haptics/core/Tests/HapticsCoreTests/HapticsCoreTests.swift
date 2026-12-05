import XCTest

@testable import HapticsCore

private struct Motion: MotionPreference {
  var reduceMotion: Bool
}

private final class Recorder: HapticEngine {
  var events: [String] = []
  func prepare(_ choice: HapticChoice) { events.append("prepare \(choice)") }
  func play(_ choice: HapticChoice) { events.append("play \(choice)") }
}

final class HapticsCoreTests: XCTestCase {
  func testNamesTheThreeImpactsAndTheThreeNotifications() {
    XCTAssertEqual(HapticChoice.impact(named: "light"), .impact(.light))
    XCTAssertEqual(HapticChoice.impact(named: "medium"), .impact(.medium))
    XCTAssertEqual(HapticChoice.impact(named: "heavy"), .impact(.heavy))
    XCTAssertEqual(HapticChoice.notification(named: "success"), .notification(.success))
    XCTAssertEqual(HapticChoice.notification(named: "warning"), .notification(.warning))
    XCTAssertEqual(HapticChoice.notification(named: "error"), .notification(.error))
  }

  func testAWordItDoesNotKnowIsNoHaptic() {
    for word in [nil, "", "Light", "rigid", "soft", "success "] {
      XCTAssertNil(HapticChoice.impact(named: word), "impact \(String(describing: word))")
    }
    for word in [nil, "", "Success", "info", "light"] {
      XCTAssertNil(HapticChoice.notification(named: word), "notification \(String(describing: word))")
    }
  }

  func testPreparesThenPlays() {
    let engine = Recorder()
    let haptics = Haptics(engine: engine, motion: Motion(reduceMotion: false))
    XCTAssertTrue(haptics.fire(.impact(.heavy)))
    XCTAssertTrue(haptics.fire(.selection))
    XCTAssertEqual(
      engine.events,
      ["prepare impact(HapticsCore.ImpactStyle.heavy)", "play impact(HapticsCore.ImpactStyle.heavy)", "prepare selection", "play selection"])
  }

  func testDoesNothingWhileReduceMotionIsOn() {
    let engine = Recorder()
    let haptics = Haptics(engine: engine, motion: Motion(reduceMotion: true))
    for choice in [HapticChoice.impact(.light), .notification(.error), .selection] {
      XCTAssertFalse(haptics.fire(choice))
    }
    XCTAssertEqual(engine.events, [])
  }

  func testReadsTheSettingAtEachCall() {
    final class Switch: MotionPreference { var reduceMotion = false }
    let motion = Switch()
    let engine = Recorder()
    let haptics = Haptics(engine: engine, motion: motion)
    XCTAssertTrue(haptics.fire(.selection))
    motion.reduceMotion = true
    XCTAssertFalse(haptics.fire(.selection))
    XCTAssertEqual(engine.events.count, 2)
  }

  func testNilIsNothing() {
    let engine = Recorder()
    XCTAssertFalse(Haptics(engine: engine, motion: Motion(reduceMotion: false)).fire(nil))
    XCTAssertEqual(engine.events, [])
  }
}
