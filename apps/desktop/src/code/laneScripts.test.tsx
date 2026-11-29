import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
    answerScriptCard(scriptCards()[0].id, false); await run; expect(starts()).toHaveLength(0);
  });

  it("a closed lane withdraws its waiting setup and starts nothing", async () => {
    const run = requestLaneScripts(LANE, "setup"); await settle();
    withdrawLaneSetup(LANE); await run; expect(starts()).toHaveLength(0); expect(scriptCards()[0].phase).toBe("skipped");
  });

  it("an unreadable whole file is said once on the lane and no list starts", async () => {
    globals.__manutMockLaneScripts![ROOT].unreadable = true;
    await requestLaneScripts(LANE, "setup"); await requestLaneScripts(LANE, "teardown");
    expect(scriptCards()).toHaveLength(1); expect(view()).toContain("whole file is refused"); expect(starts()).toHaveLength(0);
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

describe("teardown before removal", () => {
  it("Skip removes without running a command, only after the card was answered", async () => {
    globals.__manutMockLaneScripts![ROOT].teardown = list("teardown");
    let removed = false, skipped = false;
    const skip = host.skip.bind(host); host.skip = async (...args) => { await skip(...args); skipped = true; };
    const removing = withLaneTeardown(LANE, async () => { if (!skipped) throw new Error("lane_scripts_needed"); removed = true; return "removed"; });
    await settle(); expect(removed).toBe(false); expect(view()).toContain("Skip and remove"); expect(starts()).toHaveLength(0);
    answerScriptCard(scriptCards()[0].id, false); expect(await removing).toBe("removed");
    expect(removed).toBe(true); expect(starts()).toHaveLength(0);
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
