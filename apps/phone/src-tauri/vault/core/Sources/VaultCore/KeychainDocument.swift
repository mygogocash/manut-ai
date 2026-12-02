import Foundation
import LocalAuthentication
import Security

/// Why the vault could not read or keep its document, as the page reads it (the `code` of the refused call).
public enum VaultError: String, Error, Equatable {
  /// The person closed the Face ID or passcode sheet. Nothing changed, and the page can ask again when they tap.
  case cancelled
  /// The phone is locked, and the item can be read only while it is unlocked.
  case locked
  /// Anything else the Keychain answered. The page keeps nothing and says the vault could not be read.
  case failed
}

/// The four Keychain calls the document makes, so that the tests can answer for the Keychain. The app's are
/// `SystemKeychain`, the Security framework's own.
public protocol KeychainCalls {
  func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?)
  func add(_ attributes: [String: Any]) -> OSStatus
  func update(_ query: [String: Any], with changes: [String: Any]) -> OSStatus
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

  public func update(_ query: [String: Any], with changes: [String: Any]) -> OSStatus {
    SecItemUpdate(query as CFDictionary, changes as CFDictionary)
  }

  public func delete(_ query: [String: Any]) -> OSStatus {
    SecItemDelete(query as CFDictionary)
  }
}

/// The one Keychain item that holds the Macs this phone is paired with (docs/ios-design.md, question 2): a document
/// the page writes and reads whole (apps/phone/src/keychain.ts), with each Mac's K, door token and ids. The page holds
/// K only as a key it cannot read back; this item is the one place its bytes rest.
///
/// The item is readable only while the phone is unlocked, only on this device (never in a backup or another device's
/// keychain), and only after Face ID or the passcode. One `LAContext` is kept for the app's life and handed to every
/// call, so the person unlocks it once a launch: the first read asks, and writing after a pairing asks nothing more.
public final class KeychainDocument {
  // The app's bundle ID, which is the usual name for an app's own item.
  public static let service = "xyz.manut.ios"
  public static let account = "machines"
  public static let accessible = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
  public static let presence: SecAccessControlCreateFlags = .userPresence

  public let context: LAContext
  private let calls: KeychainCalls
  private let makeAccess: (CFString, SecAccessControlCreateFlags) -> SecAccessControl?
  // The page's calls arrive on Tauri's own queue; one at a time keeps a write from passing a read that waits on Face ID.
  private let lock = NSLock()

  public init(
    calls: KeychainCalls = SystemKeychain(),
    context: LAContext = LAContext(),
    makeAccess: @escaping (CFString, SecAccessControlCreateFlags) -> SecAccessControl? = { accessible, flags in
      SecAccessControlCreateWithFlags(nil, accessible, flags, nil)
    }
  ) {
    self.calls = calls
    self.context = context
    self.makeAccess = makeAccess
  }

  /// The attributes that name the item, in every call. It is never synchronized to iCloud.
  private var item: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.service,
      kSecAttrAccount as String: Self.account,
      kSecUseDataProtectionKeychain as String: true,
      kSecAttrSynchronizable as String: false,
    ]
  }

  /// The document, or nil when nothing is kept yet. `reason` is what the Face ID sheet says, in the page's words.
  public func read(reason: String) throws -> String? {
    lock.lock()
    defer { lock.unlock() }
    context.localizedReason = reason
    var query = item
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecUseAuthenticationContext as String] = context
    let (status, data) = calls.copyMatching(query)
    switch status {
    case errSecSuccess:
      guard let data, let text = String(data: data, encoding: .utf8) else { throw VaultError.failed }
      return text
    case errSecItemNotFound:
      return nil
    default:
      throw Self.error(status)
    }
  }

  /// Keeps `document` whole, in place of what was kept. The first write adds the item with its protection; later ones
  /// change only its data, so the protection the item was made with stays.
  public func write(_ document: String) throws {
    lock.lock()
    defer { lock.unlock() }
    let change = [kSecValueData as String: Data(document.utf8)]
    var query = item
    query[kSecUseAuthenticationContext as String] = context
    let updated = calls.update(query, with: change)
    if updated == errSecSuccess { return }
    guard updated == errSecItemNotFound else { throw Self.error(updated) }
    // Never kept without its protection: no access control, no item.
    guard let access = makeAccess(Self.accessible, Self.presence) else { throw VaultError.failed }
    var attributes = item
    attributes[kSecValueData as String] = change[kSecValueData as String]
    attributes[kSecAttrAccessControl as String] = access
    let added = calls.add(attributes)
    if added == errSecSuccess { return }
    // An item that appeared between the two calls is changed in place rather than refused.
    if added == errSecDuplicateItem && calls.update(query, with: change) == errSecSuccess { return }
    throw Self.error(added)
  }

  /// Removes the item. Nothing kept is not an error: the page asked for nothing to be kept, and nothing is.
  public func remove() throws {
    lock.lock()
    defer { lock.unlock() }
    let status = calls.delete(item)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Self.error(status) }
  }

  static func error(_ status: OSStatus) -> VaultError {
    switch status {
    case errSecUserCanceled: return .cancelled
    case errSecInteractionNotAllowed: return .locked
    default: return .failed
    }
  }
}
