import CryptoKit
import Foundation
import LocalAuthentication
import Security
import XCTest

@testable import OfflineCore

/// A key held in memory, for the copy's tests: what the Keychain would hold, and how often it was wiped.
final class MemoryKeys: SealKeyStore {
  var held: SymmetricKey?
  var wipes = 0
  var refuse: OfflineError?
  var confirms = 0
  var denyConfirm: OfflineError?

  func confirm() throws {
    confirms += 1
    if let denyConfirm { throw denyConfirm }
  }

  func key(make: Bool) throws -> SymmetricKey? {
    if let refuse { throw refuse }
    if held == nil, make { held = SymmetricKey(size: .bits256) }
    return held
  }

  func wipe() throws {
    wipes += 1
    held = nil
  }
}

final class MemorySwitch: OfflineSwitch {
  var on = false
  var scope: OfflineScope?
  var pendingClearScope: OfflineScope?
  var pendingRemovals: [OfflinePendingRemoval] = []
}

/// The Keychain's answers, for `KeychainSealKey`: one item by service and account, and every call written down.
final class FakeKeychain: KeychainCalls {
  var items: [String: Data] = [:]
  var added: [[String: Any]] = []
  var queries: [[String: Any]] = []
  var deletes = 0
  var readStatus: OSStatus?

  private func name(_ query: [String: Any]) -> String {
    "\(query[kSecAttrService as String] ?? "")/\(query[kSecAttrAccount as String] ?? "")"
  }

  func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
    queries.append(query)
    if let readStatus { return (readStatus, nil) }
    guard let data = items[name(query)] else { return (errSecItemNotFound, nil) }
    return (errSecSuccess, data)
  }

  func add(_ attributes: [String: Any]) -> OSStatus {
    added.append(attributes)
    let key = name(attributes)
    if items[key] != nil { return errSecDuplicateItem }
    items[key] = attributes[kSecValueData as String] as? Data
    return errSecSuccess
  }

  func delete(_ query: [String: Any]) -> OSStatus {
    deletes += 1
    return items.removeValue(forKey: name(query)) == nil ? errSecItemNotFound : errSecSuccess
  }
}

final class SealTests: XCTestCase {
  let scope = OfflineScope(person: "person_1", workspace: "shop_1")

  func testSealsAndOpensUnderTheSameScopeAndKey() throws {
    let key = SymmetricKey(size: .bits256)
    let plain = Data(#"{"hello":"world"}"#.utf8)
    let sealed = try Seal.seal(plain, scope: scope, key: key)
    XCTAssertEqual(sealed.count, plain.count + Seal.overhead)
    XCTAssertNil(sealed.range(of: plain), "the bytes are not on the disk as they were read")
    XCTAssertEqual(Seal.open(sealed, scope: scope, key: key), plain)
    // A new nonce every time: the same bytes never seal the same twice.
    XCTAssertNotEqual(try Seal.seal(plain, scope: scope, key: key), sealed)
  }

  func testAChangedByteAnywhereDoesNotOpen() throws {
    let key = SymmetricKey(size: .bits256)
    let sealed = try Seal.seal(Data("the feed".utf8), scope: scope, key: key)
    for index in [0, 4, 10, 16, sealed.count - 1] {
      var changed = sealed
      changed[index] ^= 0x01
      XCTAssertNil(Seal.open(changed, scope: scope, key: key), "byte \(index)")
    }
    XCTAssertNil(Seal.open(sealed.dropLast(), scope: scope, key: key))
    XCTAssertNil(Seal.open(Data(), scope: scope, key: key))
  }

  func testTheWrongPersonWorkspaceOrKeyDoesNotOpen() throws {
    let key = SymmetricKey(size: .bits256)
    let sealed = try Seal.seal(Data("threads".utf8), scope: scope, key: key)
    XCTAssertNil(Seal.open(sealed, scope: OfflineScope(person: "person_2", workspace: "shop_1"), key: key))
    XCTAssertNil(Seal.open(sealed, scope: OfflineScope(person: "person_1", workspace: "shop_2"), key: key))
    XCTAssertNil(Seal.open(sealed, scope: scope, key: SymmetricKey(size: .bits256)))
  }

  func testTheBoundDataNamesEachIdWithItsLength() {
    // Without the lengths, these two would bind the same bytes.
    XCTAssertNotEqual(OfflineScope(person: "ab", workspace: "c").aad, OfflineScope(person: "a", workspace: "bc").aad)
    XCTAssertTrue(scope.valid)
    XCTAssertFalse(OfflineScope(person: "", workspace: "shop").valid)
    XCTAssertFalse(OfflineScope(person: "a\nb", workspace: "shop").valid)
    XCTAssertFalse(OfflineScope(person: String(repeating: "a", count: 201), workspace: "shop").valid)
  }
}

final class OfflineCopyTests: XCTestCase {
  var folder: URL!
  let scope = OfflineScope(person: "person_1", workspace: "shop_1")

  override func setUpWithError() throws {
    folder = FileManager.default.temporaryDirectory.appendingPathComponent("offline-\(UUID().uuidString)")
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: folder)
  }

  func makeCopy(keys: MemoryKeys = MemoryKeys(), toggle: MemorySwitch = MemorySwitch(), cap: Int = OfflineCopy.maxBytes) -> OfflineCopy {
    OfflineCopy(file: folder.appendingPathComponent("copy.sealed"), keys: keys, toggle: toggle, cap: cap)
  }

  func entry(_ id: String, at: Double, kind: String = "message", body: String = "{}") -> OfflineEntry {
    OfflineEntry(kind: kind, id: id, at: at, body: body)
  }

  func testIsOffByDefaultAndKeepsNothingWhileOff() throws {
    let keys = MemoryKeys()
    let c = makeCopy(keys: keys)
    XCTAssertEqual(c.status(), OfflineStatus(on: false, bytes: 0))
    XCTAssertThrowsError(try c.put([entry("m1", at: 1)], scope: scope, now: 1)) { XCTAssertEqual($0 as? OfflineError, .off) }
    XCTAssertThrowsError(try c.read(scope: scope)) { XCTAssertEqual($0 as? OfflineError, .off) }
    XCTAssertFalse(FileManager.default.fileExists(atPath: c.file.path))
    XCTAssertNil(keys.held, "no key is made while off")
  }

  func testTurningOnAsksForFaceIDBeforeMakingTheKeyAndADeniedAskLeavesItOffWithNoKey() throws {
    let keys = MemoryKeys()
    let toggle = MemorySwitch()
    let c = makeCopy(keys: keys, toggle: toggle)
    keys.denyConfirm = .cancelled
    XCTAssertThrowsError(try c.turnOn()) { XCTAssertEqual($0 as? OfflineError, .cancelled) }
    XCTAssertEqual(keys.confirms, 1)
    XCTAssertFalse(toggle.on)
    XCTAssertNil(keys.held, "no key is made before the person confirms")
    keys.denyConfirm = nil
    _ = try c.turnOn()
    XCTAssertEqual(keys.confirms, 2)
    XCTAssertTrue(toggle.on)
  }

  func testTurningOnMakesTheKeyFirstAndACancelledSheetLeavesItOff() throws {
    let keys = MemoryKeys()
    let toggle = MemorySwitch()
    let c = makeCopy(keys: keys, toggle: toggle)
    keys.refuse = .cancelled
    XCTAssertThrowsError(try c.turnOn()) { XCTAssertEqual($0 as? OfflineError, .cancelled) }
    XCTAssertFalse(toggle.on)
    keys.refuse = nil
    XCTAssertEqual(try c.turnOn(), OfflineStatus(on: true, bytes: 0))
    XCTAssertTrue(toggle.on)
    XCTAssertNotNil(keys.held)
  }

  func testKeepsWhatWasReadSealedAndReadsItBackNewestFirst() throws {
    let c = makeCopy()
    _ = try c.turnOn()
    let status = try c.put([entry("m1", at: 1, body: #"{"text":"first"}"#), entry("t1", at: 5, kind: "thread")], scope: scope, now: 10)
    XCTAssertTrue(status.on)
    XCTAssertGreaterThan(status.bytes, 0)
    let raw = try Data(contentsOf: c.file)
    XCTAssertNil(raw.range(of: Data("first".utf8)), "nothing read is on the disk in plain text")
    _ = try c.put([entry("m2", at: 3), entry("m1", at: 1, body: #"{"text":"edited"}"#)], scope: scope, now: 20)
    let snapshot = try XCTUnwrap(try c.read(scope: scope)?.snapshot)
    XCTAssertEqual(snapshot.savedAt, 20)
    XCTAssertEqual(snapshot.entries.map(\.id), ["t1", "m2", "m1"])
    XCTAssertEqual(snapshot.entries.last?.body, #"{"text":"edited"}"#)
    XCTAssertEqual(c.status().bytes, try Data(contentsOf: c.file).count)
  }

  func testAnotherPersonOrWorkspaceReadsNothingAndReplacesTheCopy() throws {
    let c = makeCopy()
    _ = try c.turnOn()
    _ = try c.put([entry("m1", at: 1)], scope: scope, now: 1)
    let other = OfflineScope(person: "person_1", workspace: "shop_2")
    XCTAssertNil(try c.read(scope: other)?.snapshot)
    // Asking under another scope does not delete the copy: it is the person's, and only theirs opens it.
    XCTAssertTrue(FileManager.default.fileExists(atPath: c.file.path))
    _ = try c.put([entry("m9", at: 9)], scope: other, now: 2)
    XCTAssertEqual(try c.read(scope: other)?.snapshot.entries.map(\.id), ["m9"])
    XCTAssertNil(try c.read(scope: scope)?.snapshot, "one copy at a time")
  }

  func testOpensOfflineAtLaunchUnderTheScopeItWasKeptFor() throws {
    let toggle = MemorySwitch()
    let c = makeCopy(toggle: toggle)
    _ = try c.turnOn()
    XCTAssertNil(try c.read(), "nothing kept yet")
    _ = try c.put([entry("m1", at: 1)], scope: scope, now: 7)
    XCTAssertEqual(toggle.scope, scope)
    let opened = try XCTUnwrap(try c.read())
    XCTAssertEqual(opened.scope, scope)
    XCTAssertEqual(opened.snapshot.savedAt, 7)
    _ = try c.clear()
    XCTAssertNil(toggle.scope, "Clear forgets whose copy it was too")
  }

  func testAChangedFileReadsAsNothingAndIsDeleted() throws {
    let c = makeCopy()
    _ = try c.turnOn()
    _ = try c.put([entry("m1", at: 1)], scope: scope, now: 1)
    var raw = try Data(contentsOf: c.file)
    raw[raw.count - 3] ^= 0xff
    try raw.write(to: c.file)
    XCTAssertNil(try c.read()?.snapshot)
    XCTAssertFalse(FileManager.default.fileExists(atPath: c.file.path))
  }

  func testTheSwitchKeepsItsIdsInItsOwnSuite() throws {
    let name = "offline-test-\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let toggle = DefaultsSwitch(defaults: defaults)
    XCTAssertFalse(toggle.on, "off by default")
    XCTAssertNil(toggle.scope)
    toggle.on = true
    toggle.scope = scope
    XCTAssertTrue(DefaultsSwitch(defaults: defaults).on)
    XCTAssertEqual(DefaultsSwitch(defaults: defaults).scope, scope)
    toggle.scope = nil
    XCTAssertNil(defaults.string(forKey: DefaultsSwitch.personKey))
    XCTAssertNil(defaults.string(forKey: DefaultsSwitch.workspaceKey))
  }

  func testRefusesWhatThePageDoesNotMake() throws {
    let c = makeCopy()
    _ = try c.turnOn()
    for bad in [entry("", at: 1), entry("m", at: -1), entry("m", at: .nan), entry("m", at: 1, kind: "ask")] {
      XCTAssertThrowsError(try c.put([bad], scope: scope, now: 1)) { XCTAssertEqual($0 as? OfflineError, .invalid) }
    }
    XCTAssertThrowsError(try c.put([entry("m", at: 1)], scope: OfflineScope(person: "", workspace: "s"), now: 1))
  }

  func testTheCapIsElevenMebibytesAsTheDesktopsIs() {
    XCTAssertEqual(OfflineCopy.maxBytes, 11 * 1024 * 1024)
  }

  func testDropsTheOldestFirstToStayUnderTheCap() throws {
    let cap = 4096
    let c = makeCopy(cap: cap)
    _ = try c.turnOn()
    let body = String(repeating: "x", count: 300)
    for n in 0..<40 {
      _ = try c.put([entry("m\(n)", at: Double(n), body: body)], scope: scope, now: Double(n))
      XCTAssertLessThanOrEqual(try Data(contentsOf: c.file).count, cap)
    }
    let ids = try XCTUnwrap(try c.read(scope: scope)?.snapshot).entries.map(\.id)
    XCTAssertFalse(ids.isEmpty)
    XCTAssertEqual(ids.first, "m39", "the newest is kept")
    // What is kept is a run of the newest, with nothing older than a dropped one.
    XCTAssertEqual(ids, (0..<ids.count).map { "m\(39 - $0)" })
    XCTAssertLessThan(ids.count, 40)
  }

  func testLeavesOutAnEntryThatCouldNeverFitAndKeepsTheRest() throws {
    let c = makeCopy(cap: 2048)
    _ = try c.turnOn()
    _ = try c.put(
      [entry("huge", at: 9, body: String(repeating: "y", count: 4096)), entry("small", at: 1)], scope: scope, now: 1)
    XCTAssertEqual(try c.read(scope: scope)?.snapshot.entries.map(\.id), ["small"])
  }

  func testAnEntryThatFitsAloneButNotBesideTheNewestEndsTheCopy() throws {
    // The middle entry is exactly as big as the room, so it fits alone; beside the newest it does not, and the older one
    // must then be dropped with it instead of being kept in its place.
    let empty = try OfflineCopy.encoder.encode(OfflineSnapshot(v: OfflineCopy.version, savedAt: 1, entries: [])).count
    let middle = entry("b", at: 2, body: String(repeating: "m", count: 300))
    let room = try OfflineCopy.encoder.encode(middle).count
    let c = makeCopy(cap: Seal.overhead + empty + room)
    _ = try c.turnOn()
    _ = try c.put([entry("a", at: 3), middle, entry("c", at: 1)], scope: scope, now: 1)
    XCTAssertEqual(try c.read(scope: scope)?.snapshot.entries.map(\.id), ["a"])
  }

  func testAFailedReadKeepsTheCopyInsteadOfDeletingOrReplacingIt() throws {
    let c = makeCopy()
    _ = try c.turnOn()
    _ = try c.put([entry("m1", at: 1)], scope: scope, now: 1)
    // A directory where the file was cannot be read as data: the same shape as a temporary I/O error.
    let held = try Data(contentsOf: c.file)
    try FileManager.default.removeItem(at: c.file)
    try FileManager.default.createDirectory(at: c.file, withIntermediateDirectories: false)
    XCTAssertThrowsError(try c.read(scope: scope)) { XCTAssertEqual($0 as? OfflineError, .failed) }
    XCTAssertThrowsError(try c.put([entry("m2", at: 2)], scope: scope, now: 2)) { XCTAssertEqual($0 as? OfflineError, .failed) }
    XCTAssertTrue(FileManager.default.fileExists(atPath: c.file.path), "nothing was deleted on a guess")
    try FileManager.default.removeItem(at: c.file)
    try held.write(to: c.file)
    XCTAssertEqual(try c.read(scope: scope)?.snapshot.entries.map(\.id), ["m1"], "the copy opens once the disk answers")
  }

  func testACapThatCannotHoldAnEmptyCopyWritesNothing() throws {
    let c = makeCopy(cap: Seal.overhead)
    _ = try c.turnOn()
    XCTAssertThrowsError(try c.put([entry("m1", at: 1)], scope: scope, now: 1)) { XCTAssertEqual($0 as? OfflineError, .failed) }
    XCTAssertFalse(FileManager.default.fileExists(atPath: c.file.path))
  }

  func testClearAndTurningOffDeleteTheCopyAndWipeTheKey() throws {
    let keys = MemoryKeys()
    let toggle = MemorySwitch()
    let c = makeCopy(keys: keys, toggle: toggle)
    _ = try c.turnOn()
    _ = try c.put([entry("m1", at: 1)], scope: scope, now: 1)
    let before = try Data(contentsOf: c.file)
    let oldKey = try XCTUnwrap(keys.held)

    // Clear (and signing out, which is Clear): the copy and its key go, the switch stays on.
    XCTAssertEqual(try c.clear(), OfflineStatus(on: true, bytes: 0))
    XCTAssertFalse(FileManager.default.fileExists(atPath: c.file.path))
    XCTAssertNil(keys.held)
    XCTAssertEqual(keys.wipes, 1)
    XCTAssertTrue(toggle.on)
    // A copy of the file kept from before (a backup) opens with nothing that is left.
    try before.write(to: c.file)
    XCTAssertNil(try c.read(scope: scope)?.snapshot)
    XCTAssertFalse(FileManager.default.fileExists(atPath: c.file.path), "a file no key opens is deleted")
    // The next read is kept under a new key.
    _ = try c.put([entry("m2", at: 2)], scope: scope, now: 2)
    XCTAssertNil(Seal.open(try Data(contentsOf: c.file), scope: scope, key: oldKey))

    XCTAssertEqual(try c.turnOff(), OfflineStatus(on: false, bytes: 0))
    XCTAssertFalse(toggle.on)
    XCTAssertFalse(FileManager.default.fileExists(atPath: c.file.path))
    XCTAssertNil(keys.held)
    XCTAssertEqual(keys.wipes, 2)
    // Clearing what is not there is not an error.
    XCTAssertEqual(try c.clear(), OfflineStatus(on: false, bytes: 0))
  }
}

extension OfflineCopyTests {
  func testAFailedDeletionAtSignOutLeavesNothingReadableNowOrAfterARestart() throws {
    let keys = MemoryKeys()
    let toggle = MemorySwitch()
    let c = makeCopy(keys: keys, toggle: toggle)
    _ = try c.turnOn()
    _ = try c.put([entry("m1", at: 1)], scope: scope, now: 1)
    // A folder nobody may write to refuses the removal of the file in it.
    let folder = c.file.deletingLastPathComponent()
    try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
    defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path) }
    XCTAssertThrowsError(try c.clear()) { XCTAssertEqual($0 as? OfflineError, .failed) }
    XCTAssertTrue(FileManager.default.fileExists(atPath: c.file.path), "the removal was refused, so the file is still there")
    XCTAssertNil(toggle.scope, "but nobody's copy is kept any more")
    XCTAssertNotNil(keys.held, "the key was not wiped, so only the missing scope keeps the file closed")
    // Neither a read for no scope (the launch) nor one for the old scope opens it, with the same switch state a restart finds.
    let restarted = OfflineCopy(file: c.file, keys: keys, toggle: toggle)
    XCTAssertNil(try restarted.read())
    XCTAssertNil(try restarted.read(scope: scope))
  }

  func testScopedClearFailsClosedWhenPersistedScopeDiffersOrIsMissingAndErasesWhenMatched() throws {
    let keys = MemoryKeys()
    let toggle = MemorySwitch()
    let c = makeCopy(keys: keys, toggle: toggle)
    let shopB = OfflineScope(person: "person_1", workspace: "shop_2")
    _ = try c.turnOn()
    _ = try c.put([entry("m1", at: 1)], scope: shopB, now: 1)

    // Clearing for workspace shop_1 or another person leaves shop_2's sealed copy, scope and key intact.
    _ = try c.clear(workspace: "shop_1", person: "person_1")
    _ = try c.clear(workspace: "shop_2", person: "person_2")
    XCTAssertTrue(FileManager.default.fileExists(atPath: c.file.path))
    XCTAssertEqual(toggle.scope, shopB)
    XCTAssertNotNil(keys.held)

    // Clearing for a person without a workspace fails closed as invalid without erasing shop_2's copy.
    XCTAssertThrowsError(try c.clear(workspace: nil, person: "person_1")) { XCTAssertEqual($0 as? OfflineError, .invalid) }
    XCTAssertTrue(FileManager.default.fileExists(atPath: c.file.path))
    XCTAssertEqual(toggle.scope, shopB)

    // Clearing for the matching workspace and person erases the copy, scope and key.
    _ = try c.clear(workspace: "shop_2", person: "person_1")
    XCTAssertFalse(FileManager.default.fileExists(atPath: c.file.path))
    XCTAssertNil(toggle.scope)
    XCTAssertNil(keys.held)

    // With no persisted scope left on disk, scoped clear is a no-op (fails closed).
    _ = try c.put([entry("m2", at: 2)], scope: shopB, now: 2)
    toggle.scope = nil
    _ = try c.clear(workspace: "shop_2", person: "person_1")
    XCTAssertTrue(FileManager.default.fileExists(atPath: c.file.path))
  }

  func testPendingRemovalsPersistAcrossDefaultsSwitchRestartsAndRejectInvalidRecords() throws {
    let suite = "xyz.manut.offline.test.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { UserDefaults().removePersistentDomain(forName: suite) }
    let keys = MemoryKeys()
    let copy1 = OfflineCopy(file: makeCopy(keys: keys, toggle: MemorySwitch()).file, keys: keys, toggle: DefaultsSwitch(defaults: defaults))
    let records = [
      OfflinePendingRemoval(workspace: "shop_1", person: "owner_1", chatId: "c1", stage: "pending", existsCount: 0),
      OfflinePendingRemoval(workspace: "shop_2", person: nil, chatId: "c2", stage: "watch", existsCount: 3),
      OfflinePendingRemoval(workspace: "shop_2", person: "owner_1", chatId: "c3", stage: "cleanup", existsCount: 1, confirmed: false),
    ]
    try copy1.savePendingRemovals(records)
    XCTAssertEqual(keys.confirms, 0, "saving pending removals never touches Keychain or Face ID")

    let copy2 = OfflineCopy(file: copy1.file, keys: keys, toggle: DefaultsSwitch(defaults: defaults))
    XCTAssertEqual(copy2.pendingRemovals(), records)
    XCTAssertEqual(keys.confirms, 0)

    XCTAssertThrowsError(try copy2.savePendingRemovals([OfflinePendingRemoval(workspace: "", person: nil, chatId: "c1", stage: "pending", existsCount: 0)])) {
      XCTAssertEqual($0 as? OfflineError, .invalid)
    }
    XCTAssertThrowsError(try copy2.savePendingRemovals([OfflinePendingRemoval(workspace: "shop_1", person: nil, chatId: "c1", stage: "bogus", existsCount: 0)])) {
      XCTAssertEqual($0 as? OfflineError, .invalid)
    }
    XCTAssertThrowsError(try copy2.savePendingRemovals([
      OfflinePendingRemoval(workspace: "shop_1", person: nil, chatId: "c1", stage: "pending", existsCount: 0),
      OfflinePendingRemoval(workspace: "shop_1", person: nil, chatId: "c1", stage: "watch", existsCount: 3),
    ])) {
      XCTAssertEqual($0 as? OfflineError, .invalid)
    }
    XCTAssertEqual(copy2.pendingRemovals(), records, "invalid save leaves existing pending removals intact")

    try copy2.savePendingRemovals([])
    XCTAssertEqual(copy2.pendingRemovals(), [])
  }

  func testInterruptedScopedClearRetriesFileRemovalAndKeyWipeWithoutExposingCopyOrWipingReplacement() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("offline-interrupted-\(UUID().uuidString)", isDirectory: true)
    let dir = root.appendingPathComponent("sealed", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer {
      try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: dir.path)
      try? FileManager.default.removeItem(at: root)
    }
    let suite = "xyz.manut.offline.test.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { UserDefaults().removePersistentDomain(forName: suite) }

    let keys = MemoryKeys()
    let sw = DefaultsSwitch(defaults: defaults)
    sw.on = true
    let file = dir.appendingPathComponent("copy.sealed")
    let c = OfflineCopy(file: file, keys: keys, toggle: sw)
    let scope1 = OfflineScope(person: "person_1", workspace: "shop_1")
    _ = try c.put([OfflineEntry(kind: "thread", id: "t1", at: 1, body: #"{"title":"hi"}"#)], scope: scope1, now: 1)
    XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
    XCTAssertNotNil(keys.held)

    // Block file unlink so the first scoped clear clears toggle.scope and throws before wiping the key.
    try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: dir.path)
    XCTAssertThrowsError(try c.clear(workspace: "shop_1", person: "person_1")) {
      XCTAssertEqual($0 as? OfflineError, .failed)
    }
    XCTAssertNil(sw.scope)
    XCTAssertEqual(sw.pendingClearScope, scope1)
    XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
    XCTAssertNotNil(keys.held, "key wipe did not finish when unlink threw")

    // Re-restore write permissions, and test across a fresh OfflineCopy instance (restart) that the interrupted clear retries both file & key wipe.
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: dir.path)
    let cAfterRestart = OfflineCopy(file: file, keys: keys, toggle: DefaultsSwitch(defaults: defaults))
    // Non-matching workspace must fail closed and leave pendingClearScope untouched.
    _ = try cAfterRestart.clear(workspace: "shop_2", person: "person_1")
    XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
    XCTAssertNotNil(keys.held)

    // Matching scoped clear retries both unlink and key wipe.
    _ = try cAfterRestart.clear(workspace: "shop_1", person: "person_1")
    XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    XCTAssertNil(keys.held)
    XCTAssertNil(sw.pendingClearScope)

    // Replacement safety: if an interrupted shop_1 clear is followed by put() for shop_2, retrying shop_1 never wipes shop_2.
    _ = try cAfterRestart.put([OfflineEntry(kind: "thread", id: "t1", at: 2, body: #"{"title":"s1"}"#)], scope: scope1, now: 2)
    try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: dir.path)
    XCTAssertThrowsError(try cAfterRestart.clear(workspace: "shop_1", person: "person_1"))
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: dir.path)
    let scope2 = OfflineScope(person: "person_1", workspace: "shop_2")
    _ = try cAfterRestart.put([OfflineEntry(kind: "thread", id: "t2", at: 3, body: #"{"title":"s2"}"#)], scope: scope2, now: 3)
    _ = try cAfterRestart.clear(workspace: "shop_1", person: "person_1")
    XCTAssertEqual(try cAfterRestart.read(scope: scope2)?.snapshot.entries.map(\.id), ["t2"])

    // Same-workspace replacement safety: if shop_1 clear was interrupted before unlink, a fresh put for shop_1 starts fresh
    // instead of merging entries from the abandoned sealed file.
    _ = try cAfterRestart.put([OfflineEntry(kind: "thread", id: "t-old", at: 4, body: #"{"title":"old"}"#)], scope: scope1, now: 4)
    try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: dir.path)
    XCTAssertThrowsError(try cAfterRestart.clear(workspace: "shop_1", person: "person_1"))
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: dir.path)
    _ = try cAfterRestart.put([OfflineEntry(kind: "thread", id: "t-fresh", at: 5, body: #"{"title":"fresh"}"#)], scope: scope1, now: 5)
    XCTAssertEqual(try cAfterRestart.read(scope: scope1)?.snapshot.entries.map(\.id), ["t-fresh"])
  }

  func testScopedClearAtomicallyPrunesMatchingCleanupRecordsOnly() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("offline-prune-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer {
      try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: dir.path)
      try? FileManager.default.removeItem(at: dir)
    }
    let suite = "xyz.manut.offline.prune.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { UserDefaults().removePersistentDomain(forName: suite) }

    let sw = DefaultsSwitch(defaults: defaults)
    sw.on = true
    let c = OfflineCopy(file: dir.appendingPathComponent("copy.sealed"), keys: MemoryKeys(), toggle: sw)
    let scope1 = OfflineScope(person: "person_1", workspace: "shop_1")
    let scope2 = OfflineScope(person: "person_1", workspace: "shop_2")

    let keepPending = OfflinePendingRemoval(workspace: "shop_1", person: "person_1", chatId: "c-pend", stage: "pending", existsCount: 1)
    let keepWatch = OfflinePendingRemoval(workspace: "shop_1", person: "person_1", chatId: "c-watch", stage: "watch", existsCount: 3)
    let keepOtherShop = OfflinePendingRemoval(workspace: "shop_2", person: "person_1", chatId: "c-other", stage: "cleanup", existsCount: 0, confirmed: true)
    let keepOtherPerson = OfflinePendingRemoval(workspace: "shop_1", person: "person_2", chatId: "c-p2", stage: "cleanup", existsCount: 0, confirmed: true)
    let retireShop1 = OfflinePendingRemoval(workspace: "shop_1", person: "person_1", chatId: "c-done", stage: "cleanup", existsCount: 0, confirmed: true)

    _ = try c.put([OfflineEntry(kind: "thread", id: "t1", at: 1, body: #"{"title":"s1"}"#)], scope: scope1, now: 1)
    try c.savePendingRemovals([keepPending, keepWatch, keepOtherShop, keepOtherPerson, retireShop1])

    // If forget() fails, matching cleanup records must remain intact for retry.
    try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: dir.path)
    XCTAssertThrowsError(try c.clear(workspace: "shop_1", person: "person_1"))
    XCTAssertTrue(c.pendingRemovals().contains(retireShop1))

    // Once forget() succeeds, matching cleanup is pruned atomically while pending/watch/other scopes remain intact.
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: dir.path)
    _ = try c.clear(workspace: "shop_1", person: "person_1")
    XCTAssertEqual(DefaultsSwitch(defaults: defaults).pendingRemovals, [keepPending, keepWatch, keepOtherShop, keepOtherPerson])

    // On !matchesKept && !matchesPendingClear (shop_2 owns the copy), clear(workspace: "shop_1") still prunes shop_1 cleanup
    // records without touching shop_2's copy or shop_2's records.
    _ = try c.put([OfflineEntry(kind: "thread", id: "t2", at: 2, body: #"{"title":"s2"}"#)], scope: scope2, now: 2)
    try c.savePendingRemovals([keepPending, keepOtherShop, retireShop1])
    _ = try c.clear(workspace: "shop_1", person: "person_1")
    XCTAssertEqual(try c.read(scope: scope2)?.snapshot.entries.map(\.id), ["t2"])
    XCTAssertEqual(DefaultsSwitch(defaults: defaults).pendingRemovals, [keepPending, keepOtherShop])
  }
}

final class KeychainSealKeyTests: XCTestCase {
  func store(_ calls: FakeKeychain, random: @escaping (Int) -> Data? = KeychainSealKey.systemRandom) -> KeychainSealKey {
    KeychainSealKey(calls: calls, context: LAContext(), makeAccess: { accessible, flags in
      // The real access object, so the test reads what the item is made with.
      SecAccessControlCreateWithFlags(nil, accessible, flags, nil)
    }, random: random)
  }

  func testMakesOneKeyOnlyWhenAskedThisDeviceOnlyAndNeverSynchronized() throws {
    let calls = FakeKeychain()
    let keys = store(calls)
    XCTAssertNil(try keys.key(make: false))
    XCTAssertTrue(calls.added.isEmpty)
    let made = try XCTUnwrap(try keys.key(make: true))
    XCTAssertEqual(made.bitCount, 256)
    let attributes = try XCTUnwrap(calls.added.first)
    XCTAssertEqual(attributes[kSecAttrService as String] as? String, "xyz.manut.ios")
    XCTAssertEqual(attributes[kSecAttrAccount as String] as? String, "offline-copy-key")
    XCTAssertEqual(attributes[kSecAttrSynchronizable as String] as? Bool, false)
    XCTAssertEqual(attributes[kSecUseDataProtectionKeychain as String] as? Bool, true)
    XCTAssertNotNil(attributes[kSecAttrAccessControl as String])
    XCTAssertEqual(KeychainSealKey.accessible, kSecAttrAccessibleWhenUnlockedThisDeviceOnly)
    XCTAssertEqual(KeychainSealKey.presence, .userPresence)
    // Every later call gives that one.
    let again = try XCTUnwrap(try keys.key(make: true))
    XCTAssertEqual(again.withUnsafeBytes { Data($0) }, made.withUnsafeBytes { Data($0) })
    XCTAssertEqual(calls.added.count, 1)
    // Each read hands the one context, so Face ID asks once a launch.
    XCTAssertTrue(calls.queries.allSatisfy { $0[kSecUseAuthenticationContext as String] as? LAContext === keys.context })
  }

  func testWipingDeletesTheItemAndTheNextKeyIsNew() throws {
    let calls = FakeKeychain()
    let keys = store(calls)
    let first = try XCTUnwrap(try keys.key(make: true))
    try keys.wipe()
    XCTAssertTrue(calls.items.isEmpty)
    XCTAssertNil(try keys.key(make: false))
    // Wiping what is not there is not an error.
    try keys.wipe()
    let second = try XCTUnwrap(try keys.key(make: true))
    XCTAssertNotEqual(second.withUnsafeBytes { Data($0) }, first.withUnsafeBytes { Data($0) })
  }

  func testAnItemThatIsNotAKeyIsReplacedOnlyWhenAskedToMakeOne() throws {
    let calls = FakeKeychain()
    calls.items["xyz.manut.ios/offline-copy-key"] = Data("short".utf8)
    let keys = store(calls)
    XCTAssertNil(try keys.key(make: false))
    XCTAssertEqual(calls.items.count, 1)
    XCTAssertNotNil(try keys.key(make: true))
    XCTAssertEqual(calls.items["xyz.manut.ios/offline-copy-key"]?.count, 32)
  }

  func testTheKeychainsRefusalsReadAsThePagesCodes() {
    let calls = FakeKeychain()
    let keys = store(calls)
    calls.readStatus = errSecUserCanceled
    XCTAssertThrowsError(try keys.key(make: true)) { XCTAssertEqual($0 as? OfflineError, .cancelled) }
    calls.readStatus = errSecInteractionNotAllowed
    XCTAssertThrowsError(try keys.key(make: true)) { XCTAssertEqual($0 as? OfflineError, .locked) }
    calls.readStatus = errSecParam
    XCTAssertThrowsError(try keys.key(make: true)) { XCTAssertEqual($0 as? OfflineError, .failed) }
    XCTAssertTrue(calls.added.isEmpty, "nothing is made over a key that could not be read")
  }

  func testNoRandomBytesMakesNoKey() {
    let calls = FakeKeychain()
    XCTAssertThrowsError(try store(calls, random: { _ in nil }).key(make: true)) { XCTAssertEqual($0 as? OfflineError, .failed) }
    XCTAssertTrue(calls.added.isEmpty)
  }

  func testTheKeyInTheKeychainSealsTheCopyAndSigningOutWipesIt() throws {
    // The copy over the Keychain's key, as the app builds it: signing out (Clear) leaves no item behind.
    let calls = FakeKeychain()
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("offline-kc-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: folder) }
    let c = OfflineCopy(file: folder.appendingPathComponent("copy.sealed"), keys: store(calls), toggle: MemorySwitch())
    let scope = OfflineScope(person: "p", workspace: "w")
    _ = try c.turnOn()
    _ = try c.put([OfflineEntry(kind: "feed", id: "f1", at: 1, body: "{}")], scope: scope, now: 1)
    XCTAssertEqual(try c.read(scope: scope)?.snapshot.entries.count, 1)
    XCTAssertEqual(calls.items.count, 1)
    _ = try c.clear()
    XCTAssertTrue(calls.items.isEmpty)
    XCTAssertFalse(FileManager.default.fileExists(atPath: c.file.path))
  }
}
