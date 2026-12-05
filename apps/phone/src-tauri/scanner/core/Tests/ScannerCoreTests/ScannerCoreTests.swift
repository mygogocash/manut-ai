import XCTest

@testable import ScannerCore

final class ScanRulesTests: XCTestCase {
  func testTheLimitIsThePairingLinksLimit() throws {
    // Read from the TypeScript that decides, so the two cannot drift apart: a limit changed there fails this test.
    var url = URL(fileURLWithPath: #filePath)
    for _ in 0..<8 { url.deleteLastPathComponent() }
    let offer = try String(contentsOf: url.appendingPathComponent("packages/remote-channel/src/offer.ts"), encoding: .utf8)
    XCTAssertTrue(offer.contains("const MAX_LINK_CHARS = 4_096;"))
    XCTAssertEqual(ScanRules.maxLinkChars, 4_096)
  }

  func testAcceptsAnOrdinaryLinkAndTheLongestOne() {
    XCTAssertTrue(ScanRules.acceptable("https://manut.xyz/#pair=AQID"))
    XCTAssertTrue(ScanRules.acceptable(String(repeating: "a", count: 4_096)))
  }

  func testIgnoresAnEmptyCodeAndOneOfOnlySpaces() {
    XCTAssertFalse(ScanRules.acceptable(""))
    XCTAssertFalse(ScanRules.acceptable("  \n\t "))
  }

  func testIgnoresOneLongerThanAPairingLink() {
    XCTAssertFalse(ScanRules.acceptable(String(repeating: "a", count: 4_097)))
  }

  func testCountsAsJavaScriptDoes() {
    // One emoji is one character to Swift and two UTF-16 units to JavaScript, whose `length` the page's rule uses.
    XCTAssertTrue(ScanRules.acceptable(String(repeating: "\u{1F600}", count: 2_048)))
    XCTAssertFalse(ScanRules.acceptable(String(repeating: "\u{1F600}", count: 2_049)))
  }

  func testSeveralCodesInOneFrameTakeTheFirst() {
    XCTAssertEqual(ScanRules.firstAcceptable(["first", "second"]), "first")
  }

  func testSkipsAnUnreadableOrUnfitCodeForTheNext() {
    XCTAssertEqual(ScanRules.firstAcceptable([nil, "", String(repeating: "a", count: 5_000), "good"]), "good")
    XCTAssertNil(ScanRules.firstAcceptable([nil, "  "]))
    XCTAssertNil(ScanRules.firstAcceptable([]))
  }

  func testKeepsTheTextAsItWasRead() {
    // Trimming is the page's job (`readPairingLink`); the reader does not change what it hands over.
    XCTAssertEqual(ScanRules.firstAcceptable(["  x  "]), "  x  ")
  }

  func testAnswerShapes() {
    XCTAssertEqual(ScanAnswer.text("abc").json as NSDictionary, ["text": "abc"])
    XCTAssertEqual(ScanAnswer.cancelled.json as NSDictionary, ["cancelled": true])
    XCTAssertEqual(ScanAnswer.refused.json as NSDictionary, ["refused": true])
  }
}
