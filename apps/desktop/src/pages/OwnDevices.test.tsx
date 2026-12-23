// @vitest-environment jsdom
// The owner's own devices at the top of Settings › Security (OwnDevices.tsx, item 237u), drawn in a real DOM over a fake runtime
// whose answers the test releases one by one: this device first and marked with no Sign out, Sign out asking in place with the
// safe answer holding the focus and Escape keeping, a sign-out that worked taking only that device off, a refused one leaving the
// list exactly as it was with the button there to try again, a lost answer saying so and reading the list again, Sign out
// everywhere else keeping this one, and a list read for one workspace never shown after a switch to another.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import type { OwnDevices } from "../runtime/workspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Pending = { op: string; params: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const pending: Pending[] = [];
vi.mock("../runtime", () => ({
  createRuntime: () => ({
    status: "open",
    connect: async () => undefined,
    close: () => undefined,
    request: (op: string, params: unknown) => new Promise((resolve, reject) => pending.push({ op, params, resolve, reject })),
  }),
}));

const { OwnDevicesView, useOwnDevices } = await import("./OwnDevices");

const A = "pilot:northlight";
const B = "pilot:second";
const NOW_S = Math.floor(new Date(2026, 11, 9, 10, 0).getTime() / 1000);
const list = (shop: string, ...others: string[]): OwnDevices => ({
  shop,
  devices: [
    { id: "here", kind: "app", signedInAt: NOW_S - 86_400, lastSeenAt: NOW_S, current: true },
    ...others.map((id, i) => ({ id, kind: "iphone" as const, signedInAt: NOW_S - 2 * 86_400, lastSeenAt: NOW_S - (i + 1) * 3600, current: false })),
  ],
});

function Harness({ shop }: { shop: string }) {
  return h(OwnDevicesView, { p: useOwnDevices(shop) });
}

let root: Root;
let box: HTMLDivElement;
const draw = (shop: string) => act(() => root.render(h(Harness, { shop })));
const q = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...box.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const ids = () => all("own-device").map((e) => e.dataset.device);
const next = (op: string): Pending => {
  const i = pending.findIndex((p) => p.op === op);
  if (i < 0) throw new Error(`no ${op} waiting; waiting: ${pending.map((p) => p.op).join(", ")}`);
  return pending.splice(i, 1)[0]!;
};
const answer = (op: string, value: unknown) => act(async () => next(op).resolve(value));
const refuse = (op: string, code: string) => act(async () => next(op).reject({ code, message: code }));
const press = (el: HTMLElement | null) => act(() => el!.click());
const key = (el: Element, k: string) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  });

beforeEach(() => {
  setLang("en");
  pending.length = 0;
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
});

afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe("the owner's own devices", () => {
  it("draws this device first, marked, with no Sign out, and the others with one each", async () => {
    draw(A);
    expect(q("own-loading")).not.toBeNull();
    await answer("workspace.devices", list(A, "phone"));
    expect(ids()).toEqual(["here", "phone"]);
    expect(all("own-device")[0]!.querySelector('[data-testid="own-this"]')?.textContent?.trim()).toBe(t("wsx.dev.this"));
    expect(all("own-sign-out").map((b) => b.dataset.device)).toEqual(["phone"]);
    expect(q("own-everywhere")).not.toBeNull();
  });

  it("says only this device is signed in, with no Sign out everywhere else", async () => {
    draw(A);
    await answer("workspace.devices", list(A));
    expect(q("own-only")?.textContent).toBe(t("wsx.dev.only"));
    expect(q("own-everywhere")).toBeNull();
  });

  it("asks in place with Keep holding the focus; Escape keeps and gives the focus back to the row's button", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone"));
    press(q("own-sign-out"));
    expect(q("own-question")).not.toBeNull();
    expect(document.activeElement).toBe(q("own-keep"));
    // Tab moves from Keep back to Sign out within the question's two answers, both reachable by the keyboard.
    expect([q("own-yes"), q("own-keep")].every((b) => b instanceof HTMLButtonElement && b.tabIndex === 0)).toBe(true);
    key(q("own-question")!, "Escape");
    expect(q("own-question")).toBeNull();
    expect(pending.filter((p) => p.op === "workspace.signOutDevice")).toHaveLength(0);
    expect(document.activeElement).toBe(q("own-sign-out"));
  });

  it("signs out only the device asked about, of the workspace the list was read for", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone", "laptop"));
    press(all("own-sign-out").find((b) => b.dataset.device === "laptop")!);
    press(q("own-yes"));
    const sent = next("workspace.signOutDevice");
    expect(sent.params).toEqual({ shop: A, device: "laptop" });
    await act(async () => sent.resolve({ device: "laptop" }));
    expect(ids()).toEqual(["here", "phone"]);
    expect(q("own-notice")?.textContent).toBe(t("wsx.dev.done", { device: t("people.dev.iphone") }));
    // The row that opened the question went with its device, so the focus is on the section's name.
    expect(document.activeElement?.id).toBe("own-devices-title");
  });

  it("leaves the list exactly as it was after a refused sign-out, with the button there to try again", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone"));
    press(q("own-sign-out"));
    press(q("own-yes"));
    await refuse("workspace.signOutDevice", "offline");
    expect(ids()).toEqual(["here", "phone"]);
    expect(q("own-error")?.textContent).toBe(t("wsx.dev.failedChange"));
    expect(pending.filter((p) => p.op === "workspace.devices")).toHaveLength(0);
    expect(q("own-sign-out")?.getAttribute("aria-disabled")).toBeNull();
  });

  it("takes off every session of the device that ended with it, and keeps this one and the rest (item 237u2)", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone", "phone-older", "laptop"));
    press(all("own-sign-out").find((b) => b.dataset.device === "phone")!);
    press(q("own-yes"));
    // The API names `here` too, as a stray id would be: this device is never taken off the list.
    await answer("workspace.signOutDevice", { device: "phone", ended: ["phone", "phone-older", "here"] });
    expect(ids()).toEqual(["here", "laptop"]);
    expect(pending.filter((p) => p.op === "workspace.devices")).toHaveLength(0);
  });

  it("says the device could not be signed out when its account sign-in could not be ended, and keeps the list as it was", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone"));
    press(q("own-sign-out"));
    press(q("own-yes"));
    await refuse("workspace.signOutDevice", "sign_out_unavailable");
    expect(ids()).toEqual(["here", "phone"]);
    expect(q("own-error")?.textContent).toBe(t("wsx.dev.notSignedOut"));
    expect(q("own-notice")).toBeNull();
    expect(pending.filter((p) => p.op === "workspace.devices")).toHaveLength(0);
    expect(q("own-sign-out")?.getAttribute("aria-disabled")).toBeNull();
    // Sign out everywhere else is refused the same way.
    press(q("own-everywhere"));
    press(q("own-yes"));
    await refuse("workspace.signOutOthers", "sign_out_unavailable");
    expect(ids()).toEqual(["here", "phone"]);
    expect(q("own-error")?.textContent).toBe(t("wsx.dev.notSignedOut"));
  });

  it("says nothing changed when another device is signing this one out, and reads the list again", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone"));
    press(q("own-sign-out"));
    press(q("own-yes"));
    await refuse("workspace.signOutDevice", "sign_out_busy");
    expect(q("own-error")?.textContent).toBe(t("wsx.dev.failedChange"));
    expect(pending.filter((p) => p.op === "workspace.devices")).toHaveLength(1);
    // The list read again shows what the workspace holds now.
    await answer("workspace.devices", list(A, "phone"));
    expect(ids()).toEqual(["here", "phone"]);
  });

  it("says it could not confirm a lost answer and reads the list again", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone"));
    press(q("own-sign-out"));
    press(q("own-yes"));
    await refuse("workspace.signOutDevice", "unavailable");
    expect(q("own-error")?.textContent).toBe(t("wsx.dev.unknownChange"));
    await answer("workspace.devices", list(A));
    expect(ids()).toEqual(["here"]);
  });

  it("says a device already signed out is gone, and reads the list again", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone"));
    press(q("own-sign-out"));
    press(q("own-yes"));
    await refuse("workspace.signOutDevice", "unknown_device");
    expect(q("own-error")?.textContent).toBe(t("wsx.dev.gone"));
    expect(pending.some((p) => p.op === "workspace.devices")).toBe(true);
  });

  it("signs out everywhere else and says this device stays", async () => {
    draw(A);
    await answer("workspace.devices", list(A, "phone", "laptop"));
    press(q("own-everywhere"));
    expect(q("own-everywhere-question")).not.toBeNull();
    expect(document.activeElement).toBe(q("own-keep"));
    press(q("own-yes"));
    const sent = next("workspace.signOutOthers");
    expect(sent.params).toEqual({ shop: A });
    await act(async () => sent.resolve({ signedOut: 2 }));
    expect(ids()).toEqual(["here"]);
    expect(q("own-notice")?.textContent).toBe(t("wsx.dev.everywhereDone", { count: 2 }));
  });

  it("never shows a list or a sign-out of the first workspace after a switch to the second", async () => {
    draw(A);
    const firstRead = next("workspace.devices");
    draw(B);
    await act(async () => firstRead.resolve(list(A, "phone")));
    expect(ids()).toEqual([]);
    await answer("workspace.devices", list(B, "tablet"));
    expect(ids()).toEqual(["here", "tablet"]);
    press(q("own-sign-out"));
    press(q("own-yes"));
    const sent = next("workspace.signOutDevice");
    draw(A);
    await act(async () => sent.resolve({ device: "tablet" }));
    expect(q("own-notice")).toBeNull();
    await answer("workspace.devices", list(A, "phone"));
    expect(ids()).toEqual(["here", "phone"]);
  });

  it("refuses a list the runtime says is another workspace's", async () => {
    draw(A);
    await answer("workspace.devices", list(B, "tablet"));
    expect(ids()).toEqual([]);
    expect(q("own-unavailable")).not.toBeNull();
    expect(q("own-retry")).not.toBeNull();
  });

  it("says a sign-in with no owner session has no devices, with no retry", async () => {
    draw(A);
    await refuse("workspace.devices", "owner_session_only");
    expect(q("own-unavailable-text")?.textContent).toBe(t("wsx.dev.noOwn"));
    expect(q("own-retry")).toBeNull();
  });

  it("says why the list could not be read in the one polite region, once (#880)", async () => {
    draw(A);
    await refuse("workspace.devices", "owner_session_only");
    const said = q("own-unavailable-text");
    expect(said?.closest("[aria-live='polite']")).not.toBeNull();
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(document.body.textContent?.split(t("wsx.dev.noOwn")).length).toBe(2);
  });
});
