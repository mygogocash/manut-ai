import Foundation
import Security
import XCTest

@testable import ApiCore

/// The jar's Keychain item: its name, its protection (this device, while unlocked, never synchronized, no Face ID), and a
/// round trip through a jar.
final class KeychainJarStoreTests: XCTestCase {
  func testTheItemIsNamedAndProtectedAsTheDecisionSays() throws {
    let keychain = FakeKeychain()
    let store = KeychainJarStore(calls: keychain)
    try store.save(Data("[]".utf8))
    XCTAssertEqual(keychain.kinds(), ["update", "add"])
    let added = keychain.calls[1].query
    XCTAssertEqual(added[kSecClass as String] as? String, kSecClassGenericPassword as String)
    XCTAssertEqual(added[kSecAttrService as String] as? String, "xyz.manut.ios.api")
    XCTAssertEqual(added[kSecAttrAccount as String] as? String, "web-session")
    XCTAssertEqual(added[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    XCTAssertEqual(added[kSecAttrSynchronizable as String] as? Bool, false)
    XCTAssertEqual(added[kSecUseDataProtectionKeychain as String] as? Bool, true)
    // No access control, so no Face ID: the web app's cookies ask for none either.
    XCTAssertNil(added[kSecAttrAccessControl as String])
  }

  func testLaterSavesChangeOnlyTheData() throws {
    let keychain = FakeKeychain()
    let store = KeychainJarStore(calls: keychain)
    try store.save(Data("a".utf8))
    try store.save(Data("b".utf8))
    XCTAssertEqual(keychain.kinds(), ["update", "add", "update"])
    XCTAssertEqual(try store.load(), Data("b".utf8))
  }

  func testNothingKeptIsNilAndALockedItemThrows() throws {
    let keychain = FakeKeychain()
    let store = KeychainJarStore(calls: keychain)
    XCTAssertNil(try store.load())
    keychain.refuse["copy"] = errSecInteractionNotAllowed
    XCTAssertThrowsError(try store.load())
  }

  func testRemovingNothingIsFineAndAFailedRemovalThrows() throws {
    let keychain = FakeKeychain()
    let store = KeychainJarStore(calls: keychain)
    try store.remove()
    keychain.refuse["delete"] = errSecInteractionNotAllowed
    XCTAssertThrowsError(try store.remove())
  }

  func testAnItemMadeBetweenTheTwoCallsIsChangedInPlace() throws {
    let keychain = FakeKeychain()
    keychain.stored = Data("old".utf8)
    // The first update finds nothing, the add finds the item another call just made, and the second update changes it.
    keychain.refuse["update"] = errSecItemNotFound
    try KeychainJarStore(calls: keychain).save(Data("new".utf8))
    XCTAssertEqual(keychain.kinds(), ["update", "add", "update"])
    XCTAssertEqual(keychain.stored, Data("new".utf8))
  }

  func testAJarRoundTripsThroughTheItem() async throws {
    let keychain = FakeKeychain()
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let jar = CookieJar(store: KeychainJarStore(calls: keychain), origin: devOrigin, now: { now })
    await jar.absorb("__Host-manut-sign-in=web-1.r; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict")
    // A new launch reads the same item.
    let again = CookieJar(store: KeychainJarStore(calls: keychain), origin: devOrigin, now: { now })
    let signedIn = await again.signedIn()
    XCTAssertTrue(signedIn)
    let header = await again.header()
    XCTAssertEqual(header, "__Host-manut-sign-in=web-1.r")
    try await again.clear()
    XCTAssertNil(keychain.stored)
  }
}
