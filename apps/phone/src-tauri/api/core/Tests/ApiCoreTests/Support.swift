import Foundation
import Security

@testable import ApiCore

/// The jar's item in memory. `unreadable` makes every load throw, as a locked phone's Keychain would.
final class MemoryStore: JarStore, @unchecked Sendable {
  private let lock = NSLock()
  private var data: Data?
  var unreadable = false
  private(set) var saves = 0
  private(set) var removes = 0

  init(_ data: Data? = nil) { self.data = data }

  var kept: Data? {
    lock.lock()
    defer { lock.unlock() }
    return data
  }

  func load() throws -> Data? {
    lock.lock()
    defer { lock.unlock() }
    if unreadable { throw ApiRefusal.failed }
    return data
  }

  func save(_ data: Data) throws {
    lock.lock()
    defer { lock.unlock() }
    saves += 1
    self.data = data
  }

  func remove() throws {
    lock.lock()
    defer { lock.unlock() }
    removes += 1
    data = nil
  }

  func cookies() -> [Cookie] {
    guard let kept else { return [] }
    return (try? JSONDecoder().decode(KeptJar.self, from: kept))?.cookies ?? []
  }
}

/// A jar's item as the app writes it, for a test that starts with one kept.
func keptJar(_ cookies: [Cookie], origin: String = devOrigin.text) -> Data {
  try! JSONEncoder().encode(KeptJar(origin: origin, cookies: cookies))
}

/// A Keychain that keeps one item in memory, answers as the Security framework does, and remembers every call.
final class FakeKeychain: KeychainCalls, @unchecked Sendable {
  var stored: Data?
  var refuse: [String: OSStatus] = [:]
  var calls: [(kind: String, query: [String: Any])] = []

  func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
    calls.append(("copy", query))
    if let status = refuse.removeValue(forKey: "copy") { return (status, nil) }
    guard let stored else { return (errSecItemNotFound, nil) }
    return (errSecSuccess, stored)
  }

  func add(_ attributes: [String: Any]) -> OSStatus {
    calls.append(("add", attributes))
    if let status = refuse.removeValue(forKey: "add") { return status }
    if stored != nil { return errSecDuplicateItem }
    stored = attributes[kSecValueData as String] as? Data
    return errSecSuccess
  }

  func update(_ query: [String: Any], with changes: [String: Any]) -> OSStatus {
    calls.append(("update", query))
    if let status = refuse.removeValue(forKey: "update") { return status }
    guard stored != nil else { return errSecItemNotFound }
    stored = changes[kSecValueData as String] as? Data
    return errSecSuccess
  }

  func delete(_ query: [String: Any]) -> OSStatus {
    calls.append(("delete", query))
    if let status = refuse.removeValue(forKey: "delete") { return status }
    defer { stored = nil }
    return stored == nil ? errSecItemNotFound : errSecSuccess
  }

  func kinds() -> [String] { calls.map(\.kind) }
}

/// What the stand-in server answers: a status, headers and a body, or a redirect, or a network error, or a delayed reply.
indirect enum Reply {
  case answer(status: Int, headers: [String: String], body: Data)
  case redirect(to: String)
  case error(URLError.Code)
  case delayed(seconds: TimeInterval, Reply)
}

/// A server inside URLSession: every request the client makes is recorded here and answered by `reply`, so the tests
/// see exactly what would leave the phone. Requests are told apart by the test's own header-free paths, and the state is
/// shared, so the tests that use it run one at a time (XCTest runs a class's tests in turn).
final class StubServer: URLProtocol {
  nonisolated(unsafe) static var reply: (URLRequest) -> Reply = { _ in .answer(status: 200, headers: [:], body: Data()) }
  nonisolated(unsafe) static var seen: [URLRequest] = []
  nonisolated(unsafe) static var bodies: [Data?] = []
  static let lock = NSLock()

  static func reset() {
    lock.lock()
    defer { lock.unlock() }
    seen = []
    bodies = []
    reply = { _ in .answer(status: 200, headers: [:], body: Data()) }
  }

  static func requests() -> [URLRequest] {
    lock.lock()
    defer { lock.unlock() }
    return seen
  }

  private let cancelLock = NSLock()
  private var cancelled = false

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    Self.lock.lock()
    Self.seen.append(request)
    Self.bodies.append(request.httpBody ?? request.httpBodyStream.map(Self.read))
    let reply = Self.reply
    Self.lock.unlock()
    deliver(reply(request))
  }

  private func deliver(_ outcome: Reply) {
    cancelLock.lock()
    let stopped = cancelled
    cancelLock.unlock()
    if stopped { return }
    switch outcome {
    case .answer(let status, let headers, let body):
      let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: body)
      client?.urlProtocolDidFinishLoading(self)
    case .redirect(let place):
      let response = HTTPURLResponse(url: request.url!, statusCode: 302, httpVersion: "HTTP/1.1",
                                     headerFields: ["Location": place])!
      client?.urlProtocol(self, wasRedirectedTo: URLRequest(url: URL(string: place)!), redirectResponse: response)
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocolDidFinishLoading(self)
    case .error(let code):
      client?.urlProtocol(self, didFailWithError: URLError(code))
    case .delayed(let seconds, let inner):
      DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { [weak self] in
        self?.deliver(inner)
      }
    }
  }

  override func stopLoading() {
    cancelLock.lock()
    cancelled = true
    cancelLock.unlock()
  }

  private static func read(_ stream: InputStream) -> Data {
    stream.open()
    defer { stream.close() }
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 4096)
    while stream.hasBytesAvailable {
      let count = stream.read(&buffer, maxLength: buffer.count)
      if count <= 0 { break }
      data.append(buffer, count: count)
    }
    return data
  }
}

let devOrigin = ApiOrigin("https://dev.manut.xyz")!

/// The app's own settings with the stand-in server in front of the network.
func stubConfiguration() -> URLSessionConfiguration {
  let configuration = ApiClient.configuration()
  configuration.protocolClasses = [StubServer.self]
  return configuration
}
