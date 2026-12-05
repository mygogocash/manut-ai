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
    ] {
      XCTAssertNil(ApiRules.check(method: "GET", path: path, body: nil), path)
    }
    XCTAssertNotNil(ApiRules.check(method: "POST", path: "/v1/web/approvals/apv_01-x.y~z/decision", body: "{}"))
    XCTAssertNil(ApiRules.check(method: "GET", path: "/v1/web/" + String(repeating: "a", count: 2048), body: nil))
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
  }
}
