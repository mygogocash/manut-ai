import AVFoundation
import Speech
import Tauri
import UIKit
import VoiceCore
import WebKit

struct StatusArgs: Decodable {
  let lang: String
}

struct ListenArgs: Decodable {
  let lang: String
  /// The person's yes to Apple's servers, for a language this phone cannot recognize by itself.
  let apple: Bool
  /// The page's own channel for this recognition: its words, then its end.
  let onSaid: Channel
}

struct StopArgs: Decodable {
  let id: UInt32
  /// Finish and send the last words (true), or drop them at once (false).
  let keep: Bool
}

struct SpeakArgs: Decodable {
  /// The answer in short pieces (@manut/voice `chunks`), read one after another.
  let parts: [String]
  let lang: String
  /// A voice's identifier from `voices`; none, or one this phone lacks, is the language's default voice.
  let voice: String?
  /// Told `{ kind: "done" }` once the last piece has been read; never after `hush` or a newer `speak`.
  let onDone: Channel
}

struct Started: Encodable {
  let id: UInt32
  let route: Route
}

struct VoiceInfo: Encodable {
  let id: String
  let name: String
  let lang: String
}

struct VoicesAnswer: Encodable {
  let voices: [VoiceInfo]
}

/// One recognition that runs: the engine and its tap, the request the tap feeds, the task, and whether its words may
/// still reach the page. Dropping it lets them all go.
private final class Listening {
  let id: UInt32
  let engine: AVAudioEngine
  let request: SFSpeechAudioBufferRecognitionRequest
  var task: SFSpeechRecognitionTask?
  let recognizer: SFSpeechRecognizer
  let said: Channel
  /// False once the page cancelled it: whatever the recognizer still reports goes nowhere.
  var reports = true

  init(id: UInt32, engine: AVAudioEngine, request: SFSpeechAudioBufferRecognitionRequest, recognizer: SFSpeechRecognizer, said: Channel) {
    self.id = id
    self.engine = engine
    self.request = request
    self.recognizer = recognizer
    self.said = said
  }

  func send(_ s: Said) {
    guard reports else { return }
    try? said.send(s)
  }
}

/// The voice of the iPhone app (item 346a, docs/voice.md, "The phone and the web"): listening with the Speech framework's
/// `SFSpeechRecognizer`, fed from `AVAudioEngine`'s input through a tap whose buffers go straight into the recognition
/// request, in memory, and reading aloud with `AVSpeechSynthesizer`. The page (apps/phone/src/voice.ts) gives these to
/// @manut/voice's microphone and voice mode as its Ears and Mouth.
///
/// Nothing of the audio is ever written: there is no file, no recorder and no log here, and the words go only to the page
/// that started the recognition, on the channel it gave `listen`. A language this phone can recognize by itself always
/// runs on it (`requiresOnDeviceRecognition`, which Apple honors only while the recognizer `supportsOnDeviceRecognition`);
/// one it cannot is started only with the person's yes to Apple's servers, which `mayListen` checks here again whatever
/// the page did. VoiceCore's tests read this file and hold it to that.
///
/// Tauri calls each command on its own queue; every one hops to the main queue, where the recognizer reports and this
/// plugin keeps its state, so no two of them touch it at once.
class VoicePlugin: Plugin, AVSpeechSynthesizerDelegate {
  private var book = Recognitions()
  private var live: Listening?
  private let synthesizer = AVSpeechSynthesizer()
  private var readings = Readings()
  private var turnOf: [ObjectIdentifier: UInt64] = [:]
  private var doneChannel: Channel?

  override func load(webview: WKWebView) {
    synthesizer.delegate = self
  }

  // MARK: Listening

  @objc public func status(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(StatusArgs.self), VoiceLanguages.ok(args.lang) else {
      return refuse(invoke, .unsupported)
    }
    DispatchQueue.main.async { invoke.resolve(self.status(of: args.lang)) }
  }

  /// Start listening: iOS's own prompts for speech recognition and the microphone show here the first time, each with
  /// the app's usage line (gen/apple/manut-phone_iOS/Info.plist), and then the recognition starts.
  @objc public func listen(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(ListenArgs.self), VoiceLanguages.ok(args.lang) else {
      return refuse(invoke, .unsupported)
    }
    askForSpeech {
      self.askForMicrophone {
        DispatchQueue.main.async { self.start(args, invoke) }
      }
    }
  }

  /// Stop recognition `id`. With `keep` the words heard so far are finished and the last of them come, then its end;
  /// without, the microphone stops and nothing more reaches the page but its end. A recognition already over is left
  /// alone.
  @objc public func stop(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(StopArgs.self) else { return invoke.resolve() }
    DispatchQueue.main.async {
      self.end(args.id, cancel: !args.keep)
      invoke.resolve()
    }
  }

  private func status(of lang: String) -> Status {
    let r = recognizer(for: lang)
    return Status(
      lang: lang,
      supported: r != nil,
      available: r?.isAvailable ?? false,
      onDevice: r?.supportsOnDeviceRecognition ?? false,
      speech: Access.fromSpeech(SFSpeechRecognizer.authorizationStatus().rawValue),
      mic: Access.fromRecord(record(AVAudioApplication.shared.recordPermission)))
  }

  private func record(_ p: AVAudioApplication.recordPermission) -> Access.Record {
    switch p {
    case .granted: return .granted
    case .denied: return .denied
    default: return .undetermined
    }
  }

  /// A recognizer for `lang` only when the framework lists that very language: asked for one it does not have, it falls
  /// back to another, which is not what the person picked.
  private func recognizer(for lang: String) -> SFSpeechRecognizer? {
    guard SFSpeechRecognizer.supportedLocales().contains(where: { VoiceLanguages.same($0.identifier, lang) }) else { return nil }
    guard let r = SFSpeechRecognizer(locale: Locale(identifier: lang)), VoiceLanguages.same(r.locale.identifier, lang) else { return nil }
    return r
  }

  private func askForSpeech(_ then: @escaping () -> Void) {
    guard SFSpeechRecognizer.authorizationStatus() == .notDetermined else { return then() }
    SFSpeechRecognizer.requestAuthorization { _ in then() }
  }

  private func askForMicrophone(_ then: @escaping () -> Void) {
    guard AVAudioApplication.shared.recordPermission == .undetermined else { return then() }
    AVAudioApplication.requestRecordPermission { _ in then() }
  }

  private func start(_ args: ListenArgs, _ invoke: Invoke) {
    if book.live != nil { return refuse(invoke, .busy) }
    let route: Route
    switch mayListen(status(of: args.lang), apple: args.apple) {
    case let .failure(why): return refuse(invoke, why)
    case let .success(r): route = r
    }
    guard let recognizer = recognizer(for: args.lang) else { return refuse(invoke, .unsupported) }
    guard case let .success(id) = book.begin() else { return refuse(invoke, .busy) }

    // Reading aloud stops while the microphone listens, so the phone does not hear itself.
    hushNow()
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playAndRecord, mode: .measurement, options: [.duckOthers, .defaultToSpeaker])
      try session.setActive(true, options: .notifyOthersOnDeactivation)
    } catch {
      // Reading aloud may already hold the session, and the utterance hushNow cut short cannot release it through didFinish
      // (turnOf was cleared), so release it once the cancellation has settled; deactivate keeps its guards for capture and speech.
      DispatchQueue.main.async { self.deactivate() }
      _ = book.end(id)
      return refuse(invoke, .input)
    }

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    request.addsPunctuation = true
    // On this phone whenever it can: Apple honors this only while the recognizer supports it, which `route` read.
    request.requiresOnDeviceRecognition = route == .onDevice

    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    // No input (or none allowed) reads as a format with no samples, and a tap on it would fail.
    guard format.sampleRate > 0, format.channelCount > 0 else {
      _ = book.end(id)
      deactivate()
      return refuse(invoke, .input)
    }
    // The tap hands each buffer of the microphone's audio to the request, in memory, and keeps nothing.
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      input.removeTap(onBus: 0)
      _ = book.end(id)
      deactivate()
      return refuse(invoke, .input)
    }

    let listening = Listening(id: id, engine: engine, request: request, recognizer: recognizer, said: args.onSaid)
    live = listening
    recognizer.queue = OperationQueue.main
    listening.task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      var done = error != nil
      if let result {
        done = done || result.isFinal
        listening.send(.heard(id: id, text: result.bestTranscription.formattedString, final: result.isFinal))
      }
      guard done else { return }
      self?.end(id, cancel: false)
      // only the error's kind goes to the page, never its message
      let code = (error as NSError?).map { failureCode(domain: $0.domain, code: $0.code) }
      listening.send(.ended(id: id, error: code))
      listening.reports = false
      listening.task = nil
    }
    invoke.resolve(Started(id: id, route: route))
  }

  /// Ends recognition `id` if it is still the live one: the engine stops and the tap comes off, so no more audio is
  /// taken, and the request is told no more is coming. A cancel also drops what was heard, and tells the page the end
  /// itself, since a cancelled task may report nothing more.
  private func end(_ id: UInt32, cancel: Bool) {
    guard let l = live, l.id == id, book.end(id) else { return }
    live = nil
    l.engine.stop()
    l.engine.inputNode.removeTap(onBus: 0)
    l.request.endAudio()
    if cancel {
      l.send(.ended(id: id, error: nil))
      l.reports = false
      l.task?.cancel()
      l.task = nil
    } else {
      l.task?.finish()
    }
    deactivate()
  }

  private func deactivate() {
    guard live == nil, !synthesizer.isSpeaking else { return }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  // MARK: Reading aloud

  @objc public func voices(_ invoke: Invoke) {
    DispatchQueue.main.async {
      let offered = AVSpeechSynthesisVoice.speechVoices().filter { v in VoiceLanguages.offered.contains { VoiceLanguages.same($0, v.language) } }
      invoke.resolve(VoicesAnswer(voices: offered.map { VoiceInfo(id: $0.identifier, name: $0.name, lang: $0.language) }))
    }
  }

  @objc public func speak(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(SpeakArgs.self) else { return invoke.reject("failed", code: "failed") }
    DispatchQueue.main.async {
      self.hushNow()
      let parts = readableParts(args.parts)
      let turn = self.readings.begin(parts: parts.count)
      self.doneChannel = args.onDone
      invoke.resolve()
      if parts.isEmpty {
        self.done(turn)
        // The speech cut off above can no longer release the session (its turn is gone), so release it here.
        self.deactivate()
        return
      }
      if self.live == nil {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? AVAudioSession.sharedInstance().setActive(true, options: .notifyOthersOnDeactivation)
      }
      let voice = args.voice.flatMap { AVSpeechSynthesisVoice(identifier: $0) } ?? AVSpeechSynthesisVoice(language: args.lang)
      for part in parts {
        let u = AVSpeechUtterance(string: part)
        u.voice = voice
        self.turnOf[ObjectIdentifier(u)] = turn
        self.synthesizer.speak(u)
      }
    }
  }

  /// Stop reading at once; the page hears no `done` for what was cut off.
  @objc public func hush(_ invoke: Invoke) {
    DispatchQueue.main.async {
      self.hushNow()
      self.deactivate()
      invoke.resolve()
    }
  }

  private func hushNow() {
    readings.hush()
    doneChannel = nil
    turnOf.removeAll()
    synthesizer.stopSpeaking(at: .immediate)
  }

  private func done(_ turn: UInt64) {
    guard readings.isCurrent(turn), let channel = doneChannel else { return }
    doneChannel = nil
    try? channel.send(["kind": "done"] as [String: String])
  }

  // The synthesizer may tell its delegate on a queue of its own: each hops to the main queue, where the turns are kept.
  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    // The identifier is made on the main queue from an utterance the block holds, so a freed one's cannot be reused by a
    // newer utterance before the block runs.
    DispatchQueue.main.async {
      let key = ObjectIdentifier(utterance)
      guard let turn = self.turnOf.removeValue(forKey: key) else { return }
      if self.readings.finished(of: turn) {
        self.done(turn)
        self.deactivate()
      }
    }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    DispatchQueue.main.async { self.turnOf.removeValue(forKey: ObjectIdentifier(utterance)) }
  }

  // MARK: Refusals

  /// The page reads the code alone (@manut/voice `Refusal`); no system error or detail reaches it.
  private func refuse(_ invoke: Invoke, _ why: Refusal) {
    invoke.reject(why.rawValue, code: why.rawValue)
  }
}

@_cdecl("init_plugin_voice")
public func initPlugin() -> Plugin {
  return VoicePlugin()
}
