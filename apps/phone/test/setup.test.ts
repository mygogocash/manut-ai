// What the app runs on (src/setup.ts): the API it may reach, the name it pairs by, the live backend only with an API and
// with the app's own push (items 241 and 242), and Practice mode as the app is, with no notifications switch.
import { DESKTOP_NAME } from "@manut/machine-client";
import { describe, expect, it, vi } from "vitest";
import { memoryKeychain } from "../src/keychain";
import { apiOriginOf, appName, phoneSetup, VaultWatch } from "../src/setup";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";

describe("the API the app was built for", () => {
  it("is an https origin on manut.xyz or a name under it, and nothing more", () => {
    expect(apiOriginOf("https://dev.manut.xyz")).toBe("https://dev.manut.xyz");
    expect(apiOriginOf(" https://manut.xyz/ ")).toBe("https://manut.xyz");
  });

  it("is none for anything else, so the app shows practice only", () => {
    for (const text of [
      undefined,
      "",
      "  ",
      "same-origin",
      "http://dev.manut.xyz",
      "https://dev.manut.xyz:8443",
      "https://dev.manut.xyz/v1",
      "https://dev.manut.xyz/?x=1",
      "https://dev.manut.xyz/#x",
      "https://user:pass@dev.manut.xyz",
      "https://notmanut.xyz",
      "https://manut.xyz.example.com",
      "wss://dev.manut.xyz",
    ]) {
      expect(apiOriginOf(text)).toBeNull();
    }
  });
});

describe("the name the app pairs by", () => {
  it("says the kind of device and the app, and is never the desktop's name", () => {
    expect(appName(IPHONE)).toBe("iPhone, Manut AI app");
    expect(appName(IPAD)).toBe("iPad, Manut AI app");
    for (const agent of [IPHONE, IPAD, MAC, ""]) expect(appName(agent)).not.toBe(DESKTOP_NAME);
  });
});

describe("the app's setup", () => {
  const options = { label: "Your Mac", reason: "Unlock", userAgent: IPHONE };

  it("has no live backend without an API, and a pretend Mac either way", () => {
    const setup = phoneSetup({ ...options, apiOrigin: undefined, watch: new VaultWatch() });
    expect(setup.live).toBeNull();
    expect(setup.practice().practice).toBeTruthy();
  });

  it("has a live backend with one, pushed to through the app's own plugin, and Practice mode with no notifications", () => {
    const push = { current: async () => null, register: async () => ({ ok: false, why: "failed" }) as const, unregister: async () => undefined };
    const setup = phoneSetup({ ...options, apiOrigin: "https://dev.manut.xyz", watch: new VaultWatch(), keychain: memoryKeychain(), push });
    expect(setup.live).not.toBeNull();
    // The app's web view has no Web Push: the switch is the plugin's, offered while the relay pushes to the app.
    expect(setup.live?.push).toBeUndefined();
    expect(setup.live?.pushKey).toBeUndefined();
    expect(setup.live?.nativePush).toBe(push);
    expect(typeof setup.live?.apns).toBe("function");
    const { backend, practice } = setup.practice();
    expect(backend.push).toBeUndefined();
    expect(backend.pushKey).toBeUndefined();
    expect(backend.nativePush).toBeUndefined();
    // The pretend Mac's own digits button still works through the practice it came from.
    expect(typeof practice.typeDigits).toBe("function");
  });

  it("gives Practice the full composer: its pretend Mac gives Work, and the floor still holds Terminal and Manage back", async () => {
    // Advance only Practice mode's simulated connect/request sleeps (`wait(300)` and `200 ms`) deterministically instead of waiting wall time.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const setup = phoneSetup({ ...options, apiOrigin: undefined, watch: new VaultWatch() });
      const { backend, practice } = setup.practice();
      expect(practice).toBeTruthy();
      // A Mac as the vault keeps one; the pretend link reads only its two ids.
      const connecting = backend.connect({ hostId: "P".repeat(43), deviceId: "0F8FAD5B-D9CB-469F-A165-70867728950E" } as never);
      await vi.runAllTimersAsync();
      const opened = await connecting;
      if (!opened.ok) throw new Error("practice did not connect");
      const asking = opened.link.request({ t: "status" });
      await vi.runAllTimersAsync();
      const status = await asking;
      expect(status?.grant).toEqual({ level: "work", terminal: false, manage: false });
      expect(await opened.link.request({ t: "term_open" })).toEqual({ t: "refused", reason: "level" });
      opened.link.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the frame what the vault said", async () => {
    const watch = new VaultWatch();
    const keychain = memoryKeychain();
    const setup = phoneSetup({ ...options, apiOrigin: "https://dev.manut.xyz", watch, keychain });
    let heard = 0;
    const stop = watch.subscribe(() => (heard += 1));
    expect(watch.get()).toEqual({ machines: null, refusal: null });
    expect(await setup.live?.vault.list()).toEqual([]);
    expect(watch.get()).toEqual({ machines: 0, refusal: null });
    keychain.refuse = "cancelled";
    await expect(setup.live?.vault.list()).rejects.toThrow();
    expect(watch.get()).toEqual({ machines: null, refusal: "cancelled" });
    watch.retry();
    expect(watch.get()).toEqual({ machines: null, refusal: null });
    stop();
    watch.machines(2);
    expect(heard).toBe(3);
  });
});
