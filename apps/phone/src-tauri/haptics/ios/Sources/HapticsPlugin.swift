import HapticsCore
import Tauri
import UIKit
import WebKit

struct ImpactArgs: Decodable {
  let style: String?
}

struct NotificationArgs: Decodable {
  let kind: String?
}

/// Reduce Motion as iOS reports it.
struct SystemMotion: MotionPreference {
  var reduceMotion: Bool { UIAccessibility.isReduceMotionEnabled }
}

/// UIKit's three generators. One of each is kept, and `prepare` wakes it so a tap lands at once; UIKit wants them used
/// on the main thread, which `HapticsPlugin` guarantees.
@MainActor
final class UIKitHaptics: HapticEngine {
  private let light = UIImpactFeedbackGenerator(style: .light)
  private let medium = UIImpactFeedbackGenerator(style: .medium)
  private let heavy = UIImpactFeedbackGenerator(style: .heavy)
  private let notifier = UINotificationFeedbackGenerator()
  private let selector = UISelectionFeedbackGenerator()

  private func impact(_ style: ImpactStyle) -> UIImpactFeedbackGenerator {
    switch style {
    case .light: return light
    case .medium: return medium
    case .heavy: return heavy
    }
  }

  nonisolated func prepare(_ choice: HapticChoice) {
    MainActor.assumeIsolated {
      switch choice {
      case .impact(let style): impact(style).prepare()
      case .notification: notifier.prepare()
      case .selection: selector.prepare()
      }
    }
  }

  nonisolated func play(_ choice: HapticChoice) {
    MainActor.assumeIsolated {
      switch choice {
      case .impact(let style): impact(style).impactOccurred()
      case .notification(let kind):
        switch kind {
        case .success: notifier.notificationOccurred(.success)
        case .warning: notifier.notificationOccurred(.warning)
        case .error: notifier.notificationOccurred(.error)
        }
      case .selection: selector.selectionChanged()
      }
    }
  }
}

/// The page's haptics (apps/phone/src/haptics.ts). Each command answers at once and plays on the main queue, so the page
/// never waits on a tap. A word the plugin does not know is answered like any other: quietly, with nothing played.
class HapticsPlugin: Plugin {
  /// Made on first use, on the main queue: UIKitHaptics is main-actor isolated, so a stored-property initializer (which
  /// is not) cannot build it. Only the main queue reads or writes this.
  private var haptics: Haptics?

  private func fire(_ invoke: Invoke, _ choice: HapticChoice?) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      let haptics = self.haptics ?? MainActor.assumeIsolated { Haptics(engine: UIKitHaptics(), motion: SystemMotion()) }
      self.haptics = haptics
      haptics.fire(choice)
    }
    invoke.resolve()
  }

  @objc public func impact(_ invoke: Invoke) {
    let args = try? invoke.parseArgs(ImpactArgs.self)
    fire(invoke, HapticChoice.impact(named: args?.style))
  }

  @objc public func notification(_ invoke: Invoke) {
    let args = try? invoke.parseArgs(NotificationArgs.self)
    fire(invoke, HapticChoice.notification(named: args?.kind))
  }

  @objc public func selection(_ invoke: Invoke) {
    fire(invoke, .selection)
  }
}

@_cdecl("init_plugin_haptics")
public func initPlugin() -> Plugin {
  HapticsPlugin()
}
