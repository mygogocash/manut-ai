import { describe, expect, it } from "vitest";
import {
  APNS_ENVIRONMENTS, MAX_APNS_TOKEN, MAX_PUSH_ADDRESS, MIN_APNS_TOKEN, PUSH_HOSTS, apnsTargetOf, apnsTargetOk, apnsTokenOk, pushAddressOk,
  sameApnsTarget,
} from "../src/index";

/// A phone's push address (item 78d): only the three push services' own hosts, over https at the default port, with a
/// path, and in the URL parser's own form. The relay checks the same rule (apps/api/src/web-push.ts), and its tests hold
/// its list to this one.

describe("a push address", () => {
  it("is taken from Apple's, Google's and Mozilla's push services", () => {
    expect(PUSH_HOSTS).toEqual(["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com"]);
    for (const address of [
      "https://web.push.apple.com/QGuQyavXutnMH8iVgwGGgVwKbd5Wfa1DXQWCeQGAkdaBJgJ1wUtklzp9KgAoWwPbIaHRdQ0v7gkTSDNDUPkIWRtNlVhLwtiO4Lq",
      "https://fcm.googleapis.com/fcm/send/dpH5lCsTSSM:APA91bHqjZxM0VImWWqDRN7U0a3AycjUf4O-byuxb_wJsKRaKvV_iKw56s16ekq6FUqoCF7k2nICUpd8fHPxVTgqLunFeVeB9lLCQZyohyAztTH8ZQL9WCxKpA6dvTG_TUIhQUFq_n",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAAABjZ3cK-something_long",
    ]) {
      expect(pushAddressOk(address), address).toBe(true);
    }
  });

  it("is refused anywhere else, and in any other form", () => {
    for (const address of [
      "https://example.com/push/1",
      "https://push.apple.com/abc",
      "https://web.push.apple.com.example.com/abc",
      "https://evil.fcm.googleapis.com/fcm/send/abc",
      "https://notify.windows.com/w/?token=abc",
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://user:pass@fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com/fcm/send/abc#frag",
      "https://fcm.googleapis.com/",
      "https://fcm.googleapis.com",
      "https://FCM.googleapis.com/fcm/send/abc",
      " https://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com/fcm/send/a b",
      "https://fcm.googleapis.com/fcm/send/../../x",
      `https://fcm.googleapis.com/${"a".repeat(MAX_PUSH_ADDRESS)}`,
      "javascript:alert(1)",
      "",
    ]) {
      expect(pushAddressOk(address), address).toBe(false);
    }
    for (const value of [null, undefined, 42, {}, ["https://fcm.googleapis.com/fcm/send/abc"]]) expect(pushAddressOk(value)).toBe(false);
  });
});

/// An iPhone app's APNs device token (item 241): lower-case hex of 32 to 255 whole bytes, with one of Apple's two
/// environments. The relay checks the same rule (apps/api/src/apns.ts), and its tests hold its copy to this one.
describe("an APNs target", () => {
  const token = "a1".repeat(32);

  it("takes a token of 32 to 255 bytes in lower-case hex, for sandbox or production", () => {
    expect(APNS_ENVIRONMENTS).toEqual(["sandbox", "production"]);
    for (const value of [token, "0".repeat(MIN_APNS_TOKEN), "f".repeat(MAX_APNS_TOKEN), "0123456789abcdef".repeat(10)]) {
      expect(apnsTokenOk(value), value).toBe(true);
    }
    expect(apnsTargetOk({ token, env: "sandbox" })).toBe(true);
    expect(apnsTargetOk({ token, env: "production" })).toBe(true);
  });

  it("refuses any other token, environment or shape", () => {
    for (const value of [
      "a1".repeat(31),
      "0".repeat(MAX_APNS_TOKEN + 2),
      `${token}0`,
      token.toUpperCase(),
      `${token.slice(2)}g1`,
      `${token.slice(2)} 1`,
      `../${token}`,
      "",
      null,
      42,
      ["a1"],
    ]) {
      expect(apnsTokenOk(value), String(value)).toBe(false);
    }
    for (const value of [
      { token, env: "development" },
      { token, env: "Production" },
      { token },
      { env: "sandbox" },
      { token: token.toUpperCase(), env: "sandbox" },
      [token, "sandbox"],
      token,
      null,
    ]) {
      expect(apnsTargetOk(value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe("an APNs target's Live Activity tokens (item 242)", () => {
  const token = "a1".repeat(32);
  const start = "b2".repeat(32);
  const activity = "c3".repeat(40);

  it("are taken absent, null, or by the device token's own rule", () => {
    for (const value of [{ token, env: "sandbox", start }, { token, env: "production", activity }, { token, env: "sandbox", start, activity },
      { token, env: "sandbox", start: null, activity: null }]) {
      expect(apnsTargetOk(value), JSON.stringify(value)).toBe(true);
    }
    for (const value of [{ token, env: "sandbox", start: start.toUpperCase() }, { token, env: "sandbox", activity: "ab" },
      { token, env: "sandbox", start: 7 }, { token, env: "sandbox", activity: `${activity.slice(4)}/../` }, { token, env: "sandbox", start: "" }]) {
      expect(apnsTargetOk(value), JSON.stringify(value)).toBe(false);
    }
  });

  it("are kept and compared with the target, and nothing else of it is", () => {
    const sent = { token, env: "sandbox" as const, start, activity: null, title: "Refund for order 1042" };
    expect(apnsTargetOf(sent)).toEqual({ token, env: "sandbox", start });
    expect(sameApnsTarget({ token, env: "sandbox", start }, { token, env: "sandbox", start, activity: null })).toBe(true);
    expect(sameApnsTarget({ token, env: "sandbox", start }, { token, env: "sandbox", start, activity })).toBe(false);
    expect(sameApnsTarget({ token, env: "sandbox" }, { token, env: "sandbox", start })).toBe(false);
    expect(sameApnsTarget({ token, env: "sandbox" }, { token, env: "production" })).toBe(false);
  });
});
