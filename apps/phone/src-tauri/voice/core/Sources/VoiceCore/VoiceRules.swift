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

/// Normalizes a caller-provided start token so blank strings cannot collide or occupy the early-cancel buffer.
private func normalizeToken(_ token: String?) -> String? {
  guard let trimmed = token?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
  return trimmed
}

/// Why a new recognition attempt did not begin.
public enum BeginFailure: Error, Equatable, Sendable {
  /// Another recognition is already starting or capturing.
  case busy
  /// This start's token was already cancelled before `listen` reached the main queue.
  case aborted
}

/// What `stop` must do on the main queue for the matching recognition, if any.
public enum StopAction: Equatable, Sendable {
  /// Nothing matched: the recognition already ended, or the call named an older generation.
  case none
  /// A pending start was cancelled before audio capture began; reject its pending `listen` call with `"aborted"`.
  case cancelPending(id: UInt32)
  /// A live recognition must stop capturing (finish for last words when `cancel` is false, or drop at once when true).
  case stopLive(id: UInt32, cancel: Bool)
}

/// Result of a recognition that reached live capture.
public struct StartedListen: Equatable, Sendable {
  public let id: UInt32
  public let route: Route

  public init(id: UInt32, route: Route) {
    self.id = id
    self.route = route
  }
}

/// Why `ListenCoordinator.begin` did not reach live capture.
public enum StartFailure: Error, Equatable, Sendable {
  case refusal(Refusal)
  case aborted

  /// The code sent to the page (`Refusal` raw value, or `"aborted"` when the pending start was cancelled).
  public var code: String {
    switch self {
    case let .refusal(why): return why.rawValue
    case .aborted: return "aborted"
    }
  }
}

/// How a live or newly created capture object is torn down when it ends.
public enum CaptureTeardown: Equatable, Sendable {
  /// Stop the audio engine and tap, finish the recognition task, and keep reporting until the final result arrives.
  case finish
  /// Stop the audio engine and tap, send `.ended` on the channel, mute further callbacks, and cancel the task.
  case cancelLive
  /// Tear down an engine or task that was aborted before `listen` resolved, without sending `.ended`.
  case abortUnpublished
}

/// The one recognition that may start or run, by monotonic generation id and optional caller start token.
/// Tracking the starting phase closes the pending-listen window (item 346c): a cancel arriving while `listen` is
/// waiting on permissions, audio session activation or IPC transit aborts that exact start without touching any newer
/// recognition.
public struct Recognitions: Sendable {
  /// Named cap on tokens cancelled before their `listen` reached the main queue, so orphaned cancels cannot grow memory
  /// without bound; when full, the oldest entry is dropped.
  public static let maxEarlyCancelled = 64
  /// Named cap on recently settled tokens remembered so a late cancel after startup already finished does not re-enter
  /// `earlyCancelled`; when full, the oldest entry is dropped.
  public static let maxSettledTokens = 64

  private enum Phase: Equatable, Sendable {
    case idle
    case starting(id: UInt32, token: String?)
    case live(id: UInt32, token: String?)
  }

  private var next: UInt32 = 1
  private var phase: Phase = .idle
  private var earlyCancelled: [String] = []
  private var settledTokens: [String] = []

  public init() {}

  /// The id of the recognition currently capturing audio, if any.
  public var live: UInt32? {
    if case let .live(id, _) = phase { return id }
    return nil
  }

  /// The id of the recognition currently starting (before audio capture is live), if any.
  public var pending: UInt32? {
    if case let .starting(id, _) = phase { return id }
    return nil
  }

  /// Reserves a new monotonic recognition id in the starting phase, or fails with `.aborted` (if `token` was already
  /// cancelled before `listen` arrived) or `.busy` (if another recognition is already starting or live).
  public mutating func beginStart(token: String? = nil) -> Result<UInt32, BeginFailure> {
    let clean = normalizeToken(token)
    // Check early cancellations before busy so a stale cancelled start arriving after a newer listen started is cleanly
    // aborted and evicted without leaving its token behind or disturbing the newer recognition.
    if let t = clean, let idx = earlyCancelled.firstIndex(of: t) {
      earlyCancelled.remove(at: idx)
      recordSettled(t)
      return .failure(.aborted)
    }
    guard phase == .idle else { return .failure(.busy) }
    let id = next
    next = next == UInt32.max ? 1 : next + 1
    phase = .starting(id: id, token: clean)
    return .success(id)
  }

  /// Records that `token` was aborted before `beginStart` reserved an id (for example through the cross-queue abort
  /// mailbox), so a delayed main-queue `stop` for that token does not re-record it as an early cancel.
  public mutating func recordAborted(token: String?) {
    guard let clean = normalizeToken(token) else { return }
    if let idx = earlyCancelled.firstIndex(of: clean) { earlyCancelled.remove(at: idx) }
    recordSettled(clean)
  }

  /// Promotes a starting recognition `id` to live capture once audio has started. Returns false if `id` was cancelled
  /// or replaced meanwhile.
  public mutating func activate(_ id: UInt32) -> Bool {
    guard case let .starting(current, token) = phase, current == id else { return false }
    phase = .live(id: current, token: token)
    return true
  }

  public func isStarting(_ id: UInt32) -> Bool { pending == id }

  public func isLive(_ id: UInt32) -> Bool { live == id }

  /// Handles a `stop` command identified by recognition `id`, start `token`, or both.
  /// A cancel for an unseen token (with no `id`) is remembered in `earlyCancelled` in case `stop` beat `listen` onto
  /// the main queue.
  public mutating func stop(id: UInt32? = nil, token: String? = nil, keep: Bool) -> StopAction {
    let clean = normalizeToken(token)
    switch phase {
    case let .starting(currentId, currentToken) where matches(currentId: currentId, currentToken: currentToken, id: id, token: clean):
      phase = .idle
      if let t = currentToken { recordSettled(t) }
      return .cancelPending(id: currentId)
    case let .live(currentId, currentToken) where matches(currentId: currentId, currentToken: currentToken, id: id, token: clean):
      phase = .idle
      if let t = currentToken { recordSettled(t) }
      return .stopLive(id: currentId, cancel: !keep)
    default:
      // Only record an early cancel when `id` is absent (the start has not returned yet), `keep` is false, and this
      // token has not already settled.
      if id == nil, !keep, let t = clean, !settledTokens.contains(t), !earlyCancelled.contains(t) {
        if earlyCancelled.count >= Self.maxEarlyCancelled { earlyCancelled.removeFirst() }
        earlyCancelled.append(t)
      }
      return .none
    }
  }

  /// Ends `id` whether it is starting or live; returns whether `id` was the active entry.
  public mutating func end(_ id: UInt32) -> Bool {
    switch phase {
    case let .starting(currentId, token) where currentId == id,
         let .live(currentId, token) where currentId == id:
      phase = .idle
      if let t = token { recordSettled(t) }
      return true
    default:
      return false
    }
  }

  private func matches(currentId: UInt32, currentToken: String?, id: UInt32?, token: String?) -> Bool {
    switch (id, token) {
    case let (givenId?, givenToken?):
      return givenId == currentId && givenToken == currentToken
    case let (givenId?, nil):
      return givenId == currentId
    case let (nil, givenToken?):
      return givenToken == currentToken
    case (nil, nil):
      return false
    }
  }

  private mutating func recordSettled(_ token: String) {
    if settledTokens.contains(token) { return }
    if settledTokens.count >= Self.maxSettledTokens { settledTokens.removeFirst() }
    settledTokens.append(token)
  }
}

/// Thread-safe handoff for cancel tokens from Tauri's command queue to the main queue.
/// When `stop(keep: false)` arrives while `start` is executing blocking AVAudioSession or AVAudioEngine calls on the
/// main queue, recording the token here lets startup abort at the next checkpoint before capture begins or publishes.
public final class AbortMailbox: @unchecked Sendable {
  /// Caps retained tokens so orphaned cancels cannot grow memory without bound; when full, the oldest entry is dropped.
  public static let maxTokens = 64
  private let lock = NSLock()
  private var tokens: [String] = []

  public init() {}

  /// Records `token` as cancelled if non-empty. Duplicate tokens are ignored.
  public func mark(_ token: String?) {
    guard let clean = normalizeToken(token) else { return }
    lock.lock()
    defer { lock.unlock() }
    if tokens.contains(clean) { return }
    if tokens.count >= Self.maxTokens { tokens.removeFirst() }
    tokens.append(clean)
  }

  /// Returns whether `token` is currently marked cancelled without clearing it.
  public func isMarked(_ token: String?) -> Bool {
    guard let clean = normalizeToken(token) else { return false }
    lock.lock()
    defer { lock.unlock() }
    return tokens.contains(clean)
  }

  /// Clears `token` and returns whether it had been marked cancelled.
  public func consume(_ token: String?) -> Bool {
    guard let clean = normalizeToken(token) else { return false }
    lock.lock()
    defer { lock.unlock() }
    guard let idx = tokens.firstIndex(of: clean) else { return false }
    tokens.remove(at: idx)
    return true
  }
}

/// Coordinates one recognition across async permission prompts, audio session activation, engine startup and live
/// capture without importing AVFoundation, Speech or Tauri, so every cancellation race is tested directly in `swift test`.
///
/// All methods except `signalAbort(token:)` and `isAborted(token:)` run on the main queue. `signalAbort(token:)` may be
/// called from Tauri's command queue so a cancel arriving while the main queue is inside `AVAudioSession` or
/// `AVAudioEngine` setup is visible immediately at the next startup checkpoint.
public final class ListenCoordinator<Capture> {
  private struct PendingStart {
    let id: UInt32
    let token: String?
    let settle: (Result<StartedListen, StartFailure>) -> Void
  }

  private var book = Recognitions()
  private let aborts: AbortMailbox
  private var pending: PendingStart?
  private var live: (id: UInt32, capture: Capture)?
  private let stopCapture: (Capture, CaptureTeardown) -> Void
  private let deactivateSession: () -> Void

  public init(
    aborts: AbortMailbox = AbortMailbox(),
    stopCapture: @escaping (Capture, CaptureTeardown) -> Void,
    deactivateSession: @escaping () -> Void
  ) {
    self.aborts = aborts
    self.stopCapture = stopCapture
    self.deactivateSession = deactivateSession
  }

  /// Whether a live capture is currently active.
  public var isCapturing: Bool { live != nil }

  /// The live capture object, if any.
  public var liveCapture: Capture? { live?.capture }

  /// The id of the live recognition, if any.
  public var liveId: UInt32? { book.live }

  /// The id of the starting recognition, if any.
  public var pendingId: UInt32? { book.pending }

  /// Thread-safe: called from Tauri's command queue on `stop(keep: false)` before hopping to the main queue.
  public func signalAbort(token: String?) {
    aborts.mark(token)
  }

  /// Thread-safe: lets `startCapture` check whether `token` was aborted after `AVAudioEngine.start()` and before
  /// creating a `SFSpeechRecognitionTask`.
  public func isAborted(token: String?) -> Bool {
    aborts.isMarked(token)
  }

  /// Begins a recognition on the main queue. `askSpeech` and `askMic` must invoke their continuation on the main queue.
  /// `settle` is guaranteed to be called once for every call to `begin`.
  public func begin(
    token: String?,
    askSpeech: (@escaping () -> Void) -> Void,
    askMic: @escaping (@escaping () -> Void) -> Void,
    checkRoute: @escaping () -> Result<Route, Refusal>,
    prepareSession: @escaping () -> Bool,
    startCapture: @escaping (UInt32, Route) -> Result<Capture, StartFailure>,
    settle: @escaping (Result<StartedListen, StartFailure>) -> Void
  ) {
    if aborts.consume(token) {
      book.recordAborted(token: token)
      settle(.failure(.aborted))
      return
    }
    let id: UInt32
    switch book.beginStart(token: token) {
    case let .success(assigned):
      id = assigned
    case .failure(.busy):
      settle(.failure(.refusal(.busy)))
      return
    case .failure(.aborted):
      settle(.failure(.aborted))
      return
    }
    pending = PendingStart(id: id, token: token, settle: settle)
    askSpeech { [weak self] in
      guard let self else { return }
      guard self.book.isStarting(id) else { return }
      if self.aborts.consume(token) {
        self.abortPending(id)
        return
      }
      askMic { [weak self] in
        guard let self else { return }
        guard self.book.isStarting(id) else { return }
        if self.aborts.consume(token) {
          self.abortPending(id)
          return
        }
        self.finishStart(id: id, token: token, checkRoute: checkRoute, prepareSession: prepareSession, startCapture: startCapture)
      }
    }
  }

  /// Handles `stop` on the main queue: cancels a matching pending start immediately (rejecting its `settle`), tears down
  /// a matching live capture, or records an early cancel when `stop` beat `listen` to the main queue.
  public func stop(id: UInt32? = nil, token: String? = nil, keep: Bool) {
    // Clear any cross-queue mailbox flag for this token now that the main-queue stop has arrived.
    if !keep { _ = aborts.consume(token) }
    switch book.stop(id: id, token: token, keep: keep) {
    case .none:
      return
    case let .cancelPending(pendingId):
      if let current = takePending(pendingId) {
        current.settle(.failure(.aborted))
      }
    case let .stopLive(liveId, cancel):
      teardownLive(liveId, mode: cancel ? .cancelLive : .finish)
    }
  }

  /// Ends live recognition `id` when the recognizer itself finishes or reports an error.
  public func finishLive(_ id: UInt32) {
    stop(id: id, token: nil, keep: true)
  }

  private func finishStart(
    id: UInt32,
    token: String?,
    checkRoute: () -> Result<Route, Refusal>,
    prepareSession: () -> Bool,
    startCapture: (UInt32, Route) -> Result<Capture, StartFailure>
  ) {
    guard book.isStarting(id), let current = takePending(id) else { return }
    if aborts.consume(token) {
      _ = book.end(id)
      current.settle(.failure(.aborted))
      return
    }
    let route: Route
    switch checkRoute() {
    case let .failure(why):
      _ = aborts.consume(token)
      _ = book.end(id)
      current.settle(.failure(.refusal(why)))
      return
    case let .success(r):
      route = r
    }
    if aborts.consume(token) {
      _ = book.end(id)
      current.settle(.failure(.aborted))
      return
    }
    guard prepareSession() else {
      _ = aborts.consume(token)
      _ = book.end(id)
      current.settle(.failure(.refusal(.input)))
      return
    }
    // Check immediately after AVAudioSession activation so an abort that arrived while the main queue was blocked
    // prevents installing the microphone tap or starting AVAudioEngine.
    if aborts.consume(token) || !book.isStarting(id) {
      _ = book.end(id)
      deactivateSession()
      current.settle(.failure(.aborted))
      return
    }
    let capture: Capture
    switch startCapture(id, route) {
    case let .failure(why):
      _ = aborts.consume(token)
      _ = book.end(id)
      deactivateSession()
      current.settle(.failure(why))
      return
    case let .success(started):
      capture = started
    }
    // Final check before publishing live capture: if an abort raced in during engine or task startup, tear down
    // immediately and never resolve the pending listen call.
    if aborts.consume(token) || !book.activate(id) {
      _ = book.end(id)
      stopCapture(capture, .abortUnpublished)
      deactivateSession()
      current.settle(.failure(.aborted))
      return
    }
    live = (id: id, capture: capture)
    current.settle(.success(StartedListen(id: id, route: route)))
  }

  private func abortPending(_ id: UInt32) {
    guard book.end(id), let current = takePending(id) else { return }
    current.settle(.failure(.aborted))
  }

  private func takePending(_ id: UInt32) -> PendingStart? {
    guard let current = pending, current.id == id else { return nil }
    pending = nil
    return current
  }

  private func teardownLive(_ id: UInt32, mode: CaptureTeardown) {
    guard let current = live, current.id == id else { return }
    live = nil
    stopCapture(current.capture, mode)
    deactivateSession()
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
