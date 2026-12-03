#if targetEnvironment(simulator)
import ActivityKit
import PushCore
import UIKit

/// The Live Activity on the Simulator, for the tour's screenshots only (scripts/ios-sim.mjs --tour, src/tour.ts). A
/// Simulator can receive no ActivityKit push (`simctl push` sends application notifications only), so the relay can
/// start nothing there; this starts the app's own activity with the tour's counts whatever the iOS version, and once the
/// app has gone to the background it repeats them with an alert, which brings up the expanded Dynamic Island for a few
/// seconds. None of it is in a build for a device: the whole file is compiled for the Simulator alone.
@MainActor
enum PushPreview {
  private static var observer: NSObjectProtocol?
  /// The background task that keeps the app awake until the alert is sent, kept here rather than captured, so iOS's
  /// expiry handler and the send end the same one, once.
  private static var task = UIBackgroundTaskIdentifier.invalid

  static func show(_ state: LiveState) async {
    let running = Activity<ManutActivityAttributes>.activities.first { $0.activityState == .active || $0.activityState == .stale }
    let content = ActivityContent(state: state, staleDate: Date.now.addingTimeInterval(LocalActivityPlan.staleAfter))
    guard state.isOngoing else {
      await running?.end(ActivityContent(state: .done, staleDate: nil), dismissalPolicy: .immediate)
      return
    }
    if let running {
      await running.update(content)
    } else {
      _ = try? Activity.request(attributes: ManutActivityAttributes(), content: content, pushType: nil)
    }
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { alertSoon(content) }
    }
  }

  /// Six seconds into the background, long enough for the other app to come forward and the compact island's
  /// screenshot to be taken first, the same content again with an alert. A background task keeps the app awake until
  /// it is sent.
  private static func alertSoon(_ content: ActivityContent<LiveState>) {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    endTask()
    // iOS calls the expiry handler on the main thread.
    task = UIApplication.shared.beginBackgroundTask(withName: "Live Activity preview") {
      MainActor.assumeIsolated { endTask() }
    }
    Task {
      try? await Task.sleep(for: .seconds(6))
      let alert = AlertConfiguration(title: "Manut AI", body: "Manut AI", sound: .default)
      await Activity<ManutActivityAttributes>.activities.first?.update(content, alertConfiguration: alert)
      // The script waits for this line before the expanded screenshot. Standard output reaches the Simulator's log
      // through Tauri's iOS entry point, and is flushed at once, since a pipe would otherwise hold it.
      print("MANUT_TOUR ISLAND-ALERT")
      fflush(stdout)
      endTask()
    }
  }

  private static func endTask() {
    guard task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}
#endif
