import Foundation

/// Minimal UserDefaults surface needed by `PrefsDocument`, abstracted so `PrefsCoreTests` runs purely in memory without
/// touching the host Mac's real preference files.
public protocol PrefsBacking {
  func string(forKey defaultName: String) -> String?
  func set(_ value: String, forKey defaultName: String)
  func removeObject(forKey defaultName: String)
}

/// Real iOS UserDefaults backing stored in a dedicated suite (`xyz.manut.ios.prefs`). Using a dedicated suite keeps
/// Manut AI's preferences separate from GoSpark's preferences under the shared `co.gogocash.gogocode` bundle ID and
/// never touches Keychain or Face ID.
public final class UserDefaultsBacking: PrefsBacking {
  public static let suiteName = "xyz.manut.ios.prefs"
  private let defaults: UserDefaults

  public init(suiteName: String = UserDefaultsBacking.suiteName) {
    self.defaults = UserDefaults(suiteName: suiteName) ?? .standard
  }

  public func string(forKey defaultName: String) -> String? {
    defaults.string(forKey: defaultName)
  }

  public func set(_ value: String, forKey defaultName: String) {
    defaults.set(value, forKey: defaultName)
  }

  public func removeObject(forKey defaultName: String) {
    defaults.removeObject(forKey: defaultName)
  }
}

/// Thread-safe, fail-closed document store for non-secret mobile UI preferences. Tauri invokes plugin commands on its
/// own queue, so `NSLock` serializes reads, writes, and removals.
public final class PrefsDocument {
  /// Prefixed storage key so even a `.standard` fallback cannot collide with GoSpark's own preference keys.
  public static let storageKey = "xyz.manut.ios.mobilePrefs.v1"

  private let backing: PrefsBacking
  private let lock = NSLock()

  public init(backing: PrefsBacking = UserDefaultsBacking()) {
    self.backing = backing
  }

  /// Reads the stored document, or returns `nil` when nothing has been saved yet. Never writes back to storage on read;
  /// any corrupted or extra fields present on disk are stripped before returning canonical JSON to the page.
  public func read() -> String? {
    lock.lock()
    defer { lock.unlock() }
    guard let stored = backing.string(forKey: Self.storageKey) else {
      return nil
    }
    let sanitized = PrefsCodec.decodeSanitized(stored)
    return try? PrefsCodec.encode(sanitized)
  }

  /// Validates the incoming JSON strictly and writes the canonically re-encoded allowlisted document. Invalid or
  /// unknown-key payloads throw `PrefsError.invalid` without modifying what is stored.
  public func write(_ rawJSON: String) throws {
    lock.lock()
    defer { lock.unlock() }
    let validated = try PrefsCodec.decodeStrict(rawJSON)
    let canonical = try PrefsCodec.encode(validated)
    backing.set(canonical, forKey: Self.storageKey)
  }

  /// Removes the persisted preferences document. Calling remove when nothing is stored is a no-op.
  public func remove() {
    lock.lock()
    defer { lock.unlock() }
    backing.removeObject(forKey: Self.storageKey)
  }
}
