import LocalAuthentication
import Security
import XCTest

@testable import VaultCore

/// A Keychain that keeps one item in memory and answers as the Security framework does, and remembers every call. A
/// status set in `refuse` is answered once by the next call of that kind instead.
final class FakeKeychain: KeychainCalls {
  var stored: Data?
  var refuse: [String: OSStatus] = [:]
  var calls: [(kind: String, query: [String: Any])] = []

  func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
    calls.append(("copy", query))
    if let status = refuse.removeValue(forKey: "copy") { return (status, nil) }
    guard let stored else { return (errSecItemNotFound, nil) }
    return (errSecSuccess, stored)
  }

  func add(_ attributes: [String: Any]) -> OSStatus {
    calls.append(("add", attributes))
    if let status = refuse.removeValue(forKey: "add") { return status }
    if stored != nil { return errSecDuplicateItem }
    stored = attributes[kSecValueData as String] as? Data
    return errSecSuccess
  }

  func update(_ query: [String: Any], with changes: [String: Any]) -> OSStatus {
    calls.append(("update", query))
    if let status = refuse.removeValue(forKey: "update") { return status }
    guard stored != nil else { return errSecItemNotFound }
    stored = changes[kSecValueData as String] as? Data
    return errSecSuccess
  }

  func delete(_ query: [String: Any]) -> OSStatus {
    calls.append(("delete", query))
    if let status = refuse.removeValue(forKey: "delete") { return status }
    defer { stored = nil }
    return stored == nil ? errSecItemNotFound : errSecSuccess
  }

  func kinds() -> [String] { calls.map(\.kind) }
}

final class KeychainDocumentTests: XCTestCase {
  private var keychain = FakeKeychain()
  private var made: [(accessible: String, flags: SecAccessControlCreateFlags)] = []

  private func document() -> KeychainDocument {
    KeychainDocument(calls: keychain) { accessible, flags in
      self.made.append((accessible as String, flags))
      return SecAccessControlCreateWithFlags(nil, accessible, flags, nil)
    }
  }

  func testReadsNothingBeforeAnythingIsKept() throws {
    let doc = document()
    XCTAssertNil(try doc.read(reason: "Unlock your Macs"))
    let query = try XCTUnwrap(keychain.calls.first?.query)
    XCTAssertEqual(query[kSecAttrService as String] as? String, "xyz.manut.phone")
    XCTAssertEqual(query[kSecAttrAccount as String] as? String, "machines")
    XCTAssertEqual(query[kSecReturnData as String] as? Bool, true)
    XCTAssertEqual(query[kSecAttrSynchronizable as String] as? Bool, false)
    // The sheet says the page's words.
    XCTAssertEqual(doc.context.localizedReason, "Unlock your Macs")
  }

  func testKeepsTheDocumentWholeAndReadsItBack() throws {
    let doc = document()
    try doc.write("{\"v\":1,\"machines\":[]}")
    XCTAssertEqual(try doc.read(reason: "r"), "{\"v\":1,\"machines\":[]}")
    try doc.write("{\"v\":1,\"machines\":[],\"spent\":[\"a\"]}")
    XCTAssertEqual(try doc.read(reason: "r"), "{\"v\":1,\"machines\":[],\"spent\":[\"a\"]}")
    // The first write adds the item; the second changes it in place and adds nothing.
    XCTAssertEqual(keychain.kinds(), ["update", "add", "copy", "update", "copy"])
  }

  func testTheItemIsMadeForThisDeviceWhileUnlockedAndBehindFaceID() throws {
    try document().write("{}")
    XCTAssertEqual(made.count, 1)
    XCTAssertEqual(made.first?.accessible, kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    XCTAssertEqual(made.first?.flags, .userPresence)
    let added = try XCTUnwrap(keychain.calls.first(where: { $0.kind == "add" })?.query)
    XCTAssertNotNil(added[kSecAttrAccessControl as String])
    // The access control carries the accessibility; a second one beside it would conflict.
    XCTAssertNil(added[kSecAttrAccessible as String])
    XCTAssertEqual(added[kSecAttrSynchronizable as String] as? Bool, false)
  }

  func testOneContextServesEveryCallSoFaceIDIsAskedOnceALaunch() throws {
    let doc = document()
    try doc.write("{}")
    _ = try doc.read(reason: "r")
    try doc.write("{\"v\":1}")
    let contexts = keychain.calls.filter { $0.kind != "add" }.map { $0.query[kSecUseAuthenticationContext as String] as? LAContext }
    XCTAssertEqual(contexts.count, 3)
    for context in contexts { XCTAssertTrue(context === doc.context) }
  }

  func testNoAccessControlMeansNoItem() {
    let doc = KeychainDocument(calls: keychain) { _, _ in nil }
    XCTAssertThrowsError(try doc.write("{}")) { XCTAssertEqual($0 as? VaultError, .failed) }
    XCTAssertNil(keychain.stored)
    XCTAssertFalse(keychain.kinds().contains("add"))
  }

  func testRefusalsAreTheWordsThePageReads() {
    let doc = document()
    let cases: [(OSStatus, VaultError)] = [
      (errSecUserCanceled, .cancelled),
      (errSecInteractionNotAllowed, .locked),
      (errSecAuthFailed, .failed),
      (errSecParam, .failed),
    ]
    for (status, expected) in cases {
      keychain.refuse["copy"] = status
      XCTAssertThrowsError(try doc.read(reason: "r")) { XCTAssertEqual($0 as? VaultError, expected) }
    }
    keychain.refuse["update"] = errSecUserCanceled
    XCTAssertThrowsError(try doc.write("{}")) { XCTAssertEqual($0 as? VaultError, .cancelled) }
    XCTAssertNil(keychain.stored)
  }

  func testBytesThatAreNotTextAreRefused() {
    keychain.stored = Data([0xFF, 0xFE, 0xFD])
    XCTAssertThrowsError(try document().read(reason: "r")) { XCTAssertEqual($0 as? VaultError, .failed) }
  }

  func testAnItemThatAppearedBetweenTheTwoCallsIsChangedInPlace() throws {
    keychain.stored = Data("old".utf8)
    // The first update finds nothing, as if the item were added just after it looked.
    keychain.refuse["update"] = errSecItemNotFound
    try document().write("new")
    XCTAssertEqual(keychain.stored, Data("new".utf8))
    XCTAssertEqual(keychain.kinds(), ["update", "add", "update"])
  }

  func testRemovingWhenNothingIsKeptIsDone() throws {
    let doc = document()
    try doc.remove()
    try doc.write("{}")
    try doc.remove()
    XCTAssertNil(keychain.stored)
    keychain.stored = Data("{}".utf8)
    keychain.refuse["delete"] = errSecInteractionNotAllowed
    XCTAssertThrowsError(try doc.remove()) { XCTAssertEqual($0 as? VaultError, .locked) }
  }
}
