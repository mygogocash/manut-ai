import ActivityKit
import Foundation
import ObjectiveC
import PushCore
import Tauri
import UIKit
import UserNotifications
import WebKit

/// The device token with its environment, and the Live Activity's tokens where there are any: what the page hands the
/// Mac as `apns` (packages/remote-channel/src/push.ts, `ApnsTarget`). A token the app does not have is left out.
struct Target: Encodable {
  let token: String
  let env: String
  let start: String?
  let activity: String?
}

struct CurrentAnswer: Encodable {
  let target: Target?
  let pushToStart: Bool
}

struct RegisterAnswer: Encodable {
  let ok: Bool
  let target: Target?
  let why: String?
  let pushToStart: Bool

  static func refused(_ why: String) -> RegisterAnswer {
    RegisterAnswer(ok: false, target: nil, why: why, pushToStart: PushCenter.pushToStart)
  }
}

struct ShowArgs: Decodable {
  let needsYou: Int
  let working: Int
  /// The tour's screenshots on the Simulator (PushPreview.swift); a build for a device ignores it.
  let preview: Bool?
}

/// The page's notifications and Live Activity (apps/phone/src/nativePush.ts, which gives the shared client its
/// `NativePush`). Tauri calls each command on its own queue; every one hops to the main actor, where `PushCenter` keeps
/// its state, so no two of them touch it at once.
class PushPlugin: Plugin {
  override func load(webview: WKWebView) {
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        // The page hears this as `tokens` and reads `current` again, so a token that came while a session is open (an
        // activity the relay started gave its own, say) reaches the Mac now rather than at the next session.
        PushCenter.shared.start { [weak self] in self?.trigger("tokens", data: [:]) }
      }
    }
  }

  @objc public func current(_ invoke: Invoke) {
    Task { @MainActor in invoke.resolve(await PushCenter.shared.current()) }
  }

  @objc public func register(_ invoke: Invoke) {
    Task { @MainActor in invoke.resolve(await PushCenter.shared.register()) }
  }

  @objc public func unregister(_ invoke: Invoke) {
    Task { @MainActor in
      await PushCenter.shared.unregister()
      invoke.resolve()
    }
  }

  @objc public func show(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(ShowArgs.self) else { return invoke.reject("failed", code: "failed") }
    let state = LiveState(needsYou: args.needsYou, working: args.working)
    Task { @MainActor in
      #if targetEnvironment(simulator)
      if args.preview == true {
        await PushPreview.show(state)
        return invoke.resolve()
      }
      #endif
      await PushCenter.shared.show(state)
      invoke.resolve()
    }
  }
}

/// Apple's registration and ActivityKit's tokens, one per app.
///
/// - The person's switch ("Tell me when my Mac needs me") is kept here across launches, as one flag: on from a
///   registration they asked for, off from turning it off. iOS's permission cannot say it, since the permission
///   outlives the switch, and the page reads "on" as `current` answering a target.
/// - The device token comes from Apple through the app delegate. tao, which runs the app (Tauri's iOS window layer),
///   declares the app delegate and answers neither of Apple's two registration callbacks, so they are added to its class
///   here, once, before the first registration.
/// - The Live Activity's tokens come from ActivityKit: the push-to-start token from iOS 17.2, and the running activity's
///   update token, which iOS gives for an activity this app started and, from iOS 18, for one the relay started by
///   push (the start's `input-push-token`). One activity at a time: a new one ends any other at once.
@MainActor
final class PushCenter {
  static let shared = PushCenter()

  /// Whether iOS lets the relay start the activity by push. Before 17.2 the app starts its own while open (`show`).
  nonisolated static var pushToStart: Bool {
    if #available(iOS 17.2, *) { return true }
    return false
  }

  /// Which APNs host this build's tokens work on: the Simulator's are the sandbox's; a device build's come from its
  /// provisioning profile (PushCore's `PushTokens.environment`). Nil for a build that cannot have a token at all.
  nonisolated static let environment: String? = {
    #if targetEnvironment(simulator)
    return "sandbox"
    #else
    let profile = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision").flatMap { try? Data(contentsOf: $0) }
    return PushTokens.environment(profile: profile)
    #endif
  }()

  private static let onKey = "manut.push.on"
  /// How long a registration waits for Apple's answer before it counts as failed.
  private static let registrationWait: TimeInterval = 30

  private let defaults = UserDefaults.standard
  private var deviceToken: String?
  private var waiting: [CheckedContinuation<String?, Never>] = []
  private var attempt = 0
  private var startToken: String?
  /// The followed activity and the token handed on for it (PushCore's `ActivityTokens`).
  private var tokens = ActivityTokens()
  private var followed: Set<String> = []
  private var onChange: (() -> Void)?
  private var started = false

  func start(onChange: @escaping () -> Void) {
    self.onChange = onChange
    guard !started else { return }
    started = true
    installDelegateHooks()
    watchActivities()
    // Apple asks an app to register at every launch; it answers with the token, the same one unless it changed.
    Task {
      if await self.isOn() { _ = await self.deviceTokenNow() }
    }
  }

  func current() async -> CurrentAnswer {
    guard await isOn(), let env = Self.environment, let token = await deviceTokenNow() else {
      return CurrentAnswer(target: nil, pushToStart: Self.pushToStart)
    }
    return CurrentAnswer(target: target(token, env), pushToStart: Self.pushToStart)
  }

  /// From the person's tap: the permission prompt (only the first time; after that iOS answers as they set it), then
  /// Apple's registration.
  func register() async -> RegisterAnswer {
    let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    guard granted else { return .refused("denied") }
    guard let env = Self.environment, let token = await deviceTokenNow() else { return .refused("failed") }
    defaults.set(true, forKey: Self.onKey)
    return RegisterAnswer(ok: true, target: target(token, env), why: nil, pushToStart: Self.pushToStart)
  }

  /// The switch turned off: the token no longer reaches this phone, and the activity leaves the Lock Screen at once.
  func unregister() async {
    defaults.set(false, forKey: Self.onKey)
    UIApplication.shared.unregisterForRemoteNotifications()
    deviceToken = nil
    settle(nil)
    for activity in Activity<ManutActivityAttributes>.activities {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }

  /// The page's counts, on iOS 17.0 and 17.1 only (`LocalActivityPlan`).
  func show(_ state: LiveState) async {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let running = Activity<ManutActivityAttributes>.activities.first { Self.isRunning($0) }
    switch LocalActivityPlan.decide(state, pushToStart: Self.pushToStart, running: running != nil, now: .now) {
    case .none:
      return
    case .start(let state, let staleAt):
      // With a push token, which reaches the Mac like any other, so the relay updates and ends it from then on.
      guard let activity = try? Activity.request(attributes: ManutActivityAttributes(), content: ActivityContent(state: state, staleDate: staleAt), pushType: .token) else { return }
      follow(activity)
    case .update(let state, let staleAt):
      await running?.update(ActivityContent(state: state, staleDate: staleAt))
    case .end(let dismissAt):
      await running?.end(ActivityContent(state: .done, staleDate: nil), dismissalPolicy: .after(dismissAt))
    }
  }

  /// Apple's answer, whenever it comes (PushCore's `DeviceTokenArrival`): to whoever waits; or, when it is new and the
  /// switch is on, to the page, which hands it on now; or nowhere.
  func registered(_ data: Data) {
    let token = PushTokens.hex(data)
    switch DeviceTokenArrival.decide(waiting: !waiting.isEmpty, on: defaults.bool(forKey: Self.onKey), known: deviceToken, token: token) {
    case .settle:
      deviceToken = token
      settle(token)
    case .tell:
      deviceToken = token
      onChange?()
    case .keep, .drop:
      break
    }
  }

  func failedToRegister() {
    settle(nil)
  }

  // MARK: - Apple's registration

  private func isOn() async -> Bool {
    guard defaults.bool(forKey: Self.onKey) else { return false }
    let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
    // Read again: the person may have turned the switch off while iOS answered, and then no target may go out.
    guard defaults.bool(forKey: Self.onKey) else { return false }
    return status == .authorized || status == .provisional || status == .ephemeral
  }

  private func deviceTokenNow() async -> String? {
    if let deviceToken { return deviceToken }
    return await withCheckedContinuation { continuation in
      waiting.append(continuation)
      guard waiting.count == 1 else { return }
      attempt += 1
      let mine = attempt
      UIApplication.shared.registerForRemoteNotifications()
      // Apple answers within seconds, or not at all (no network, a build without the entitlement): then none.
      DispatchQueue.main.asyncAfter(deadline: .now() + Self.registrationWait) { [weak self] in
        MainActor.assumeIsolated {
          guard let self, self.attempt == mine else { return }
          self.settle(nil)
        }
      }
    }
  }

  private func settle(_ token: String?) {
    attempt += 1
    let resumed = waiting
    waiting = []
    for continuation in resumed { continuation.resume(returning: token) }
  }

  private func installDelegateHooks() {
    guard let delegate = UIApplication.shared.delegate, let type = object_getClass(delegate) else { return }
    let token: @convention(block) (AnyObject, UIApplication, NSData) -> Void = { _, _, data in
      MainActor.assumeIsolated { PushCenter.shared.registered(data as Data) }
    }
    let failure: @convention(block) (AnyObject, UIApplication, NSError) -> Void = { _, _, _ in
      MainActor.assumeIsolated { PushCenter.shared.failedToRegister() }
    }
    // class_addMethod leaves a method the class already has alone, so a delegate that answers these itself keeps its own.
    class_addMethod(type, NSSelectorFromString("application:didRegisterForRemoteNotificationsWithDeviceToken:"),
                    imp_implementationWithBlock(unsafeBitCast(token, to: AnyObject.self)), "v@:@@")
    class_addMethod(type, NSSelectorFromString("application:didFailToRegisterForRemoteNotificationsWithError:"),
                    imp_implementationWithBlock(unsafeBitCast(failure, to: AnyObject.self)), "v@:@@")
  }

  // MARK: - The Live Activity's tokens

  /// The tokens beside the device token, only while the person allows Live Activities for the app (Settings); without
  /// them the relay has nothing to push to.
  private func target(_ token: String, _ env: String) -> Target {
    let live = ActivityAuthorizationInfo().areActivitiesEnabled
    return Target(token: token, env: env, start: live ? startToken : nil, activity: live ? tokens.token : nil)
  }

  private func watchActivities() {
    if #available(iOS 17.2, *) {
      Task {
        for await data in Activity<ManutActivityAttributes>.pushToStartTokenUpdates {
          self.startToken = PushTokens.hex(data)
          self.onChange?()
        }
      }
    }
    Task {
      for await activity in Activity<ManutActivityAttributes>.activityUpdates { self.follow(activity) }
    }
    Task {
      for await _ in ActivityAuthorizationInfo().activityEnablementUpdates { self.onChange?() }
    }
    // An activity an earlier launch left running is followed; any other of this app's ends now.
    if let kept = Activity<ManutActivityAttributes>.activities.last(where: { Self.isRunning($0) }) { follow(kept) }
  }

  private func follow(_ activity: Activity<ManutActivityAttributes>) {
    guard followed.insert(activity.id).inserted else { return }
    // From now on only this one's token is handed on: an older one's, given while it ends, is not, and the one handed
    // on until now goes at once, which the page hears.
    if tokens.follow(activity.id) { onChange?() }
    // One at a time: an older one, running or ended and waiting for its dismissal, would sit beside this one.
    for other in Activity<ManutActivityAttributes>.activities where other.id != activity.id {
      Task { await other.end(nil, dismissalPolicy: .immediate) }
    }
    if let data = activity.pushToken { took(activity, data) }
    Task {
      for await data in activity.pushTokenUpdates { self.took(activity, data) }
    }
    Task {
      for await state in activity.activityStateUpdates where state == .ended || state == .dismissed {
        if self.tokens.ended(activity.id) { self.onChange?() }
      }
    }
  }

  private func took(_ activity: Activity<ManutActivityAttributes>, _ data: Data) {
    if tokens.took(activity.id, PushTokens.hex(data)) { onChange?() }
  }

  private static func isRunning(_ activity: Activity<ManutActivityAttributes>) -> Bool {
    activity.activityState == .active || activity.activityState == .stale
  }
}

@_cdecl("init_plugin_push")
public func initPlugin() -> Plugin {
  return PushPlugin()
}
