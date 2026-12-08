import Foundation
import XCTest

@testable import ApiCore

/// The pipe end to end, with a stand-in server inside URLSession: what leaves the phone, what comes back to the page,
/// the cookies kept on the way, no redirect followed, both caps, and the page's two words for no answer.
final class ApiClientTests: XCTestCase {
  private var store = MemoryStore()
  private var clients: [ApiClient] = []

  override func setUp() {
    StubServer.reset()
    store = MemoryStore()
  }

  override func tearDown() {
    clients.forEach { $0.invalidate() }
    clients = []
  }

  private func client(origin: ApiOrigin? = devOrigin, maxAnswer: Int = ApiRules.maxAnswer) -> ApiClient {
    let made = ApiClient(origin: origin, jar: CookieJar(store: store, origin: devOrigin), configuration: stubConfiguration(), maxAnswer: maxAnswer)
    clients.append(made)
    return made
  }

  private func json(_ text: String, status: Int = 200, setCookie: String? = nil) -> Reply {
    var headers = ["Content-Type": "application/json", "Cache-Control": "no-store"]
    if let setCookie { headers["Set-Cookie"] = setCookie }
    return .answer(status: status, headers: headers, body: Data(text.utf8))
  }

  func testTheSessionKeepsNothingOfItsOwn() {
    let configuration = ApiClient.configuration()
    XCTAssertNil(configuration.urlCache)
    XCTAssertNil(configuration.httpCookieStorage)
    XCTAssertNil(configuration.urlCredentialStorage)
    XCTAssertFalse(configuration.httpShouldSetCookies)
    XCTAssertEqual(configuration.httpCookieAcceptPolicy, .never)
    XCTAssertEqual(configuration.requestCachePolicy, .reloadIgnoringLocalAndRemoteCacheData)
    // The desktop's curl: ten seconds to connect, thirty in all; chat sends keep the 11-minute server budget.
    XCTAssertEqual(configuration.timeoutIntervalForRequest, 10)
    XCTAssertEqual(configuration.timeoutIntervalForResource, 30)
    let chat = ApiClient.chatConfiguration(from: configuration)
    XCTAssertNil(chat.urlCache)
    XCTAssertNil(chat.httpCookieStorage)
    XCTAssertFalse(chat.httpShouldSetCookies)
    XCTAssertEqual(chat.timeoutIntervalForRequest, 660)
    XCTAssertEqual(chat.timeoutIntervalForResource, 660)
    XCTAssertEqual(ApiRules.maxAnswer, 16 * 1024 * 1024)
  }

  func testSignsInKeepsTheCookiesAndSendsThemBackWithoutThePageSeeingThem() async throws {
    let signIn = "__Host-manut-sign-in=web-1.r; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Strict"
    let access = "__Host-manut-access=tok; Max-Age=3300; Path=/; Secure; HttpOnly; SameSite=Strict"
    StubServer.reply = { [unowned self] request in
      request.url?.path == "/v1/web/sign-in" ? json("{\"ok\":true}", setCookie: "\(signIn), \(access)") : json("{\"shops\":[]}")
    }
    let api = client()
    let answer = try await api.send(method: "POST", path: "/v1/web/sign-in", body: "{\"email\":\"a@b.c\",\"code\":\"123456\"}").get()
    XCTAssertEqual(answer, ApiAnswer(status: 200, body: "{\"ok\":true}"))
    XCTAssertFalse(answer.body.contains("__Host"), "no Set-Cookie reaches the page")

    _ = try await api.send(method: "POST", path: "/v1/web/shops", body: "{}").get()
    let sent = StubServer.requests()[1]
    XCTAssertEqual(sent.value(forHTTPHeaderField: "Cookie"), "__Host-manut-access=tok; __Host-manut-sign-in=web-1.r")
    XCTAssertEqual(sent.value(forHTTPHeaderField: "x-manut-web"), "1")
    XCTAssertEqual(sent.value(forHTTPHeaderField: "Origin"), "https://dev.manut.xyz")
    XCTAssertEqual(StubServer.bodies[1], Data("{}".utf8))
    XCTAssertEqual(Set(store.cookies().map(\.name)), ["__Host-manut-sign-in", "__Host-manut-access"])
  }

  func testTheOpenRoutesCarryNoCookie() async throws {
    try store.save(keptJar([Cookie(name: "__Host-manut-sign-in", value: "s", expires: nil)]))
    StubServer.reply = { [unowned self] _ in json("{\"sent\":true}") }
    let api = client()
    _ = try await api.send(method: "POST", path: "/v1/auth/email/code", body: "{\"email\":\"a@b.c\"}").get()
    _ = try await api.send(method: "GET", path: "/v1/health", body: nil).get()
    for request in StubServer.requests() {
      XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
      XCTAssertNil(request.value(forHTTPHeaderField: "Origin"))
      XCTAssertNil(request.value(forHTTPHeaderField: "x-manut-web"))
    }
  }

  func testEveryStatusIsAnAnswer() async throws {
    StubServer.reply = { [unowned self] _ in json("{\"error\":\"signed_out\",\"emailSignIn\":true}", status: 401) }
    let answer = try await client().send(method: "GET", path: "/v1/web/approvals?shop=t_1&state=waiting", body: nil).get()
    XCTAssertEqual(answer.status, 401)
    XCTAssertEqual(StubServer.requests().first?.url?.absoluteString,
                   "https://dev.manut.xyz/v1/web/approvals?shop=t_1&state=waiting")
  }

  func testARefusedRequestNeverLeavesThePhone() async {
    let api = client()
    for (method, path, body) in [
      ("DELETE", "/v1/web/shops", nil), ("GET", "/v1/approvals", nil), ("POST", "/v1/web/shops?x=1", "{}"),
      ("GET", "/v1/web/%2e%2e/admin", nil), ("POST", "/v1/web/chat/messages", String(repeating: "a", count: ApiRules.maxBody + 1)),
    ] as [(String, String, String?)] {
      let outcome = await api.send(method: method, path: path, body: body)
      XCTAssertEqual(outcome, .failure(.failed), "\(method) \(path)")
    }
    let none = await client(origin: nil).send(method: "GET", path: "/v1/health", body: nil)
    XCTAssertEqual(none, .failure(.failed), "a build with no API")
    XCTAssertTrue(StubServer.requests().isEmpty)
  }

  func testNoRedirectIsFollowed() async {
    StubServer.reply = { request in
      request.url?.host == "dev.manut.xyz" ? .redirect(to: "https://evil.example/steal") : .answer(status: 200, headers: [:], body: Data())
    }
    let outcome = await client().send(method: "GET", path: "/v1/web/shops", body: nil)
    XCTAssertEqual(outcome, .failure(.failed))
    XCTAssertEqual(StubServer.requests().map { $0.url?.host }, ["dev.manut.xyz"])
  }

  func testARedirectStatusIsNotAnAnswerEither() {
    let response = HTTPURLResponse(url: URL(string: "https://dev.manut.xyz/v1/web/shops")!, statusCode: 307,
                                   httpVersion: nil, headerFields: nil)
    let outcome = ApiClient.outcome(response: response, error: nil, redirected: false, tooLarge: false, data: Data())
    if case .failure(let refusal) = outcome { XCTAssertEqual(refusal, .failed) } else { XCTFail("a 307 was answered") }
  }

  func testACookieInTheHeadersIsKeptWhenTheBodyIsRefused() async {
    let line = "__Host-manut-sign-in=web-2.r; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict"
    StubServer.reply = { _ in .answer(status: 200, headers: ["Set-Cookie": line, "Content-Length": "2048"], body: Data(repeating: 0x61, count: 2048)) }
    let outcome = await client(maxAnswer: 1024).send(method: "POST", path: "/v1/web/shops", body: "{}")
    XCTAssertEqual(outcome, .failure(.tooLarge))
    XCTAssertEqual(store.cookies().map(\.value), ["web-2.r"], "the rotated session is not lost with the body")
  }

  func testACookieOnARefusedRedirectIsNotKept() async {
    let line = "__Host-manut-sign-in=planted; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict"
    StubServer.reply = { _ in .answer(status: 302, headers: ["Set-Cookie": line, "Location": "https://evil.example/"], body: Data()) }
    let outcome = await client().send(method: "GET", path: "/v1/web/shops", body: nil)
    XCTAssertEqual(outcome, .failure(.failed))
    XCTAssertEqual(store.cookies(), [])
  }

  func testAnAnswerOverTheCapFails() async {
    StubServer.reply = { _ in .answer(status: 200, headers: [:], body: Data(repeating: 0x61, count: 1025)) }
    let over = await client(maxAnswer: 1024).send(method: "GET", path: "/v1/web/shops", body: nil)
    XCTAssertEqual(over, .failure(.tooLarge))
    StubServer.reply = { _ in .answer(status: 200, headers: [:], body: Data(repeating: 0x61, count: 1024)) }
    let at = await client(maxAnswer: 1024).send(method: "GET", path: "/v1/web/shops", body: nil)
    XCTAssertEqual(try? at.get().body.count, 1024)
  }

  func testAnAnswerThatSaysItIsTooLargeIsNotRead() async {
    StubServer.reply = { _ in .answer(status: 200, headers: ["Content-Length": "2048"], body: Data(repeating: 0x61, count: 2048)) }
    let outcome = await client(maxAnswer: 1024).send(method: "GET", path: "/v1/web/shops", body: nil)
    XCTAssertEqual(outcome, .failure(.tooLarge))
  }

  func testTheNetworkIsOfflineAndEverythingElseFailed() async {
    StubServer.reply = { _ in .error(.notConnectedToInternet) }
    let offline = await client().send(method: "GET", path: "/v1/health", body: nil)
    XCTAssertEqual(offline, .failure(.offline))
    StubServer.reply = { _ in .error(.timedOut) }
    let slow = await client().send(method: "GET", path: "/v1/health", body: nil)
    XCTAssertEqual(slow, .failure(.offline))
    StubServer.reply = { _ in .error(.serverCertificateUntrusted) }
    let untrusted = await client().send(method: "GET", path: "/v1/health", body: nil)
    XCTAssertEqual(untrusted, .failure(.failed))
  }

  func testAnAnswerThatIsNotTextFails() async {
    StubServer.reply = { _ in .answer(status: 200, headers: [:], body: Data([0xFF, 0xFE, 0x00])) }
    let outcome = await client().send(method: "GET", path: "/v1/health", body: nil)
    XCTAssertEqual(outcome, .failure(.failed))
  }

  func testSignOutClearsTheJarAsTheServerSays() async throws {
    try store.save(keptJar([
      Cookie(name: "__Host-manut-sign-in", value: "s", expires: nil), Cookie(name: "__Host-manut-access", value: "t", expires: nil),
    ]))
    let cleared = [
      "__Host-manut-sign-in=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict",
      "__Host-manut-access=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict",
    ].joined(separator: ", ")
    StubServer.reply = { [unowned self] _ in json("{\"signedOut\":true}", setCookie: cleared) }
    let jar = CookieJar(store: store, origin: devOrigin)
    let api = ApiClient(origin: devOrigin, jar: jar, configuration: stubConfiguration())
    clients.append(api)
    _ = try await api.send(method: "POST", path: "/v1/web/sign-out", body: "{}").get()
    let signedIn = await jar.signedIn()
    XCTAssertFalse(signedIn)
    XCTAssertEqual(store.cookies(), [])
  }

  func testRequestsAtOnceKeepEveryShopsCookie() async {
    StubServer.reply = { [unowned self] request in
      let shop = request.url!.query!.replacingOccurrences(of: "shop=", with: "")
      return json("{}", setCookie: "__Host-manut-shop-\(shop)=mos1.x~y; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict")
    }
    let api = client()
    let shops = (0..<40).map { String(format: "%016x", $0) }
    await withTaskGroup(of: Void.self) { group in
      for shop in shops {
        group.addTask { _ = await api.send(method: "GET", path: "/v1/web/approvals?shop=\(shop)", body: nil) }
      }
    }
    XCTAssertEqual(Set(store.cookies().map(\.name)), Set(shops.map { "__Host-manut-shop-\($0)" }))
  }

  func testSlowCompanionSendReceivesReplyBeyondOrdinaryDeadlineWhileOrdinaryRequestsTimeOut() async throws {
    let config = stubConfiguration()
    config.timeoutIntervalForRequest = 0.05
    config.timeoutIntervalForResource = 0.05
    let api = ApiClient(origin: devOrigin, jar: CookieJar(store: store, origin: devOrigin), configuration: config, chatTimeout: 0.6)
    clients.append(api)

    StubServer.reply = { [unowned self] _ in
      .delayed(seconds: 0.18, json("{\"thread\":{\"id\":\"cmp-1\",\"segment\":1},\"message\":{\"id\":\"m1\",\"from\":\"owner\",\"text\":\"hi\",\"at\":\"2026-12-07T10:00:00Z\"},\"answer\":{\"id\":\"m2\",\"from\":\"buddy\",\"text\":\"slow reply\",\"at\":\"2026-12-07T10:01:00Z\"}}"))
    }
    let slowOrdinary = await api.send(method: "POST", path: "/v1/web/shops", body: "{}")
    XCTAssertEqual(slowOrdinary, .failure(.offline))

    let slowCompanion = try await api.send(
      method: "POST",
      path: "/v1/web/chat/messages",
      body: "{\"shop\":\"t_1\",\"thread\":\"companion\",\"text\":\"hi\"}"
    ).get()
    XCTAssertEqual(slowCompanion.status, 200)
    XCTAssertTrue(slowCompanion.body.contains("slow reply"))
  }
}
