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
    guard case let .success(first) = book.begin() else { return XCTFail("the first did not start") }
    XCTAssertEqual(book.begin(), .failure(.busy))
    XCTAssertTrue(book.isLive(first))
    XCTAssertTrue(book.end(first))
    XCTAssertFalse(book.isLive(first))
    XCTAssertFalse(book.end(first))
    guard case let .success(second) = book.begin() else { return XCTFail("the second did not start") }
    XCTAssertNotEqual(first, second)
    XCTAssertFalse(book.end(first))
    XCTAssertTrue(book.isLive(second))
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
    // the words reach only the page that started the recognition, on its own channel, never as an event every page hears
    XCTAssertFalse(source.contains("trigger("))
  }
}
