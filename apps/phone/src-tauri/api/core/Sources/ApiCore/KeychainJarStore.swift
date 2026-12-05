import Foundation
import Security

/// The four Keychain calls the jar's item needs, so that the tests can answer for the Keychain. The app's are
/// `SystemKeychain`, the Security framework's own. (The vault has the same four in VaultCore; the two packages stay
/// apart so neither plugin links the other.)
public protocol KeychainCalls: Sendable {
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

/// The Keychain item that keeps the owner's web session between launches: one generic password, readable only while the
/// phone is unlocked and only on this device (never in a backup, never synchronized), and with no Face ID, as the web
/// app's cookies ask for none in a browser (docs/decisions/341a-phone-api.md says how to add it).
public struct KeychainJarStore: JarStore {
  public static let service = "xyz.manut.ios.api"
  public static let account = "web-session"
  public static let accessible = kSecAttrAccessibleWhenUnlockedThisDeviceOnly

  private let calls: KeychainCalls

  public init(calls: KeychainCalls = SystemKeychain()) {
    self.calls = calls
  }

  private var item: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.service,
      kSecAttrAccount as String: Self.account,
      kSecUseDataProtectionKeychain as String: true,
      kSecAttrSynchronizable as String: false,
    ]
  }

  public func load() throws -> Data? {
    var query = item
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    let (status, data) = calls.copyMatching(query)
    switch status {
    case errSecSuccess: return data
    case errSecItemNotFound: return nil
    default: throw ApiRefusal.failed
    }
  }

  /// The first save adds the item with its protection; later ones change only its data, so that protection stays.
  public func save(_ data: Data) throws {
    let change = [kSecValueData as String: data]
    let updated = calls.update(item, with: change)
    if updated == errSecSuccess { return }
    guard updated == errSecItemNotFound else { throw ApiRefusal.failed }
    var attributes = item
    attributes[kSecValueData as String] = data
    attributes[kSecAttrAccessible as String] = Self.accessible
    let added = calls.add(attributes)
    if added == errSecSuccess { return }
    // An item that appeared between the two calls is changed in place rather than refused.
    if added == errSecDuplicateItem && calls.update(item, with: change) == errSecSuccess { return }
    throw ApiRefusal.failed
  }

  /// Nothing kept is not an error: the jar is empty either way.
  public func remove() throws {
    let status = calls.delete(item)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw ApiRefusal.failed }
  }
}
