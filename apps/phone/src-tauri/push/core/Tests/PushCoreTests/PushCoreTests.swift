import XCTest

@testable import PushCore

/// The content the relay pushes and the widget draws (item 242): read as iOS reads it, with a plain `JSONDecoder`.
final class LiveStateTests: XCTestCase {
  private func decode(_ json: String) throws -> LiveState {
    try JSONDecoder().decode(LiveState.self, from: Data(json.utf8))
  }

  func testReadsTheRelaysContentState() throws {
    // The body apps/api/src/apns.ts `liveActivityRequest` sends as `content-state`.
    XCTAssertEqual(try decode(#"{"status":"needs_you","needsYou":2,"working":1}"#), LiveState(needsYou: 2, working: 1))
    XCTAssertEqual(try decode(#"{"status":"working","needsYou":0,"working":3}"#).status, .working)
    XCTAssertEqual(try decode(#"{"status":"done","needsYou":0,"working":0}"#), .done)
  }

  func testCarriesTheStatusAndTwoCountsOnly() throws {
    // A field added here would ride to the Lock Screen and to every screen iOS mirrors it to; it fails this test until
    // docs/remote-access.md, "The Live Activity", says what it carries.
    let encoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(LiveState(needsYou: 2, working: 1))) as? [String: Any]
    XCTAssertEqual(Set(encoded?.keys ?? [:].keys), ["status", "needsYou", "working"])
    XCTAssertEqual(encoded?["status"] as? String, "needs_you")
    XCTAssertEqual(Set(Mirror(reflecting: LiveState.done).children.compactMap(\.label)), ["status", "needsYou", "working"])
  }

  func testWorksTheStatusOutFromTheCounts() throws {
    // As the relay does, so a push whose status and counts disagree still says what its counts say.
    XCTAssertEqual(try decode(#"{"status":"done","needsYou":1,"working":0}"#).status, .needsYou)
    XCTAssertEqual(try decode(#"{"status":"needs_you","needsYou":0,"working":2}"#).status, .working)
    XCTAssertEqual(try decode(#"{"status":"working","needsYou":0,"working":0}"#).status, .done)
    XCTAssertEqual(try decode(#"{"status":"something new","needsYou":0,"working":1}"#).status, .working)
  }

  func testReadsWhatItCannotUseAsNothing() throws {
    // A count that is missing, not whole, negative or past the cap; keys it does not know; a status it cannot read.
    XCTAssertEqual(try decode("{}"), .done)
    XCTAssertEqual(try decode(#"{"needsYou":"2","working":1.5}"#), .done)
    XCTAssertEqual(try decode(#"{"needsYou":-4,"working":5000}"#), LiveState(needsYou: 0, working: 999))
    XCTAssertEqual(try decode(#"{"needsYou":1,"working":0,"title":"Shop launch plan"}"#), LiveState(needsYou: 1, working: 0))
    XCTAssertEqual(try decode(#"{"status":7,"needsYou":0,"working":0}"#), .done)
  }

  func testRoundTrips() throws {
    let state = LiveState(needsYou: 3, working: 7)
    XCTAssertEqual(try JSONDecoder().decode(LiveState.self, from: JSONEncoder().encode(state)), state)
  }
}

/// What the widget lays out for each state (gen/apple/ManutActivity).
final class LivePresentationTests: XCTestCase {
  func testNeedsYouLeadsWithItsCountAndShowsBoth() {
    let p = LivePresentation(state: LiveState(needsYou: 2, working: 1), isStale: false)
    XCTAssertEqual(p.title, .needsYou)
    XCTAssertEqual(p.counts, [.init(word: .needsYou, value: 2), .init(word: .workingShort, value: 1)])
    XCTAssertEqual(p.count, 2)
    XCTAssertNil(p.note)
    XCTAssertEqual(p.tone, .attention)
    XCTAssertEqual(p.symbol, "hand.raised.fill")
  }

  func testWorkingCountsWhatWorks() {
    let p = LivePresentation(state: LiveState(needsYou: 0, working: 3), isStale: false)
    XCTAssertEqual(p.title, .working)
    XCTAssertEqual(p.counts, [.init(word: .workingShort, value: 3)])
    XCTAssertEqual(p.count, 3)
    XCTAssertEqual(p.tone, .working)
  }

  func testDoneCountsNothing() {
    let p = LivePresentation(state: .done, isStale: false)
    XCTAssertEqual(p.title, .done)
    XCTAssertEqual(p.counts, [])
    XCTAssertNil(p.count)
    XCTAssertEqual(p.tone, .quiet)
    XCTAssertEqual(p.symbol, "checkmark.circle.fill")
  }

  func testOutOfDateKeepsTheWordAndDropsTheCounts() {
    // The Mac went quiet: the counts are the first thing to go wrong, so none is shown, and the note says why.
    let p = LivePresentation(state: LiveState(needsYou: 2, working: 1), isStale: true)
    XCTAssertEqual(p.title, .needsYou)
    XCTAssertEqual(p.counts, [])
    XCTAssertNil(p.count)
    XCTAssertEqual(p.note, .stale)
    XCTAssertEqual(p.tone, .quiet)
    XCTAssertTrue(p.isStale)
  }

  func testDoneIsNeverOutOfDate() {
    let p = LivePresentation(state: .done, isStale: true)
    XCTAssertNil(p.note)
    XCTAssertFalse(p.isStale)
  }

  func testEveryWordIsADictionaryKey() {
    // apps/phone/test/liveWords.test.ts writes each of these into Localizable.strings from the four dictionaries.
    for word in LivePresentation.Word.allCases { XCTAssertTrue(word.rawValue.hasPrefix("island."), word.rawValue) }
    XCTAssertEqual(LivePresentation.source, "Manut AI")
  }
}

/// The app's own activity on iOS 17.0 and 17.1, and none from 17.2 (item 242).
final class LocalActivityPlanTests: XCTestCase {
  private let now = Date(timeIntervalSince1970: 1_800_000_000)

  func testStartsWhenWorkBeginsAndUpdatesWhileItGoesOn() {
    let state = LiveState(needsYou: 1, working: 0)
    XCTAssertEqual(LocalActivityPlan.decide(state, pushToStart: false, running: false, now: now), .start(state, staleAt: now.addingTimeInterval(900)))
    XCTAssertEqual(LocalActivityPlan.decide(state, pushToStart: false, running: true, now: now), .update(state, staleAt: now.addingTimeInterval(900)))
  }

  func testEndsWhenWorkEndsAndNeverStartsDone() {
    XCTAssertEqual(LocalActivityPlan.decide(.done, pushToStart: false, running: true, now: now), .end(dismissAt: now.addingTimeInterval(1200)))
    XCTAssertEqual(LocalActivityPlan.decide(.done, pushToStart: false, running: false, now: now), LocalActivityPlan.none)
  }

  func testLeavesItAllToTheRelayFrom17Point2() {
    for running in [false, true] {
      XCTAssertEqual(LocalActivityPlan.decide(LiveState(needsYou: 1, working: 1), pushToStart: true, running: running, now: now), LocalActivityPlan.none)
      XCTAssertEqual(LocalActivityPlan.decide(.done, pushToStart: true, running: running, now: now), LocalActivityPlan.none)
    }
  }
}

/// The tokens' form and the build's APNs environment (items 241 and 242).
final class PushTokensTests: XCTestCase {
  func testHexIsLowerCaseAndWhole() {
    XCTAssertEqual(PushTokens.hex(Data([0x00, 0x0f, 0xab, 0xff])), "000fabff")
    XCTAssertEqual(PushTokens.hex(Data()), "")
  }

  /// A made-up profile: the plist a real one carries, between bytes that stand for its signature.
  private func profile(_ entitlements: String) -> Data {
    var data = Data([0x30, 0x82, 0x0b, 0x7a, 0x06, 0x09])
    data.append(Data("""
      <?xml version="1.0" encoding="UTF-8"?>
      <plist version="1.0"><dict><key>Entitlements</key><dict>
      \(entitlements)
      </dict></dict></plist>
      """.utf8))
    data.append(Data([0xa0, 0x82, 0x03]))
    return data
  }

  func testReadsTheEnvironmentFromTheProfile() {
    XCTAssertEqual(PushTokens.environment(profile: profile("<key>aps-environment</key>\n\t\t<string>development</string>")), "sandbox")
    XCTAssertEqual(PushTokens.environment(profile: profile("<key>aps-environment</key><string>production</string>")), "production")
  }

  func testNoProfileIsTheAppStores() {
    XCTAssertEqual(PushTokens.environment(profile: nil), "production")
  }

  func testAProfileWithoutPushHasNoEnvironment() {
    XCTAssertNil(PushTokens.environment(profile: profile("<key>get-task-allow</key><true/>")))
    XCTAssertNil(PushTokens.environment(profile: profile("<key>aps-environment</key><string>staging</string>")))
    // The key's value must be its own string, not the next key's.
    XCTAssertNil(PushTokens.environment(profile: profile("<key>aps-environment</key><true/><key>x</key><string>development</string>")))
  }
}

/// Which tokens the app hands the Mac when Apple and ActivityKit give them at times of their own (items 241 and 242).
final class TokenRulesTests: XCTestCase {
  func testHandsOnTheFollowedActivitysTokenAlone() {
    var tokens = ActivityTokens()
    XCTAssertFalse(tokens.follow("old"))
    XCTAssertTrue(tokens.took("old", "aa"))
    XCTAssertFalse(tokens.took("old", "aa"))
    // Following it again changes nothing.
    XCTAssertFalse(tokens.follow("old"))
    XCTAssertEqual(tokens.token, "aa")
    // A new activity replaces it: the old token goes at once, before the new one's comes, and the old one's late token
    // and its end change nothing.
    XCTAssertTrue(tokens.follow("new"))
    XCTAssertNil(tokens.token)
    XCTAssertFalse(tokens.took("old", "bb"))
    XCTAssertNil(tokens.token)
    XCTAssertTrue(tokens.took("new", "cc"))
    XCTAssertFalse(tokens.ended("old"))
    XCTAssertEqual(tokens.id, "new")
    XCTAssertEqual(tokens.token, "cc")
    // Its own token may change while it runs; its end takes it away.
    XCTAssertTrue(tokens.took("new", "dd"))
    XCTAssertTrue(tokens.ended("new"))
    XCTAssertNil(tokens.token)
    XCTAssertFalse(tokens.ended("new"))
  }

  func testAnUnfollowedActivityGivesNothing() {
    var tokens = ActivityTokens()
    XCTAssertFalse(tokens.took("any", "aa"))
    XCTAssertNil(tokens.token)
  }

  func testADeviceTokenGoesToWhoeverWaits() {
    XCTAssertEqual(DeviceTokenArrival.decide(waiting: true, on: false, known: nil, token: "aa"), .settle)
    XCTAssertEqual(DeviceTokenArrival.decide(waiting: true, on: true, known: "aa", token: "aa"), .settle)
  }

  func testALateOrChangedTokenIsToldWhileTheSwitchIsOn() {
    // The first token, come after the wait gave up, and a token Apple changed: the page hears of both.
    XCTAssertEqual(DeviceTokenArrival.decide(waiting: false, on: true, known: nil, token: "aa"), .tell)
    XCTAssertEqual(DeviceTokenArrival.decide(waiting: false, on: true, known: "aa", token: "bb"), .tell)
    XCTAssertEqual(DeviceTokenArrival.decide(waiting: false, on: true, known: "aa", token: "aa"), .keep)
    // With the switch off, one nobody waits for is not kept.
    XCTAssertEqual(DeviceTokenArrival.decide(waiting: false, on: false, known: nil, token: "aa"), .drop)
  }
}
