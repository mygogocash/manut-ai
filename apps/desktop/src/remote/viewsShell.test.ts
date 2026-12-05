import { expect, it, vi } from "vitest";
import { previewViewHost, simulatorViewHost, viewHosts } from "./viewsShell";
import { SimulatorHolds } from "../simulators/holds";
import type { SimulatorShell } from "../simulators/shell";
import { fromBase64Url } from "@manut/remote-channel";
import { t } from "../i18n";

const shell = vi.hoisted(() => ({ on: true, invoke: vi.fn(async () => undefined) }));
vi.mock("../lib/tauri", () => ({ inTauri: () => shell.on }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: shell.invoke }));

it("passes only a port and the machine's own translated titles to the isolated window", async () => {
  shell.on = true; shell.invoke.mockClear();
  const host = previewViewHost();
  await host.open({ port: 3000 }); await host.control("native", true);
  await host.input("native", { kind: "text", text: "hello" });
  await host.picture("native"); await host.close("native");
  expect(shell.invoke.mock.calls).toEqual([
    ["preview_view_open", { port: 3000, title: t("machines.preview.title"), controlTitle: t("machines.preview.controlTitle") }],
    ["preview_view_control", { view: "native", held: true }],
    ["preview_view_input", { view: "native", input: { kind: "text", text: "hello" } }],
    ["preview_view_picture", { view: "native" }], ["preview_view_close", { view: "native" }],
  ]);
});

it("is unavailable outside the desktop shell", async () => {
  shell.on = false; shell.invoke.mockClear();
  await expect(previewViewHost().open({ port: 3000 })).rejects.toThrow("unavailable");
  expect(shell.invoke).not.toHaveBeenCalled();
  shell.on = true;
});

// Item 110: a phone simulator's screen as a view (docs/phone-simulators.md).

const IPHONE = "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
const PIXEL = "android:Pixel_Test_API_36";
const OFF = "android:Other_Device";
const SECOND = "android:Second_Device";
const PNG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0);
function simShell(): SimulatorShell {
  return {
    found: async () => ({ ios: true, android: true }),
    versions: async () => undefined,
    list: async () => ({ ios: "ready", android: "ready", devices: [
      { id: IPHONE, name: "iPhone", platform: "ios", system: "iOS 27.2", state: "on" },
      { id: PIXEL, name: "Pixel", platform: "android", system: "Android", state: "on" },
      { id: OFF, name: "Other", platform: "android", system: "Android", state: "off" },
      { id: SECOND, name: "Second", platform: "android", system: "Android", state: "on" },
    ] }),
    start: vi.fn(async () => {}), stop: vi.fn(async () => {}), erase: vi.fn(async () => {}),
    picture: vi.fn(async () => ({ bytes: PNG, width: 64, height: 128 })),
    input: vi.fn(async () => {}),
  };
}

it("opens a simulator's screen only on a device the shell lists as on, and never erases, starts or stops one", async () => {
  const shell = simShell(), host = simulatorViewHost(shell, new SimulatorHolds());
  const { view } = await host.open({ simulator: PIXEL });
  expect(view.startsWith(`${PIXEL}#`)).toBe(true);
  await expect(host.open({ simulator: OFF })).rejects.toThrow("not_on");
  await expect(host.open({ simulator: "android:Not_Listed" })).rejects.toThrow("not_on");
  await expect(host.open({ simulator: "ios:booted" })).rejects.toThrow("unavailable");
  await expect(host.open({ port: 3000 })).rejects.toThrow("unavailable");
  const picture = await host.picture(view);
  expect(picture).toMatchObject({ mime: "image/png", width: 64, height: 128 });
  expect(fromBase64Url(picture!.data)).toEqual(PNG);
  expect(shell.picture).toHaveBeenCalledWith(PIXEL);
  await host.close(view);
  for (const f of [shell.start, shell.stop, shell.erase]) expect(f).not.toHaveBeenCalled();
});

it("gives an Android device taps and typing under a hold the band can see, and an iPhone simulator none", async () => {
  const shell = simShell(), holds = new SimulatorHolds(), host = simulatorViewHost(shell, holds);
  const android = (await host.open({ simulator: PIXEL })).view, iphone = (await host.open({ simulator: IPHONE })).view;
  await host.control(android, true);
  expect(holds.has(PIXEL)).toBe(true);
  expect(await host.input(android, { kind: "click", x: 0.5, y: 0.5 })).toBe(true);
  expect(shell.input).toHaveBeenCalledWith(PIXEL, { kind: "click", x: 0.5, y: 0.5 });
  await host.control(android, false);
  expect(holds.has(PIXEL)).toBe(false);
  await expect(host.control(iphone, true)).rejects.toThrow("unsupported");
  await expect(host.input(iphone, { kind: "text", text: "hi" })).rejects.toThrow("unsupported");
  expect(holds.has(IPHONE)).toBe(false);
  // closing lets go of a hold a phone still had
  await host.control(android, true);
  await host.close(android);
  expect(holds.has(PIXEL)).toBe(false);
});

it("lets one phone at a time hold control of a simulator, and another's Take control is refused as busy until it lets go (item 110a)", async () => {
  const shell = simShell(), holds = new SimulatorHolds(), host = simulatorViewHost(shell, holds);
  // Two phones may watch one simulator, each through a view of its own.
  const one = (await host.open({ simulator: PIXEL })).view, two = (await host.open({ simulator: PIXEL })).view;
  expect(one).not.toBe(two);
  await host.control(one, true);
  await expect(host.control(two, true)).rejects.toThrow("busy");
  // The one in control may press again, and the other letting go of a hold it never had changes nothing.
  await host.control(one, true);
  await host.control(two, false);
  expect(holds.has(PIXEL)).toBe(true);
  // A hold of another simulator is no business of this one's.
  const second = (await host.open({ simulator: SECOND })).view;
  await host.control(second, true);
  expect(holds.has(SECOND)).toBe(true);
  // Once the first lets go the other takes control, and its view's closing lets go of it in turn.
  await host.control(one, false);
  await host.control(two, true);
  await expect(host.control(one, true)).rejects.toThrow("busy");
  await host.close(two);
  await host.control(one, true);
  await host.close(one);
  expect(holds.has(PIXEL)).toBe(false);
  expect(holds.has(SECOND)).toBe(true);
});

it("sends each view's calls to the host that opened it", async () => {
  const preview = { open: vi.fn(async () => ({ view: "preview-1" })), picture: vi.fn(async () => null), control: vi.fn(async () => {}), input: vi.fn(async () => true), close: vi.fn(async () => {}) };
  const sims = { open: vi.fn(async () => ({ view: `${PIXEL}#1` })), picture: vi.fn(async () => null), control: vi.fn(async () => {}), input: vi.fn(async () => true), close: vi.fn(async () => {}) };
  const host = viewHosts(preview, sims);
  expect(await host.open({ port: 3000 })).toEqual({ view: "preview-1" });
  expect(await host.open({ simulator: PIXEL })).toEqual({ view: `${PIXEL}#1` });
  expect(preview.open).toHaveBeenCalledWith({ port: 3000 });
  expect(sims.open).toHaveBeenCalledWith({ simulator: PIXEL });
  await host.picture("preview-1"); await host.picture(`${PIXEL}#1`);
  await host.control(`${PIXEL}#1`, true); await host.input(`${PIXEL}#1`, { kind: "text", text: "a" });
  expect(preview.picture.mock.calls).toEqual([["preview-1"]]);
  expect(sims.picture.mock.calls).toEqual([[`${PIXEL}#1`]]);
  expect(sims.control).toHaveBeenCalledWith(`${PIXEL}#1`, true);
  expect(preview.control).not.toHaveBeenCalled();
  await host.close(`${PIXEL}#1`); await host.close("preview-1");
  expect(sims.close).toHaveBeenCalledWith(`${PIXEL}#1`);
  expect(preview.close).toHaveBeenCalledWith("preview-1");
});
