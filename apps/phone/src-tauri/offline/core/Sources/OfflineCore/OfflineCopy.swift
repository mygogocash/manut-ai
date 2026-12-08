import CryptoKit
import Foundation

/// Whether the person turned the copy on. Off by default (Gate G5: chats live in memory only unless the person chooses a
/// sealed copy, docs/decisions/345-offline-cache.md). A protocol, so the tests never touch the Mac's own preferences.
public protocol OfflineSwitch: AnyObject {
  var on: Bool { get set }
  /// Whose copy is kept: the person and workspace of the last read kept, so the copy can be opened offline at launch,
  /// when the cloud cannot be asked who is signed in. Nil when nothing is kept.
  var scope: OfflineScope? { get set }
}

/// The app's switch: a Boolean and the kept copy's two ids in a UserDefaults suite of its own, apart from the prefs
/// plugin's document. The ids name whose copy it is and open nothing without the Keychain's key; the copy itself is never
/// in UserDefaults.
public final class DefaultsSwitch: OfflineSwitch {
  public static let suite = "xyz.manut.ios.offline"
  public static let key = "xyz.manut.ios.offline.on.v1"
  public static let personKey = "xyz.manut.ios.offline.person.v1"
  public static let workspaceKey = "xyz.manut.ios.offline.workspace.v1"
  private let defaults: UserDefaults?

  public init(defaults: UserDefaults? = UserDefaults(suiteName: DefaultsSwitch.suite)) {
    self.defaults = defaults
  }

  public var on: Bool {
    get { defaults?.bool(forKey: Self.key) ?? false }
    set { defaults?.set(newValue, forKey: Self.key) }
  }

  public var scope: OfflineScope? {
    get {
      guard let person = defaults?.string(forKey: Self.personKey), let workspace = defaults?.string(forKey: Self.workspaceKey)
      else { return nil }
      let scope = OfflineScope(person: person, workspace: workspace)
      return scope.valid ? scope : nil
    }
    set {
      if let newValue {
        defaults?.set(newValue.person, forKey: Self.personKey)
        defaults?.set(newValue.workspace, forKey: Self.workspaceKey)
      } else {
        defaults?.removeObject(forKey: Self.personKey)
        defaults?.removeObject(forKey: Self.workspaceKey)
      }
    }
  }
}

/// One thing read from the workspace: a thread, a message or a line of the feed. `body` is the page's own JSON text of
/// it, which this side never reads; `at` is when it happened, in milliseconds, which decides what goes first when the copy
/// is full.
public struct OfflineEntry: Codable, Equatable {
  public static let kinds: Set<String> = ["thread", "message", "feed"]

  public let kind: String
  public let id: String
  public let at: Double
  public let body: String

  public init(kind: String, id: String, at: Double, body: String) {
    self.kind = kind
    self.id = id
    self.at = at
    self.body = body
  }

  public var valid: Bool {
    Self.kinds.contains(kind) && !id.isEmpty && id.utf8.count <= 200 && at.isFinite && at >= 0
  }
}

/// What a copy holds once opened: when it was last kept, and its entries, newest first.
public struct OfflineSnapshot: Codable, Equatable {
  public let v: Int
  public let savedAt: Double
  public let entries: [OfflineEntry]
}

/// What Settings › Storage shows: whether the switch is on, and the bytes the sealed file takes on the phone.
public struct OfflineStatus: Codable, Equatable {
  public let on: Bool
  public let bytes: Int
}

/// The sealed copy (item 345): one file, for one person and workspace at a time, sealed with AES-256-GCM under the
/// Keychain's key and bound to that scope, at most `maxBytes` on the disk with the oldest entries dropped first. Kept only
/// while the switch is on; turning it off, Clear and signing out delete the file and wipe the key. The page can only add
/// what it read and read it back: nothing here sends, and nothing here is a way to answer anything.
public final class OfflineCopy {
  /// The desktop's cap (apps/desktop/src-tauri/src/shop_cache.rs, `MAX_BYTES`): 11 MiB on the disk, seal included.
  public static let maxBytes = 11 * 1024 * 1024
  public static let version = 1

  public let file: URL
  private let keys: SealKeyStore
  private let toggle: OfflineSwitch
  private let cap: Int
  // The page's calls arrive on Tauri's own queue; one at a time keeps a Clear from passing a write half done.
  private let lock = NSLock()

  public init(file: URL, keys: SealKeyStore, toggle: OfflineSwitch, cap: Int = OfflineCopy.maxBytes) {
    self.file = file
    self.keys = keys
    self.toggle = toggle
    self.cap = cap
  }

  /// `<Application Support>/manut-offline/copy.sealed`, the app's own folder, which no other app reads.
  public static func defaultFile() -> URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSTemporaryDirectory())
    return base.appendingPathComponent("manut-offline", isDirectory: true).appendingPathComponent("copy.sealed")
  }

  public func status() -> OfflineStatus {
    lock.lock()
    defer { lock.unlock() }
    return OfflineStatus(on: toggle.on, bytes: size())
  }

  /// Turns the switch on: Face ID is confirmed first, then the key is made, so a person who closes the sheet leaves it
  /// off and no key. The confirmation runs before the lock is taken, because it waits on the person.
  public func turnOn() throws -> OfflineStatus {
    try keys.confirm()
    lock.lock()
    defer { lock.unlock() }
    _ = try keys.key(make: true)
    toggle.on = true
    return OfflineStatus(on: true, bytes: size())
  }

  /// Turns the switch off: the copy is deleted and its key wiped before the switch reads off.
  public func turnOff() throws -> OfflineStatus {
    lock.lock()
    defer { lock.unlock() }
    try forget()
    toggle.on = false
    return OfflineStatus(on: false, bytes: 0)
  }

  /// Clear, and signing out: the copy is deleted and its key wiped; the switch stays as the person set it, so the next
  /// read is kept under a new key. When `workspace` is given, clears only if the persisted scope matches it (and `person`
  /// when given), failing closed so a removal in one workspace never wipes another workspace's persisted copy after a restart.
  public func clear(workspace: String? = nil, person: String? = nil) throws -> OfflineStatus {
    lock.lock()
    defer { lock.unlock() }
    if let workspace {
      guard let kept = toggle.scope, kept.workspace == workspace, person == nil || kept.person == person else {
        return OfflineStatus(on: toggle.on, bytes: size())
      }
    } else if person != nil {
      throw OfflineError.invalid
    }
    try forget()
    return OfflineStatus(on: toggle.on, bytes: 0)
  }

  /// Adds what the page read to the copy: an entry with the same kind and id replaces the one kept, a copy kept for
  /// another scope is replaced, and the oldest entries go first until the sealed file fits under the cap. An entry that
  /// could never fit is left out. Refused while the switch is off.
  public func put(_ entries: [OfflineEntry], scope: OfflineScope, now: Double) throws -> OfflineStatus {
    lock.lock()
    defer { lock.unlock() }
    guard toggle.on else { throw OfflineError.off }
    guard scope.valid, entries.allSatisfy(\.valid) else { throw OfflineError.invalid }
    guard let key = try keys.key(make: true) else { throw OfflineError.failed }
    let kept = try load(scope: scope, key: key)?.entries ?? []
    var merged: [String: OfflineEntry] = [:]
    for entry in kept + entries { merged["\(entry.kind)\u{0}\(entry.id)"] = entry }
    let newestFirst = merged.values.sorted { $0.at != $1.at ? $0.at > $1.at : ($0.kind, $0.id) < ($1.kind, $1.id) }
    let snapshot = try fit(newestFirst, savedAt: now)
    let sealed = try Seal.seal(try Self.encoder.encode(snapshot), scope: scope, key: key)
    try write(sealed)
    toggle.scope = scope
    return OfflineStatus(on: true, bytes: sealed.count)
  }

  /// The copy, opened under `scope`, or under the scope it was kept for when none is given (offline at launch); nil when
  /// there is none, it is another scope's, or it does not open. A file that does not open under the scope it was kept for
  /// (changed on the disk, or sealed with a key since wiped) is one nothing can ever read, and is deleted.
  public func read(scope asked: OfflineScope? = nil) throws -> (scope: OfflineScope, snapshot: OfflineSnapshot)? {
    lock.lock()
    defer { lock.unlock() }
    guard toggle.on else { throw OfflineError.off }
    if let asked, !asked.valid { throw OfflineError.invalid }
    guard FileManager.default.fileExists(atPath: file.path) else { return nil }
    guard let kept = toggle.scope else {
      // A file kept for no one (put back from a backup after a Clear) is one nothing can ever read.
      try? FileManager.default.removeItem(at: file)
      return nil
    }
    let scope = asked ?? kept
    guard let key = try keys.key(make: false), let snapshot = try load(scope: scope, key: key) else {
      if scope == kept { try? FileManager.default.removeItem(at: file) }
      return nil
    }
    return (scope, snapshot)
  }

  // MARK: - Inside

  static let encoder: JSONEncoder = {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    return encoder
  }()

  private func size() -> Int {
    (try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int) ?? 0
  }

  private func forget() throws {
    // Whose copy it is goes first, before anything that can fail: `read` treats a file kept for no one as unreadable and
    // never opens it, and the scope is persisted, so a removal or a key wipe that fails (or an app restart after it) can
    // never leave the signed-out person's copy readable. The deletion is then retried by the next read or Clear.
    toggle.scope = nil
    do {
      try FileManager.default.removeItem(at: file)
    } catch CocoaError.fileNoSuchFile {
      // Nothing kept is what was asked for.
    } catch {
      throw OfflineError.failed
    }
    try keys.wipe()
  }

  /// Nil is for a copy that is absent or that is confirmed not to open. A failed read of a file that is there (a
  /// temporary I/O error) throws instead, so a copy that may be sound is never deleted or replaced on a guess.
  private func load(scope: OfflineScope, key: SymmetricKey) throws -> OfflineSnapshot? {
    let sealed: Data
    do {
      sealed = try Data(contentsOf: file)
    } catch CocoaError.fileReadNoSuchFile, CocoaError.fileNoSuchFile {
      return nil
    } catch {
      throw OfflineError.failed
    }
    guard sealed.count <= cap else { return nil }
    guard let plain = Seal.open(sealed, scope: scope, key: key),
      let snapshot = try? JSONDecoder().decode(OfflineSnapshot.self, from: plain),
      snapshot.v == Self.version
    else { return nil }
    return snapshot
  }

  /// The newest entries whose sealed file fits under the cap. Each entry's own encoded size is counted once, with the
  /// comma between entries and the document around them, so a full copy is fitted in one pass; the whole is then
  /// encoded and checked, and an entry more is dropped while it is still over, which only a count that was wrong needs.
  private func fit(_ newestFirst: [OfflineEntry], savedAt: Double) throws -> OfflineSnapshot {
    let empty = try Self.encoder.encode(OfflineSnapshot(v: Self.version, savedAt: savedAt, entries: [])).count
    let room = cap - Seal.overhead - empty
    var used = 0
    var keep: [OfflineEntry] = []
    for entry in newestFirst {
      let alone = try Self.encoder.encode(entry).count
      let cost = alone + (keep.isEmpty ? 0 : 1)
      // An entry that could never fit, even alone, is left out; the comma is not counted in this test, or an entry that
      // fits alone but not beside the others would be skipped and an older one kept in its place. Otherwise the first that
      // does not fit ends the copy: every entry older than it is dropped too, so what is kept is always the newest of what
      // was read.
      if alone > room { continue }
      if used + cost > room { break }
      used += cost
      keep.append(entry)
    }
    var snapshot = OfflineSnapshot(v: Self.version, savedAt: savedAt, entries: keep)
    while try Self.encoder.encode(snapshot).count + Seal.overhead > cap, !keep.isEmpty {
      keep.removeLast()
      snapshot = OfflineSnapshot(v: Self.version, savedAt: savedAt, entries: keep)
    }
    // Even with nothing kept the sealed file must fit, or it would be written and then rejected and deleted by the next
    // read; refusing here leaves the copy already on the disk as it was.
    guard try Self.encoder.encode(snapshot).count + Seal.overhead <= cap else { throw OfflineError.failed }
    return snapshot
  }

  /// Written whole to a temporary file and moved over the old one, so a crash never leaves half a copy; on the phone with
  /// complete file protection (unreadable while the phone is locked) and left out of backups.
  private func write(_ sealed: Data) throws {
    let folder = file.deletingLastPathComponent()
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      #if os(iOS)
        try sealed.write(to: file, options: [.atomic, .completeFileProtection])
      #else
        try sealed.write(to: file, options: [.atomic])
      #endif
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      var url = file
      try url.setResourceValues(values)
    } catch {
      throw OfflineError.failed
    }
  }
}
