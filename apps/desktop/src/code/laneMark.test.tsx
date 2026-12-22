// One mark a lane (item 167b; docs/paradev-ux.md, "An agent's state, and needing the person"): the state `laneStatus` decides, rolled up by
// priority into the one thing every place that lists a lane draws; whether it moves; and a lane the person has not looked at, which has no
// colour of its own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import { LaneDot } from "./LaneDot";
import { LaneTag } from "./LaneTag";
import { laneStatus, laneTag, type LaneFacts, type LaneStatus, type LaneTest } from "./lane";
import { HEAD_TAGGED, TAG_TONE, finishedWords, headDot, headWords, laneMarkFor, laneMarkOf, markWords, tagTone, type LaneTone } from "./laneMark";

afterEach(() => setLang("en"));

const NONE: LaneFacts = { ended: false, working: false, asks: 0, reverted: false, test: "none" };
const facts = (over: Partial<LaneFacts>): LaneFacts => ({ ...NONE, ...over });
const TESTS: LaneTest[] = ["none", "running", "stale", "passed", "failed", "unknown"];
const STATUSES: LaneStatus[] = ["needs_you", "working", "failed", "reverted", "checked", "tests_failed", "unconfirmed", "stale", "not_run"];
/** Every combination of the facts a state is read from. */
const every = (): LaneFacts[] =>
  [0, 1, 3].flatMap((asks) => [false, true].flatMap((working) => [false, true].flatMap((ended) => [false, true].flatMap((reverted) => TESTS.map((test) => ({ ended, working, asks, reverted, test }))))));

describe("a lane's one mark, by priority", () => {
  it("is the highest of the states that apply: an ask, a turn running, an error, a rewind, then what its tests said", () => {
    // an ask beats everything, a turn that runs included (a turn waiting on its card is a lane that needs the person)
    expect(laneMarkFor(facts({ asks: 1, working: true, ended: true, reverted: true, test: "failed" })).status).toBe("needs_you");
    expect(laneMarkFor(facts({ working: true, ended: true, reverted: true, test: "failed" })).status).toBe("working");
    expect(laneMarkFor(facts({ ended: true, reverted: true, test: "failed" })).status).toBe("failed");
    expect(laneMarkFor(facts({ reverted: true, test: "passed" })).status).toBe("reverted");
    expect(laneMarkFor(facts({ test: "passed" })).status).toBe("checked");
    expect(laneMarkFor(facts({ test: "failed" })).status).toBe("tests_failed");
    expect(laneMarkFor(facts({ test: "unknown" })).status).toBe("unconfirmed");
    expect(laneMarkFor(facts({ test: "stale" })).status).toBe("stale");
    // a run in flight and no run say nothing yet
    for (const test of ["none", "running"] as const) expect(laneMarkFor(facts({ test })).status, test).toBe("not_run");
  });

  it("is one mark for every combination of the facts: laneStatus's state, in the tone and words of its tag", () => {
    const combos = every();
    expect(combos).toHaveLength(3 * 2 * 2 * 2 * 6);
    for (const f of combos) {
      const mark = laneMarkFor(f);
      expect(mark.status).toBe(laneStatus(f));
      expect(mark.tone).toBe(laneTag(mark.status).tone);
      expect(mark.words).toBe(laneTag(mark.status).key);
    }
    // all eight states come up, and each draws in one of the kit's four tones or the plain one
    expect(new Set(combos.map((f) => laneMarkFor(f).status))).toEqual(new Set(STATUSES));
    expect(new Set(combos.map((f) => laneMarkFor(f).tone))).toEqual(new Set(["ok", "err", "run", "warn", ""]));
  });

  it("says how many tests passed in a Checked mark's words, and in no other state's (item 250)", () => {
    const some = laneMarkOf("checked", false, null, 14);
    expect(some).toMatchObject({ status: "checked", tone: "ok", words: "lane.tag.checkedN", vars: { n: 14 } });
    expect(markWords(some)).toBe("Checked: 14 tests passed");
    expect(markWords(laneMarkOf("checked", false, null, 1))).toBe("Checked: 1 test passed");
    // a run that gave no count, and a lane that was not handed one, say only Checked, with no slot to fill
    for (const m of [laneMarkOf("checked", false, null, null), laneMarkOf("checked")]) {
      expect(m).toMatchObject({ words: "lane.tag.checked" });
      expect(m).not.toHaveProperty("vars");
      expect(markWords(m)).toBe("Checked");
    }
    // the count changes nothing else about the mark: its tone, its stillness and whether it was looked at
    expect({ ...some, words: undefined, vars: undefined }).toEqual({ ...laneMarkOf("checked"), words: undefined, vars: undefined });
    for (const s of STATUSES.filter((x) => x !== "checked")) expect(laneMarkOf(s, false, null, 14), s).toEqual(laneMarkOf(s));
    expect(markWords(laneMarkOf("tests_failed", false, null, 14))).toBe("Tests failed");
  });

  it("says a Checked mark with its count in every language, for every place that draws the words", () => {
    const mark = laneMarkOf("checked", false, null, 14);
    for (const [lang, words] of [
      ["ko", "확인됨: 테스트 14개 통과"],
      ["ja", "確認済み: テスト 14 件成功"],
      ["zh", "已检查：14 个测试通过"],
    ] as const) {
      setLang(lang);
      expect(markWords(mark), lang).toBe(words);
    }
  });

  it("draws colour with its four meanings: green for tests that passed, blue for work, amber for the person's turn, red for a failure", () => {
    expect(laneMarkOf("checked").tone).toBe("ok");
    expect(laneMarkOf("working").tone).toBe("run");
    expect(laneMarkOf("needs_you").tone).toBe("warn");
    expect(laneMarkOf("failed").tone).toBe("err");
    expect(laneMarkOf("tests_failed").tone).toBe("err");
    for (const s of ["reverted", "unconfirmed", "stale", "not_run"] as const) expect(laneMarkOf(s).tone, s).toBe("");
  });
});

describe("the kit's tag that draws a mark (item 328)", () => {
  const TONES: LaneTone[] = ["ok", "err", "run", "warn", ""];

  it("has a tag tone for every tone a mark can have, and for no other: the dot that moves is work's alone", () => {
    expect(new Set(Object.keys(TAG_TONE))).toEqual(new Set(TONES));
    // every state's mark lands on a tone the map names, so a state added to laneTag cannot reach the screen without one
    for (const s of STATUSES) expect(TONES, s).toContain(laneMarkOf(s).tone);
    expect(TONES.map(tagTone)).toEqual(["ok", "bad", "work", "wait", "idle"]);
    expect(new Set(TONES.map(tagTone)).size).toBe(TONES.length);
  });

  it("keeps the four meanings of colour: green for tests that passed, blue for work, amber for the person's turn, red for a failure", () => {
    expect(tagTone(laneMarkOf("checked").tone)).toBe("ok");
    expect(tagTone(laneMarkOf("working").tone)).toBe("work");
    expect(tagTone(laneMarkOf("needs_you").tone)).toBe("wait");
    for (const s of ["failed", "tests_failed"] as const) expect(tagTone(laneMarkOf(s).tone), s).toBe("bad");
    for (const s of ["reverted", "unconfirmed", "stale", "not_run"] as const) expect(tagTone(laneMarkOf(s).tone), s).toBe("idle");
  });

  it("draws every state as the kit's tag with its words and its dot, keeping the mark's own tone and the state beside the tag's", () => {
    for (const s of STATUSES) {
      const mark = laneMarkOf(s);
      const html = renderToString(
        <LaneTag tone={mark.tone} status={s} testId="m" title="What it means">
          {markWords(mark)}
        </LaneTag>,
      );
      expect(html, s).toMatch(/^<span class="k-tag"/);
      expect(html, s).toContain(`data-mark="${mark.tone || "plain"}"`);
      expect(html, s).toContain(`data-status="${s}"`);
      expect(html, s).toContain(`data-tone="${tagTone(mark.tone)}"`);
      expect(html, s).toContain('data-testid="m"');
      expect(html, s).toContain('title="What it means"');
      // the dot is for the eye alone and the words are what a screen reader reads
      expect(html, s).toContain('<i aria-hidden="true"></i>');
      expect(html, s).toContain(`</i>${markWords(mark)}</span>`);
    }
  });

  it("has no state of its own to name when the place has none, and no title when none is given", () => {
    const html = renderToString(<LaneTag tone="">Ready</LaneTag>);
    expect(html).toContain('data-mark="plain"');
    expect(html).toContain('data-tone="idle"');
    expect(html).not.toContain("data-status");
    expect(html).not.toContain("title=");
  });
});

describe("what moves", () => {
  it("is only work in progress: the working mark pulses, and Needs you, a failure and every other state stay still", () => {
    for (const s of STATUSES) expect(laneMarkOf(s).pulses, s).toBe(s === "working");
  });

  it("is the same in every stylesheet that draws a lane's mark: one animation, on the working dot, and none on Needs you or a failure", () => {
    const rules = (file: string) => [...readFileSync(join(__dirname, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
    const dot = rules("laneDot.css");
    // (a working lane whose step is known draws the status capsule's grid instead, which pulses itself: its rule turns the dot's pulse off)
    const animated = dot.filter((r) => {
      const m = /animation:\s*([^;]+)/.exec(r.body);
      return !!m && m[1].trim() !== "none";
    });
    expect(animated.map((r) => r.selector)).toEqual([".lane-dot.run"]);
    expect(animated[0].body).toContain("var(--anim-pulse)");
    expect(dot.find((r) => r.selector === ".lane-dot.capsule-mark")?.body).toMatch(/animation:\s*none/);
    // the header's own dot is off for a lane: it pulsed whenever the session ran, Needs you included
    const head = rules("../sessions/sessions.css").find((r) => r.selector === ".ss-head-st.lane::before");
    expect(head?.body).toMatch(/content:\s*none/);
  });

  it("is drawn as one dot a lane, in the state's tone, hidden from a screen reader (its words are said beside it)", () => {
    for (const s of STATUSES) {
      const html = renderToString(<LaneDot mark={laneMarkOf(s)} testId="m" />);
      expect(html.split("<span").length - 1, s).toBe(1);
      expect(html, s).toContain('aria-hidden="true"');
      expect(html, s).toContain(`data-status="${s}"`);
      expect(html, s).toContain(`data-tone="${laneTag(s).tone || "plain"}"`);
      expect(/class="lane-dot( [a-z]+)?"/.exec(html)?.[1]?.trim() ?? "", s).toBe(laneTag(s).tone);
    }
  });
});

describe("a lane that was not looked at", () => {
  it("is a lane whose turn ended while its chat was off screen and that the person has not opened, over the states that read by a rewind or by tests", () => {
    for (const s of ["reverted", "checked", "tests_failed", "unconfirmed", "stale", "not_run"] as const) {
      expect(laneMarkOf(s, true).notLooked, s).toBe(true);
      expect(laneMarkOf(s, false).notLooked, s).toBe(false);
    }
  });

  it("is never one over an ask, a turn that runs or a failure: an ask always takes over, a turn that runs has not finished", () => {
    for (const s of ["needs_you", "working", "failed"] as const) expect(laneMarkOf(s, true).notLooked, s).toBe(false);
    for (const f of every()) if (["needs_you", "working", "failed"].includes(laneStatus(f))) expect(laneMarkFor(f, true).notLooked).toBe(false);
  });

  it("has no colour of its own: the mark keeps the state's tone and words, and it never moves", () => {
    for (const s of STATUSES) {
      const seen = laneMarkOf(s, false);
      const unseen = laneMarkOf(s, true);
      expect({ status: unseen.status, tone: unseen.tone, words: unseen.words, pulses: unseen.pulses }).toEqual({ status: seen.status, tone: seen.tone, words: seen.words, pulses: seen.pulses });
    }
  });

  it("says when it finished, with the day first on any other day, and nothing for a lane that was looked at or has no time", () => {
    const now = new Date(2026, 10, 28, 15, 0).getTime();
    expect(finishedWords(true, new Date(2026, 10, 28, 14, 32).getTime(), now)).toBe("Finished at 14:32.");
    expect(finishedWords(true, new Date(2026, 10, 27, 22, 10).getTime(), now)).toMatch(/^Finished at .*22:10\.$/);
    expect(finishedWords(true, new Date(2026, 10, 27, 22, 10).getTime(), now)).not.toBe("Finished at 22:10.");
    expect(finishedWords(false, now, now)).toBeNull();
    expect(finishedWords(true, undefined, now)).toBeNull();
  });

  it("says it in every language, with the time slot", () => {
    const now = new Date(2026, 10, 28, 15, 0).getTime();
    const at = new Date(2026, 10, 28, 14, 32).getTime();
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(finishedWords(true, at, now), lang).toContain("14:32");
      expect(t("lane.notLooked"), lang).not.toBe("");
    }
  });
});

describe("an open lane's header says its one mark once, as the dot or as the tag after its branch", () => {
  it("draws the dot, with the state's own words, for Working and Needs you, which the header's own words say", () => {
    for (const status of ["working", "needs_you"] as const) {
      expect(headDot(laneMarkOf(status)), status).toBe(true);
      expect(t(headWords(laneMarkOf(status))), status).toBe(status === "working" ? "Working" : "Needs you");
    }
  });

  it("leaves what the lane's work showed once a turn is over to the tag after the branch: no dot, and Ready, as the header always said", () => {
    expect([...HEAD_TAGGED].sort()).toEqual(["checked", "not_run", "reverted", "stale", "tests_failed", "unconfirmed"]);
    for (const status of HEAD_TAGGED) {
      expect(headDot(laneMarkOf(status)), status).toBe(false);
      expect(t(headWords(laneMarkOf(status))), status).toBe("Ready");
    }
  });

  it("has exactly one of the two for every state a running lane can be in: the dot, or a state the tag says", () => {
    for (const status of STATUSES) {
      const m = laneMarkOf(status);
      expect(headDot(m) !== HEAD_TAGGED.includes(status), status).toBe(true);
    }
  });
});
