import Foundation

/// How hard an impact taps. The page's words, which UIKit's generator styles are chosen from in the plugin.
public enum ImpactStyle: String, Equatable, CaseIterable {
  case light, medium, heavy
}

/// What a notification buzz says happened.
public enum NotificationKind: String, Equatable, CaseIterable {
  case success, warning, error
}

/// One haptic the page may ask for. Nothing else can be built from the page's words, so the plugin can only ever play
/// one of these seven.
public enum HapticChoice: Equatable {
  case impact(ImpactStyle)
  case notification(NotificationKind)
  case selection

  /// The choice a command's arguments name, or nil for a word the plugin does not know (an unknown style is no haptic,
  /// never a default one: a page that is wrong about the plugin should be quiet, not buzz).
  public static func impact(named style: String?) -> HapticChoice? {
    style.flatMap(ImpactStyle.init(rawValue:)).map(HapticChoice.impact)
  }

  public static func notification(named kind: String?) -> HapticChoice? {
    kind.flatMap(NotificationKind.init(rawValue:)).map(HapticChoice.notification)
  }
}

/// Whether the person has asked iOS for less motion (`UIAccessibility.isReduceMotionEnabled`), behind a protocol so the
/// rule below is tested on the Mac without UIKit.
public protocol MotionPreference {
  var reduceMotion: Bool { get }
}

/// What actually taps the phone (UIKit's generators in the plugin; a recorder in the tests).
public protocol HapticEngine {
  /// Wakes the generator for this choice ahead of `play`, so the tap lands without UIKit's start-up delay.
  func prepare(_ choice: HapticChoice)
  func play(_ choice: HapticChoice)
}

/// The rule: a haptic is played unless Reduce Motion is on, and a generator is prepared before it is used. The setting
/// is read at each call, so turning it on in Settings takes effect without a restart.
public struct Haptics {
  private let engine: HapticEngine
  private let motion: MotionPreference

  public init(engine: HapticEngine, motion: MotionPreference) {
    self.engine = engine
    self.motion = motion
  }

  /// Plays `choice` and says whether it did. Nothing is prepared either when Reduce Motion is on: the generators stay
  /// asleep.
  @discardableResult
  public func fire(_ choice: HapticChoice?) -> Bool {
    guard let choice, !motion.reduceMotion else { return false }
    engine.prepare(choice)
    engine.play(choice)
    return true
  }
}
