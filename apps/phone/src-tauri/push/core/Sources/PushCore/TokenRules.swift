/// The rules for which tokens the app hands the Mac when Apple and ActivityKit give them at times of their own (items 241
/// and 242), kept apart from the plugin (PushPlugin.swift) so `swift test` holds them.

/// Which activity's token the app hands on: only the activity it follows now. One it replaced is being ended, and a token
/// it gives meanwhile, or its end, must not change what the Mac is told, or the relay would update an activity no longer
/// shown and miss the one that is.
public struct ActivityTokens: Equatable, Sendable {
  /// The activity the app follows now.
  public private(set) var followed: String?
  /// The activity whose token the app hands on, and that token.
  public private(set) var id: String?
  public private(set) var token: String?

  public init() {}

  /// The app follows `id` from now on: the one before it no longer gives a token that counts, and its token, if it is
  /// the one handed on, is taken away at once (true then), so the relay stops updating an activity being ended while the
  /// new one's token is still to come.
  public mutating func follow(_ id: String) -> Bool {
    followed = id
    guard let current = self.id, current != id else { return false }
    self.id = nil
    token = nil
    return true
  }

  /// Activity `id` gave `token`: true when that changes what the app hands on.
  public mutating func took(_ id: String, _ token: String) -> Bool {
    guard id == followed, self.id != id || self.token != token else { return false }
    self.id = id
    self.token = token
    return true
  }

  /// Activity `id` ended or was dismissed: true when that takes away the token the app hands on.
  public mutating func ended(_ id: String) -> Bool {
    guard self.id == id else { return false }
    self.id = nil
    token = nil
    return true
  }
}

/// What the app does with a device token Apple gives (`application(_:didRegisterForRemoteNotificationsWithDeviceToken:)`).
public enum DeviceTokenArrival: Equatable, Sendable {
  /// Someone waits for it (a registration the person asked for, or the one at launch): kept, and handed to them.
  case settle
  /// Nobody waits, and it is new: a token Apple changed by itself, or the first one, come after the wait gave up. Kept,
  /// and the page hears of it, so it reaches the Mac now rather than at the next session.
  case tell
  /// The same token again: nothing to do.
  case keep
  /// Nobody waits and the switch is off: one asked for before the switch went off, or for a registration that already
  /// failed. Not kept, since a kept token would be handed out later without registering again.
  case drop

  public static func decide(waiting: Bool, on: Bool, known: String?, token: String) -> DeviceTokenArrival {
    if waiting { return .settle }
    guard on else { return .drop }
    return known == token ? .keep : .tell
  }
}
