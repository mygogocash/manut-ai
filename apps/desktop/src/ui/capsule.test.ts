// The status capsule (item 168): which of five states a running turn is in, read from what the activity line already says; never for
// Needs you or a failure (item 167b's still marks); the dots each state lights, in the design canvas's own stylesheet and in the app's;
// and the words, which are the line's own. The component is drawn in StatusCapsule.test.tsx.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import { initialState, reduce, activityText, THINKING, WORKING, liveLabel, type Action, type AppState } from "../state/store";
import type { BridgeEvent } from "../lib/protocol";
import type { Turn } from "../state/types";
import { parseCss } from "../theme/cssRules";
import { CAPSULE_DOT_COUNT, CAPSULE_DOTS, CAPSULE_STATES, CAPSULE_STEPS, capsuleOf, capsuleWord, type CapsuleState } from "./capsule";

afterEach(() => setLang("en"));

const T0 = 1_800_000_000_000;
/** The turn of a chat after these events, read as the app's own reducer leaves it. */
function turnAfter(...evs: BridgeEvent[]): Turn | null {
  let s: AppState = initialState();
  [{ event: "turn.start", bot: "kami" } as BridgeEvent, ...evs].forEach((ev, i) => (s = reduce(s, { type: "event", ev, now: T0 + i * 100 } as Action)));
  return s.chats.kami?.turn ?? null;
}
const tool = (name: string, detail: string, id = "t1"): BridgeEvent => ({ event: "tool.start", bot: "kami", tool_id: id, name, detail });

describe("which state a running turn is in", () => {
  it("is the one the activity line names for the step it is on, by the tools the line already knows", () => {
    const cases: [string, string, CapsuleState][] = [
      ["read_file", "README.md", "reading"],
      ["web_extract", "https://example.com", "reading"],
      ["search_files", "PromptPay", "searching"],
      ["web_search", "promptpay qr", "searching"],
      ["write_file", "src/qr.ts", "writing"],
      ["patch", "src/checkout.tsx +6 -1", "writing"],
      ["terminal", "pnpm test", "running"],
    ];
    for (const [name, detail, state] of cases) expect(capsuleOf(turnAfter(tool(name, detail))), name).toBe(state);
    // a tool the line shows with no detail is still that step
    expect(capsuleOf(turnAfter(tool("terminal", "")))).toBe("running");
  });

  it("is thinking while the status is the one a turn gets from its thinking, and nothing before that", () => {
    expect(capsuleOf(turnAfter({ event: "thinking", bot: "kami", text: "Let me look at the price list." }))).toBe("thinking");
    // a turn that has said nothing yet, or one found running on open ("Working…"), is not a state of the five
    expect(capsuleOf(turnAfter())).toBeNull();
    expect(capsuleOf({ status: WORKING, steps: [] })).toBeNull();
    expect(capsuleOf({ status: THINKING, steps: [] })).toBe("thinking");
    // and it moves with the step: back to thinking is the agent's own status, the next tool is the next state
    const after = turnAfter(tool("read_file", "a.ts"), { event: "tool.end", bot: "kami", tool_id: "t1", ok: true } as BridgeEvent, tool("terminal", "pnpm test", "t2"));
    expect(capsuleOf(after)).toBe("running");
  });

  it("is none of the five for a step the line shows but the capsule has no state for: asking a subagent, using a skill, a status of the agent's own", () => {
    expect(capsuleOf(turnAfter(tool("delegate_task", "Count lines of b.txt")))).toBeNull();
    expect(capsuleOf(turnAfter(tool("skill_use", "plan")))).toBeNull();
    expect(capsuleOf(turnAfter({ event: "status", bot: "kami", text: "Recalled 2 memories" } as BridgeEvent))).toBeNull();
    expect(capsuleOf(turnAfter({ event: "status", bot: "kami", retry: { attempt: 1, max: 3 } } as BridgeEvent))).toBeNull();
  });

  it("is the line's own reading of the turn: for every state the status is a step's text or thinking, which liveLabel splits the same way", () => {
    const turn = turnAfter(tool("terminal", "pnpm test"))!;
    expect(liveLabel(turn)).toEqual({ verb: activityText("terminal", ""), code: "pnpm test" });
    expect(capsuleOf(turn)).toBe("running");
  });
});

describe("never for Needs you or a failure", () => {
  it("is none while the turn waits on an approval or a question, whatever step it was on", () => {
    const approval = turnAfter(tool("terminal", "pnpm add qrcode"), { event: "approval.request", bot: "kami", request_id: "r1", title: "Run", command: "pnpm add qrcode", choices: ["once", "deny"] } as BridgeEvent);
    expect(approval?.status).toBe(t("live.waitApproval"));
    expect(capsuleOf(approval)).toBeNull();
    const question = turnAfter(tool("read_file", "a.ts"), { event: "clarify.request", bot: "kami", request_id: "r2", question: "Which year?", choices: ["2026", "2569"] } as BridgeEvent);
    expect(question?.status).toBe(t("live.waitAnswer"));
    expect(capsuleOf(question)).toBeNull();
  });

  it("is none for a lost connection, a turn that ended in any way, and a step that failed", () => {
    expect(capsuleOf({ status: t("live.lost"), steps: [] })).toBeNull();
    const running = turnAfter(tool("terminal", "pnpm test"))!;
    expect(capsuleOf(running)).toBe("running");
    for (const outcome of ["done", "interrupted", "ended", "error"] as const) expect(capsuleOf({ ...running, outcome, endedAt: T0 + 1000 }), outcome).toBeNull();
    // a step that failed while the turn goes on: the failure stays still, so the line keeps its spinner and the bubble says Thinking
    const failed = turnAfter(tool("terminal", "pnpm test"), { event: "tool.end", bot: "kami", tool_id: "t1", ok: false } as BridgeEvent)!;
    expect(failed.steps[0].ok).toBe(false);
    expect(capsuleOf(failed)).toBeNull();
  });

  it("is none for a lane's header unless it works: the mark keeps a state only for Working", async () => {
    const { laneMarkOf } = await import("../code/laneMark");
    for (const s of ["needs_you", "failed", "reverted", "checked", "tests_failed", "unconfirmed", "not_run"] as const) expect(laneMarkOf(s, false, "running").capsule, s).toBeUndefined();
    expect(laneMarkOf("working", false, "running").capsule).toBe("running");
    expect(laneMarkOf("working", false, null).capsule).toBeUndefined();
  });
});

describe("the words", () => {
  it("are the activity line's own for each step, so the bubble and the line under it never name one step two ways", () => {
    expect(capsuleWord("reading")).toBe(activityText("read_file", ""));
    expect(capsuleWord("running")).toBe(activityText("terminal", ""));
    expect(capsuleWord("searching")).toBe(activityText("search_files", ""));
    // a file written or patched is Editing on the line (and Edited in its steps), so that is the state's word
    expect(capsuleWord("writing")).toBe(activityText("write_file", ""));
    expect(capsuleWord("writing")).toBe(activityText("patch", ""));
    expect(capsuleWord("thinking")).toBe(t("row.thinking"));
  });

  it("are said in every language the app has, and never blank", () => {
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      const words = CAPSULE_STATES.map(capsuleWord);
      expect(new Set(words).size, lang).toBe(5);
      for (const w of words) expect(w.trim().length, `${lang} ${w}`).toBeGreaterThan(0);
    }
  });
});

describe("the dots each state lights", () => {
  const sets = CAPSULE_STATES.map((s) => [s, Object.keys(CAPSULE_DOTS[s]).map(Number).sort((a, b) => a - b)] as const);

  it("are five shapes that differ from one another, each on the 3 by 5 grid and each starting its light on a step of the loop", () => {
    expect(CAPSULE_STATES).toHaveLength(5);
    expect(CAPSULE_DOT_COUNT).toBe(15);
    for (const [s, dots] of sets) {
      expect(dots.length, s).toBeGreaterThanOrEqual(5);
      expect(dots.length, s).toBeLessThan(CAPSULE_DOT_COUNT);
      for (const d of dots) {
        expect(d, s).toBeGreaterThanOrEqual(1);
        expect(d, s).toBeLessThanOrEqual(CAPSULE_DOT_COUNT);
        const step = CAPSULE_DOTS[s][d];
        expect(Number.isInteger(step) && step >= 0 && step < CAPSULE_STEPS, `${s} dot ${d}`).toBe(true);
      }
      // the light starts somewhere: one dot is on step 0
      expect(Object.values(CAPSULE_DOTS[s]), s).toContain(0);
    }
    // distinct at a glance: no two states light the same dots, and no two light them in the same order
    const shapes = new Set(sets.map(([, dots]) => dots.join(",")));
    expect(shapes.size).toBe(5);
    const orders = new Set(CAPSULE_STATES.map((s) => JSON.stringify(Object.entries(CAPSULE_DOTS[s]).sort((a, b) => Number(a[0]) - Number(b[0])))));
    expect(orders.size).toBe(5);
    // and quiet: a state never lights more than four of five dots, so there is always a dim matrix behind the shape
    for (const [s, dots] of sets) expect(dots.length / CAPSULE_DOT_COUNT, s).toBeLessThanOrEqual(0.8);
  });

  /** The rules of a stylesheet that light a state's dots: for each state, which dot numbers are lit and each one's step, read from
   *  `.capsule-g[data-s="…"] i:nth-child(n)` rules (a list inside `:is(…)` or one dot): the rule that gives the Pulse lights the dots, and
   *  `animation-delay: calc(… * -k / 12)` starts each on step k. A delay on a dot no rule lights does nothing, so it is reported apart. */
  function litBy(css: string, pulse: RegExp): { table: Record<string, Record<number, number>>; strays: string[] } {
    const sheet = parseCss(css);
    const lit: Record<string, Set<number>> = {};
    const steps: Record<string, Record<number, number>> = {};
    for (const r of sheet.rules) {
      const m = /^\.capsule-g\[data-s="(\w+)"\] i(.*)$/.exec(r.selector);
      if (!m) continue;
      const dots = [...m[2].matchAll(/:nth-child\((\d+)\)/g)].map((x) => Number(x[1]));
      if (r.decls.some((d) => d.prop === "animation" && pulse.test(d.value))) for (const d of dots) (lit[m[1]] ??= new Set()).add(d);
      const delay = r.decls.find((d) => d.prop === "animation-delay")?.value;
      if (delay !== undefined) {
        const k = delay === "0s" ? 0 : Number(/-\s*(\d+)\s*\/\s*12\)$/.exec(delay)?.[1]);
        for (const d of dots) (steps[m[1]] ??= {})[d] = k;
      }
    }
    const table: Record<string, Record<number, number>> = {};
    for (const [state, dots] of Object.entries(lit)) for (const d of [...dots].sort((a, b) => a - b)) (table[state] ??= {})[d] = steps[state]?.[d] ?? 0;
    const strays = Object.entries(steps).flatMap(([state, m]) => Object.keys(m).filter((d) => !lit[state]?.has(Number(d))).map((d) => `${state} dot ${d}`));
    return { table, strays };
  }
  const APP_CSS = readFileSync(join(__dirname, "capsule.css"), "utf8");
  const KIT_CSS = readFileSync(join(__dirname, "..", "..", "..", "..", "packages", "ui-kit", "app.css"), "utf8");

  it("are the same in the app's stylesheet as in capsule.ts: one rule for the lit dots, one for each step", () => {
    const { table, strays } = litBy(APP_CSS, /var\(--anim-pulse\)/);
    expect(table).toEqual(CAPSULE_DOTS);
    expect(strays).toEqual([]);
  });

  it("are the same in the kit's app.css, which is the design canvas's: the board and the app cannot say different things", () => {
    const { table, strays } = litBy(KIT_CSS, /^pulse 1\.6s ease-in-out infinite$/);
    expect(table).toEqual(CAPSULE_DOTS);
    expect(strays).toEqual([]);
  });

  it("move by the Pulse alone: every lit dot's animation is the Pulse and each delay is a whole step of its loop, never a time of its own", () => {
    const sheet = parseCss(APP_CSS);
    const rules = sheet.rules.filter((r) => r.selector.startsWith(".capsule-g[data-s="));
    expect(rules.length).toBeGreaterThan(10);
    for (const r of rules) {
      for (const d of r.decls) {
        if (d.prop === "animation") expect(d.value, r.selector).toBe("var(--anim-pulse)");
        if (d.prop === "animation-delay") expect(d.value, r.selector).toMatch(/^(0s|calc\(var\(--move-pulse\) \* -\d+ \/ 12\))$/);
      }
    }
    // no keyframes of its own, and no reduced-motion rule: motion.css ends every move at once, which leaves each lit dot at full strength
    expect(sheet.keyframes).toEqual([]);
    expect(sheet.rules.filter((r) => r.at.some((a) => /reduced-motion/.test(a)))).toEqual([]);
  });

  it("leave a lit dot at full strength in its own rule and an off dot dim, so the frame reduced motion leaves is one lit shape", () => {
    const sheet = parseCss(APP_CSS);
    const off = sheet.rules.find((r) => r.selector === ".capsule-g i")!;
    expect(off.decls).toContainEqual({ prop: "opacity", value: "0.3" });
    const lit = sheet.rules.filter((r) => /^\.capsule-g\[data-s="\w+"\] i:is\(/.test(r.selector) && r.decls.some((d) => d.prop === "animation"));
    expect(lit).toHaveLength(5);
    for (const r of lit) {
      expect(r.decls, r.selector).toContainEqual({ prop: "opacity", value: "1" });
      expect(r.decls, r.selector).toContainEqual({ prop: "background", value: "var(--spin)" });
    }
  });
});
