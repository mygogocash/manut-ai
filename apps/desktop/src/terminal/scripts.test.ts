import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  check: vi.fn(async (_commands: string[], _mode: string) => {}),
  projectRows: [] as string[],
  laneRows: [] as { dir: string; exists: boolean }[],
  list: [{ cwd: "/project", lane: { dir: "/lane" } }],
}));
vi.mock("./host", () => ({ getShellHost: () => ({ checkScript: h.check }) }));
vi.mock("../sessions/sessions", () => ({ getSessions: () => ({ getState: () => ({ list: h.list }) }) }));
vi.mock("../sessions/host", () => ({ getHost: () => ({ laneProjects: async () => h.projectRows, laneList: async () => h.laneRows }) }));
vi.mock("../state/store", () => ({ getStore: () => ({ getState: () => ({ ui: { panelMax: false } }) }) }));
import { forgetScripts, getScripts, loadScriptFolders, parseScripts, readScript, removeScript, runScript, saveScript, scriptFolders, scriptKey, SCRIPTS_KEY, type TerminalScript } from "./scripts";
import { addTerminalTab, getTermPanel, parseSavedTabs, resetTermPanel, setTerminalCwd, TABS_KEY } from "./state";
import { setLang } from "../i18n";
import { defaultKeys, resetKeys, setKeys, type Chord, type Keys } from "../app/keys";
const memory = new Map<string, string>();
const script = (id = "test", mode: TerminalScript["mode"] = "sequence"): TerminalScript => ({ id, name: id, mode, commands: ["echo first", "pwd"], folder: { kind: "folder", path: "/project" } });
beforeEach(() => {
  memory.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v), removeItem: (k: string) => memory.delete(k) });
  h.check.mockReset().mockResolvedValue(); h.projectRows = []; h.laneRows = [];
  forgetScripts(); resetTermPanel(); setLang("en");
});

describe("the person's saved terminal scripts", () => {
  it("refuses a save with the shell's reason and keeps the old record", async () => {
    await saveScript(script());
    const before = memory.get(SCRIPTS_KEY);
    h.check.mockRejectedValue("terminal_script_agent:Codex");
    await expect(saveScript({ ...script(), commands: ["codex --yolo"] })).rejects.toThrow(/Codex.*Nothing ran/);
    expect(memory.get(SCRIPTS_KEY)).toBe(before);
    expect(getScripts()[0].commands).toEqual(["echo first", "pwd"]);
    expect(getTermPanel().tabs).toEqual([]);
  });
  it("keeps insertion order on edits and after reload; removal shifts the keys", async () => {
    await saveScript(script("one")); await saveScript(script("two"));
    await saveScript({ ...script("one"), name: "Edited" });
    forgetScripts();
    expect(getScripts().map((s) => s.name)).toEqual(["Edited", "two"]);
    removeScript("one"); forgetScripts();
    expect(getScripts().map((s) => s.id)).toEqual(["two"]);
    expect(scriptKey(0, true)).toEqual({ caps: ["⌃", "1"], text: "⌃1", aria: "Control+1" });
    expect(scriptKey(8, false)?.text).toBe("Ctrl+9"); expect(scriptKey(9, true)).toBeNull();
  });
  it("names the key the person set for the scripts, with each script's own digit, and none when they gave the scripts none (item 99)", () => {
    const own = (script: Chord[]): Keys => ({ ...defaultKeys(true), script });
    const alt: Chord = { code: "Digit1", ctrl: false, meta: false, alt: true, shift: false };
    expect(scriptKey(0, true, own([alt]))).toEqual({ caps: ["⌥", "1"], text: "⌥1", aria: "Alt+1" });
    expect(scriptKey(4, true, own([{ ...alt, ctrl: true, shift: true }]))?.text).toBe("⌃⌥⇧5");
    expect(scriptKey(8, false, own([alt]))?.text).toBe("Alt+9");
    // the first of the keys the scripts have is the one shown
    expect(scriptKey(1, true, own([alt, { ...alt, alt: false, meta: true }]))?.text).toBe("⌥2");
    expect(scriptKey(0, true, own([]))).toBeNull();
    expect(scriptKey(9, true, own([alt]))).toBeNull();
    // with no keys passed, the keys now: what the person set a moment ago. ⌥ alone is refused on a Mac, where it types a character (99c),
    // so what is set is ⌘⌥
    expect(setKeys("script", [alt], true)).toEqual({ ok: false, why: "types" });
    expect(setKeys("script", [{ ...alt, meta: true }], true)).toEqual({ ok: true });
    expect(scriptKey(2, true)?.text).toBe("⌥⌘3");
    resetKeys();
    expect(scriptKey(2, true)?.text).toBe("⌃3");
  });
  it("runs once in a new tab or one pane per command, and saves no launch to replay", async () => {
    for (const mode of ["sequence", "split"] as const) {
      resetTermPanel(); await saveScript(script(mode, mode));
      h.check.mockClear(); await runScript(mode);
      expect(h.check).toHaveBeenCalledWith(["echo first", "pwd"], mode);
      const tab = getTermPanel().tabs[0];
      expect(tab.want).toBe("/project");
      expect(tab.panes).toHaveLength(mode === "split" ? 2 : 1);
      expect(tab.panes.map((p) => p.script)).toEqual(Array.from({ length: tab.panes.length }, (_, index) => ({ commands: ["echo first", "pwd"], mode, index })));
      const back = parseSavedTabs(memory.get(TABS_KEY)!);
      expect(back.tabs[0].panes[0].script).toBeUndefined();
    }
  });
  it("rechecks an old saved script at Run and creates no tab on refusal", async () => {
    memory.set(SCRIPTS_KEY, JSON.stringify([{ ...script(), commands: ["echo safe", "pi"] }]));
    forgetScripts(); h.check.mockRejectedValue("terminal_script_agent:pi");
    await runScript("test");
    expect(getTermPanel().tabs).toHaveLength(0); expect(getTermPanel().open).toBe(true);
  });
  it("only accepts known folders; focused follows the selected terminal at Run", async () => {
    expect(scriptFolders()).toEqual(["/project", "/lane"]);
    await expect(saveScript({ ...script(), folder: { kind: "folder", path: "/typed" } })).rejects.toThrow(/folder/);
    setTerminalCwd("/terminal"); addTerminalTab();
    await saveScript({ ...script(), folder: { kind: "focused" } });
    setTerminalCwd("/elsewhere"); addTerminalTab();
    await runScript("test");
    expect(getTermPanel().tabs.at(-1)?.want).toBe("/elsewhere");
  });
  it("keeps a chosen folder known after its last terminal closes", async () => {
    setTerminalCwd("/terminal"); addTerminalTab();
    await saveScript({ ...script(), folder: { kind: "folder", path: "/terminal" } });
    resetTermPanel(); forgetScripts();
    await runScript("test");
    expect(getTermPanel().tabs[0].want).toBe("/terminal");
  });
  it("includes recorded projects and kept lanes, excluding vanished lane folders", async () => {
    h.projectRows = ["/kept-project"]; h.laneRows = [{ dir: "/kept-lane", exists: true }, { dir: "/gone", exists: false }];
    expect(await loadScriptFolders()).toEqual(expect.arrayContaining(["/kept-project", "/kept-lane"]));
    expect(scriptFolders()).not.toContain("/gone");
  });
  it("does not pretend persistence succeeded when this Mac's storage refused the write", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw Error("full"); } });
    await expect(saveScript(script())).rejects.toThrow(/could not be saved/);
    expect(getScripts()).toEqual([]);
  });
  it("does not create two layouts while the first check is pending", async () => {
    await saveScript(script());
    let release!: () => void;
    h.check.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
    const first = runScript("test");
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await runScript("test"); release(); await first;
    expect(getTermPanel().tabs).toHaveLength(1);
  });
  it("captures the focused folder at the press, even if focus changes during validation", async () => {
    setTerminalCwd("/first"); addTerminalTab();
    await saveScript({ ...script(), folder: { kind: "focused" } });
    let release!: () => void;
    h.check.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
    const running = runScript("test");
    setTerminalCwd("/second"); addTerminalTab();
    release(); await running;
    expect(getTermPanel().tabs.at(-1)?.want).toBe("/first");
  });
  it("drops malformed records and duplicate ids, keeps command text verbatim, and caps split panes", () => {
    expect(parseScripts("bad")).toEqual([]);
    expect(parseScripts(JSON.stringify([script(), script(), { ...script("bad"), commands: ["pwd\rpi"] }]))).toEqual([script()]);
    expect(readScript({ ...script(), commands: [" echo space "] })?.commands).toEqual([" echo space "]);
    expect(readScript({ ...script("split", "split"), commands: Array(5).fill("pwd") })).toBeNull();
    expect(readScript({ ...script(), folder: { kind: "folder", path: "../other" } })).toBeNull();
  });
});
