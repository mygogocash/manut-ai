import Foundation

/// One cookie the jar keeps: its name, its value, and when it ends (seconds since 1970), or nil for one that lasts until
/// the jar is cleared. The API sets every one of its cookies with `Max-Age`, so in practice each has an end.
public struct Cookie: Codable, Equatable, Sendable {
  public let name: String
  public let value: String
  public let expires: Double?

  public init(name: String, value: String, expires: Double?) {
    self.name = name
    self.value = value
    self.expires = expires
  }

  func live(at now: Date) -> Bool {
    guard let expires else { return true }
    return expires > now.timeIntervalSince1970
  }
}

/// Reading the API's `Set-Cookie` lines as a browser would for a `__Host-` cookie, and keeping only the API's own
/// (apps/api/src/web-session.ts: `__Host-manut-sign-in`, `__Host-manut-access` and `__Host-manut-shop-<16 hex>`).
public enum SetCookie {
  public static let prefix = "__Host-manut-"
  public static let signInName = "__Host-manut-sign-in"
  static let maxName = 64
  static let maxValue = 4096

  /// What one line asks of the jar.
  public enum Change: Equatable, Sendable {
    case keep(Cookie)
    case remove(String)
  }

  /// URLSession joins every `Set-Cookie` line of an answer into one value with commas. A comma also sits inside an
  /// `Expires` date (`Wed, 09 Jun 2027 ...`), so a new line starts only where a comma is followed by a name and `=`.
  public static func lines(_ header: String) -> [String] {
    var lines: [String] = []
    for piece in header.components(separatedBy: ",") {
      if lines.isEmpty || !startsCookie(piece) {
        if lines.isEmpty { lines.append(piece) } else { lines[lines.count - 1] += "," + piece }
      } else {
        lines.append(piece)
      }
    }
    return lines.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  }

  private static func startsCookie(_ piece: Substring) -> Bool { startsCookie(String(piece)) }

  private static func startsCookie(_ piece: String) -> Bool {
    let trimmed = piece.drop(while: { $0 == " " || $0 == "\t" })
    guard let equals = trimmed.firstIndex(of: "=") else { return false }
    let name = trimmed[..<equals]
    return !name.isEmpty && name.unicodeScalars.allSatisfy(isTokenScalar)
  }

  /// The change one line asks for, or nil when the jar takes nothing from it: a cookie not of this app, a name or value
  /// a cookie may not hold, or a `__Host-` cookie that breaks its prefix's rules (not `Secure`, a `Domain`, a path other
  /// than `/`), which a browser refuses too.
  public static func change(_ line: String, now: Date) -> Change? {
    let parts = line.components(separatedBy: ";")
    guard let first = parts.first, let equals = first.firstIndex(of: "=") else { return nil }
    let name = first[..<equals].trimmingCharacters(in: .whitespaces)
    var value = first[first.index(after: equals)...].trimmingCharacters(in: .whitespaces)
    if value.count >= 2, value.hasPrefix("\""), value.hasSuffix("\"") { value = String(value.dropFirst().dropLast()) }
    guard name.hasPrefix(prefix), name.count <= maxName, name.unicodeScalars.allSatisfy(isTokenScalar) else { return nil }
    guard value.utf8.count <= maxValue, value.unicodeScalars.allSatisfy(isValueScalar) else { return nil }

    var secure = false
    var path: String?
    var domain = false
    var maxAge: Int?
    var expires: Date?
    for attribute in parts.dropFirst() {
      let pair = attribute.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
      guard let key = pair.first?.lowercased(), !key.isEmpty else { continue }
      let given = pair.count > 1 ? pair[1] : ""
      switch key {
      case "secure": secure = true
      case "path": path = given
      case "domain": domain = true
      // A Max-Age that is not a whole number is left out, as RFC 6265 says, and so is an Expires that is not a date.
      case "max-age": if let seconds = Int(given) { maxAge = seconds }
      case "expires": if let date = httpDate(given) { expires = date }
      default: continue
      }
    }
    guard secure, path == "/", !domain else { return nil }

    // Max-Age wins over Expires. Zero or less, or a date gone by, clears the cookie: that is how the API signs out.
    if let maxAge {
      if maxAge <= 0 { return .remove(name) }
      return .keep(Cookie(name: name, value: value, expires: now.timeIntervalSince1970 + Double(maxAge)))
    }
    if let expires {
      if expires <= now { return .remove(name) }
      return .keep(Cookie(name: name, value: value, expires: expires.timeIntervalSince1970))
    }
    return .keep(Cookie(name: name, value: value, expires: nil))
  }

  /// RFC 6265's token characters, which a cookie's name is made of.
  static func isTokenScalar(_ scalar: Unicode.Scalar) -> Bool {
    guard scalar.isASCII, scalar.value > 0x20, scalar.value < 0x7F else { return false }
    return !"()<>@,;:\\\"/[]?={} \t".unicodeScalars.contains(scalar)
  }

  /// RFC 6265's cookie-octet: printable ASCII but space, `"`, `,`, `;` and `\`.
  static func isValueScalar(_ scalar: Unicode.Scalar) -> Bool {
    guard scalar.isASCII, scalar.value > 0x20, scalar.value < 0x7F else { return false }
    return !"\",;\\".unicodeScalars.contains(scalar)
  }

  private static let dateFormats = ["EEE, dd MMM yyyy HH:mm:ss zzz", "EEEE, dd-MMM-yy HH:mm:ss zzz", "EEE MMM d HH:mm:ss yyyy"]

  static func httpDate(_ text: String) -> Date? {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(identifier: "GMT")
    for format in dateFormats {
      formatter.dateFormat = format
      if let date = formatter.date(from: text) { return date }
    }
    return nil
  }
}

/// What the jar's item holds: the cookies and the API origin that set them.
struct KeptJar: Codable {
  let origin: String
  let cookies: [Cookie]
}

/// Where the jar rests between launches: the Keychain item in the app (`KeychainJarStore`), memory in the tests.
public protocol JarStore: Sendable {
  /// The jar as it was kept, or nil when nothing is kept. Throws when the item is there but cannot be read now.
  func load() throws -> Data?
  func save(_ data: Data) throws
  func remove() throws
}

/// The cookies of the owner's web session, which only this side of the app ever holds: the page asks for a request and
/// reads its status and body, and never sees a cookie or a `Set-Cookie` line. An actor, so the answers of requests made
/// at once change the jar one at a time, in the order they arrive, each on top of what the last one left: none loses
/// another's cookie.
///
/// The jar is bound to the one API origin this build reaches. Every build of the app shares one Keychain item, so a dev
/// build and a production build would otherwise read each other's session and send it to the wrong API; the item
/// therefore records the origin that set its cookies, and a jar for another origin reads it as empty and never sends it.
public actor CookieJar {
  private let store: JarStore
  private let origin: ApiOrigin?
  private let now: @Sendable () -> Date
  /// Nil until the kept jar has been read.
  private var cookies: [String: Cookie]?
  /// Counts the clears. An answer whose request began before a clear must not put cookies back after it (a sign-in still
  /// in flight when the owner signs out), so `absorb` is told the count the request began under.
  private var cleared = 0

  /// `origin` is nil in a build with no API, whose jar is always empty.
  public init(store: JarStore, origin: ApiOrigin?, now: @escaping @Sendable () -> Date = { Date() }) {
    self.store = store
    self.origin = origin
    self.now = now
  }

  /// What a request that is about to start must hand back to `absorb`.
  public func generation() -> Int { cleared }

  /// The header and the generation in one call, with no suspension point between them: read by two calls, a clear
  /// could land between them and a request would send the cleared session under the new generation, which `absorb`
  /// would then accept back.
  public func snapshot(web: Bool) -> (cookie: String?, generation: Int) {
    (web ? header() : nil, cleared)
  }

  /// The `Cookie` header for a web route: every live cookie, by name, or nil when there is none.
  public func header() -> String? {
    guard let live = current()?.values.filter({ $0.live(at: now()) }), !live.isEmpty else { return nil }
    return live.sorted { $0.name < $1.name }.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
  }

  /// Whether the jar holds a live sign-in, which is all the page learns of it.
  public func signedIn() -> Bool {
    current()?[SetCookie.signInName]?.live(at: now()) ?? false
  }

  /// Takes in an answer's `Set-Cookie` value, and keeps the jar if anything changed. `generation` is what `generation()`
  /// said when the request began; if the jar was cleared since, the answer is stale and changes nothing.
  public func absorb(_ header: String, generation: Int? = nil) {
    if let generation, generation != cleared { return }
    guard origin != nil else { return }
    let at = now()
    let changes = SetCookie.lines(header).compactMap { SetCookie.change($0, now: at) }
    guard !changes.isEmpty, var jar = current() else { return }
    for change in changes {
      switch change {
      case .keep(let cookie): jar[cookie.name] = cookie
      case .remove(let name): jar.removeValue(forKey: name)
      }
    }
    jar = jar.filter { $0.value.live(at: at) }
    cookies = jar
    keep(jar)
  }

  /// Empties the jar and removes its item. Throws when the item could not be removed, so the page knows a sign-out did
  /// not finish on this phone.
  public func clear() throws {
    cleared += 1
    cookies = [:]
    try store.remove()
  }

  /// The jar, read from its item the first time. An item that is there but cannot be read now (the phone just locked) is
  /// neither used nor written over: nil, and the next call reads again. One that reads but does not decode is of no use
  /// to anyone, and the jar starts empty.
  private func current() -> [String: Cookie]? {
    if let cookies { return cookies }
    let loaded: Data?
    do {
      loaded = try store.load()
    } catch {
      return nil
    }
    guard let data = loaded else {
      cookies = [:]
      return cookies
    }
    // An item with no origin, or another's, was set by another API (or before the origin was recorded): none of it is
    // used, and the next change writes the item over.
    let kept = (try? JSONDecoder().decode(KeptJar.self, from: data)).flatMap { $0.origin == origin?.text ? $0.cookies : nil } ?? []
    cookies = Dictionary(kept.map { ($0.name, $0) }, uniquingKeysWith: { _, last in last })
    return cookies
  }

  /// A failed write keeps the jar in memory for this launch: the requests go on working, and the next change writes again.
  private func keep(_ jar: [String: Cookie]) {
    guard let origin else { return }
    let list = jar.values.sorted { $0.name < $1.name }
    guard let data = try? JSONEncoder().encode(KeptJar(origin: origin.text, cookies: list)) else { return }
    try? store.save(data)
  }
}
