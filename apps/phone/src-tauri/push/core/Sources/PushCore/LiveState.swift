import Foundation

/// What the Live Activity shows (item 242, docs/remote-access.md, "The Live Activity"): how many chats need the person,
/// how many are working, and the status word those two counts make. Nothing else: no Mac's name, no chat's title, no
/// word a chat said. iOS keeps this on the Lock Screen after the app has gone and can mirror it to a paired Apple Watch or
/// a Mac's menu bar, in front of whoever is looking at them, so the fields are pinned by a test
/// (`LiveStateTests.testCarriesTheStatusAndTwoCountsOnly`), and adding one fails until the docs say what it carries.
///
/// The relay sends it as an ActivityKit push's `content-state` (apps/api/src/apns.ts, `liveActivityRequest`), and iOS
/// decodes that with a plain `JSONDecoder`, so the keys are the relay's own (`status`, `needsYou`, `working`) and every
/// field is a type that decoder reads without help. Decoding is tolerant: a count that is missing, not a whole number or
/// out of range reads as 0 or the cap, and the status is worked out from the counts, as the relay works it out
/// (apps/api/src/live-activity.ts, `activityContent`), so no push can make the widget say something its own counts do
/// not.
public struct LiveState: Codable, Hashable, Sendable {
  public enum Status: String, Codable, Sendable, CaseIterable {
    case needsYou = "needs_you"
    case working
    case done
  }

  /// The relay's highest count (apps/api/src/apns.ts, `MAX_ACTIVITY_COUNT`).
  public static let maxCount = 999

  public private(set) var status: Status
  public private(set) var needsYou: Int
  public private(set) var working: Int

  public init(needsYou: Int, working: Int) {
    let needsYou = Self.bounded(needsYou)
    let working = Self.bounded(working)
    self.needsYou = needsYou
    self.working = working
    status = needsYou > 0 ? .needsYou : working > 0 ? .working : .done
  }

  /// Work has ended: "Done", with nothing counted.
  public static let done = LiveState(needsYou: 0, working: 0)

  private enum CodingKeys: String, CodingKey {
    case status, needsYou, working
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.init(needsYou: Self.count(container, .needsYou), working: Self.count(container, .working))
  }

  public func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(status, forKey: .status)
    try container.encode(needsYou, forKey: .needsYou)
    try container.encode(working, forKey: .working)
  }

  /// Whether there is work to follow. Done is the ending.
  public var isOngoing: Bool { status != .done }

  private static func bounded(_ count: Int) -> Int {
    min(max(count, 0), maxCount)
  }

  /// A count as the relay sends it, a whole number; anything else reads as none.
  private static func count(_ container: KeyedDecodingContainer<CodingKeys>, _ key: CodingKeys) -> Int {
    (try? container.decodeIfPresent(Int.self, forKey: key)) ?? 0
  }
}

#if canImport(ActivityKit) && os(iOS)
import ActivityKit

/// The Live Activity as ActivityKit knows it, compiled into the app's push plugin, which starts it on iOS 17.0 and 17.1
/// and hands on its tokens, and into the widget extension, which draws it.
///
/// The fixed attributes are empty on purpose, as GoSpark's are (`RemoteActivityAttributes`): iOS keeps them for the
/// activity's whole life and can mirror them to other screens, so a Mac's name or a shop's would sit there for hours.
/// Everything shown is in `LiveState`. The type's name is part of the relay's contract: a push that starts an
/// activity names it (`attributes-type`, apps/api/src/apns.ts `ACTIVITY_ATTRIBUTES_TYPE`), and apps/phone's
/// liveWords.test.ts holds the two to the same name.
public struct ManutActivityAttributes: ActivityAttributes {
  public typealias ContentState = LiveState
  public init() {}
}
#endif
