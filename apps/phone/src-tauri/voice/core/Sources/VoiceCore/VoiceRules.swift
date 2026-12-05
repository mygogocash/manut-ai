import Foundation

/// The languages a person may speak, as the Speech framework names them: Thai and English, the two the owner asked for,
/// and the same two the Mac's shell takes (apps/desktop/src-tauri/src/voice.rs `LANGS`, @manut/voice `SPOKEN`).
public enum VoiceLanguages {
  public static let offered = ["th-TH", "en-US"]

  /// One of the languages offered; anything else is refused before a recognizer is made.
  public static func ok(_ lang: String) -> Bool { offered.contains(lang) }

  /// The same locale whatever its separator: the framework lists `th-TH` where a `Locale` may say `th_TH`.
  public static func same(_ a: String, _ b: String) -> Bool {
    a.replacingOccurrences(of: "_", with: "-").caseInsensitiveCompare(b.replacingOccurrences(of: "_", with: "-")) == .orderedSame
  }
}

/// Whether the person let this app use the microphone or speech recognition, as iOS keeps it, in the page's words
/// (@manut/voice `Access`).
public enum Access: String, Codable, Equatable, Sendable {
  case notAsked, allowed, denied, restricted

  /// `SFSpeechRecognizerAuthorizationStatus`: 0 not determined, 1 denied, 2 restricted, 3 authorized.
  public static func fromSpeech(_ raw: Int) -> Access {
    switch raw {
    case 3: return .allowed
    case 1: return .denied
    case 2: return .restricted
    default: return .notAsked
    }
  }

  /// `AVAudioApplication.recordPermission`, as the plugin reads it: never asked, refused or given. iOS keeps no
  /// "restricted" for the microphone.
  public enum Record: Sendable { case undetermined, denied, granted }

  public static func fromRecord(_ record: Record) -> Access {
    switch record {
    case .granted: return .allowed
    case .denied: return .denied
    case .undetermined: return .notAsked
    }
  }
}

/// What this phone can do for one language, read without asking the person anything (@manut/voice `HearStatus`).
public struct Status: Codable, Equatable, Sendable {
  public let lang: String
  /// The Speech framework lists the language at all.
  public let supported: Bool
  /// It can recognize it right now (one that needs Apple's servers is not, offline).
  public let available: Bool
  /// It can recognize it on this phone, with no audio sent anywhere.
  public let onDevice: Bool
  public let speech: Access
  public let mic: Access

  public init(lang: String, supported: Bool, available: Bool, onDevice: Bool, speech: Access, mic: Access) {
    self.lang = lang
    self.supported = supported
    self.available = available
    self.onDevice = onDevice
    self.speech = speech
    self.mic = mic
  }
}

/// Where one recognition runs: on this phone (`requiresOnDeviceRecognition`, honored because the recognizer supports
/// it), or on Apple's servers, which the person said yes to.
public enum Route: String, Codable, Equatable, Sendable {
  case onDevice, apple
}

/// Why listening cannot start, as the page reads it (@manut/voice `Refusal`).
public enum Refusal: String, Error, Equatable, Sendable {
  case unsupported
  case micDenied = "mic-denied"
  case speechDenied = "speech-denied"
  case appleNotAllowed = "apple-not-allowed"
  case unavailable, input, busy
}

/// Whether a recognition may start, and where, once both permissions were asked for. The page decided the same before
/// (@manut/voice `decide`), and this answers again whatever the page did, as the Mac's shell does (`may_listen`): audio
/// leaves the phone only for a language it cannot recognize itself, and only with the person's yes (`apple`). The order
/// is the person's: a language this phone cannot do at all, then their own no to iOS, then a language that needs
/// Apple's servers without their yes, then a recognizer that cannot work right now.
public func mayListen(_ s: Status, apple: Bool) -> Result<Route, Refusal> {
  guard VoiceLanguages.ok(s.lang), s.supported else { return .failure(.unsupported) }
  guard s.mic == .allowed else { return .failure(.micDenied) }
  guard s.speech == .allowed else { return .failure(.speechDenied) }
  let route: Route
  if s.onDevice {
    route = .onDevice
  } else if apple {
    route = .apple
  } else {
    return .failure(.appleNotAllowed)
  }
  guard s.available else { return .failure(.unavailable) }
  return .success(route)
}

/// The recognizer's own error as the page reads it: its kind alone, never its message, which could carry what was heard.
public func failureCode(domain: String, code: Int) -> String { "failed:\(domain):\(code)" }

/// What one recognition tells the page that started it, on the channel that page gave `listen`: its words as they come,
/// then its end, on the one channel and in order (@manut/voice reads them in apps/phone/src/voice.ts).
public enum Said: Encodable, Equatable, Sendable {
  case heard(id: UInt32, text: String, final: Bool)
  case ended(id: UInt32, error: String?)

  private enum Keys: String, CodingKey { case kind, id, text, final, error }

  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: Keys.self)
    switch self {
    case let .heard(id, text, final):
      try c.encode("heard", forKey: .kind)
      try c.encode(id, forKey: .id)
      try c.encode(text, forKey: .text)
      try c.encode(final, forKey: .final)
    case let .ended(id, error):
      try c.encode("ended", forKey: .kind)
      try c.encode(id, forKey: .id)
      // `null` when it simply ended, so the page reads no error
      try c.encode(error, forKey: .error)
    }
  }
}

/// The one recognition that may run, by id. A recognition's words reach the page only while it is the live one, so a
/// stop or a cancel ends them at once, whatever the recognizer still reports afterwards.
public struct Recognitions: Sendable {
  private var next: UInt32 = 1
  public private(set) var live: UInt32?

  public init() {}

  /// A new recognition's id, or `busy` while one runs.
  public mutating func begin() -> Result<UInt32, Refusal> {
    if live != nil { return .failure(.busy) }
    let id = next
    next = next == UInt32.max ? 1 : next + 1
    live = id
    return .success(id)
  }

  public func isLive(_ id: UInt32) -> Bool { live == id }

  /// Ends `id` if it is the live one; whether it was.
  public mutating func end(_ id: UInt32) -> Bool {
    guard live == id else { return false }
    live = nil
    return true
  }
}

/// Reading aloud's turns: each `speak` is a turn, and `hush` or a newer `speak` ends the one before, so its `done` never
/// reaches the page (@manut/voice `Mouth`: after `cancel`, `done` does not come).
public struct Readings: Sendable {
  private var turn: UInt64 = 0
  /// The utterances of the current turn still to be finished.
  public private(set) var left = 0

  public init() {}

  public mutating func begin(parts: Int) -> UInt64 {
    turn += 1
    left = parts
    return turn
  }

  public mutating func hush() {
    turn += 1
    left = 0
  }

  /// One utterance of turn `of` finished; true when it was the current turn's last, so `done` goes to the page once.
  public mutating func finished(of: UInt64) -> Bool {
    guard of == turn, left > 0 else { return false }
    left -= 1
    return left == 0
  }

  public func isCurrent(_ of: UInt64) -> Bool { of == turn }
}

/// The pieces of an answer the page sends to read aloud: blank ones are dropped, and at most 64 of at most 1000
/// characters each are taken, so a page cannot queue the voice for an hour (the page cuts answers at 220, `chunks`).
public func readableParts(_ parts: [String]) -> [String] {
  parts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.prefix(64).map { String($0.prefix(1000)) }
}
