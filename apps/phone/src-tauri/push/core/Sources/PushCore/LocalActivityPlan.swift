import Foundation

/// What the app does with the counts the page hands it, on iOS 17.0 and 17.1 only (item 242). iOS starts an activity by
/// push only from 17.2, so before that the app starts its own while it is open, with a push token, and from then on the
/// relay updates and ends it by push as it does one it started. From 17.2 the app never starts one: the relay does, and
/// this answers nothing.
///
/// The times are the relay's (apps/api/src/apns.ts): content counts as current for 15 minutes unless something replaces
/// it, and an ended activity stays on the Lock Screen for 20, showing "Done".
public enum LocalActivityPlan: Equatable, Sendable {
  case none
  case start(LiveState, staleAt: Date)
  case update(LiveState, staleAt: Date)
  case end(dismissAt: Date)

  public static let staleAfter: TimeInterval = 15 * 60
  public static let dismissAfter: TimeInterval = 20 * 60

  /// - Parameters:
  ///   - pushToStart: whether iOS lets the relay start the activity by push (17.2 and later).
  ///   - running: whether this app's activity is running (started and not yet ended).
  public static func decide(_ state: LiveState, pushToStart: Bool, running: Bool, now: Date) -> LocalActivityPlan {
    guard !pushToStart else { return .none }
    if !state.isOngoing { return running ? .end(dismissAt: now.addingTimeInterval(dismissAfter)) : .none }
    let staleAt = now.addingTimeInterval(staleAfter)
    return running ? .update(state, staleAt: staleAt) : .start(state, staleAt: staleAt)
  }
}
