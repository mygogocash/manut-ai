import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// Why the copy could not be kept or read, as the page reads it (the `code` of the refused call).
public enum OfflineError: String, Error, Equatable {
  /// The switch is off: nothing is kept, and nothing is read.
  case off
  /// The person closed the Face ID or passcode sheet. Nothing changed.
  case cancelled
  /// The phone is locked, and the key can be read only while it is unlocked.
  case locked
  /// The scope's ids are not ones the API gives, or an entry is not one the page makes.
  case invalid
  /// Anything else: the Keychain, the disk or the seal. The page keeps showing what it has and keeps nothing.
  case failed
}

/// Where the seal's key lives: a protocol, so the copy's tests hand it a key of their own and the app hands it the
/// Keychain's item (`KeychainSealKey`).
public protocol SealKeyStore {
  /// Asks the person to confirm with Face ID or the passcode, and returns only once they have. Throws `cancelled` or
  /// `locked`, as a refused read does. The Keychain's own prompt comes on a later read, never on adding the item, so the
  /// enable step asks here and then makes the key.
  func confirm() throws
  /// The key. When none is kept, a new one is made and kept first if `make` is set; else nil.
  func key(make: Bool) throws -> SymmetricKey?
  /// Deletes the key, so nothing sealed with it opens again. Deleting one that is not there is not an error.
  func wipe() throws
}

/// The four Keychain calls the key makes, so that the tests can answer for the Keychain. The app's are `SystemKeychain`,
/// the Security framework's own. The same shape as the vault's (vault/core, `KeychainCalls`), which is its own package.
public protocol KeychainCalls {
  func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?)
  func add(_ attributes: [String: Any]) -> OSStatus
  func delete(_ query: [String: Any]) -> OSStatus
}

public struct SystemKeychain: KeychainCalls {
  public init() {}

  public func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    return (status, result as? Data)
  }

  public func add(_ attributes: [String: Any]) -> OSStatus {
    SecItemAdd(attributes as CFDictionary, nil)
  }

  public func delete(_ query: [String: Any]) -> OSStatus {
    SecItemDelete(query as CFDictionary)
  }
}

/// The seal's key in the Keychain: 256 random bits, made the first time a copy is kept, as the desktop's key is
/// (apps/desktop/src-tauri/src/shop_cache_key.rs). The item is protected as the vault's paired Macs are: readable only
/// while the phone is unlocked, only on this device (never in a backup, never synchronized to another device), and only
/// after Face ID or the passcode. One `LAContext` is kept for the app's life and handed to every call, so the person
/// unlocks it once a launch, the first time the copy is touched. Its bytes never reach the page.
public final class KeychainSealKey: SealKeyStore {
  public static let service = "xyz.manut.ios"
  /// Beside the vault's `machines` and the API's jar, under the same service.
  public static let account = "offline-copy-key"
  public static let accessible = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
  public static let presence: SecAccessControlCreateFlags = .userPresence
  static let bytes = 32

  public let context: LAContext
  private let calls: KeychainCalls
  private let makeAccess: (CFString, SecAccessControlCreateFlags) -> SecAccessControl?
  private let random: (Int) -> Data?
  // Looking for the key and making it are one step under this lock, so two calls at once never make two keys, one of which
  // would replace the other and leave a copy sealed with it unopenable.
  private let lock = NSLock()

  public init(
    calls: KeychainCalls = SystemKeychain(),
    context: LAContext = LAContext(),
    makeAccess: @escaping (CFString, SecAccessControlCreateFlags) -> SecAccessControl? = { accessible, flags in
      SecAccessControlCreateWithFlags(nil, accessible, flags, nil)
    },
    random: @escaping (Int) -> Data? = KeychainSealKey.systemRandom
  ) {
    self.calls = calls
    self.context = context
    self.makeAccess = makeAccess
    self.random = random
  }

  /// The system's own random bytes, or nil when it could not give them.
  public static func systemRandom(_ count: Int) -> Data? {
    var bytes = Data(count: count)
    let status = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, count, $0.baseAddress!) }
    return status == errSecSuccess ? bytes : nil
  }

  /// The attributes that name the item, in every call. It is never synchronized.
  private var item: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.service,
      kSecAttrAccount as String: Self.account,
      kSecUseDataProtectionKeychain as String: true,
      kSecAttrSynchronizable as String: false,
    ]
  }

  public func confirm() throws {
    // Called before any lock is taken: the sheet can stay up as long as the person likes, and a Clear in the meantime
    // must not wait behind it. The call comes in on a worker queue, never the main thread, so waiting here is safe.
    let done = DispatchSemaphore(value: 0)
    var failure: Error?
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: context.localizedReason.isEmpty ? "Manut AI" : context.localizedReason) { ok, error in
      if !ok { failure = error ?? OfflineError.failed }
      done.signal()
    }
    done.wait()
    if let failure { throw Self.confirmError(failure) }
  }

  static func confirmError(_ error: Error) -> OfflineError {
    if let known = error as? OfflineError { return known }
    switch (error as? LAError)?.code {
    case .userCancel, .appCancel, .systemCancel: return .cancelled
    case .passcodeNotSet, .biometryLockout, .authenticationFailed, .userFallback: return .locked
    default: return .failed
    }
  }

  public func key(make: Bool) throws -> SymmetricKey? {
    lock.lock()
    defer { lock.unlock() }
    if let held = try read(), held.count == Self.bytes { return SymmetricKey(data: held) }
    guard make else { return nil }
    guard let fresh = random(Self.bytes), fresh.count == Self.bytes else { throw OfflineError.failed }
    // Never kept without its protection: no access control, no item.
    guard let access = makeAccess(Self.accessible, Self.presence) else { throw OfflineError.failed }
    // Something under the name that is not a key (a cut-short item) goes first, so the new one can be added.
    let cleared = calls.delete(item)
    guard cleared == errSecSuccess || cleared == errSecItemNotFound else { throw Self.error(cleared) }
    var attributes = item
    attributes[kSecValueData as String] = fresh
    attributes[kSecAttrAccessControl as String] = access
    attributes[kSecUseAuthenticationContext as String] = context
    let added = calls.add(attributes)
    if added == errSecSuccess { return SymmetricKey(data: fresh) }
    throw Self.error(added)
  }

  public func wipe() throws {
    lock.lock()
    defer { lock.unlock() }
    let status = calls.delete(item)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Self.error(status) }
  }

  private func read() throws -> Data? {
    var query = item
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecUseAuthenticationContext as String] = context
    let (status, data) = calls.copyMatching(query)
    switch status {
    case errSecSuccess: return data
    case errSecItemNotFound: return nil
    default: throw Self.error(status)
    }
  }

  static func error(_ status: OSStatus) -> OfflineError {
    switch status {
    case errSecUserCanceled: return .cancelled
    case errSecInteractionNotAllowed: return .locked
    default: return .failed
    }
  }
}
