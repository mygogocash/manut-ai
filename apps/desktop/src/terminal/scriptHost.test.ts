import { describe, expect, it } from "vitest";
import { MockShellHost, type MockShellCall } from "./host";
import type { ScriptLaunch } from "./scriptTypes";
const noop = () => {};
describe("the browser shell stand-in for script runs", () => {
  it("records exactly one shell and the ordered typing in one tab, or one command per pane", async () => {
    const g = { __manutShellCalls: [] as MockShellCall[] };
    const host = new MockShellHost(g);
    const launch: ScriptLaunch = { commands: ["echo first", "pwd"], mode: "sequence", index: 0 };
    await host.start("/project", 80, 24, noop, noop, undefined, launch);
    expect(g.__manutShellCalls.filter((c) => c.op === "write")).toEqual([expect.objectContaining({ data: "echo first\rpwd\r" })]);
    launch.mode = "split";
    for (let i = 0; i < 2; i++) await host.start("/project", 80, 24, noop, noop, undefined, { ...launch, index: i });
    expect(g.__manutShellCalls.filter((c) => c.op === "start")).toHaveLength(3);
    expect(g.__manutShellCalls.filter((c) => c.op === "write")).toEqual(expect.arrayContaining([expect.objectContaining({ data: "echo first\r" }), expect.objectContaining({ data: "pwd\r" })]));
  });
  it("passes a supplied shell refusal without a start or write; a missing folder also starts nothing", async () => {
    const g = { __manutShellCalls: [] as MockShellCall[], __manutScriptRefusal: "pi", __manutShellFolders: ["/project"] };
    const host = new MockShellHost(g);
    const launch: ScriptLaunch = { commands: ["echo safe", "pi"], mode: "split", index: 0 };
    await expect(host.start("/project", 80, 24, noop, noop, undefined, launch)).rejects.toThrow("terminal_script_agent:pi");
    expect(g.__manutShellCalls).toEqual([]);
    g.__manutScriptRefusal = "";
    await expect(host.start("/gone", 80, 24, noop, noop, undefined, launch)).rejects.toThrow("terminal_script_folder");
    expect(g.__manutShellCalls).toEqual([]);
  });
});
