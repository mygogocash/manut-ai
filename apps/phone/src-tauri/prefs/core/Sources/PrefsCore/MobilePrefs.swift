import CoreFoundation
import Foundation

/// Why a preferences call was refused by the native plugin. Only these small fixed codes ever return to the page so raw
/// input or storage errors never leak back across the bridge.
public enum PrefsError: String, Error, Equatable {
  /// The JSON document failed allowlist, type, pattern, count, or byte-size validation; nothing was written.
  case invalid
  /// Encoding the canonical document failed unexpectedly.
  case failed
}

/// Allowed color-scheme choices persisted outside the incognito WebView so first paint matches the person's choice.
public enum MobileTheme: String, CaseIterable, Equatable, Sendable {
  case system
  case light
  case dark
}

/// Allowed typography scale choices for mobile screens.
public enum MobileTextSize: String, CaseIterable, Equatable, Sendable {
  case small
  case medium
  case large
  case largest
}

/// Fixed allowlist of More-hub destinations a person may pin into the two extra bottom-bar slots.
public enum PinnableTab: String, CaseIterable, Equatable, Hashable, Sendable {
  case needs
  case team
  case projects
  case scheduled
  case code
  case plugins
  case customize
  case machines
  case activity
  case shops
}

/// Strictly allowlisted non-secret UI preferences (item 335c). This struct holds display and pin choices only: never
/// tokens, credentials, pairing keys, or chat words, so it may live in iOS UserDefaults without triggering Face ID.
public struct MobilePrefs: Equatable, Sendable {
  public static let maxPinnedTabs = 2
  public static let maxPinnedIds = 20
  public static let maxPinnedIdLength = 80
  /// Workspace identifier length cap matching the chat-link grammar (`^[A-Za-z0-9._:-]{1,128}$`).
  public static let maxWorkspaceIdLength = 128
  /// Hard byte ceiling checked before JSON parsing so oversized blobs are rejected immediately.
  public static let maxPayloadBytes = 4096

  public static let allowedKeys: Set<String> = [
    "theme",
    "oledDark",
    "textSize",
    "pinnedTabs",
    "pinnedIds",
    "tabLabels",
    "activeWorkspace",
  ]

  public static let defaults = MobilePrefs(
    theme: .system,
    oledDark: false,
    textSize: .medium,
    pinnedTabs: [],
    pinnedIds: [],
    tabLabels: false,
    activeWorkspace: nil
  )

  public let theme: MobileTheme
  public let oledDark: Bool
  public let textSize: MobileTextSize
  public let pinnedTabs: [PinnableTab]
  public let pinnedIds: [String]
  public let tabLabels: Bool
  /// Opaque ASCII id of the workspace chosen in Settings, or nil for the default. Never a name or credential.
  public let activeWorkspace: String?

  /// Constructs a validated value: pinned tabs are deduplicated and capped to `maxPinnedTabs`, pinned IDs are
  /// filtered to opaque ASCII identifiers, deduplicated, and capped to `maxPinnedIds`, and `activeWorkspace` is kept
  /// only when it matches `isValidWorkspaceId`.
  public init(
    theme: MobileTheme = .system,
    oledDark: Bool = false,
    textSize: MobileTextSize = .medium,
    pinnedTabs: [PinnableTab] = [],
    pinnedIds: [String] = [],
    tabLabels: Bool = false,
    activeWorkspace: String? = nil
  ) {
    self.theme = theme
    self.oledDark = oledDark
    self.textSize = textSize
    self.pinnedTabs = Self.dedupeTabs(pinnedTabs)
    self.pinnedIds = Self.dedupeIds(pinnedIds)
    self.tabLabels = tabLabels
    self.activeWorkspace = activeWorkspace.flatMap { Self.isValidWorkspaceId($0) ? $0 : nil }
  }

  /// Checks `^[A-Za-z0-9:_-]{1,80}$` at the UTF-8 byte level so spaces, Unicode chat text, punctuation, URLs, and
  /// oversized strings are always rejected without depending on locale or regex normalization.
  public static func isValidPinnedId(_ value: String) -> Bool {
    let bytes = value.utf8
    guard !bytes.isEmpty && bytes.count <= maxPinnedIdLength else { return false }
    for byte in bytes {
      let isUpper = byte >= 0x41 && byte <= 0x5A
      let isLower = byte >= 0x61 && byte <= 0x7A
      let isDigit = byte >= 0x30 && byte <= 0x39
      let isPunct = byte == 0x3A || byte == 0x5F || byte == 0x2D
      if !(isUpper || isLower || isDigit || isPunct) {
        return false
      }
    }
    return true
  }

  /// Checks `^[A-Za-z0-9._:-]{1,128}$` at the UTF-8 byte level so every valid workspace id (including dotted ids up to
  /// 128 chars) round-trips while spaces, slashes, URLs, Unicode chat words, and oversized strings are rejected.
  public static func isValidWorkspaceId(_ value: String) -> Bool {
    let bytes = value.utf8
    guard !bytes.isEmpty && bytes.count <= maxWorkspaceIdLength else { return false }
    for byte in bytes {
      let isUpper = byte >= 0x41 && byte <= 0x5A
      let isLower = byte >= 0x61 && byte <= 0x7A
      let isDigit = byte >= 0x30 && byte <= 0x39
      let isPunct = byte == 0x2E || byte == 0x3A || byte == 0x5F || byte == 0x2D
      if !(isUpper || isLower || isDigit || isPunct) {
        return false
      }
    }
    return true
  }

  private static func dedupeTabs(_ tabs: [PinnableTab]) -> [PinnableTab] {
    var seen = Set<PinnableTab>()
    var out: [PinnableTab] = []
    out.reserveCapacity(min(tabs.count, maxPinnedTabs))
    for tab in tabs {
      guard seen.insert(tab).inserted else { continue }
      out.append(tab)
      if out.count == maxPinnedTabs { break }
    }
    return out
  }

  private static func dedupeIds(_ ids: [String]) -> [String] {
    var seen = Set<String>()
    var out: [String] = []
    out.reserveCapacity(min(ids.count, maxPinnedIds))
    for id in ids {
      guard isValidPinnedId(id), seen.insert(id).inserted else { continue }
      out.append(id)
      if out.count == maxPinnedIds { break }
    }
    return out
  }
}

/// Fail-closed JSON codec for `MobilePrefs`. Writes use `decodeStrict` so unknown keys, wrong types, duplicates, or
/// oversized values are rejected before anything touches storage; reads use `decodeSanitized` so corrupted or older
/// stored data recovers safely to defaults without leaking unknown keys.
public enum PrefsCodec {
  private struct WirePrefs: Encodable {
    let activeWorkspace: String?
    let theme: String
    let oledDark: Bool
    let textSize: String
    let pinnedTabs: [String]
    let pinnedIds: [String]
    let tabLabels: Bool

    private enum CodingKeys: String, CodingKey {
      case activeWorkspace, oledDark, pinnedIds, pinnedTabs, tabLabels, textSize, theme
    }

    /// Always encodes `activeWorkspace` (as JSON null when nil) so canonical output matches `serializeMobilePrefs`
    /// key-for-key across Swift and TypeScript.
    func encode(to encoder: Encoder) throws {
      var container = encoder.container(keyedBy: CodingKeys.self)
      try container.encode(activeWorkspace, forKey: .activeWorkspace)
      try container.encode(oledDark, forKey: .oledDark)
      try container.encode(pinnedIds, forKey: .pinnedIds)
      try container.encode(pinnedTabs, forKey: .pinnedTabs)
      try container.encode(tabLabels, forKey: .tabLabels)
      try container.encode(textSize, forKey: .textSize)
      try container.encode(theme, forKey: .theme)
    }
  }

  /// Encodes only the seven allowlisted fields in sorted key order. Raw caller strings never bypass this encoder.
  public static func encode(_ prefs: MobilePrefs) throws -> String {
    let wire = WirePrefs(
      activeWorkspace: prefs.activeWorkspace,
      theme: prefs.theme.rawValue,
      oledDark: prefs.oledDark,
      textSize: prefs.textSize.rawValue,
      pinnedTabs: prefs.pinnedTabs.map(\.rawValue),
      pinnedIds: prefs.pinnedIds,
      tabLabels: prefs.tabLabels
    )
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    guard let data = try? encoder.encode(wire),
      data.count <= MobilePrefs.maxPayloadBytes,
      let text = String(data: data, encoding: .utf8)
    else {
      throw PrefsError.failed
    }
    return text
  }

  /// Strictly validates a JSON object before writing. Any unknown key, non-boolean number, invalid enum, duplicate pin,
  /// over-limit array, non-matching ID, or oversized payload throws `PrefsError.invalid`.
  public static func decodeStrict(_ json: String) throws -> MobilePrefs {
    guard let data = json.data(using: .utf8),
      !data.isEmpty,
      data.count <= MobilePrefs.maxPayloadBytes
    else {
      throw PrefsError.invalid
    }
    guard let raw = try? JSONSerialization.jsonObject(with: data, options: []),
      let dict = raw as? [String: Any]
    else {
      throw PrefsError.invalid
    }

    for key in dict.keys where !MobilePrefs.allowedKeys.contains(key) {
      throw PrefsError.invalid
    }

    let theme: MobileTheme
    if let value = dict["theme"] {
      guard let text = value as? String, let parsed = MobileTheme(rawValue: text) else {
        throw PrefsError.invalid
      }
      theme = parsed
    } else {
      theme = MobilePrefs.defaults.theme
    }

    let oledDark: Bool
    if let value = dict["oledDark"] {
      guard let flag = strictBool(value) else { throw PrefsError.invalid }
      oledDark = flag
    } else {
      oledDark = MobilePrefs.defaults.oledDark
    }

    let textSize: MobileTextSize
    if let value = dict["textSize"] {
      guard let text = value as? String, let parsed = MobileTextSize(rawValue: text) else {
        throw PrefsError.invalid
      }
      textSize = parsed
    } else {
      textSize = MobilePrefs.defaults.textSize
    }

    let pinnedTabs: [PinnableTab]
    if let value = dict["pinnedTabs"] {
      guard let items = value as? [Any], items.count <= MobilePrefs.maxPinnedTabs else {
        throw PrefsError.invalid
      }
      var seen = Set<PinnableTab>()
      var out: [PinnableTab] = []
      for item in items {
        guard let text = item as? String,
          let tab = PinnableTab(rawValue: text),
          seen.insert(tab).inserted
        else {
          throw PrefsError.invalid
        }
        out.append(tab)
      }
      pinnedTabs = out
    } else {
      pinnedTabs = MobilePrefs.defaults.pinnedTabs
    }

    let pinnedIds: [String]
    if let value = dict["pinnedIds"] {
      guard let items = value as? [Any], items.count <= MobilePrefs.maxPinnedIds else {
        throw PrefsError.invalid
      }
      var seen = Set<String>()
      var out: [String] = []
      for item in items {
        guard let text = item as? String,
          MobilePrefs.isValidPinnedId(text),
          seen.insert(text).inserted
        else {
          throw PrefsError.invalid
        }
        out.append(text)
      }
      pinnedIds = out
    } else {
      pinnedIds = MobilePrefs.defaults.pinnedIds
    }

    let tabLabels: Bool
    if let value = dict["tabLabels"] {
      guard let flag = strictBool(value) else { throw PrefsError.invalid }
      tabLabels = flag
    } else {
      tabLabels = MobilePrefs.defaults.tabLabels
    }

    let activeWorkspace: String?
    if let value = dict["activeWorkspace"] {
      if value is NSNull {
        activeWorkspace = nil
      } else if let text = value as? String, MobilePrefs.isValidWorkspaceId(text) {
        activeWorkspace = text
      } else {
        throw PrefsError.invalid
      }
    } else {
      activeWorkspace = MobilePrefs.defaults.activeWorkspace
    }

    return MobilePrefs(
      theme: theme,
      oledDark: oledDark,
      textSize: textSize,
      pinnedTabs: pinnedTabs,
      pinnedIds: pinnedIds,
      tabLabels: tabLabels,
      activeWorkspace: activeWorkspace
    )
  }

  /// Fail-closed sanitizer for reads from persistent storage. Unknown keys and invalid entries are stripped, invalid
  /// fields fall back to defaults, and malformed or oversized payloads return `MobilePrefs.defaults`.
  public static func decodeSanitized(_ json: String) -> MobilePrefs {
    guard let data = json.data(using: .utf8),
      !data.isEmpty,
      data.count <= MobilePrefs.maxPayloadBytes,
      let raw = try? JSONSerialization.jsonObject(with: data, options: []),
      let dict = raw as? [String: Any]
    else {
      return .defaults
    }

    let theme = (dict["theme"] as? String).flatMap(MobileTheme.init(rawValue:)) ?? MobilePrefs.defaults.theme
    let oledDark = dict["oledDark"].flatMap(strictBool) ?? MobilePrefs.defaults.oledDark
    let textSize = (dict["textSize"] as? String).flatMap(MobileTextSize.init(rawValue:)) ?? MobilePrefs.defaults.textSize
    let tabLabels = dict["tabLabels"].flatMap(strictBool) ?? MobilePrefs.defaults.tabLabels

    var pinnedTabs: [PinnableTab] = []
    if let items = dict["pinnedTabs"] as? [Any] {
      for item in items {
        if let text = item as? String, let tab = PinnableTab(rawValue: text) {
          pinnedTabs.append(tab)
        }
      }
    }

    var pinnedIds: [String] = []
    if let items = dict["pinnedIds"] as? [Any] {
      for item in items {
        if let text = item as? String, MobilePrefs.isValidPinnedId(text) {
          pinnedIds.append(text)
        }
      }
    }

    let activeWorkspace: String?
    if let text = dict["activeWorkspace"] as? String, MobilePrefs.isValidWorkspaceId(text) {
      activeWorkspace = text
    } else {
      activeWorkspace = MobilePrefs.defaults.activeWorkspace
    }

    return MobilePrefs(
      theme: theme,
      oledDark: oledDark,
      textSize: textSize,
      pinnedTabs: pinnedTabs,
      pinnedIds: pinnedIds,
      tabLabels: tabLabels,
      activeWorkspace: activeWorkspace
    )
  }

  /// Distinguishes real JSON booleans from integer numbers (`0` / `1`), because Foundation's JSONSerialization bridges
  /// both to `NSNumber`.
  private static func strictBool(_ value: Any) -> Bool? {
    guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else {
      return nil
    }
    return number.boolValue
  }
}
