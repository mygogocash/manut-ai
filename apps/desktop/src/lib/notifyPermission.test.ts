// Notification permission pre-prompt and silent checking (item 237v): background notifications check whether system
// permission is already granted without ever invoking `requestPermission()`. Only an explicit agreement in Manut AI's
// own pre-prompt (`requestNotifyPermission`) opens macOS's or the browser's sheet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./notify";

const h = vi.hoisted(() => ({
  granted: false,
  requestAnswer: "granted" as "granted" | "denied" | "default",
  isGrantedCalls: 0,
  requestCalls: 0,
  sent: [] as Record<string, unknown>[],
  requestDeferred: null as null | (() => Promise<"granted" | "denied" | "default">),
}));

vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: async () => {
    h.isGrantedCalls += 1;
    return h.granted;
  },
  requestPermission: async () => {
    h.requestCalls += 1;
    if (h.requestDeferred) return h.requestDeferred();
    return h.requestAnswer;
  },
  registerActionTypes: async () => {},
  onAction: async () => ({ unregister: async () => {} }),
  sendNotification: (opts: Record<string, unknown>) => void h.sent.push(opts),
}));

const fakeStorage = (seed: Record<string, string> = {}, failWrites = false) => {
  const data = { ...seed };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      if (failWrites) throw new Error("storage refused");
      data[k] = v;
    },
    removeItem: (k: string) => {
      delete data[k];
    },
  };
};

const news: Note = { title: "Buddy", body: "Replied to Mali.", bot: "buddy", tag: "buddy:message" };

async function load() {
  vi.resetModules();
  const perm = await import("./notifyPermission");
  const notify = await import("./notify");
  return { perm, notify };
}

beforeEach(() => {
  h.granted = false;
  h.requestAnswer = "granted";
  h.isGrantedCalls = 0;
  h.requestCalls = 0;
  h.sent.length = 0;
  h.requestDeferred = null;
  vi.useFakeTimers({ toFake: ["Date"] });
  // Noon in Bangkok: outside quiet hours so notify-rules lets notifications through.
  vi.setSystemTime(new Date("2026-11-24T12:00:00+07:00"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Tauri notification permission flow (item 237v)", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("localStorage", fakeStorage());
  });

  it("never calls macOS requestPermission() directly when a background notification arrives ungranted", async () => {
    const { perm, notify } = await load();
    const delivered = await notify.showNote(news);
    expect(delivered).toBe(false);
    expect(h.isGrantedCalls).toBe(1);
    expect(h.requestCalls).toBe(0);
    expect(h.sent).toEqual([]);
    // Marks that a background notification tried to ring so Manut AI can show its own pre-prompt.
    const snap = perm.getNotifyPermissionState();
    expect(snap).toMatchObject({ system: "prompt", asked: "none", wanted: true, checked: true });
    expect(perm.showHomeNotifyPrompt(true, snap)).toBe(true);
    expect(perm.notifySettingsMode(true, snap)).toBe("preprompt");
  });

  it("invokes OS requestPermission() only after the person confirms Manut AI's pre-prompt, and shares in-flight requests", async () => {
    const storage = fakeStorage();
    vi.stubGlobal("localStorage", storage);
    let resolveAsk!: (v: "granted" | "denied") => void;
    h.requestDeferred = () => new Promise((r) => (resolveAsk = r));
    const { perm, notify } = await load();
    await perm.refreshNotifyPermission();

    const first = perm.requestNotifyPermission();
    const second = perm.requestNotifyPermission();
    expect(perm.getNotifyPermissionState().requesting).toBe(true);
    await vi.waitFor(() => expect(typeof resolveAsk).toBe("function"));
    resolveAsk("granted");
    h.granted = true;
    expect(await Promise.all([first, second])).toEqual(["granted", "granted"]);
    expect(h.requestCalls).toBe(1);
    expect(storage.data["manut.notify.asked"]).toBe("asked");
    expect(perm.getNotifyPermissionState()).toMatchObject({ system: "granted", asked: "asked", wanted: false, requesting: false, checked: true });

    // Once granted, background notifications deliver immediately without asking again.
    expect(await notify.showNote(news)).toBe(true);
    expect(h.sent).toHaveLength(1);
    expect(h.requestCalls).toBe(1);
  });

  it("treats a denied OS answer as denied until macOS System Settings turns it back on", async () => {
    const storage = fakeStorage();
    vi.stubGlobal("localStorage", storage);
    h.requestAnswer = "denied";
    const { perm } = await load();
    expect(await perm.requestNotifyPermission()).toBe("denied");
    expect(storage.data["manut.notify.asked"]).toBe("asked");
    expect(perm.notifySettingsMode(true, perm.getNotifyPermissionState())).toBe("denied");

    // A later silent check while still off in System Settings keeps "denied" (not "prompt").
    expect(await perm.refreshNotifyPermission()).toBe("denied");
    expect(h.requestCalls).toBe(1);

    // Turning notifications back on in macOS System Settings is picked up on focus refresh.
    h.granted = true;
    expect(await perm.refreshNotifyPermission()).toBe("granted");
    expect(perm.notifySettingsMode(true, perm.getNotifyPermissionState())).toBe("hidden");
  });

  it("retains a denied Tauri answer in memory even when storage rejects writing manut.notify.asked", async () => {
    vi.stubGlobal("localStorage", fakeStorage({}, true));
    h.requestAnswer = "denied";
    const { perm } = await load();
    expect(await perm.requestNotifyPermission()).toBe("denied");
    expect(perm.getNotifyPermissionState()).toMatchObject({ system: "denied", asked: "asked" });
    // Silent refresh still reports denied rather than regressing to prompt when storage refused writes.
    expect(await perm.refreshNotifyPermission()).toBe("denied");
    // Granting in System Settings remains authoritative.
    h.granted = true;
    expect(await perm.refreshNotifyPermission()).toBe("granted");
  });

  it("records Not now without calling OS requestPermission(), and reports storage refusal honestly", async () => {
    const storage = fakeStorage();
    vi.stubGlobal("localStorage", storage);
    const { perm } = await load();
    await perm.refreshNotifyPermission();
    expect(perm.declineNotifyPrompt()).toBe(true);
    expect(h.requestCalls).toBe(0);
    expect(storage.data["manut.notify.asked"]).toBe("declined");
    expect(perm.notifySettingsMode(true, perm.getNotifyPermissionState())).toBe("declined");
    expect(perm.showHomeNotifyPrompt(true, perm.getNotifyPermissionState())).toBe(false);

    // If storage refuses writes, declineNotifyPrompt returns false rather than claiming persistence.
    vi.stubGlobal("localStorage", fakeStorage({}, true));
    expect(perm.declineNotifyPrompt()).toBe(false);
  });

  it("shares one silent check across simultaneous notifications so none drop when already granted", async () => {
    h.granted = true;
    const { notify } = await load();
    const results = await Promise.all([
      notify.showNote({ ...news, tag: "b1" }),
      notify.showNote({ ...news, tag: "b2" }),
      notify.showNote({ ...news, tag: "b3" }),
    ]);
    expect(results).toEqual([true, true, true]);
    expect(h.sent).toHaveLength(3);
    expect(h.isGrantedCalls).toBe(1);
    expect(h.requestCalls).toBe(0);
  });
});

describe("browser Notification permission flow and Settings mode rules", () => {
  it("never calls Notification.requestPermission() from showNote while permission is default", async () => {
    let browserRequests = 0;
    const made: string[] = [];
    class FakeNotification {
      static permission = "default";
      static requestPermission = async () => {
        browserRequests += 1;
        FakeNotification.permission = "granted";
        return "granted";
      };
      constructor(title: string) {
        made.push(title);
      }
      close() {}
    }
    vi.stubGlobal("window", { focus: () => {}, addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("Notification", FakeNotification);
    vi.stubGlobal("localStorage", fakeStorage());

    const { perm, notify } = await load();
    expect(await notify.showNote(news)).toBe(false);
    expect(browserRequests).toBe(0);
    expect(made).toEqual([]);
    expect(perm.getNotifyPermissionState()).toMatchObject({ system: "prompt", wanted: true, checked: true });

    // Only after the person confirms Manut AI's prompt does the browser prompt fire.
    expect(await perm.requestNotifyPermission()).toBe("granted");
    expect(browserRequests).toBe(1);
    expect(await notify.showNote(news)).toBe(true);
    expect(made).toEqual(["Buddy"]);
  });

  it("keeps system in prompt rather than denied when the OS/browser sheet is dismissed with default", async () => {
    const storage = fakeStorage();
    vi.stubGlobal("window", { focus: () => {}, addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: async () => "default",
    });
    vi.stubGlobal("localStorage", storage);

    const { perm } = await load();
    expect(await perm.requestNotifyPermission()).toBe("prompt");
    expect(storage.data["manut.notify.asked"]).toBeUndefined();
    expect(perm.notifySettingsMode(true, perm.getNotifyPermissionState())).toBe("preprompt");
  });

  it("clears inFlightRequest after a synchronous already-granted browser check so later revocations are observed", async () => {
    const FakeNotification = {
      permission: "granted" as "default" | "granted" | "denied",
      requestPermission: async () => FakeNotification.permission,
    };
    vi.stubGlobal("window", { focus: () => {}, addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("Notification", FakeNotification);
    vi.stubGlobal("localStorage", fakeStorage());

    const { perm } = await load();
    expect(await perm.requestNotifyPermission()).toBe("granted");
    // Revoke permission afterward: refreshNotifyPermission must not stay latched on the prior promise.
    FakeNotification.permission = "denied";
    expect(await perm.refreshNotifyPermission()).toBe("denied");
    expect(perm.notifySettingsMode(true, perm.getNotifyPermissionState())).toBe("denied");
  });

  it("picks the right Settings status mode for every app-toggle and system-permission combination", async () => {
    const { perm } = await load();
    const base = { system: "prompt" as const, asked: "none" as const, wanted: false, requesting: false, checked: true };
    expect(perm.notifySettingsMode(false, { ...base, system: "granted", checked: false })).toBe("app_off");
    expect(perm.notifySettingsMode(true, { ...base, checked: false })).toBe("hidden");
    expect(perm.notifySettingsMode(true, { ...base, system: "granted" })).toBe("hidden");
    expect(perm.notifySettingsMode(true, base)).toBe("preprompt");
    expect(perm.notifySettingsMode(true, { ...base, asked: "declined" })).toBe("declined");
    expect(perm.notifySettingsMode(true, { ...base, system: "denied", asked: "asked" })).toBe("denied");
    expect(perm.notifySettingsMode(true, { ...base, system: "unsupported" })).toBe("unsupported");
  });
});
