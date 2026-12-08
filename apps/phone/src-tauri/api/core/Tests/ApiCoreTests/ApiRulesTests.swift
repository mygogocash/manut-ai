import Foundation
import XCTest

@testable import ApiCore

/// Which requests may leave the phone, and with which headers: the origin fixed at build time, the web routes and the
/// sign-in's one open route, three methods, a query only on a read, and a body no larger than the API reads.
final class ApiRulesTests: XCTestCase {
  func testTheOriginIsTheContentPolicysAndNothingElse() {
    XCTAssertEqual(ApiOrigin("https://dev.manut.xyz")?.text, "https://dev.manut.xyz")
    XCTAssertEqual(ApiOrigin("https://manut.xyz/")?.text, "https://manut.xyz")
    for refused in [
      nil, "", "http://dev.manut.xyz", "https://dev.manut.xyz:8443", "https://evil.example", "https://manut.xyz.evil.example",
      "https://evilmanut.xyz", "https://user@dev.manut.xyz", "https://dev.manut.xyz/v1", "https://dev.manut.xyz?a=1",
      "https://dev.manut.xyz#x", "https://DEV.manut.xyz", "https://localhost", "dev.manut.xyz",
    ] {
      XCTAssertNil(ApiOrigin(refused), "\(refused ?? "nil")")
    }
  }

  func testTheWebRoutesTakeTheThreeMethods() {
    for method in ["GET", "POST", "PUT"] {
      let body: String? = method == "GET" ? nil : "{}"
      XCTAssertEqual(ApiRules.check(method: method, path: "/v1/web/shops", body: body)?.web, true, method)
    }
    for method in ["DELETE", "PATCH", "HEAD", "OPTIONS", "get", "TRACE", ""] {
      XCTAssertNil(ApiRules.check(method: method, path: "/v1/web/shops", body: nil), method)
    }
  }

  func testOnlyTheOpenRoutesOfTheSignInAndHealthOutsideTheWebRoutes() {
    XCTAssertEqual(ApiRules.check(method: "GET", path: "/v1/health", body: nil)?.web, false)
    XCTAssertEqual(ApiRules.check(method: "POST", path: "/v1/auth/email/code", body: "{\"email\":\"a@b.c\"}")?.web, false)
    for (method, path) in [
      ("POST", "/v1/health"), ("GET", "/v1/auth/email/code"), ("POST", "/v1/auth/exchange"), ("DELETE", "/v1/auth/session"),
      ("GET", "/v1/approvals"), ("POST", "/v1/admin/flags"), ("GET", "/v1/web"), ("GET", "/v1/web/"), ("GET", "/relay/x"),
      ("GET", "/"), ("GET", ""), ("GET", "v1/web/shops"), ("GET", "https://evil.example/v1/web/shops"),
      ("GET", "//evil.example/v1/web/shops"), ("GET", "@evil.example/v1/web/shops"),
    ] {
      XCTAssertNil(ApiRules.check(method: method, path: path, body: method == "GET" ? nil : "{}"), "\(method) \(path)")
    }
  }

  func testNoPathStepsOutOfTheWebRoutes() {
    for path in [
      "/v1/web/../auth/session", "/v1/web/%2e%2e/admin", "/v1/web/%2E%2E/admin", "/v1/web//shops", "/v1/web/a%2fb",
      "/v1/web/shops#x", "/v1/web/sh ops", "/v1/web/shöps", "/v1/web/shops\n", "/v1/web/a\\b", "/v1/web/a@b",
      // Every encoded dot, slash and backslash, in either case, and each % that is not a clean escape or is any escape.
      "/v1/web/a%2Fb", "/v1/web/a%5cb", "/v1/web/a%5Cb", "/v1/web/%2e/shops", "/v1/web/a%2Eb", "/v1/web/a%252fb",
      "/v1/web/a%255cb", "/v1/web/a%", "/v1/web/a%5", "/v1/web/a%zz", "/v1/web/a%5g", "/v1/web/a%20b", "/v1/web/100%",
      "/v1/web/..%5cauth", "/v1/web/%5c%5cshops",
    ] {
      XCTAssertNil(ApiRules.check(method: "GET", path: path, body: nil), path)
      XCTAssertNil(ApiRules.check(method: "POST", path: path, body: "{}"), path)
    }
    // A query keeps its own rule: it may carry an escape, since it is not a path step.
    XCTAssertNotNil(ApiRules.check(method: "GET", path: "/v1/web/approvals?shop=t_1&state=a%20b", body: nil))
    XCTAssertNotNil(ApiRules.check(method: "POST", path: "/v1/web/approvals/apv_01-x.y~z/decision", body: "{}"))
    XCTAssertNil(ApiRules.check(method: "GET", path: "/v1/web/" + String(repeating: "a", count: 2048), body: nil))
  }

  /// Every path the `/v1/web/*` tables of docs/pilot-api.md name (an id in a step is written as the plain id the API
  /// mints), so the stricter path rule cannot refuse a route the web app uses.
  func testEveryWebRouteTheDocsNameStillPasses() {
    let id = "apv_01-x.y~z"
    for path in [
      "account/deletion", "approvals", "approvals/\(id)/decision", "approvals/\(id)/pass-on", "budget", "chat/messages",
      "chat/threads", "chat/threads/removal", "chat/threads/removal/decision", "chat/threads/remove", "chat/threads/\(id)",
      "consent/cloud", "google", "google/books", "google/connect", "google/disconnect", "memory", "memory/confirm",
      "memory/correct", "memory/forget", "memory/remember", "memory/removal", "memory/removal/decision", "questions/answer",
      "routines", "routines/allowance", "routines/allowance/revoke", "routines/pause", "routines/removal",
      "routines/removal/decision", "routines/remove", "routines/resume",
      "schedules", "shops", "shops/new", "shops/owner-code", "sign-in", "sign-out", "team/add", "team/pause", "team/removal",
      "team/removal/decision", "team/remove", "team/resume", "tenant/export", "vault/outposts", "vault/outposts/remove",
      "vault/outposts/rename", "vault/sign-ins", "vault/sign-ins/change", "vault/sign-ins/members",
      "vault/sign-ins/password", "vault/sign-ins/remove", "vault/sign-ins/rename",
    ] {
      XCTAssertTrue(ApiRules.routeIsPlain("/v1/web/" + path), path)
      XCTAssertNotNil(ApiRules.check(method: "POST", path: "/v1/web/" + path, body: "{}"), path)
    }
  }

  func testAQueryOnlyOnAWebRead() {
    XCTAssertEqual(ApiRules.check(method: "GET", path: "/v1/web/approvals?shop=t_1&state=waiting", body: nil)?.target,
                   "/v1/web/approvals?shop=t_1&state=waiting")
    XCTAssertNil(ApiRules.check(method: "POST", path: "/v1/web/approvals?shop=t_1", body: "{}"))
    XCTAssertNil(ApiRules.check(method: "PUT", path: "/v1/web/consent?x=1", body: "{}"))
    XCTAssertNil(ApiRules.check(method: "GET", path: "/v1/health?x=1", body: nil))
    XCTAssertNil(ApiRules.check(method: "GET", path: "/v1/web/approvals?", body: nil))
    XCTAssertNil(ApiRules.check(method: "GET", path: "/v1/web/approvals?a=1?b=2", body: nil))
    XCTAssertNil(ApiRules.check(method: "GET", path: "/v1/web/approvals?a=<script>", body: nil))
  }

  func testTheBodyIsCappedAtTheLargestTheWebRoutesRead() {
    // web-session.ts: CHAT_MESSAGE_BODY_BYTES = 192 * 1024 + 512, the largest of its caps.
    XCTAssertEqual(ApiRules.maxBody, 197_120)
    let atCap = "\"" + String(repeating: "a", count: ApiRules.maxBody - 2) + "\""
    XCTAssertNotNil(ApiRules.check(method: "POST", path: "/v1/web/chat/messages", body: atCap))
    XCTAssertNil(ApiRules.check(method: "POST", path: "/v1/web/chat/messages", body: atCap + " "))
    // Counted in bytes, not characters: a Thai letter is three.
    XCTAssertNil(ApiRules.check(method: "POST", path: "/v1/web/chat/messages",
                                body: String(repeating: "ก", count: ApiRules.maxBody / 3 + 1)))
    XCTAssertNil(ApiRules.check(method: "GET", path: "/v1/web/shops", body: "{}"), "a read takes no body")
  }

  func testTheWebRoutesGetTheHeaderTheOriginAndTheCookiesAndNothingElse() throws {
    let checked = try XCTUnwrap(ApiRules.check(method: "POST", path: "/v1/web/sign-out", body: "{}"))
    let request = try XCTUnwrap(ApiRules.urlRequest(checked, origin: devOrigin, cookie: "__Host-manut-access=t"))
    XCTAssertEqual(request.url?.absoluteString, "https://dev.manut.xyz/v1/web/sign-out")
    XCTAssertEqual(request.httpMethod, "POST")
    XCTAssertEqual(request.allHTTPHeaderFields, [
      "x-manut-web": "1", "Origin": "https://dev.manut.xyz", "Cookie": "__Host-manut-access=t",
      "Content-Type": "application/json",
    ])
    XCTAssertEqual(request.httpBody, Data("{}".utf8))
    XCTAssertFalse(request.httpShouldHandleCookies)
  }

  func testTheOpenRoutesGetNoCookieNoOriginAndNoWebHeader() throws {
    let checked = try XCTUnwrap(ApiRules.check(method: "POST", path: "/v1/auth/email/code", body: "{}"))
    let request = try XCTUnwrap(ApiRules.urlRequest(checked, origin: devOrigin, cookie: "__Host-manut-sign-in=s"))
    XCTAssertEqual(request.allHTTPHeaderFields, ["Content-Type": "application/json"])
    let health = try XCTUnwrap(ApiRules.check(method: "GET", path: "/v1/health", body: nil))
    XCTAssertEqual(try XCTUnwrap(ApiRules.urlRequest(health, origin: devOrigin, cookie: "x=y")).allHTTPHeaderFields, [:])
  }

  func testAWebReadWithAnEmptyJarSendsNoCookieHeader() throws {
    let checked = try XCTUnwrap(ApiRules.check(method: "GET", path: "/v1/web/shops", body: nil))
    let request = try XCTUnwrap(ApiRules.urlRequest(checked, origin: devOrigin, cookie: nil))
    XCTAssertEqual(request.allHTTPHeaderFields, ["x-manut-web": "1", "Origin": "https://dev.manut.xyz"])
    XCTAssertEqual(request.timeoutInterval, ApiRules.requestTimeout)
  }

  func testChatSendGetsTheBoundedChatDeadlineWhileOrdinaryRoutesKeepTheShortOne() throws {
    XCTAssertEqual(ApiRules.requestTimeout, 30)
    XCTAssertEqual(ApiRules.chatTimeout, 660)
    let send = try XCTUnwrap(ApiRules.check(method: "POST", path: "/v1/web/chat/messages", body: "{\"shop\":\"t_1\",\"thread\":\"companion\",\"text\":\"hi\"}"))
    XCTAssertTrue(send.isChatSend)
    XCTAssertEqual(try XCTUnwrap(ApiRules.urlRequest(send, origin: devOrigin, cookie: nil)).timeoutInterval, 660)

    let companionRead = try XCTUnwrap(ApiRules.check(method: "GET", path: "/v1/web/chat/companion?shop=t_1", body: nil))
    XCTAssertFalse(companionRead.isChatSend)
    XCTAssertEqual(try XCTUnwrap(ApiRules.urlRequest(companionRead, origin: devOrigin, cookie: nil)).timeoutInterval, 30)
  }
}
