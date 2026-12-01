import { expect, it, vi } from "vitest";
import { previewViewHost } from "./viewsShell";
import { t } from "../i18n";

const shell = vi.hoisted(() => ({ on: true, invoke: vi.fn(async () => undefined) }));
vi.mock("../lib/tauri", () => ({ inTauri: () => shell.on }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: shell.invoke }));

it("passes only a port and the machine's own translated titles to the isolated window", async () => {
  shell.on = true; shell.invoke.mockClear();
  const host = previewViewHost();
  await host.open(3000); await host.control("native", true);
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
  await expect(previewViewHost().open(3000)).rejects.toThrow("unavailable");
  expect(shell.invoke).not.toHaveBeenCalled();
  shell.on = true;
});
