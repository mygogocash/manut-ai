import CryptoKit
import Foundation

/// Whose copy a sealed file is: the signed-in person and the workspace it was read from. Both are bound into every seal as
/// its additional authenticated data, so a file can be opened only under the scope it was sealed for. A copy kept for one
/// person or workspace never opens as another's, even with the same key.
public struct OfflineScope: Equatable {
  public let person: String
  public let workspace: String

  public init(person: String, workspace: String) {
    self.person = person
    self.workspace = workspace
  }

  /// Ids as the API gives them: short, and with no control characters, so the bound data is the same bytes every time.
  public var valid: Bool {
    [person, workspace].allSatisfy { id in
      !id.isEmpty && id.utf8.count <= 200 && !id.unicodeScalars.contains { $0.properties.generalCategory == .control }
    }
  }

  /// The bound data: a fixed label and each id with its length in front, so no pair of ids reads as another pair (`a|b`
  /// and `a|`, `b` would otherwise be the same bytes).
  public var aad: Data {
    var data = Data("manut-offline-v1".utf8)
    for id in [person, workspace] {
      let bytes = Data(id.utf8)
      var count = UInt32(bytes.count).bigEndian
      withUnsafeBytes(of: &count) { data.append(contentsOf: $0) }
      data.append(bytes)
    }
    return data
  }
}

/// AES-256-GCM, as the desktop's cache seals its read (apps/desktop/src/runtime/http/seal.ts), with a new random 96-bit
/// nonce for every seal. A sealed file is four bytes naming the format, then the nonce, the ciphertext and the tag.
public enum Seal {
  /// The format's name at the front of a file, so a file of another kind is refused before any work.
  static let magic = Data("MNO1".utf8)
  /// What a seal adds to the bytes it seals: the name, the 12-byte nonce and the 16-byte tag.
  public static let overhead = magic.count + 12 + 16

  public static func seal(_ plain: Data, scope: OfflineScope, key: SymmetricKey) throws -> Data {
    let box = try AES.GCM.seal(plain, using: key, nonce: AES.GCM.Nonce(), authenticating: scope.aad)
    guard let combined = box.combined else { throw OfflineError.failed }
    return magic + combined
  }

  /// The bytes a seal kept, or nil when the file is not one, was changed, or was sealed for another scope or key: all of
  /// them read the same, as nothing to show.
  public static func open(_ sealed: Data, scope: OfflineScope, key: SymmetricKey) -> Data? {
    guard sealed.count >= overhead, sealed.prefix(magic.count) == magic else { return nil }
    guard let box = try? AES.GCM.SealedBox(combined: sealed.dropFirst(magic.count)) else { return nil }
    return try? AES.GCM.open(box, using: key, authenticating: scope.aad)
  }
}
