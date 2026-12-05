import OfflineCore
import Tauri
import UIKit
import WebKit

struct ReasonArgs: Decodable {
  /// What the Face ID sheet says, in the page's words.
  let reason: String
}

struct ScopeArgs: Decodable {
  let reason: String
  let person: String
  let workspace: String
}

struct PutArgs: Decodable {
  let reason: String
  let person: String
  let workspace: String
  let entries: [OfflineEntry]
  /// When the page read them, in milliseconds: the "as of" the offline page shows.
  let now: Double
}

struct ReadAnswer: Encodable {
  let snapshot: OfflineSnapshot?
}

/// The page's sealed offline copy (apps/phone/src/offline.ts): its switch, what it holds, Clear, and the read the offline
/// page shows. The seal, the Keychain key and the cap are `OfflineCopy` (OfflineCore); this is the thin part Tauri calls.
/// Tauri calls each command on its own queue, never the main one, so a call that waits on Face ID holds up nothing on the
/// screen. The key never leaves this side: the page hands over what it read and gets back what was kept, and nothing
/// here sends anything anywhere.
class OfflinePlugin: Plugin {
  private let keys = KeychainSealKey()
  private lazy var copy = OfflineCopy(file: OfflineCopy.defaultFile(), keys: keys, toggle: DefaultsSwitch())

  @objc public func status(_ invoke: Invoke) {
    invoke.resolve(copy.status())
  }

  @objc public func turnOn(_ invoke: Invoke) {
    run(invoke) {
      let args = try invoke.parseArgs(ReasonArgs.self)
      self.keys.context.localizedReason = args.reason
      return try self.copy.turnOn()
    }
  }

  @objc public func turnOff(_ invoke: Invoke) {
    run(invoke) { try self.copy.turnOff() }
  }

  @objc public func clear(_ invoke: Invoke) {
    run(invoke) { try self.copy.clear() }
  }

  @objc public func put(_ invoke: Invoke) {
    run(invoke) {
      let args = try invoke.parseArgs(PutArgs.self)
      self.keys.context.localizedReason = args.reason
      return try self.copy.put(args.entries, scope: OfflineScope(person: args.person, workspace: args.workspace), now: args.now)
    }
  }

  @objc public func read(_ invoke: Invoke) {
    run(invoke) {
      let args = try invoke.parseArgs(ScopeArgs.self)
      self.keys.context.localizedReason = args.reason
      return ReadAnswer(snapshot: try self.copy.read(scope: OfflineScope(person: args.person, workspace: args.workspace)))
    }
  }

  /// The page reads the code alone (`off`, `cancelled`, `locked`, `invalid` or `failed`); no Keychain status, path or
  /// byte of the copy reaches it in a refusal.
  private func run<T: Encodable>(_ invoke: Invoke, _ work: () throws -> T) {
    do {
      invoke.resolve(try work())
    } catch {
      let code = (error as? OfflineError ?? .failed).rawValue
      invoke.reject(code, code: code)
    }
  }
}

@_cdecl("init_plugin_offline")
public func initPlugin() -> Plugin {
  return OfflinePlugin()
}
