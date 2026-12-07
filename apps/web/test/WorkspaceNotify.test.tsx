// The workspace notifications row (item 349, src/app/WorkspaceNotify.tsx) as a person sees it on a workspace in the app's
// Shops tab: off until this browser is registered, the quiet hours shown, turning on asking the browser and then the API,
// turning off keeping the subscription, and the plain notes for a browser that cannot, a deploy with no key, a refusal
// and a failure. The API and the browser's push manager are stand-ins.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PilotApi, WebAnswer, WebPushSubscription } from "../src/api";
import { appEn as s } from "@manut/mobile-ui";
import { type Subscriber, WorkspaceNotify } from "../src/app/WorkspaceNotify";

afterEach(() => cleanup());

const SHOP = "email:shop-349";
const KEY = "BPublicKeyOfTheDeployForTheTestOnly";
const WEB: WebPushSubscription = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "p", auth: "a" };

type State = { on: boolean; web: boolean; webPush: string | null };

/// The API's three notify routes over `state`, recording each call.
function fakeApi(state: State, fail: Partial<Record<"read" | "prefs", boolean> & { device: boolean | "lost" }> = {}) {
  const calls: string[] = [];
  const answer = (): WebAnswer => ({ status: 200, body: { on: state.on, quietHours: { start: "22:00", end: "08:00" },
    timeZone: "Asia/Bangkok", device: { web: state.web, apns: false }, available: { webPush: state.webPush, apns: "off" },
    kinds: ["approval"] } });
  const api = {
    webNotify: vi.fn(async (shop: string) => {
      calls.push(`read ${shop}`);
      return fail.read ? { status: 503, body: { error: "notify_unavailable" } } : answer();
    }),
    webNotifyPrefs: vi.fn(async (shop: string, on: boolean) => {
      calls.push(`prefs ${shop} ${on}`);
      if (fail.prefs) return { status: 503, body: { error: "notify_unavailable" } };
      state.on = on;
      return answer();
    }),
    webNotifyDevice: vi.fn(async (shop: string, web: WebPushSubscription | null) => {
      calls.push(`device ${shop} ${web?.endpoint ?? "none"}`);
      if (fail.device === "lost") {
        // The server stored the device and the answer never arrived.
        state.web = web !== null;
        throw new Error("network");
      }
      if (fail.device) return { status: 400, body: { error: "invalid_request" } };
      state.web = web !== null;
      return answer();
    }),
  } as unknown as PilotApi;
  return { api, calls };
}

function subscriber(result: Awaited<ReturnType<Subscriber["subscribe"]>> = { ok: true, web: WEB }, supported = true, held = true) {
  return { supported: () => supported, held: vi.fn(async () => held), subscribe: vi.fn(async () => result) } satisfies Subscriber;
}

function show(api: PilotApi, sub: Subscriber) {
  render(<WorkspaceNotify s={s} api={api} shop={SHOP} subscriber={sub} />);
}

const toggle = () => screen.getByRole("switch", { name: s.notify.title });

describe("the workspace notifications row", () => {
  it("shows off and the quiet hours, then on after asking the browser, registering it and setting the switch", async () => {
    const state = { on: true, web: false, webPush: KEY };
    const { api, calls } = fakeApi(state);
    const sub = subscriber();
    show(api, sub);
    expect(screen.getByText(s.notify.loading)).toBeTruthy();
    await screen.findByText(s.notify.quiet("22:00", "08:00"));
    expect(screen.getByText(s.notify.body)).toBeTruthy();
    // The switch is on with the person's setting but no device: this browser hears nothing yet, so it reads off.
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("true"));
    expect(sub.subscribe).toHaveBeenCalledWith(KEY);
    expect(calls).toEqual([`read ${SHOP}`, `device ${SHOP} ${WEB.endpoint}`, `prefs ${SHOP} true`]);
  });

  it("turns off by the person's switch alone, keeping the subscription the Your Mac tab may use", async () => {
    const state = { on: true, web: true, webPush: KEY };
    const { api, calls } = fakeApi(state);
    const sub = subscriber();
    show(api, sub);
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("false"));
    expect(sub.subscribe).not.toHaveBeenCalled();
    expect(calls).toEqual([`read ${SHOP}`, `prefs ${SHOP} false`]);
  });

  it("says when the browser cannot show notifications, and draws no switch to press", async () => {
    const { api } = fakeApi({ on: true, web: false, webPush: KEY });
    show(api, subscriber(undefined, false));
    await screen.findByText(s.notify.unsupported);
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("says when this deploy has no push key yet, and sends nothing", async () => {
    const { api, calls } = fakeApi({ on: true, web: false, webPush: null });
    const sub = subscriber();
    show(api, sub);
    await screen.findByText(s.notify.unavailable);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(sub.subscribe).not.toHaveBeenCalled();
    expect(calls).toEqual([`read ${SHOP}`]);
  });

  it("says when the person refused permission, and registers nothing", async () => {
    const { api, calls } = fakeApi({ on: true, web: false, webPush: KEY });
    show(api, subscriber({ ok: false, why: "denied" }));
    await screen.findByText(s.notify.quiet("22:00", "08:00"));
    fireEvent.click(toggle());
    await screen.findByText(s.notify.denied);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(calls).toEqual([`read ${SHOP}`]);
  });

  it("says it did not work when the API refuses the device or cannot be read", async () => {
    const first = fakeApi({ on: true, web: false, webPush: KEY }, { device: true });
    show(first.api, subscriber());
    await screen.findByText(s.notify.quiet("22:00", "08:00"));
    fireEvent.click(toggle());
    await screen.findByText(s.notify.failed);
    expect(first.calls).not.toContain(`prefs ${SHOP} true`);
    cleanup();
    show(fakeApi({ on: true, web: false, webPush: KEY }, { read: true }).api, subscriber());
    await screen.findByText(s.notify.failed);
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("offers a retry when the first read fails, and shows the switch once it works", async () => {
    const state = { on: true, web: false, webPush: KEY };
    const { api } = fakeApi(state);
    const read = vi.mocked(api.webNotify);
    read.mockResolvedValueOnce({ status: 503, body: { error: "notify_unavailable" } } as never);
    show(api, subscriber());
    await screen.findByText(s.notify.failed);
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: s.notify.retry }));
    await screen.findByText(s.notify.quiet("22:00", "08:00"));
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(s.notify.failed)).toBeNull();
  });

  it("keeps a registration that worked when the switch write after it fails, and reads the settings again", async () => {
    const state = { on: true, web: false, webPush: KEY };
    const { api, calls } = fakeApi(state, { prefs: true });
    show(api, subscriber());
    await screen.findByText(s.notify.quiet("22:00", "08:00"));
    fireEvent.click(toggle());
    await screen.findByText(s.notify.failed);
    // The device is registered and the person's switch was already on, so pushes flow: the row must not say Off.
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(calls.filter((c) => c.startsWith("read"))).toHaveLength(2);
  });

  it("keeps a subscription the person just made when the startup read of it settles late with no", async () => {
    const { api } = fakeApi({ on: true, web: false, webPush: KEY });
    let settle: (yes: boolean) => void = () => undefined;
    const sub = { ...subscriber(), held: vi.fn(() => new Promise<boolean>((resolve) => (settle = resolve))) };
    show(api, sub);
    await screen.findByText(s.notify.quiet("22:00", "08:00"));
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("true"));
    settle(false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });

  it("shows what the server holds when the registration was stored but its answer was lost", async () => {
    const { api, calls } = fakeApi({ on: true, web: false, webPush: KEY }, { device: "lost" });
    show(api, subscriber());
    await screen.findByText(s.notify.quiet("22:00", "08:00"));
    fireEvent.click(toggle());
    await screen.findByText(s.notify.failed);
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("true"));
    expect(calls.filter((c) => c.startsWith("read"))).toHaveLength(2);
  });

  it("reads as Off when the browser's subscription was removed elsewhere, so it can be turned on again", async () => {
    const { api } = fakeApi({ on: true, web: true, webPush: KEY });
    show(api, subscriber({ ok: true, web: WEB }, true, false));
    await screen.findByText(s.notify.quiet("22:00", "08:00"));
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });
});
