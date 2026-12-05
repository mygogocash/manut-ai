import Foundation
import XCTest

@testable import ApiCore

/// The jar: only the API's own `__Host-manut-` cookies, by a `__Host-` cookie's rules, with their ends and their
/// clearing, kept whole in its item, and changed one answer at a time without losing a cookie.
final class CookieJarTests: XCTestCase {
  private let start = Date(timeIntervalSince1970: 1_800_000_000)

  // The lines web-session.ts writes (`setCookie`, `clearCookie`).
  private func set(_ name: String, _ value: String, _ maxAge: Int) -> String {
    "\(name)=\(value); Max-Age=\(maxAge); Path=/; Secure; HttpOnly; SameSite=Strict"
  }

  func testTakesTheApisOwnLines() {
    let line = set("__Host-manut-access", "abc123", 3300)
    XCTAssertEqual(SetCookie.change(line, now: start),
                   .keep(Cookie(name: "__Host-manut-access", value: "abc123", expires: start.timeIntervalSince1970 + 3300)))
    XCTAssertEqual(SetCookie.change("__Host-manut-shop-0123456789abcdef=; Max-Age=0; Path=/; Secure; HttpOnly", now: start),
                   .remove("__Host-manut-shop-0123456789abcdef"))
    XCTAssertEqual(SetCookie.change(set("__Host-manut-sign-in", "web-x.y", -5), now: start), .remove("__Host-manut-sign-in"))
  }

  func testLeavesOutEveryOtherCookie() {
    for line in [
      set("session", "x", 60), set("__Host-other", "x", 60), set("__Secure-manut-access", "x", 60),
      set("__host-manut-access", "x", 60), set("manut-access", "x", 60),
    ] {
      XCTAssertNil(SetCookie.change(line, now: start), line)
    }
  }

  func testHoldsAHostCookieToItsPrefixsRules() {
    XCTAssertNil(SetCookie.change("__Host-manut-access=x; Max-Age=60; Path=/", now: start), "not Secure")
    XCTAssertNil(SetCookie.change("__Host-manut-access=x; Max-Age=60; Secure", now: start), "no path")
    XCTAssertNil(SetCookie.change("__Host-manut-access=x; Max-Age=60; Path=/v1; Secure", now: start), "a narrower path")
    XCTAssertNil(SetCookie.change("__Host-manut-access=x; Max-Age=60; Path=/; Secure; Domain=manut.xyz", now: start))
    XCTAssertNotNil(SetCookie.change("__Host-manut-access=x; max-age=60; path=/; secure", now: start), "any case")
  }

  func testRefusesANameOrValueACookieMayNotHold() {
    XCTAssertNil(SetCookie.change(set("__Host-manut-a b", "x", 60), now: start))
    XCTAssertNil(SetCookie.change("__Host-manut-access=a b; Max-Age=60; Path=/; Secure", now: start))
    XCTAssertNil(SetCookie.change("__Host-manut-access=a\\b; Max-Age=60; Path=/; Secure", now: start))
    XCTAssertNil(SetCookie.change(set("__Host-manut-access", String(repeating: "a", count: 4097), 60), now: start))
    XCTAssertNil(SetCookie.change(set("__Host-manut-" + String(repeating: "a", count: 60), "x", 60), now: start))
    XCTAssertNil(SetCookie.change("no equals sign", now: start))
    XCTAssertEqual(SetCookie.change("__Host-manut-access=\"q\"; Path=/; Secure", now: start),
                   .keep(Cookie(name: "__Host-manut-access", value: "q", expires: nil)))
  }

  func testExpiresWhenThereIsNoMaxAgeAndMaxAgeWinsWhenThereAreBoth() {
    let later = "__Host-manut-access=x; Expires=Thu, 01 Jan 2032 00:00:00 GMT; Path=/; Secure"
    XCTAssertEqual(SetCookie.change(later, now: start),
                   .keep(Cookie(name: "__Host-manut-access", value: "x", expires: 1_956_528_000)))
    let gone = "__Host-manut-access=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Secure"
    XCTAssertEqual(SetCookie.change(gone, now: start), .remove("__Host-manut-access"))
    let both = "__Host-manut-access=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=60; Path=/; Secure"
    XCTAssertEqual(SetCookie.change(both, now: start),
                   .keep(Cookie(name: "__Host-manut-access", value: "x", expires: start.timeIntervalSince1970 + 60)))
    // A Max-Age that is not a number is left out, and the cookie lasts until the jar is cleared.
    XCTAssertEqual(SetCookie.change("__Host-manut-access=x; Max-Age=soon; Path=/; Secure", now: start),
                   .keep(Cookie(name: "__Host-manut-access", value: "x", expires: nil)))
  }

  func testSplitsTheLinesURLSessionJoinsButNotADate() {
    let joined = [
      set("__Host-manut-access", "a", 60),
      "__Host-manut-sign-in=b; Expires=Wed, 09 Jun 2032 10:18:14 GMT; Path=/; Secure",
      set("__Host-manut-shop-0123456789abcdef", "", 0),
    ].joined(separator: ", ")
    let lines = SetCookie.lines(joined)
    XCTAssertEqual(lines.count, 3)
    XCTAssertEqual(lines[1], "__Host-manut-sign-in=b; Expires=Wed, 09 Jun 2032 10:18:14 GMT; Path=/; Secure")
  }

  func testTheJarSendsLiveCookiesAndForgetsEndedOnes() async {
    var clock = start
    let store = MemoryStore()
    let jar = CookieJar(store: store, origin: devOrigin, now: { [clock] in clock })
    await jar.absorb([set("__Host-manut-sign-in", "web-1.r", 2_592_000), set("__Host-manut-access", "t", 60)]
      .joined(separator: ", "))
    let header = await jar.header()
    XCTAssertEqual(header, "__Host-manut-access=t; __Host-manut-sign-in=web-1.r")
    let signedIn = await jar.signedIn()
    XCTAssertTrue(signedIn)
    clock = start.addingTimeInterval(61)
    let later = CookieJar(store: store, origin: devOrigin, now: { [clock] in clock })
    let laterHeader = await later.header()
    XCTAssertEqual(laterHeader, "__Host-manut-sign-in=web-1.r", "the access cookie ended, the sign-in lasts")
  }

  func testClearingLinesRemoveCookiesAndTheItemKeepsTheRest() async {
    let store = MemoryStore()
    let jar = CookieJar(store: store, origin: devOrigin, now: { [start] in start })
    await jar.absorb([set("__Host-manut-sign-in", "s", 600), set("__Host-manut-access", "t", 60),
                      set("__Host-manut-shop-0123456789abcdef", "mos1.x~y", 60)].joined(separator: ", "))
    await jar.absorb([set("__Host-manut-access", "", 0), set("__Host-manut-shop-0123456789abcdef", "", 0)]
      .joined(separator: ", "))
    XCTAssertEqual(store.cookies().map(\.name), ["__Host-manut-sign-in"])
    let header = await jar.header()
    XCTAssertEqual(header, "__Host-manut-sign-in=s")
  }

  func testNothingButTheApisCookiesIsEverKept() async {
    let store = MemoryStore()
    let jar = CookieJar(store: store, origin: devOrigin, now: { [start] in start })
    await jar.absorb([set("tracker", "x", 60), set("__Host-other", "y", 60)].joined(separator: ", "))
    XCTAssertNil(store.kept)
    XCTAssertEqual(store.saves, 0)
    let header = await jar.header()
    XCTAssertNil(header)
    let signedIn = await jar.signedIn()
    XCTAssertFalse(signedIn)
  }

  func testClearEmptiesTheJarAndRemovesTheItem() async throws {
    let store = MemoryStore()
    let jar = CookieJar(store: store, origin: devOrigin, now: { [start] in start })
    await jar.absorb(set("__Host-manut-sign-in", "s", 600))
    try await jar.clear()
    XCTAssertNil(store.kept)
    XCTAssertEqual(store.removes, 1)
    let header = await jar.header()
    XCTAssertNil(header)
  }

  func testAnItemThatCannotBeReadNowIsNeitherUsedNorWrittenOver() async {
    let store = MemoryStore(keptJar([Cookie(name: "__Host-manut-sign-in", value: "s", expires: nil)]))
    store.unreadable = true
    let jar = CookieJar(store: store, origin: devOrigin, now: { [start] in start })
    await jar.absorb(set("__Host-manut-access", "t", 60))
    let header = await jar.header()
    XCTAssertNil(header)
    XCTAssertEqual(store.saves, 0)
    // Once the phone is unlocked again, the jar reads it as it was.
    store.unreadable = false
    let after = await jar.header()
    XCTAssertEqual(after, "__Host-manut-sign-in=s")
  }

  func testAnAnswerThatBeganBeforeAClearChangesNothing() async throws {
    let store = MemoryStore()
    let jar = CookieJar(store: store, origin: devOrigin, now: { [start] in start })
    await jar.absorb(set("__Host-manut-sign-in", "old", 600))
    // A sign-in is in flight (it began under this generation) when the owner signs out.
    let began = await jar.generation()
    try await jar.clear()
    await jar.absorb(set("__Host-manut-sign-in", "late", 600), generation: began)
    let signedIn = await jar.signedIn()
    XCTAssertFalse(signedIn)
    XCTAssertNil(store.kept)
    // A request that began after the clear is taken in as usual.
    let after = await jar.generation()
    await jar.absorb(set("__Host-manut-sign-in", "new", 600), generation: after)
    let again = await jar.signedIn()
    XCTAssertTrue(again)
  }

  func testASnapshotTakesTheCookiesAndTheGenerationTogether() async throws {
    let jar = CookieJar(store: MemoryStore(), origin: devOrigin, now: { [start] in start })
    await jar.absorb(set("__Host-manut-sign-in", "s", 600))
    let before = await jar.snapshot(web: true)
    XCTAssertEqual(before.cookie, "__Host-manut-sign-in=s")
    try await jar.clear()
    // A request that took its snapshot before the clear carries the old generation, so its answer is refused.
    await jar.absorb(set("__Host-manut-sign-in", "late", 600), generation: before.generation)
    let after = await jar.snapshot(web: true)
    XCTAssertNil(after.cookie)
    XCTAssertEqual(after.generation, before.generation + 1)
    // A route that is not the web's carries no cookie.
    let open = await jar.snapshot(web: false)
    XCTAssertNil(open.cookie)
  }

  func testAnItemSetByAnotherOriginIsNeverUsedOrSent() async {
    let other = keptJar([Cookie(name: "__Host-manut-sign-in", value: "dev-session", expires: nil)], origin: "https://manut.xyz")
    let store = MemoryStore(other)
    let jar = CookieJar(store: store, origin: devOrigin, now: { [start] in start })
    let header = await jar.header()
    XCTAssertNil(header)
    let signedIn = await jar.signedIn()
    XCTAssertFalse(signedIn)
    // The next change writes the item over, now for this origin, with nothing of the other's.
    await jar.absorb(set("__Host-manut-access", "t", 60))
    XCTAssertEqual(store.cookies().map(\.name), ["__Host-manut-access"])
    let kept = try? JSONDecoder().decode(KeptJar.self, from: store.kept ?? Data())
    XCTAssertEqual(kept?.origin, "https://dev.manut.xyz")
  }

  func testAnItemWithNoOriginIsNotUsed() async {
    let old = try! JSONEncoder().encode([Cookie(name: "__Host-manut-sign-in", value: "s", expires: nil)])
    let jar = CookieJar(store: MemoryStore(old), origin: devOrigin, now: { [start] in start })
    let signedIn = await jar.signedIn()
    XCTAssertFalse(signedIn)
  }

  func testAJarForABuildWithNoApiIsAlwaysEmpty() async {
    let store = MemoryStore()
    let jar = CookieJar(store: store, origin: nil, now: { [start] in start })
    await jar.absorb(set("__Host-manut-sign-in", "s", 600))
    let header = await jar.header()
    XCTAssertNil(header)
    XCTAssertEqual(store.saves, 0)
  }

  func testAnItemThatDoesNotDecodeStartsEmpty() async {
    let jar = CookieJar(store: MemoryStore(Data("not json".utf8)), origin: devOrigin, now: { [start] in start })
    let header = await jar.header()
    XCTAssertNil(header)
    await jar.absorb(set("__Host-manut-access", "t", 60))
    let after = await jar.header()
    XCTAssertEqual(after, "__Host-manut-access=t")
  }

  func testAnswersArrivingAtOnceLoseNoCookie() async {
    let store = MemoryStore()
    let jar = CookieJar(store: store, origin: devOrigin, now: { [start] in start })
    let names = (0..<200).map { String(format: "__Host-manut-shop-%016x", $0) }
    await withTaskGroup(of: Void.self) { group in
      for name in names {
        group.addTask { await jar.absorb(self.set(name, "mos1.x~\(name.suffix(4))", 600)) }
      }
    }
    XCTAssertEqual(Set(store.cookies().map(\.name)), Set(names))
    // In arrival order: the last line about a cookie is the one kept.
    await jar.absorb(set(names[0], "first", 600))
    await jar.absorb(set(names[0], "second", 600))
    XCTAssertEqual(store.cookies().first { $0.name == names[0] }?.value, "second")
  }
}
