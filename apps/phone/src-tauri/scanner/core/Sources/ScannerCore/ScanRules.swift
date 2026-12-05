import Foundation

/// What a scan answers the page, as the page reads it (apps/phone/src/scanner.ts): the code's text, "cancelled" when the
/// person pressed Cancel, or "refused" when iOS says the camera is not allowed.
public enum ScanAnswer: Equatable {
  case text(String)
  case cancelled
  case refused

  /// The JSON object the plugin resolves with. Exactly one key each, so the page can tell the three apart.
  public var json: [String: Any] {
    switch self {
    case .text(let text): return ["text": text]
    case .cancelled: return ["cancelled": true]
    case .refused: return ["refused": true]
    }
  }
}

public enum ScanRules {
  /// The longest text the page reads as a pairing link: `MAX_LINK_CHARS` in packages/remote-channel/src/offer.ts, which
  /// counts UTF-16 code units as JavaScript's `length` does. A longer code cannot be a pairing link, so the reader
  /// ignores it and keeps looking rather than hand the page a text it would refuse.
  public static let maxLinkChars = 4_096

  /// Whether one code's text is worth handing the page: not empty (or only spaces), and no longer than a pairing link.
  public static func acceptable(_ text: String) -> Bool {
    !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && text.utf16.count <= maxLinkChars
  }

  /// The text to answer with from the codes in one frame: the first that is acceptable, or nil to keep scanning. One
  /// frame can hold several codes (a poster, a screen of a screen); the first the camera reports wins, and none is read
  /// as a link here, only measured.
  public static func firstAcceptable(_ codes: [String?]) -> String? {
    codes.lazy.compactMap { $0 }.first(where: acceptable)
  }
}
