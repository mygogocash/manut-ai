import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TauriHost } from "../sessions/host";
import { LaneScriptCardsView } from "./LaneScriptCards";
import { answerScriptCard, MockScriptHost, requestLaneScripts, resetScriptCards, scriptCards, setScriptHost, withLaneTeardown, withdrawLaneSetup, type ScriptList, type ScriptMockGlobals } from "./laneScripts";

const ROOT = "/scratch/project";
const LANE = "/scratch/lanes/project/task";
const list = (hash = "one", commands = ["printf first", "printf second"]): ScriptList => ({ hash, commands, allowed: false, refused: null });
let globals: ScriptMockGlobals;
let host: MockScriptHost;
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const starts = () => (globals.__manutScriptCalls ?? []).filter((c) => c.op === "start");
const view = () => renderToString(createElement(LaneScriptCardsView, { cards: scriptCards(), onAnswer: answerScriptCard, onDismiss: () => {} }));

beforeEach(() => {
  globals = { __manutLanes: [{ project: ROOT, worktree: LANE, dir: LANE }], __manutMockLaneScripts: { [ROOT]: { source: ".manut/lane.json", setup: list() } } };
  host = new MockScriptHost(globals); setScriptHost(host);
});
afterEach(() => { resetScriptCards(); setScriptHost(null); });

describe("the exact-list card before any shell start", () => {
  it("shows every whole command, in order, with the app's masker", async () => {
    const secret = "sk-FAKE0000000000000000TEST";
    globals.__manutMockLaneScripts![ROOT].setup = list("masked", [`printf ${"x".repeat(1500)}`, `API_KEY=${secret} pnpm install`]);
    const run = requestLaneScripts(LANE, "setup"); await settle();
    const html = view();
    expect(html).toContain("x".repeat(1500)); expect(html).not.toContain(secret);
    expect(html.indexOf("x".repeat(1500))).toBeLessThan(html.indexOf("pnpm install"));
    expect(starts()).toHaveLength(0);
    answerScriptCard(scriptCards()[0].id, false); await run;
    expect(starts()).toHaveLength(0);
  });

  it("Not now runs nothing; Allow settles once, and only the same allowed list runs again", async () => {
    const no = requestLaneScripts(LANE, "setup"); await settle();
    answerScriptCard(scriptCards()[0].id, false); await no; expect(starts()).toHaveLength(0);
    // nothing ran, so there is nothing to report: the card goes and the lane carries on as before
    expect(scriptCards()).toHaveLength(0);
    const yes = requestLaneScripts(LANE, "setup"); await settle();
    const id = scriptCards().at(-1)!.id;
    answerScriptCard(id, true); answerScriptCard(id, true); await yes;
    expect(starts()).toHaveLength(1);
    await requestLaneScripts(LANE, "setup"); expect(starts()).toHaveLength(2);
    globals.__manutMockLaneScripts![ROOT].setup = list("changed", ["printf changed"]);
    const changed = requestLaneScripts(LANE, "setup"); await settle();
    expect(scriptCards().at(-1)?.phase).toBe("waiting"); expect(starts()).toHaveLength(2);
    answerScriptCard(scriptCards().at(-1)!.id, false); await changed;
    expect(starts()).toHaveLength(2);
  });

  it("a list changed between drawing and Allow starts nothing", async () => {
    const run = requestLaneScripts(LANE, "setup"); await settle();
    globals.__manutMockLaneScripts![ROOT].setup = list("changed");
    answerScriptCard(scriptCards()[0].id, true); await run;
    expect(starts()).toHaveLength(0); expect(scriptCards()[0].phase).toBe("failed"); expect(view()).toContain("changed");
  });

  it("refuses an unsafe agent on the card, without an Allow button or a start", async () => {
    globals.__manutMockLaneScripts![ROOT].setup = { ...list(), refused: "pi" };
    const run = requestLaneScripts(LANE, "setup"); await settle();
    expect(view()).toContain("pi would start without its asks"); expect(view()).not.toContain('data-testid="lane-script-allow"');
    // a yes that reached it anyway (no button is drawn, but the answer is a plain call) settles nothing: the card still waits
    answerScriptCard(scriptCards()[0].id, true); await settle();
    expect(scriptCards()[0].phase).toBe("waiting"); expect(starts()).toHaveLength(0);
    answerScriptCard(scriptCards()[0].id, false); await run; expect(starts()).toHaveLength(0); expect(scriptCards()).toHaveLength(0);
  });

  it("a lane closed between Allow and the shell keeping it starts nothing, and its card goes", async () => {
    const run = requestLaneScripts(LANE, "setup"); await settle();
    // the allowance is slow to keep, as a busy disk makes it
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const allow = host.allow.bind(host);
    host.allow = async (...args) => { await gate; await allow(...args); };
    answerScriptCard(scriptCards()[0].id, true); await settle();
    withdrawLaneSetup(LANE);
    release(); await run;
    expect(starts()).toHaveLength(0); expect(scriptCards()).toHaveLength(0);
  });

  it("a lane closed while the shell was still being asked is never asked about", async () => {
    const run = requestLaneScripts(LANE, "setup");
    withdrawLaneSetup(LANE);
    await settle();
    expect(scriptCards()).toHaveLength(0);
    expect(await run).toBeNull(); expect(starts()).toHaveLength(0);
  });

  it("a closed lane withdraws its waiting setup and starts nothing", async () => {
    const run = requestLaneScripts(LANE, "setup"); await settle();
    withdrawLaneSetup(LANE); await run; expect(starts()).toHaveLength(0); expect(scriptCards()).toHaveLength(0);
  });

  it("an unreadable whole file is said once on the lane and no list starts", async () => {
    globals.__manutMockLaneScripts![ROOT].unreadable = true;
    await requestLaneScripts(LANE, "setup"); await requestLaneScripts(LANE, "teardown");
    expect(scriptCards()).toHaveLength(1); expect(view()).toContain("whole file is refused"); expect(starts()).toHaveLength(0);
  });

  it("a new lane at a path a closed lane used asks again: being closed and being said belong to the lane, not to the path", async () => {
    const first = requestLaneScripts(LANE, "setup"); await settle();
    withdrawLaneSetup(LANE); await first;
    expect(starts()).toHaveLength(0);
    const second = requestLaneScripts(LANE, "setup"); await settle();
    expect(scriptCards().at(-1)?.phase).toBe("waiting");
    answerScriptCard(scriptCards().at(-1)!.id, true); await second;
    expect(starts()).toHaveLength(1);
    // an unreadable file is said once for each lane, and a lane's teardown does not say it a second time
    globals.__manutMockLaneScripts![ROOT].unreadable = true;
    await requestLaneScripts(LANE, "setup"); await requestLaneScripts(LANE, "teardown"); await requestLaneScripts(LANE, "setup");
    expect(scriptCards().filter((c) => c.phase === "unreadable")).toHaveLength(2);
    expect(starts()).toHaveLength(1);
  });

  it("the stand-in shell refuses an agent's list at Allow and at Start, as the shell does", async () => {
    globals.__manutMockLaneScripts![ROOT].setup = { ...list("pi"), refused: "pi" };
    await expect(host.allow(LANE, "setup", "pi")).rejects.toThrow("agent:pi");
    await expect(host.execute(LANE, "setup", "pi", () => {})).rejects.toThrow("agent:pi");
    expect(starts()).toHaveLength(0);
  });

  it("the stand-in shell itself refuses a start without an exact allowance", async () => {
    await expect(host.execute(LANE, "setup", "one", () => {})).rejects.toThrow("not_allowed");
    expect(starts()).toHaveLength(0);
    await host.allow(LANE, "setup", "one");
    globals.__manutMockLaneScripts![ROOT].setup = list("new");
    await expect(host.execute(LANE, "setup", "new", () => {})).rejects.toThrow("not_allowed");
    expect(starts()).toHaveLength(0);
  });
});

describe("the layer over the page", () => {
  it("draws nothing with no card, and a waiting card's two answers as buttons", async () => {
    expect(view()).toBe("");
    const run = requestLaneScripts(LANE, "setup"); await settle();
    const html = view();
    expect(html).toContain('data-testid="lane-script-cards"');
    // the kit's buttons (item 328): the refusal is the plain one, and Allow, the answer the card is asking for, is the primary
    const button = (id: string) => html.match(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
    expect(button("lane-script-no")).toMatch(/class="k-btn"/);
    expect(button("lane-script-allow")).toMatch(/class="k-btn k-primary"/);
    answerScriptCard(scriptCards()[0].id, false); await run;
  });
});

describe("teardown before removal", () => {
  it("Skip removes without running a command, only after the card was answered", async () => {
    globals.__manutMockLaneScripts![ROOT].teardown = list("teardown");
    let removed = false, skipped = false;
    const skip = host.skip.bind(host); host.skip = async (...args) => { await skip(...args); skipped = true; };
    const removing = withLaneTeardown(LANE, async () => { if (!skipped) throw new Error("lane_scripts_needed"); removed = true; return "removed"; });
    await settle(); expect(removed).toBe(false); expect(view()).toContain("Skip and remove"); expect(starts()).toHaveLength(0);
    answerScriptCard(scriptCards()[0].id, false); expect(await removing).toBe("removed");
    expect(removed).toBe(true); expect(starts()).toHaveLength(0); expect(scriptCards()).toHaveLength(0);
  });

  it.each([{ code: 3, timed_out: false }, { code: null, timed_out: true }])("shows the result %j and continues removal", async (result) => {
    globals.__manutMockLaneScripts![ROOT].teardown = list("teardown");
    let finished = false;
    host.execute = async (_w, _k, _h, output) => { output("safe log\n"); finished = true; return result; };
    const removing = withLaneTeardown(LANE, async () => { if (!finished) throw new Error("lane_scripts_needed"); return true; });
    await settle(); answerScriptCard(scriptCards()[0].id, true);
    expect(await removing).toBe(true); expect(scriptCards()[0].result).toEqual(result);
    expect(view()).toContain(result.timed_out ? "two minutes" : "exit code 3");
    expect(view()).toContain("safe log");
  });
});

/** The shell as the page sees it: the clean-up keeps a merged lane for its teardown, and each removal of it is answered by `release`. */
class Shell extends TauriHost {
  sent: string[] = [];
  releases = 0;
  constructor(private release: (n: number) => unknown) { super(); }
  protected override async core() {
    const invoke = async (cmd: string) => {
      this.sent.push(cmd);
      if (cmd === "lane_clean_merged") return { removed: [], kept: [{ branch: "kit/a", why: "scripts" }, { branch: "kit/open", why: "open" }], cannot: null };
      if (cmd === "lane_list") return [{ worktree: LANE, dir: LANE, branch: "kit/a", base: "main", made: 0, exists: true, changed: 0, ahead: 0, unpushed: 0 }];
      if (cmd === "lane_release") return this.release(++this.releases);
      throw new Error(`unexpected ${cmd}`);
    };
    return { invoke, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  }
}
const waiting = () => vi.waitFor(() => expect(scriptCards().at(-1)?.phase).toBe("waiting"));

describe("a merged lane the clean-up kept for its teardown", () => {
  it("asks the card, then takes the folder once it is answered, and runs no command on a Skip", async () => {
    globals.__manutMockLaneScripts![ROOT].teardown = list("teardown");
    // the shell's own order: the first removal finds the teardown unanswered, the second goes once it was
    const shell = new Shell((n) => { if (n === 1) throw new Error("lane_scripts_needed"); return { removed: true, kept: null, changed: null, unpushed: null }; });
    const cleaning = shell.laneCleanMerged(ROOT, []);
    await waiting();
    expect(scriptCards().at(-1)).toMatchObject({ kind: "teardown", phase: "waiting" });
    expect(shell.releases).toBe(1);
    answerScriptCard(scriptCards().at(-1)!.id, false);
    expect(await cleaning).toEqual({ removed: ["kit/a"], kept: [{ branch: "kit/open", why: "open" }], cannot: null });
    expect(shell.releases).toBe(2);
    expect(starts()).toHaveLength(0);
  });

  it("keeps a lane whose commands still run, for them, and does not stop the clean-up", async () => {
    const shell = new Shell(() => { throw new Error("lane_scripts_running"); });
    expect(await shell.laneCleanMerged(ROOT, [])).toEqual({ removed: [], kept: [{ branch: "kit/a", why: "scripts" }, { branch: "kit/open", why: "open" }], cannot: null });
    expect(shell.releases).toBe(1);
    expect(starts()).toHaveLength(0);
  });
});
