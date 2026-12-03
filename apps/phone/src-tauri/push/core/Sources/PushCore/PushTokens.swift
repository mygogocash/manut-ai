import Foundation

/// The tokens the app hands the Mac inside the channel (items 241 and 242): the device token for notifications, the
/// push-to-start token and the running activity's token, each as Apple gives it, in lower-case hex, the form the relay
/// checks (apps/api/src/apns.ts, `apnsDeviceToken`). The Mac hands them to the relay, never the app itself.
public enum PushTokens {
  public static func hex(_ token: Data) -> String {
    token.map { String(format: "%02x", $0) }.joined()
  }

  /// Which of APNs' two hosts the app's tokens work on: `sandbox` for a build signed for development, `production` for
  /// one from TestFlight or the App Store (docs/decisions/241-iphone-push.md: the environment is per token, and the app
  /// says which it is from its entitlement).
  ///
  /// iOS gives an app no public way to read its own entitlements, so this reads the provisioning profile the build
  /// carries (`embedded.mobileprovision`), whose plist sits in clear inside its signature. A build with no profile is
  /// one the App Store re-signed, which is production. A profile without the entitlement cannot get a token at all, and
  /// reads as nil.
  public static func environment(profile: Data?) -> String? {
    guard let profile else { return "production" }
    let text = String(decoding: profile, as: UTF8.self)
    guard let key = text.range(of: "<key>aps-environment</key>") else { return nil }
    let rest = text[key.upperBound...]
    guard let open = rest.range(of: "<string>"), let close = rest.range(of: "</string>", range: open.upperBound..<rest.endIndex) else { return nil }
    // Only white space may stand between the key and its value; anything else is another key's string.
    guard rest[rest.startIndex..<open.lowerBound].allSatisfy(\.isWhitespace) else { return nil }
    switch rest[open.upperBound..<close.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines) {
    case "development": return "sandbox"
    case "production": return "production"
    default: return nil
    }
  }
}
