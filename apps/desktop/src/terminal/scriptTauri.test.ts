import { afterEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ invoke: vi.fn(async (name: string, _args?: unknown): Promise<unknown> => name === "host_name" ? "mock.local" : { id: 77, cwd: "/project" }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke, Channel: class { onmessage?: (data: unknown) => void } }));
import { getShellHost } from "./host";
afterEach(() => vi.unstubAllGlobals());
it("checks a save in Rust and sends the whole list and pane index through shell_start, with no page-side typing", async () => {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  const host = getShellHost();
  const commands = ["echo first", "pwd"];
  await host.checkScript(commands, "split");
  const script = { commands, mode: "split" as const, index: 1 };
  await host.start("/project", 80, 24, () => {}, () => {}, undefined, script);
  expect(h.invoke).toHaveBeenCalledWith("terminal_script_check", { commands, mode: "split" });
  expect(h.invoke).toHaveBeenCalledWith("shell_start", expect.objectContaining({ cwd: "/project", script, shellId: null }));
  expect(h.invoke.mock.calls.map(([name]) => name)).not.toContain("session_write");
});
it("asks the helper to keep only a TERMINALS row's shell, and uses keepLocal for a bottom panel shell (items 153f and 214b)", async () => {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  const host = getShellHost();
  h.invoke.mockClear();
  await host.start("/project", 80, 24, () => {}, () => {});
  await host.start("/project", 80, 24, () => {}, () => {}, undefined, undefined, "local");
  await host.start("/project", 80, 24, () => {}, () => {}, undefined, undefined, true);
  const flags = h.invoke.mock.calls
    .filter(([name]) => name === "shell_start")
    .map(([, args]) => {
      const a = args as { kept: boolean; keepLocal: boolean };
      return [a.kept, a.keepLocal];
    });
  expect(flags).toEqual([
    [false, false],
    [false, true],
    [true, false],
  ]);
});
