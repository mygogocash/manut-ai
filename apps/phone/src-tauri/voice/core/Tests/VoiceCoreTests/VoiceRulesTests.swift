import Foundation
import XCTest

@testable import VoiceCore

final class VoiceRulesTests: XCTestCase {
  private func status(on onDevice: Bool, lang: String = "th-TH", speech: Access = .allowed, mic: Access = .allowed, available: Bool = true) -> Status {
    Status(lang: lang, supported: true, available: available, onDevice: onDevice, speech: speech, mic: mic)
  }

  func testOffersThaiAndEnglishOnlyAndReadsALocaleEitherWay() {
    XCTAssertTrue(VoiceLanguages.ok("th-TH") && VoiceLanguages.ok("en-US"))
    XCTAssertFalse(VoiceLanguages.ok("fr-FR") || VoiceLanguages.ok("en-GB") || VoiceLanguages.ok(""))
    XCTAssertTrue(VoiceLanguages.same("th_TH", "th-TH"))
    XCTAssertTrue(VoiceLanguages.same("EN-us", "en_US"))
    XCTAssertFalse(VoiceLanguages.same("en-GB", "en-US"))
  }

  func testReadsThePermissionsInEachFrameworksOwnOrder() {
    XCTAssertEqual([0, 1, 2, 3].map(Access.fromSpeech), [.notAsked, .denied, .restricted, .allowed])
    XCTAssertEqual(Access.fromRecord(.undetermined), .notAsked)
    XCTAssertEqual(Access.fromRecord(.denied), .denied)
    XCTAssertEqual(Access.fromRecord(.granted), .allowed)
  }

  func testListensOnThePhoneWhenItCanAndOnApplesServersOnlyAfterTheYes() {
    XCTAssertEqual(mayListen(status(on: true), apple: false), .success(.onDevice))
    // a language the phone recognizes itself stays on it, whatever the person allowed
    XCTAssertEqual(mayListen(status(on: true), apple: true), .success(.onDevice))
    XCTAssertEqual(mayListen(status(on: false), apple: false), .failure(.appleNotAllowed))
    XCTAssertEqual(mayListen(status(on: false), apple: true), .success(.apple))
  }

  func testRefusesInThePersonsOrder() {
    XCTAssertEqual(mayListen(status(on: true, lang: "fr-FR"), apple: true), .failure(.unsupported))
    let unsupported = Status(lang: "th-TH", supported: false, available: false, onDevice: false, speech: .denied, mic: .denied)
    XCTAssertEqual(mayListen(unsupported, apple: true), .failure(.unsupported))
    XCTAssertEqual(mayListen(status(on: true, speech: .denied, mic: .denied), apple: true), .failure(.micDenied))
    XCTAssertEqual(mayListen(status(on: true, speech: .restricted), apple: true), .failure(.speechDenied))
    XCTAssertEqual(mayListen(status(on: true, mic: .notAsked), apple: true), .failure(.micDenied))
    // the yes comes before the network: offline, Thai without the yes still says so first
    XCTAssertEqual(mayListen(status(on: false, available: false), apple: false), .failure(.appleNotAllowed))
    XCTAssertEqual(mayListen(status(on: false, available: false), apple: true), .failure(.unavailable))
  }

  func testRefusalsAreThePagesCodes() {
    XCTAssertEqual(
      [Refusal.unsupported, .micDenied, .speechDenied, .appleNotAllowed, .unavailable, .input, .busy].map(\.rawValue),
      ["unsupported", "mic-denied", "speech-denied", "apple-not-allowed", "unavailable", "input", "busy"])
    XCTAssertEqual(failureCode(domain: "kAFAssistantErrorDomain", code: 1110), "failed:kAFAssistantErrorDomain:1110")
  }

  func testSaysWordsThenTheEndInThePagesShape() throws {
    func json(_ s: Said) throws -> [String: AnyHashable] {
      try JSONSerialization.jsonObject(with: JSONEncoder().encode(s)) as! [String: AnyHashable]
    }
    XCTAssertEqual(try json(.heard(id: 3, text: "สวัสดี", final: false)), ["kind": "heard", "id": 3, "text": "สวัสดี", "final": false])
    XCTAssertEqual(try json(.ended(id: 3, error: nil)), ["kind": "ended", "id": 3, "error": NSNull()])
    XCTAssertEqual(try json(.ended(id: 4, error: "input")), ["kind": "ended", "id": 4, "error": "input"])
    let status = try JSONSerialization.jsonObject(with: JSONEncoder().encode(self.status(on: false, mic: .notAsked))) as! [String: AnyHashable]
    XCTAssertEqual(status, ["lang": "th-TH", "supported": true, "available": true, "onDevice": false, "speech": "allowed", "mic": "notAsked"])
  }

  func testOneRecognitionAtATimeAndAnEndedOneIsHeardNoMore() {
    var book = Recognitions()
    guard case let .success(first) = book.beginStart(token: "one") else { return XCTFail("the first did not start") }
    XCTAssertTrue(book.isStarting(first))
    XCTAssertFalse(book.isLive(first))
    // A second start is busy even while the first is still starting.
    XCTAssertEqual(book.beginStart(token: "other"), .failure(.busy))
    XCTAssertTrue(book.activate(first))
    XCTAssertFalse(book.isStarting(first))
    XCTAssertTrue(book.isLive(first))
    XCTAssertEqual(book.beginStart(token: "other"), .failure(.busy))
    XCTAssertTrue(book.end(first))
    XCTAssertFalse(book.isLive(first))
    XCTAssertFalse(book.end(first))
    guard case let .success(second) = book.beginStart(token: "two") else { return XCTFail("the second did not start") }
    XCTAssertNotEqual(first, second)
    XCTAssertTrue(book.activate(second))
    XCTAssertFalse(book.end(first))
    XCTAssertTrue(book.isLive(second))
  }

  func testCancelWhilePendingStartAbortsBeforeCaptureStarts() {
    var stopped: [(UInt32, CaptureTeardown)] = []
    var deactivations = 0
    let coordinator = ListenCoordinator<UInt32>(
      stopCapture: { id, mode in stopped.append((id, mode)) },
      deactivateSession: { deactivations += 1 }
    )

    // Case 1: cancelled while waiting on the speech authorization prompt.
    var speechResume: (() -> Void)?
    var micCalls = 0
    var sessionCalls = 0
    var captureCalls = 0
    var settled1: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "t-speech",
      askSpeech: { speechResume = $0 },
      askMic: { then in
        micCalls += 1
        then()
      },
      checkRoute: { .success(.onDevice) },
      prepareSession: {
        sessionCalls += 1
        return true
      },
      startCapture: { id, _ in
        captureCalls += 1
        return .success(id)
      },
      settle: { settled1.append($0) }
    )
    XCTAssertEqual(coordinator.pendingId, 1)
    XCTAssertFalse(coordinator.isCapturing)

    // Opening an ask cancels the pending start immediately before the prompt answers.
    coordinator.signalAbort(token: "t-speech")
    coordinator.stop(token: "t-speech", keep: false)
    XCTAssertEqual(settled1, [.failure(.aborted)])
    XCTAssertNil(coordinator.pendingId)
    XCTAssertFalse(coordinator.isCapturing)

    // When the prompt finally answers later, nothing further runs and settle is not called a second time.
    speechResume?()
    XCTAssertEqual(micCalls, 0)
    XCTAssertEqual(sessionCalls, 0)
    XCTAssertEqual(captureCalls, 0)
    XCTAssertEqual(deactivations, 0)
    XCTAssertTrue(stopped.isEmpty)
    XCTAssertEqual(settled1.count, 1)

    // Case 2: cancelled while waiting on the microphone authorization prompt.
    var micResume: (() -> Void)?
    var settled2: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "t-mic",
      askSpeech: { $0() },
      askMic: { micResume = $0 },
      checkRoute: { .success(.onDevice) },
      prepareSession: {
        sessionCalls += 1
        return true
      },
      startCapture: { id, _ in
        captureCalls += 1
        return .success(id)
      },
      settle: { settled2.append($0) }
    )
    XCTAssertEqual(coordinator.pendingId, 2)
    coordinator.signalAbort(token: "t-mic")
    coordinator.stop(token: "t-mic", keep: false)
    XCTAssertEqual(settled2, [.failure(.aborted)])
    XCTAssertNil(coordinator.pendingId)

    micResume?()
    XCTAssertEqual(sessionCalls, 0)
    XCTAssertEqual(captureCalls, 0)
    XCTAssertEqual(settled2.count, 1)
  }

  func testCancelDuringAudioSessionOrEngineStartupAbortsAndTearsDownWithoutPublishing() {
    var stopped: [(UInt32, CaptureTeardown)] = []
    var deactivations = 0
    let coordinator = ListenCoordinator<UInt32>(
      stopCapture: { id, mode in stopped.append((id, mode)) },
      deactivateSession: { deactivations += 1 }
    )

    // Case 1: stop arrives on Tauri's queue while AVAudioSession.setActive blocks the main queue.
    var captureCalls = 0
    var settledSession: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "t-session",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.apple) },
      prepareSession: {
        coordinator.signalAbort(token: "t-session")
        return true
      },
      startCapture: { id, _ in
        captureCalls += 1
        return .success(id)
      },
      settle: { settledSession.append($0) }
    )
    XCTAssertEqual(settledSession, [.failure(.aborted)])
    XCTAssertEqual(captureCalls, 0)
    XCTAssertEqual(deactivations, 1)
    XCTAssertFalse(coordinator.isCapturing)
    // The queued main-queue stop arriving next is a clean no-op.
    coordinator.stop(token: "t-session", keep: false)
    XCTAssertEqual(settledSession.count, 1)
    XCTAssertEqual(deactivations, 1)

    // Case 2: stop arrives during AVAudioEngine.start(), observed via isAborted before creating the recognition task.
    var settledEngine: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "t-engine",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.apple) },
      prepareSession: { true },
      startCapture: { _, _ in
        coordinator.signalAbort(token: "t-engine")
        XCTAssertTrue(coordinator.isAborted(token: "t-engine"))
        return .failure(.aborted)
      },
      settle: { settledEngine.append($0) }
    )
    XCTAssertEqual(settledEngine, [.failure(.aborted)])
    XCTAssertEqual(deactivations, 2)
    XCTAssertFalse(coordinator.isCapturing)
    XCTAssertTrue(stopped.isEmpty)
    coordinator.stop(token: "t-engine", keep: false)

    // Case 3: stop arrives after startCapture returned a capture, right before it is published live.
    var settledPublish: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "t-publish",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { id, _ in
        coordinator.signalAbort(token: "t-publish")
        return .success(id)
      },
      settle: { settledPublish.append($0) }
    )
    XCTAssertEqual(settledPublish, [.failure(.aborted)])
    XCTAssertEqual(stopped.count, 1)
    XCTAssertEqual(stopped[0].1, .abortUnpublished)
    XCTAssertEqual(deactivations, 3)
    XCTAssertFalse(coordinator.isCapturing)
    coordinator.stop(token: "t-publish", keep: false)
  }

  func testStopArrivingBeforeListenReachesMainQueueAbortsWithoutStarting() {
    var askCalls = 0
    var captureCalls = 0
    let coordinator = ListenCoordinator<UInt32>(
      stopCapture: { _, _ in },
      deactivateSession: {}
    )

    // Order A: both signalAbort and main-queue stop beat listen onto the main queue.
    coordinator.signalAbort(token: "early-a")
    coordinator.stop(token: "early-a", keep: false)
    var settledA: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "early-a",
      askSpeech: { then in
        askCalls += 1
        then()
      },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { id, _ in
        captureCalls += 1
        return .success(id)
      },
      settle: { settledA.append($0) }
    )
    XCTAssertEqual(settledA, [.failure(.aborted)])
    XCTAssertEqual(askCalls, 0)
    XCTAssertEqual(captureCalls, 0)

    // Order B: signalAbort ran on Tauri's queue, then listen ran on main before stop's main-queue block.
    coordinator.signalAbort(token: "early-b")
    var settledB: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "early-b",
      askSpeech: { then in
        askCalls += 1
        then()
      },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { id, _ in
        captureCalls += 1
        return .success(id)
      },
      settle: { settledB.append($0) }
    )
    XCTAssertEqual(settledB, [.failure(.aborted)])
    XCTAssertEqual(askCalls, 0)
    XCTAssertEqual(captureCalls, 0)
    coordinator.stop(token: "early-b", keep: false)

    // A fresh listen afterwards starts cleanly.
    var settledFresh: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "fresh",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { id, _ in .success(id) },
      settle: { settledFresh.append($0) }
    )
    XCTAssertEqual(settledFresh, [.success(StartedListen(id: 1, route: .onDevice))])
    XCTAssertTrue(coordinator.isCapturing)
  }

  func testStopByTokenTearsDownLiveCaptureBeforePageReadsIdAndSecondStopIsNoOp() {
    var stopped: [(UInt32, CaptureTeardown)] = []
    var deactivations = 0
    let coordinator = ListenCoordinator<UInt32>(
      stopCapture: { id, mode in stopped.append((id, mode)) },
      deactivateSession: { deactivations += 1 }
    )
    var settled: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "ipc-race",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { id, _ in .success(id) },
      settle: { settled.append($0) }
    )
    XCTAssertEqual(settled, [.success(StartedListen(id: 1, route: .onDevice))])
    XCTAssertTrue(coordinator.isCapturing)

    // Page aborts before Started crosses IPC, so stop carries only the start token.
    coordinator.signalAbort(token: "ipc-race")
    coordinator.stop(id: nil, token: "ipc-race", keep: false)
    XCTAssertFalse(coordinator.isCapturing)
    XCTAssertEqual(stopped.count, 1)
    XCTAssertEqual(stopped[0].0, 1)
    XCTAssertEqual(stopped[0].1, .cancelLive)
    XCTAssertEqual(deactivations, 1)

    // Belt-and-suspenders stop by id after Started arrives does nothing a second time.
    coordinator.stop(id: 1, token: nil, keep: false)
    XCTAssertEqual(stopped.count, 1)
    XCTAssertEqual(deactivations, 1)
  }

  func testGenerationIsolationOnRapidListenStopListen() {
    var stopped: [(UInt32, CaptureTeardown)] = []
    var deactivations = 0
    let coordinator = ListenCoordinator<UInt32>(
      stopCapture: { id, mode in stopped.append((id, mode)) },
      deactivateSession: { deactivations += 1 }
    )

    // First listen pauses on speech authorization.
    var staleSpeechResume: (() -> Void)?
    var settled1: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "gen-1",
      askSpeech: { staleSpeechResume = $0 },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { id, _ in .success(id) },
      settle: { settled1.append($0) }
    )
    XCTAssertEqual(coordinator.pendingId, 1)

    // Cancel first listen, then immediately start a second listen.
    coordinator.signalAbort(token: "gen-1")
    coordinator.stop(token: "gen-1", keep: false)
    XCTAssertEqual(settled1, [.failure(.aborted)])

    var settled2: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "gen-2",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.apple) },
      prepareSession: { true },
      startCapture: { id, _ in .success(id) },
      settle: { settled2.append($0) }
    )
    XCTAssertEqual(settled2, [.success(StartedListen(id: 2, route: .apple))])
    XCTAssertEqual(coordinator.liveId, 2)
    XCTAssertTrue(coordinator.isCapturing)

    // Stale callback and stale stops for generation 1 cannot cancel or corrupt generation 2.
    staleSpeechResume?()
    coordinator.stop(id: 1, keep: false)
    coordinator.stop(token: "gen-1", keep: false)
    coordinator.finishLive(1)
    XCTAssertTrue(coordinator.isCapturing)
    XCTAssertEqual(coordinator.liveId, 2)
    XCTAssertTrue(stopped.isEmpty)
    XCTAssertEqual(settled1.count, 1)

    // An out-of-order cancel for an unseen token while gen-2 is live aborts only that stale token when it arrives.
    coordinator.signalAbort(token: "stale-0")
    coordinator.stop(token: "stale-0", keep: false)
    var settledStale: [Result<StartedListen, StartFailure>] = []
    coordinator.begin(
      token: "stale-0",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { id, _ in .success(id) },
      settle: { settledStale.append($0) }
    )
    XCTAssertEqual(settledStale, [.failure(.aborted)])
    XCTAssertTrue(coordinator.isCapturing)
    XCTAssertEqual(coordinator.liveId, 2)

    // Stopping generation 2 tears it down cleanly.
    coordinator.stop(id: 2, keep: false)
    XCTAssertFalse(coordinator.isCapturing)
    XCTAssertEqual(stopped.count, 1)
    XCTAssertEqual(stopped[0].0, 2)
    XCTAssertEqual(deactivations, 1)
  }

  func testStartupFailuresReleaseSlotAndAllowNextListen() {
    var deactivations = 0
    let coordinator = ListenCoordinator<UInt32>(
      stopCapture: { _, _ in },
      deactivateSession: { deactivations += 1 }
    )

    var r1: Result<StartedListen, StartFailure>?
    coordinator.begin(
      token: "f1",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .failure(.micDenied) },
      prepareSession: { true },
      startCapture: { id, _ in .success(id) },
      settle: { r1 = $0 }
    )
    XCTAssertEqual(r1, .failure(.refusal(.micDenied)))
    XCTAssertEqual(deactivations, 0)

    var r2: Result<StartedListen, StartFailure>?
    coordinator.begin(
      token: "f2",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { false },
      startCapture: { id, _ in .success(id) },
      settle: { r2 = $0 }
    )
    XCTAssertEqual(r2, .failure(.refusal(.input)))

    var r3: Result<StartedListen, StartFailure>?
    coordinator.begin(
      token: "f3",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { _, _ in .failure(.refusal(.input)) },
      settle: { r3 = $0 }
    )
    XCTAssertEqual(r3, .failure(.refusal(.input)))
    XCTAssertEqual(deactivations, 1)

    var r4: Result<StartedListen, StartFailure>?
    coordinator.begin(
      token: "ok",
      askSpeech: { $0() },
      askMic: { $0() },
      checkRoute: { .success(.onDevice) },
      prepareSession: { true },
      startCapture: { id, _ in .success(id) },
      settle: { r4 = $0 }
    )
    XCTAssertEqual(r4, .success(StartedListen(id: 4, route: .onDevice)))
    XCTAssertTrue(coordinator.isCapturing)
  }

  func testEarlyCancelAndAbortMailboxRespectLimitPlusOneAndRejectAmbiguousStops() {
    var book = Recognitions()
    // Limit + 1 early-cancelled tokens: the oldest (0) is evicted and the newest 64 remain active.
    for i in 0...Recognitions.maxEarlyCancelled {
      XCTAssertEqual(book.stop(token: "tok-\(i)", keep: false), .none)
    }
    // Duplicate stop for the newest token does not evict another entry.
    XCTAssertEqual(book.stop(token: "tok-\(Recognitions.maxEarlyCancelled)", keep: false), .none)
    guard case let .success(evictedId) = book.beginStart(token: "tok-0") else {
      return XCTFail("evicted token should have been allowed to start")
    }
    XCTAssertTrue(book.end(evictedId))
    for i in 1...Recognitions.maxEarlyCancelled {
      XCTAssertEqual(book.beginStart(token: "tok-\(i)"), .failure(.aborted))
    }

    // Blank tokens are ignored and never poison subsequent starts.
    XCTAssertEqual(book.stop(token: "   ", keep: false), .none)
    guard case let .success(liveId) = book.beginStart(token: "live-tok") else { return XCTFail("did not start") }
    XCTAssertTrue(book.activate(liveId))
    // Neither an unidentified stop nor a mismatched (id, token) pair stops the live recognition.
    XCTAssertEqual(book.stop(id: nil, token: nil, keep: false), .none)
    XCTAssertEqual(book.stop(id: liveId, token: "wrong-tok", keep: false), .none)
    XCTAssertTrue(book.isLive(liveId))
    XCTAssertEqual(book.stop(id: liveId, token: "live-tok", keep: false), .stopLive(id: liveId, cancel: true))

    // AbortMailbox enforces its cap (maxTokens + 1 evicts the oldest) and clears on consume.
    let mailbox = AbortMailbox()
    for i in 0...AbortMailbox.maxTokens {
      mailbox.mark("m-\(i)")
    }
    XCTAssertFalse(mailbox.isMarked("m-0"))
    XCTAssertTrue(mailbox.isMarked("m-1"))
    XCTAssertTrue(mailbox.consume("m-1"))
    XCTAssertFalse(mailbox.consume("m-1"))
    mailbox.mark("   ")
    XCTAssertFalse(mailbox.isMarked("   "))
  }

  func testReadingAloudSaysDoneOnceAndNeverAfterAHush() {
    var r = Readings()
    let one = r.begin(parts: 2)
    XCTAssertFalse(r.finished(of: one))
    XCTAssertTrue(r.finished(of: one))
    XCTAssertFalse(r.finished(of: one))

    let two = r.begin(parts: 2)
    r.hush()
    XCTAssertFalse(r.isCurrent(two))
    XCTAssertFalse(r.finished(of: two))
    XCTAssertFalse(r.finished(of: two))

    // a newer answer ends the one before it
    let three = r.begin(parts: 1)
    let four = r.begin(parts: 1)
    XCTAssertFalse(r.finished(of: three))
    XCTAssertTrue(r.finished(of: four))
  }

  func testTakesOnlyAReasonableAnswerToRead() {
    XCTAssertEqual(readableParts([" one ", "", "  ", "two"]), ["one", "two"])
    XCTAssertEqual(readableParts(Array(repeating: "x", count: 100)).count, 64)
    XCTAssertEqual(readableParts([String(repeating: "ก", count: 5000)])[0].count, 1000)
  }

  /// The plugin keeps nothing of what is said: the audio goes from the microphone's tap into the recognition request, in
  /// memory, and neither it nor the words go to a file or a log. Read from the plugin's own source, as the Mac's shell is
  /// (voice.rs, `tests`).
  func testThePluginRecordsNothingAndLogsNothing() throws {
    let here = URL(fileURLWithPath: #filePath)
    let plugin = here.deletingLastPathComponent().appendingPathComponent("../../../ios/Sources/VoicePlugin.swift").standardized
    let source = try String(contentsOf: plugin, encoding: .utf8)
    for banned in ["AVAudioFile", "AVAudioRecorder", "print(", "NSLog", "os_log", "Logger(", "FileManager", "write(to"] {
      XCTAssertFalse(source.contains(banned), "VoicePlugin.swift uses \(banned)")
    }
    XCTAssertTrue(source.contains("requiresOnDeviceRecognition = route == .onDevice"))
    XCTAssertTrue(source.contains("mayListen("))
    // Pending-listen cancellation stays bound to VoiceCore's coordinator and cross-queue abort mailbox.
    XCTAssertTrue(source.contains("ListenCoordinator<Listening>"))
    XCTAssertTrue(source.contains("AbortMailbox()"))
    XCTAssertTrue(source.contains("aborts.mark(args.token)"))
    XCTAssertTrue(source.contains("coordinator.isAborted(token: args.token)"))
    // the words reach only the page that started the recognition, on its own channel, never as an event every page hears
    XCTAssertFalse(source.contains("trigger("))
  }
}
