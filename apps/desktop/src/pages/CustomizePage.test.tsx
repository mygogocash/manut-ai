// Customize: memory and routines (the design canvas's Brain.dc.html), drawn with react-dom/server from what the demo runtime
// says of what the team knows and of its routines (started at 10:00 on Sunday 22 November, Bangkok time). The views are drawn
// from the data they are given, as the other menu pages are, so each state of the page can be seen: loading, unavailable,
// empty and full. A string render leaves the handlers out, so the keys of the forms are read from what the views draw: they use
// no hooks, so a test can call them as plain functions. The last tests run the page's own steps against the demo runtime and
// the connected one's refusals.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import type { MemoryFact } from "../runtime/memory";
import type { RoutineRow } from "../runtime/routines";
import { MockHost, MockRuntime } from "../runtime/mock";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";
import {
  BUSINESS_RULES_START,
  CustomizeView,
  MAX_RULE_LEN,
  businessRulesReduce,
  focusRuleAfterClose,
  normalizeRuleText,
  readBusinessRules,
  saveBusinessRules,
  type BusinessRule,
  type BusinessRulesPaneProps,
  type BusinessRulesUi,
  type MemoryPaneProps,
  type RoutinesPaneProps,
  type WordsPaneProps,
} from "./CustomizePage";
import { WORDS_START, type WordsUi } from "./routineWords";
import { pinComputerZone } from "../lib/zone";
import { LOADING, type Load } from "./load";
import { createStore } from "../state/store";
import { MEMORY_START, memoryCallsFor, memoryDo, memoryReduce, type MemoryUi } from "./memory";
import { FORM_START, formProblem, ROUTINES_START, routineCallsFor, routineDo, routinesReduce, type RoutineForm, type RoutinesUi } from "./routines";
import { withoutTags } from "../withoutTags";

const NOW = Date.UTC(2026, 10, 22, 3, 0);
const BOOT = NOW / 1000;

const words = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
/** What follows the opening tag that carries `testid`, up to the next one that carries `until` (or the end). */
const between = (html: string, testid: string, until?: string) => {
  const from = html.indexOf(`data-testid="${testid}"`);
  if (from < 0) return "";
  const rest = html.slice(from);
  const to = until ? rest.indexOf(`data-testid="${until}"`) : -1;
  return to < 0 ? rest : rest.slice(0, to);
};
const count = (html: string, needle: string) => html.split(needle).length - 1;
const noop = () => {};
const ready = <T,>(value: T): Load<T> => ({ kind: "ready", value });

async function demo() {
  const rt = new MockRuntime(new MockHost({ now: () => BOOT }));
  await rt.connect();
  return rt;
}
const factsOf = async (rt: MockRuntime) => (await rt.request("memory.list", {})).facts;
const routinesOf = async (rt: MockRuntime) => (await rt.request("routine.list", {})).routines;

const memoryPane = (state: Load<MemoryFact[]>, over: Partial<MemoryPaneProps> = {}, ui: Partial<MemoryUi> = {}): MemoryPaneProps => ({
  state,
  ui: { ...MEMORY_START, ...ui },
  nowMs: NOW,
  dispatch: noop,
  onRemember: noop,
  onConfirm: noop,
  onPick: noop,
  onCorrect: noop,
  onForget: noop,
  ...over,
});
const routinesPane = (state: Load<RoutineRow[]>, over: Partial<RoutinesPaneProps> = {}, ui: Partial<RoutinesUi> = {}): RoutinesPaneProps => ({
  state,
  ui: { ...ROUTINES_START, ...ui },
  nowMs: NOW,
  dispatch: noop,
  onAdd: noop,
  onSwitch: noop,
  onRemove: noop,
  onNight: noop,
  ...over,
});
const wordsPane = (ui: Partial<WordsUi> = {}): WordsPaneProps => ({ ui: { ...WORDS_START, ...ui }, dispatch: noop, onRead: noop, onAdd: noop });
const form = (over: Partial<RoutineForm> = {}): RoutineForm => ({ ...FORM_START, weekdays: [...FORM_START.weekdays], ...over });

function draw(memory: MemoryPaneProps, routines: RoutinesPaneProps, entries: { automations?: { count: number; open: () => void }; plugins?: { open: () => void } } = {}) {
  return renderToString(<CustomizeView memory={memory} routines={routines} {...entries} />);
}
async function drawDemo(memoryUi: Partial<MemoryUi> = {}, routinesUi: Partial<RoutinesUi> = {}, rt?: MockRuntime) {
  const r = rt ?? (await demo());
  return draw(memoryPane(ready(await factsOf(r)), {}, memoryUi), routinesPane(ready(await routinesOf(r)), {}, routinesUi));
}

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

describe("the board, as the canvas draws it, on the demo runtime", () => {
  it("is the Customize page, and says that the owner can read, correct and remove all of it", async () => {
    const html = await drawDemo();
    expect(html).toContain('data-testid="page-customize"');
    expect(words(html)).toContain("Customize");
    expect(words(html)).toContain("You can read, correct and remove all of it");
  });

  it("lists what the team knows with where each fact came from, each with Correct and Forget", async () => {
    const html = await drawDemo();
    const known = words(between(html, "memory-known", "memory-doubts"));
    expect(known).toContain("What your team knows");
    expect(known).toContain("Where it came from");
    expect(known).toContain("Rush work costs 25% more From your rate card, 3 November");
    expect(known).toContain("Reply warmly and end with ค่ะ Learned from 12 of your edits");
    expect(known).toContain("Brand identity is the most asked for project From the last 90 days of orders");
    expect(known).toContain("A logo project takes about 12 hours From your time sheet in Google Sheets");
    expect(count(between(html, "memory-known", "memory-doubts"), 'data-testid="fact"')).toBe(4);
    expect(count(between(html, "memory-known", "memory-doubts"), 'data-testid="fact-correct"')).toBe(4);
    expect(count(between(html, "memory-known", "memory-doubts"), 'data-testid="fact-forget"')).toBe(4);
  });

  it("keeps the order the runtime gave", async () => {
    const text = words(await drawDemo());
    const order = ["Rush work", "Reply warmly", "Brand identity", "A logo project"].map((s) => text.indexOf(s));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i >= 0)).toBe(true);
  });

  it("sets the Thai in a fact in its own language, so that it is drawn in a Thai font", async () => {
    const html = await drawDemo();
    expect(html).toContain('<span lang="th">ค่ะ</span>');
    expect(html).toMatch(/Reply warmly and end with <span lang="th">ค่ะ<\/span>/);
  });

  it("lists what waits for the owner's OK, not used until they confirm, with It's true and Forget", async () => {
    const html = await drawDemo();
    const waiting = words(between(html, "memory-waiting", "remember-form"));
    expect(waiting).toContain("Waiting for your OK");
    expect(waiting).toContain("Not used until you confirm");
    expect(waiting).toContain("Closed on Mondays");
    expect(waiting).toContain("A customer said this in chat.");
    expect(waiting).toContain("Not confirmed");
    expect(waiting).toContain("It's true");
    expect(count(between(html, "memory-waiting", "remember-form"), 'data-testid="fact-forget"')).toBe(1);
    expect(count(html, 'data-testid="fact-confirm"')).toBe(1);
  });

  it("has a box to tell Manut something to remember, labelled, with a Remember button", async () => {
    const html = await drawDemo();
    expect(html).toMatch(/<label[^>]*for="remember"[^>]*>Tell Manut something to remember<\/label>/);
    expect(html).toMatch(/<input[^>]*id="remember"[^>]*placeholder="Tell Manut something to remember"/);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*data-testid="remember-submit"[^>]*>Remember<\/button>/);
  });

  it("lists the five routines, each as its timing and what it does, and which ask first", async () => {
    const html = await drawDemo();
    const side = words(between(html, "routines"));
    expect(side).toContain("Routines");
    expect(side).toContain("New routine");
    expect(side).toContain("What your team does on its own schedule.");
    expect(side).toContain("Every day at 08:00 Morning brief");
    expect(side).toContain("Every Monday at 08:00 Weekly growth brief");
    expect(side).toContain("When stock drops under 5 Tell me when supplies run low and draft a reorder");
    expect(side).toContain("On the last day of the month at 18:00 Send the books to FlowAccount. Asks first.");
    expect(side).toContain("Every night after 21:00 Answer order-status questions. Asks first.");
    expect(count(html, 'data-testid="routine"')).toBe(5);
    // only the two that send or reply say so
    expect(count(side, "Asks first.")).toBe(2);
  });

  it("names the shop's zone beside each routine's time and next run when the computer is on another clock, and not otherwise", async () => {
    try {
      pinComputerZone("Europe/London");
      const side = words(between(await drawDemo(), "routines"));
      expect(side).toContain("Every day at 08:00 (Bangkok time) Morning brief Next: Monday 08:00 (Bangkok time)");
      expect(side).toContain("Every night after 21:00 (Bangkok time) Answer order-status questions. Asks first. Next: Today 21:00 (Bangkok time)");
      // an event has no clock time, and the zone is not said of it
      expect(side).toContain("When stock drops under 5 Tell me when supplies run low and draft a reorder");
      pinComputerZone("Asia/Bangkok");
      expect(words(between(await drawDemo(), "routines"))).not.toContain("Bangkok time");
    } finally {
      pinComputerZone("Asia/Bangkok");
    }
  });

  it("says each routine's next run quietly, and none for the one that waits on stock", async () => {
    const side = words(between(await drawDemo(), "routines"));
    expect(side).toContain("Morning brief Next: Monday 08:00");
    expect(side).toContain("Weekly growth brief Next: Monday 08:00");
    expect(side).toContain("Send the books to FlowAccount. Asks first. Next: 30 November 18:00");
    expect(side).toContain("Answer order-status questions. Asks first. Next: Today 21:00");
    expect(side).not.toMatch(/draft a restock order Next:/);
    expect(count(side, "Next:")).toBe(4);
  });

  it("shows each routine's switch on, named for the routine", async () => {
    const html = await drawDemo();
    // the five routines' own switches, on, and the night-replies switch of the one routine that may have it, off
    expect(count(html, 'role="switch"')).toBe(6);
    expect(count(html, 'aria-checked="true"')).toBe(5);
    expect(html).toMatch(/<button[^>]*role="switch"[^>]*aria-label="Morning brief"/);
    expect(html).toMatch(/aria-label="Answer order-status questions"/);
  });

  it("offers a box to say a new routine in your own words, labelled, with its example, and no card until Manut answers", async () => {
    const r = await demo();
    const html = draw(memoryPane(ready(await factsOf(r))), routinesPane(ready(await routinesOf(r)), { words: wordsPane() }));
    const text = words(between(html, "routines-words"));
    expect(text).toContain("Say a new one in your own words, for example: every Friday, post where tomorrow's market stall will be.");
    expect(html).toMatch(/<label class="vh" for="routine-words">A new routine, in your own words<\/label>/);
    expect(html).not.toContain('data-testid="routine-card"');
    // In Practice the words are read, so the "needs a model" line is not drawn: that is the connected runtime's answer to a read.
    expect(text).not.toContain("needs a model");
  });
});

describe("a waiting fact is never shown as used", () => {
  it("keeps what a customer said out of what the team knows, and in the part that waits", async () => {
    const html = await drawDemo();
    expect(words(between(html, "memory-known", "memory-waiting"))).not.toContain("Closed on Mondays");
    expect(words(between(html, "memory-waiting", "remember-form"))).toContain("Closed on Mondays");
  });

  it("says nothing that sounds like use beside it", async () => {
    const waiting = words(between(await drawDemo(), "memory-waiting", "remember-form"));
    expect(waiting).not.toMatch(/can use this now|is used|in use|the team uses/i);
    expect(waiting).toContain("Not used until you confirm");
  });

  it("keeps a fact whose status it does not know out of what the team knows too", async () => {
    const rt = await demo();
    const facts = await factsOf(rt);
    const strange = [...facts, { ...facts[0], id: "f9", text: "Something new", status: "archived" as MemoryFact["status"] }];
    const html = draw(memoryPane(ready(strange)), routinesPane(ready([])));
    expect(words(between(html, "memory-known", "memory-doubts"))).not.toContain("Something new");
    // It is shown to be checked (item 237w), with Still true: in doubt, never used.
    expect(words(between(html, "memory-check", "memory-waiting"))).toContain("Something new");
  });

  it("moves a fact into what the team knows once the owner says It's true, and drops the part that waited", async () => {
    const rt = await demo();
    const waiting = (await factsOf(rt)).find((f) => f.status === "waiting") as MemoryFact;
    await rt.request("memory.confirm", { shop: OWN_SHOP, fact: waiting.id });
    const html = await drawDemo({}, {}, rt);
    expect(words(between(html, "memory-known", "remember-form"))).toContain("Closed on Mondays");
    expect(html).not.toContain('data-testid="memory-waiting"');
    expect(html).not.toContain('data-testid="fact-confirm"');
    expect(words(html)).not.toContain("Not confirmed");
  });

  it("shows no part that waits when nothing waits", async () => {
    const rt = await demo();
    const confirmed = (await factsOf(rt)).filter((f) => f.status === "confirmed");
    const html = draw(memoryPane(ready(confirmed)), routinesPane(ready([])));
    expect(html).not.toContain('data-testid="memory-waiting"');
    expect(words(html)).not.toContain("Waiting for your OK");
  });
});

async function forgetFact(rt: MockRuntime, fact: string) {
  const text = (await factsOf(rt)).find(one => one.id === fact)?.text ?? "";
  const approval = await rt.request("memory.removal", { shop: OWN_SHOP, fact, text });
  await rt.request("memory.removalDecision", { shop: OWN_SHOP, approval, approve: true });
  return rt.request("memory.forget", { shop: OWN_SHOP, fact, approval: approval.id });
}

describe("Forget leaves none of the words", () => {
  it("draws no trace of a forgotten fact once the runtime has dropped it, in the text, a label or an open question", async () => {
    const rt = await demo();
    const target = (await factsOf(rt))[2];
    expect(target.text).toBe("Brand identity is the most asked for project");
    await forgetFact(rt, target.id);
    // The question about it was open; a page that kept it would draw the fact's words once more.
    const html = await drawDemo({ ask: null }, {}, rt);
    expect(html).not.toContain("Brand identity is the most asked for project");
    expect(html).not.toContain("best seller");
    expect(html).not.toContain(target.id === "f1" ? "never" : `data-fact="${target.id}"`);
    expect(count(html, 'data-testid="fact"')).toBe(3);
  });

  it("forgets a waiting fact as readily: nothing of it is drawn, and the part that waited goes", async () => {
    const rt = await demo();
    const waiting = (await factsOf(rt)).find((f) => f.status === "waiting") as MemoryFact;
    await forgetFact(rt, waiting.id);
    const html = await drawDemo({}, {}, rt);
    expect(html).not.toContain("Closed on Mondays");
    expect(html).not.toContain('data-testid="memory-waiting"');
  });

  it("draws no note of the forgetting either: no undo, no 'forgot ...' line with the words", async () => {
    const rt = await demo();
    await forgetFact(rt, (await factsOf(rt))[0].id);
    const text = words(await drawDemo({}, {}, rt));
    expect(text).not.toContain("Free shipping");
    expect(text).not.toMatch(/undo/i);
  });
});

describe("Correct and Forget ask once more, in place", () => {
  it("draws no question and no editor until the owner asks", async () => {
    const html = await drawDemo();
    for (const id of ["correct-input", "correct-save", "forget-question", "forget-yes"]) expect(html, id).not.toContain(`data-testid="${id}"`);
  });

  it("turns the row the owner chose into an editor with the fact's words in it, Save and Cancel, and leaves the others alone", async () => {
    const rt = await demo();
    const [first] = await factsOf(rt);
    const html = await drawDemo({ ask: { kind: "correct", fact: first.id, draft: first.text } }, {}, rt);
    expect(count(html, 'data-testid="correct-input"')).toBe(1);
    expect(html).toMatch(/<input[^>]*data-testid="correct-input"[^>]*value="Rush work costs 25% more"|value="Rush work costs 25% more"[^>]*data-testid="correct-input"/);
    expect(html).toMatch(/<label[^>]*>New words for this fact<\/label>/);
    expect(html).toMatch(/<button[^>]*data-testid="correct-save"[^>]*>Save<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="correct-cancel"[^>]*>Cancel<\/button>/);
    // the other three known facts, the one to check and the waiting one still show their own Correct and Forget
    expect(count(html, 'data-testid="fact-correct"')).toBe(4);
    expect(count(html, 'data-testid="fact-forget"')).toBe(5);
    expect(html).not.toContain('data-testid="forget-question"');
  });

  it("holds Save back until the words say something new", async () => {
    const rt = await demo();
    const [first] = await factsOf(rt);
    const same = await drawDemo({ ask: { kind: "correct", fact: first.id, draft: first.text } }, {}, rt);
    expect(same).toMatch(/<button[^>]*disabled=""[^>]*data-testid="correct-save"|<button[^>]*data-testid="correct-save"[^>]*disabled=""/);
    const changed = await drawDemo({ ask: { kind: "correct", fact: first.id, draft: "Rush work costs 25% more ฿900" } }, {}, rt);
    expect(changed).not.toMatch(/disabled=""[^>]*data-testid="correct-save"|data-testid="correct-save"[^>]*disabled=""/);
  });

  it("asks Forget as a question in the row, naming what is at stake and who learns it again, with the safe answer first", async () => {
    const rt = await demo();
    const target = (await factsOf(rt))[1];
    const html = await drawDemo({ ask: { kind: "forget", fact: target.id } }, {}, rt);
    const q = words(between(html, "forget-question"));
    expect(q).toContain("Forget this?");
    expect(q).toContain("Your team stops using it and does not learn it again unless you tell it yourself.");
    expect(html).toMatch(/<button[^>]*data-testid="forget-yes"[^>]*>Forget it<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="forget-keep"[^>]*>Keep it<\/button>/);
    // the fact is still there, with its words, until the owner answers
    expect(words(html)).toContain("Reply warmly and end with ค่ะ");
    expect(count(html, 'data-testid="forget-question"')).toBe(1);
    expect(count(html, 'data-testid="fact-forget"')).toBe(5);
  });

  it("asks it of a waiting fact too, in its own row", async () => {
    const rt = await demo();
    const waiting = (await factsOf(rt)).find((f) => f.status === "waiting") as MemoryFact;
    const html = await drawDemo({ ask: { kind: "forget", fact: waiting.id } }, {}, rt);
    expect(words(between(html, "memory-waiting", "remember-form"))).toContain("Forget this?");
    expect(count(html, 'data-testid="forget-question"')).toBe(1);
  });

  it("holds both answers while a request is on its way", async () => {
    const rt = await demo();
    const target = (await factsOf(rt))[1];
    const html = await drawDemo({ ask: { kind: "forget", fact: target.id }, busy: true }, {}, rt);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="forget-yes"|<button[^>]*data-testid="forget-yes"[^>]*disabled=""/);
  });

  it("says why the last request did not go, and keeps the question open to try again", async () => {
    const rt = await demo();
    const target = (await factsOf(rt))[1];
    const html = await drawDemo({ ask: { kind: "forget", fact: target.id }, error: "Not yet: Connected mode only reads for now." }, {}, rt);
    expect(html).toMatch(/role="alert"[^>]*data-testid="memory-error"|data-testid="memory-error"[^>]*role="alert"/);
    expect(words(between(html, "memory-error"))).toContain("Not yet: Connected mode only reads for now.");
    expect(html).toContain('data-testid="forget-question"');
  });

  it("holds the Remember button while the box is empty or a request is on its way", async () => {
    const empty = await drawDemo();
    expect(empty).toMatch(/<button[^>]*disabled=""[^>]*data-testid="remember-submit"|<button[^>]*data-testid="remember-submit"[^>]*disabled=""/);
    const typed = await drawDemo({ add: "We ship on weekdays" });
    expect(typed).not.toMatch(/disabled=""[^>]*data-testid="remember-submit"|data-testid="remember-submit"[^>]*disabled=""/);
    expect(typed).toMatch(/value="We ship on weekdays"/);
    const busy = await drawDemo({ add: "We ship on weekdays", busy: true });
    expect(busy).toMatch(/disabled=""[^>]*data-testid="remember-submit"|data-testid="remember-submit"[^>]*disabled=""/);
  });
});

describe("a corrected fact", () => {
  it("says it was corrected, and when, instead of where it first came from", async () => {
    const rt = await demo();
    const [first] = await factsOf(rt);
    await rt.request("memory.correct", { shop: OWN_SHOP, fact: first.id, text: "Rush work costs 25% more ฿1,000" });
    const known = words(between(await drawDemo({}, {}, rt), "memory-known", "memory-waiting"));
    expect(known).toContain("Rush work costs 25% more ฿1,000 Corrected by you, 22 November");
    expect(known).not.toContain("From your rate card");
  });
});

describe("the memory when it cannot be shown as a list", () => {
  it("waits with the band drawn, its words quiet and the box to type in held back, while the facts are being read", () => {
    const html = draw(memoryPane(LOADING), routinesPane(ready([])));
    const memory = between(html, "memory-pane", "routines");
    expect(memory).toContain('aria-busy="true"');
    expect(words(memory)).toContain("What your team knows");
    expect(words(between(html, "memory-loading"))).toContain("Loading what your team knows…");
    expect(html).not.toContain('data-testid="remember-form"');
    expect(html).not.toContain('data-testid="fact"');
  });

  it("says in the runtime's own words that it is not available, as the connected runtime's not yet is, and offers no box", () => {
    const html = draw(memoryPane({ kind: "unavailable", code: "not_yet", message: "Not yet: Connected mode cannot show this for now. It comes in a later version." }), routinesPane(ready([])));
    expect(words(between(html, "memory-unavailable"))).toContain("Not yet: Connected mode cannot show this for now. It comes in a later version.");
    expect(html).toMatch(/role="status"[^>]*data-testid="memory-unavailable"|data-testid="memory-unavailable"[^>]*role="status"/);
    expect(html).not.toContain('data-testid="remember-form"');
    expect(html).not.toContain('data-testid="fact"');
    expect(words(html)).toContain("What your team knows");
  });

  it("says in the system-states board's words that a half did not load, with Try again, the raw error only under Details (item 85i)", () => {
    const failed: Load<never> = { kind: "unavailable", code: "unknown_op", message: "no such op: memory.list" };
    const html = draw(memoryPane(failed), routinesPane({ kind: "unavailable", code: "internal", message: "no such op: routine.list" }));
    for (const id of ["memory-failed", "routines-failed"]) {
      expect(words(between(html, id))).toContain("This page did not load. Nothing was changed. Try again");
      expect(html).toContain(`data-testid="${id}-retry"`);
    }
    expect(html).not.toContain('data-testid="memory-unavailable"');
    expect(html).toMatch(/<summary>Details<\/summary><code data-testid="memory-failed-details">no such op: memory.list<\/code>/);
    expect(html.split("no such op: memory.list").length - 1).toBe(1);
  });

  it("says in the canvas's words that there is nothing remembered yet, and still offers the box", () => {
    const html = draw(memoryPane(ready([])), routinesPane(ready([])));
    expect(words(between(html, "customize-empty"))).toContain("Nothing remembered yet");
    expect(words(between(html, "customize-empty"))).toContain("What your team learns about your business shows here.");
    expect(html).toContain('data-testid="remember-form"');
    expect(html).not.toContain('data-testid="fact"');
  });
});

describe("the routines when they cannot be shown as a list", () => {
  it("waits with its title and the button held back, while the routines are being read", () => {
    const html = draw(memoryPane(ready([])), routinesPane(LOADING));
    expect(between(html, "routines")).toContain('aria-busy="true"');
    expect(words(between(html, "routines-loading"))).toContain("Loading routines…");
    expect(words(between(html, "routines"))).toContain("Routines");
    expect(html).not.toContain('data-testid="routine"');
    expect(html).not.toContain('data-testid="routine-new"');
  });

  it("says in the runtime's own words that they are not available, and offers no New routine", () => {
    const html = draw(memoryPane(ready([])), routinesPane({ kind: "unavailable", code: "offline", message: "Offline: the Manut AI API cannot be reached." }));
    expect(words(between(html, "routines-unavailable"))).toContain("Offline: the Manut AI API cannot be reached.");
    expect(html).not.toContain('data-testid="routine-new"');
    expect(html).not.toContain('data-testid="routine"');
  });

  it("says there are no routines yet, and still offers New routine", () => {
    const html = draw(memoryPane(ready([])), routinesPane(ready([])));
    expect(words(between(html, "routines-empty"))).toContain("No routines yet. Add one with New routine.");
    expect(html).toContain('data-testid="routine-new"');
  });

  it("shows each half on its own, since the connected runtime shows routines but not memory", () => {
    const rows: RoutineRow[] = [{ id: "s1", name: "Morning brief", when: "Every Monday at 08:30", action: null, asksFirst: null, enabled: true, next: BOOT + 3600, timeZone: "Asia/Bangkok", removable: false, nightReplies: null, nightRepliesAllowable: false, nightWindow: null, allowanceOffer: false }];
    const html = draw(memoryPane({ kind: "unavailable", code: "not_yet", message: "Not yet: nothing to show." }), routinesPane(ready(rows)));
    expect(html).toContain('data-testid="memory-unavailable"');
    expect(words(between(html, "routines"))).toContain("Every Monday at 08:30 Morning brief Next: Today 11:00");
  });
});

describe("a routine as the runtime says it", () => {
  const base: RoutineRow = { id: "r1", name: "Morning brief", when: "Every day at 08:00", action: "brief", asksFirst: false, enabled: true, next: BOOT + 86_400 - 7200, timeZone: "Asia/Bangkok", removable: true, nightReplies: null, nightRepliesAllowable: false, nightWindow: null, allowanceOffer: false };
  const one = (over: Partial<RoutineRow>) => draw(memoryPane(ready([])), routinesPane(ready([{ ...base, ...over }])));

  it("shows a paused routine as paused, with its switch off and no next run", () => {
    const html = one({ enabled: false, next: null });
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/);
    const text = words(between(html, "routine"));
    expect(text).toContain("Paused");
    expect(text).not.toContain("Next:");
  });

  it("shows no Asks first when the runtime cannot say whether a routine asks, and no claim that it does not", () => {
    const text = words(between(one({ asksFirst: null, action: null }), "routine"));
    expect(text).toContain("Morning brief");
    expect(text).not.toMatch(/ask/i);
  });

  it("holds the switches while a request is on its way", () => {
    const html = draw(memoryPane(ready([])), routinesPane(ready([base]), {}, { switching: "r1" }));
    expect(html).toMatch(/<button[^>]*role="switch"[^>]*disabled=""|<button[^>]*disabled=""[^>]*role="switch"/);
  });

  it("says why the last switch did not go, in the runtime's own words", () => {
    const html = draw(memoryPane(ready([])), routinesPane(ready([base]), {}, { error: "Not yet: Connected mode only reads for now." }));
    expect(html).toMatch(/role="alert"[^>]*data-testid="routines-error"|data-testid="routines-error"[^>]*role="alert"/);
    expect(words(between(html, "routines-error"))).toContain("Not yet: Connected mode only reads for now.");
  });

  it("is not tied to the one time zone: the next run is said in the routine's own", () => {
    const html = one({ timeZone: "UTC", next: Date.UTC(2026, 10, 22, 23, 0) / 1000 });
    expect(words(html)).toContain("Next: Today 23:00");
  });
});

describe("New routine opens a short form", () => {
  const open = (f: Partial<RoutineForm> = {}, ui: Partial<RoutinesUi> = {}) =>
    draw(memoryPane(ready([])), routinesPane(ready([]), {}, { form: form(f), ...ui }));

  it("is closed until the owner asks, and opens in the routines column", () => {
    expect(draw(memoryPane(ready([])), routinesPane(ready([])))).not.toContain('data-testid="routine-form"');
    const html = open();
    expect(between(html, "routines")).toContain('data-testid="routine-form"');
  });

  it("asks what it does, what kind of work, when and at what time, each field labelled", () => {
    const html = open();
    for (const label of ["What it does", "What kind of work", "When", "At what time"]) expect(html, label).toMatch(new RegExp(`<label[^>]*>${label}</label>|<legend[^>]*>${label}</legend>`));
    expect(html).toMatch(/<input[^>]*id="routine-name"[^>]*placeholder="For example: Tell me when a parcel is late"/);
    expect(html).toMatch(/<input[^>]*type="time"[^>]*id="routine-at"[^>]*value="08:00"|<input[^>]*id="routine-at"[^>]*type="time"[^>]*value="08:00"/);
  });

  it("offers the four kinds of work and nothing about payment, refunds or deletion", () => {
    const html = open();
    const kinds = between(html, "routine-kind", "routine-when");
    expect([...kinds.matchAll(/<option[^>]*value="(\w+)"/g)].map((m) => m[1])).toEqual(["brief", "draft", "reply", "send"]);
    expect(words(kinds)).toContain("Brief me");
    expect(words(kinds)).toContain("Reply to customers");
    expect(html).not.toMatch(/value="(pay|delete|refund)"/);
    expect(words(html)).not.toMatch(/refund|payment|\bpay\b|delete/i);
  });

  it("offers the five times of the canvas", () => {
    const whens = between(open(), "routine-when", "routine-at");
    expect([...whens.matchAll(/<option[^>]*value="(\w+)"/g)].map((m) => m[1])).toEqual(["daily", "weekly", "monthly", "window", "stock"]);
    expect(words(whens)).toContain("When stock drops under a number");
  });

  it("shows Asks first for a kind that replies or sends, and not for a brief or a draft", () => {
    for (const action of ["reply", "send"] as const) {
      const html = open({ action });
      expect(words(between(html, "routine-asks")), action).toContain("This one always asks you first.");
      expect(words(between(html, "routine-asks")), action).toContain("Asks first.");
    }
    for (const action of ["brief", "draft"] as const) expect(open({ action }), action).not.toContain('data-testid="routine-asks"');
  });

  it("asks for the days of the week, Monday first, with the chosen ones checked", () => {
    const html = open({ when: "weekly", weekdays: [1, 4] });
    const days = between(html, "routine-days");
    expect(count(days, 'type="checkbox"')).toBe(7);
    expect(count(days, 'checked=""')).toBe(2);
    expect(words(days)).toMatch(/Mon .*Tue .*Wed .*Thu .*Fri .*Sat .*Sun/);
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*value="1"[^>]*checked=""|<input[^>]*checked=""[^>]*value="1"/);
  });

  it("asks for a day of the month, 1 to 28 or the last day", () => {
    const day = between(open({ when: "monthly", day: "last" }), "routine-day", "routine-at");
    expect([...day.matchAll(/<option[^>]*value="(\w+)"/g)].map((m) => m[1])).toEqual([...Array.from({ length: 28 }, (_, i) => String(i + 1)), "last"]);
    expect(day).toMatch(/<option[^>]*value="last"[^>]*selected=""|<option[^>]*selected=""[^>]*value="last"/);
    expect(words(day)).toContain("The last day of the month");
  });

  it("asks for the two times of a window, and for a stock number from 1, and not for a time of day then", () => {
    const window = open({ when: "window", from: "21:00", to: "08:00" });
    expect(window).toMatch(/id="routine-from"[^>]*value="21:00"|value="21:00"[^>]*id="routine-from"/);
    expect(window).toMatch(/id="routine-to"[^>]*value="08:00"|value="08:00"[^>]*id="routine-to"/);
    expect(window).not.toContain('id="routine-at"');
    const stock = open({ when: "stock", threshold: "5" });
    expect(stock).toMatch(/<input[^>]*type="number"[^>]*min="1"|<input[^>]*min="1"[^>]*type="number"/);
    expect(stock).toMatch(/id="routine-threshold"[^>]*value="5"|value="5"[^>]*id="routine-threshold"/);
    expect(stock).not.toContain('id="routine-at"');
  });

  it("says what is wrong with the form, in words, when the owner tries to add it", () => {
    const html = open({ name: "" }, { problem: "invalid_name" });
    expect(html).toMatch(/role="alert"[^>]*data-testid="routine-problem"|data-testid="routine-problem"[^>]*role="alert"/);
    expect(words(between(html, "routine-problem"))).toContain("Say what it does in a short sentence.");
    expect(open()).not.toContain('data-testid="routine-problem"');
  });

  it("holds the Add button while a routine is being saved, and says why a routine was not added", () => {
    const saving = open({ name: "Remind me" }, { saving: true });
    expect(saving).toMatch(/<button[^>]*disabled=""[^>]*data-testid="routine-add"|<button[^>]*data-testid="routine-add"[^>]*disabled=""/);
    const refused = open({ name: "Remind me" }, { error: "Not yet: Connected mode only reads for now." });
    expect(words(between(refused, "routines-error"))).toContain("Not yet: Connected mode only reads for now.");
    expect(refused).toContain('data-testid="routine-form"');
  });

  it("has Add routine and Cancel, and Cancel closes it without adding", () => {
    const html = open();
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*data-testid="routine-add"[^>]*>Add routine<\/button>/);
    expect(html).toMatch(/<button[^>]*type="button"[^>]*data-testid="routine-cancel"[^>]*>Cancel<\/button>/);
  });
});

describe("Automations and Plugins, when the runtime has them", () => {
  it("offers neither when the runtime has neither", async () => {
    const html = await drawDemo();
    expect(html).not.toContain('data-testid="nav-automations"');
    expect(html).not.toContain('data-testid="nav-plugins"');
  });

  it("offers each as an entry, with how many jobs there are, under the routines", async () => {
    const rt = await demo();
    const html = draw(memoryPane(ready(await factsOf(rt))), routinesPane(ready(await routinesOf(rt))), { automations: { count: 3, open: noop }, plugins: { open: noop } });
    const text = words(html);
    expect(html).toContain('data-testid="nav-automations"');
    expect(html).toContain('data-testid="nav-plugins"');
    expect(text).toContain("Jobs the team runs on a schedule");
    expect(text).toContain("Skills and tools a team member can use");
    expect(text).toMatch(/All routines .*3/);
    expect(html.indexOf('data-testid="routines"')).toBeLessThan(html.indexOf('data-testid="nav-automations"'));
  });
});

/** Every element a page draws, with its own components expanded. The page's views use no hooks, so they can be called as plain
 *  functions, which lets a test read the handlers that a render to a string leaves out. */
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}

describe("the keys of the forms, for an input method that composes", () => {
  // Japanese, Korean and Chinese input methods use Enter to commit what is being composed and Escape to cancel it. Neither is for
  // the form: a half-written fact must not be saved, a half-written routine added, or a question closed by it.
  type Key = { key: string; isComposing?: boolean; keyCode?: number; preventDefault(): void };
  type Handler = (e: Key) => void;
  const key = (k: string, over: { isComposing?: boolean; keyCode?: number } = {}): Key => ({ key: k, preventDefault: vi.fn(), ...over });
  const handler = (html: ReactElement<Record<string, unknown>>) => html.props.onKeyDown as Handler;
  /** The one element with this test id (and, for a row, this fact), which must be there exactly once. */
  const byId = (view: ReactElement, id: string, fact?: string) => {
    const found = drawn(view).filter((e) => e.props["data-testid"] === id && (fact === undefined || e.props["data-fact"] === fact));
    expect(found, id).toHaveLength(1);
    return found[0];
  };

  async function view(memoryUi: Partial<MemoryUi>, routinesUi: Partial<RoutinesUi>) {
    const rt = await demo();
    const memoryDispatch = vi.fn();
    const routinesDispatch = vi.fn();
    const element = (
      <CustomizeView
        memory={memoryPane(ready(await factsOf(rt)), { dispatch: memoryDispatch }, memoryUi)}
        routines={routinesPane(ready(await routinesOf(rt)), { dispatch: routinesDispatch }, routinesUi)}
      />
    );
    return { element, memoryDispatch, routinesDispatch, first: (await factsOf(rt))[0] };
  }

  it("holds back an Enter that only commits a composition on the Remember box, the Correct editor and the New routine form", async () => {
    const { element, first } = await view({}, { form: form() });
    const withEditor = (await view({ ask: { kind: "correct", fact: first.id, draft: first.text } }, {})).element;
    const surfaces = [byId(element, "remember-form"), byId(withEditor, "fact", first.id), byId(element, "routine-form")];
    expect(surfaces.map((e) => e.type)).toEqual(["form", "form", "form"]);
    for (const surface of surfaces) {
      for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
        const e = key("Enter", composing);
        handler(surface)(e);
        expect(e.preventDefault, `${surface.props["data-testid"]} ${JSON.stringify(composing)}`).toHaveBeenCalledTimes(1);
      }
      const plain = key("Enter");
      handler(surface)(plain);
      expect(plain.preventDefault, `${surface.props["data-testid"]} plain`).not.toHaveBeenCalled();
    }
  });

  it("lets Escape close the Correct editor, and the Forget question, unless it only cancels a composition", async () => {
    const { first } = await view({}, {});
    for (const ask of [{ kind: "correct", fact: first.id, draft: first.text }, { kind: "forget", fact: first.id }] as const) {
      const { element, memoryDispatch } = await view({ ask }, {});
      const row = byId(element, "fact", first.id);
      handler(row)(key("Escape", { isComposing: true }));
      handler(row)(key("Escape", { keyCode: 229 }));
      expect(memoryDispatch, ask.kind).not.toHaveBeenCalled();
      handler(row)(key("Escape"));
      expect(memoryDispatch, ask.kind).toHaveBeenCalledTimes(1);
      expect(memoryDispatch, ask.kind).toHaveBeenCalledWith({ type: "cancel" });
    }
  });

  it("lets Escape close the New routine form unless it only cancels a composition", async () => {
    const { element, routinesDispatch } = await view({}, { form: form() });
    const f = byId(element, "routine-form");
    handler(f)(key("Escape", { isComposing: true }));
    expect(routinesDispatch).not.toHaveBeenCalled();
    handler(f)(key("Escape"));
    expect(routinesDispatch).toHaveBeenCalledTimes(1);
    expect(routinesDispatch).toHaveBeenCalledWith({ type: "close" });
  });
});

describe("every language", () => {
  it("draws the same page in Korean, Japanese and Chinese, with the facts and routines the runtime gave", async () => {
    const rt = await demo();
    const memory = memoryPane(ready(await factsOf(rt)));
    const routines = routinesPane(ready(await routinesOf(rt)));
    const english = draw(memory, routines);
    for (const l of LANGS) {
      setLang(l);
      const html = draw(memory, routines);
      expect(count(html, 'data-testid="fact"'), l).toBe(4);
      expect(count(html, 'data-testid="fact-waiting"'), l).toBe(1);
      expect(count(html, 'data-testid="routine"'), l).toBe(5);
      expect(words(html), l).toContain("Rush work costs 25% more");
      expect(words(html), l).toContain(t("memory.lead"));
      expect(words(html), l).toContain(t("routines.title"));
      expect(words(html), l).toContain(t("routines.hint"));
      if (l !== "en") expect(words(html), l).not.toContain("You can read, correct and remove all of it");
      // no key left showing: nothing in the page reads like an i18n key
      expect(words(html), l).not.toMatch(/\b(memory|routines|customize)\.[a-zA-Z.]+/);
    }
    expect(english).toContain('data-testid="page-customize"');
  });

  it("says its own words in every language, none empty", () => {
    for (const l of LANGS) {
      setLang(l);
      for (const k of [
        "memory.lead", "memory.known", "memory.from", "memory.waiting", "memory.waitingNote", "memory.correct", "memory.forget", "memory.itsTrue",
        "memory.remember", "memory.rememberLabel", "memory.notConfirmed", "memory.correctLabel", "memory.save", "memory.cancel", "memory.forgetAsk",
        "memory.forgetYes", "memory.keep", "memory.loading", "routines.title", "routines.new", "routines.hint", "routines.loading", "routines.empty",
        "routines.words", "routines.wordsNotYet", "routines.form.title", "routines.form.does", "routines.form.at", "routines.form.add", "routines.form.cancel",
      ] as const)
        expect(t(k).trim(), `${l} ${k}`).not.toBe("");
    }
  });
});

describe("the owner's journey, through the page's own steps on the demo runtime", () => {
  async function demoStore() {
    const store = createStore(new MockRuntime(new MockHost({ now: () => BOOT })), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    store.actions.firstRunEnd();
    return store.actions;
  }

  it("forgets a fact: the question comes first, and once they say yes no word of it is drawn anywhere", async () => {
    const actions = await demoStore();
    let facts = (await actions.memoryList()).facts;
    const target = facts.find((f) => f.text.startsWith("Brand identity")) as MemoryFact;
    let ui = memoryReduce(MEMORY_START, { type: "forget", fact: target.id });
    const asked = draw(memoryPane(ready(facts), {}, ui), routinesPane(ready([])));
    expect(words(asked)).toContain("Forget this?");
    expect(words(asked)).toContain("Brand identity is the most asked for project");
    ui = memoryReduce(ui, { type: "begin" });
    const approval = await actions.memoryRemoval(OWN_SHOP, target.id, target.text);
    await actions.memoryRemovalDecision(OWN_SHOP, approval, true);
    const step = await memoryDo(memoryCallsFor(actions, OWN_SHOP), facts, { what: "forget", fact: target.id, approval: approval.id });
    facts = step.facts;
    ui = memoryReduce(ui, step.action);
    expect(ui).toEqual(MEMORY_START);
    const after = draw(memoryPane(ready(facts), {}, ui), routinesPane(ready([])));
    expect(after).not.toContain(target.text);
    expect(after).not.toContain('data-testid="forget-question"');
    expect(JSON.stringify(await actions.memoryList())).not.toContain("Brand identity is the most asked for project");
  });

  it("corrects a fact: the editor comes first, and the fact then says it was corrected", async () => {
    const actions = await demoStore();
    let facts = (await actions.memoryList()).facts;
    const first = facts[0];
    let ui = memoryReduce(MEMORY_START, { type: "correct", fact: first.id, text: first.text });
    ui = memoryReduce(ui, { type: "draft", text: "Rush work costs 25% more ฿900" });
    expect(draw(memoryPane(ready(facts), {}, ui), routinesPane(ready([])))).toMatch(/value="Rush work costs 25% more ฿900"/);
    ui = memoryReduce(ui, { type: "begin" });
    const step = await memoryDo(memoryCallsFor(actions, OWN_SHOP), facts, { what: "correct", fact: first.id, text: "Rush work costs 25% more ฿900" });
    facts = step.facts;
    ui = memoryReduce(ui, step.action);
    const known = words(between(draw(memoryPane(ready(facts), {}, ui), routinesPane(ready([]))), "memory-known", "memory-waiting"));
    expect(known).toContain("Rush work costs 25% more ฿900 Corrected by you");
    expect(known).not.toContain("over ฿800");
  });

  it("confirms what a customer said with It's true, and remembers something new, and both join what the team knows", async () => {
    const actions = await demoStore();
    let facts = (await actions.memoryList()).facts;
    const waiting = facts.find((f) => f.status === "waiting") as MemoryFact;
    facts = (await memoryDo(memoryCallsFor(actions, OWN_SHOP), facts, { what: "confirm", fact: waiting.id })).facts;
    facts = (await memoryDo(memoryCallsFor(actions, OWN_SHOP), facts, { what: "remember", text: "We ship on weekdays" })).facts;
    const html = draw(memoryPane(ready(facts)), routinesPane(ready([])));
    const known = words(between(html, "memory-known", "remember-form"));
    expect(known).toContain("Closed on Mondays");
    expect(known).toContain("We ship on weekdays You told Manut");
    expect(html).not.toContain('data-testid="memory-waiting"');
  });

  it("says why a fact was not remembered, and keeps what was typed", async () => {
    const actions = await demoStore();
    const facts = (await actions.memoryList()).facts;
    let ui = memoryReduce(MEMORY_START, { type: "add", text: "brand identity is the most asked for project" });
    ui = memoryReduce(ui, { type: "begin" });
    const step = await memoryDo(memoryCallsFor(actions, OWN_SHOP), facts, { what: "remember", text: ui.add });
    ui = memoryReduce(ui, step.action);
    const html = draw(memoryPane(ready(step.facts), {}, ui), routinesPane(ready([])));
    expect(words(between(html, "memory-error"))).toContain("Your team already knows this.");
    expect(html).toMatch(/value="brand identity is the most asked for project"/);
    expect(count(html, 'data-testid="fact"')).toBe(4);
  });

  it("adds a routine that replies: the form shows Asks first as the kind is chosen, and the new routine shows it too", async () => {
    const actions = await demoStore();
    let rows = (await actions.routineList()).routines;
    let ui = routinesReduce(ROUTINES_START, { type: "open" });
    ui = routinesReduce(ui, { type: "set", patch: { name: "Answer parcel questions", action: "reply", when: "weekly", at: "09:30" } });
    ui = routinesReduce(ui, { type: "weekday", day: 4 });
    expect(words(between(draw(memoryPane(ready([])), routinesPane(ready(rows), {}, ui)), "routine-asks"))).toContain("This one always asks you first.");
    const form = ui.form as RoutineForm;
    expect(formProblem(form)).toBeNull();
    ui = routinesReduce(ui, { type: "begin", what: "save" });
    const step = await routineDo(routineCallsFor(actions, OWN_SHOP), rows, { what: "save", form });
    rows = step.rows;
    ui = routinesReduce(ui, step.action);
    expect(ui).toEqual(ROUTINES_START);
    const html = draw(memoryPane(ready([])), routinesPane(ready(rows), {}, ui));
    expect(html).not.toContain('data-testid="routine-form"');
    expect(words(between(html, "routines"))).toContain("Every Monday and Thursday at 09:30 Answer parcel questions. Asks first.");
    expect(count(html, 'data-testid="routine"')).toBe(6);
  });

  it("will not add a routine with nothing said, and shows why, before anything is sent", async () => {
    let ui = routinesReduce(ROUTINES_START, { type: "open" });
    const problem = formProblem(ui.form as RoutineForm);
    expect(problem).toBe("invalid_name");
    ui = routinesReduce(ui, { type: "problem", reason: problem as NonNullable<typeof problem> });
    const html = draw(memoryPane(ready([])), routinesPane(ready([]), {}, ui));
    expect(words(between(html, "routine-problem"))).toContain("Say what it does in a short sentence.");
  });

  it("pauses a routine, which then says Paused with no next run, and resumes it", async () => {
    const actions = await demoStore();
    let rows = (await actions.routineList()).routines;
    let ui = routinesReduce(ROUTINES_START, { type: "begin", what: "switch", routine: rows[0].id });
    const paused = await routineDo(routineCallsFor(actions, OWN_SHOP), rows, { what: "switch", row: rows[0] });
    rows = paused.rows;
    ui = routinesReduce(ui, paused.action);
    const first = words(between(draw(memoryPane(ready([])), routinesPane(ready(rows), {}, ui)), "routine", "routine-switch"));
    expect(first).toContain("Every day at 08:00 Morning brief Paused");
    expect(first).not.toContain("Next:");
    const resumed = await routineDo(routineCallsFor(actions, OWN_SHOP), rows, { what: "switch", row: rows[0] });
    expect(words(between(draw(memoryPane(ready([])), routinesPane(ready(resumed.rows))), "routine", "routine-switch"))).toContain("Morning brief Next: Monday 08:00");
  });
});

describe("the connected runtime's page", () => {
  it("shows memory as not yet and the shop's schedules as routines, and a switch says not yet in the runtime's words", async () => {
    const memoryNotYet = { kind: "unavailable", code: "not_yet", message: t("rt.notYetShow") } as const;
    const rows: RoutineRow[] = [{ id: "sched-1", name: "Morning brief", when: "Every Monday at 08:30", action: null, asksFirst: null, enabled: true, next: BOOT + 3600, timeZone: "Asia/Bangkok", removable: false, nightReplies: null, nightRepliesAllowable: false, nightWindow: null, allowanceOffer: false }];
    const calls = {
      routineCreate: async (): Promise<never> => {
        throw { code: "not_yet", message: t("rt.notYet") };
      },
      routinePause: async (): Promise<never> => {
        throw { code: "not_yet", message: t("rt.notYet") };
      },
      routineResume: async (): Promise<never> => {
        throw { code: "not_yet", message: t("rt.notYet") };
      },
      routineAllowNightReplies: async (): Promise<never> => {
        throw { code: "not_yet", message: t("rt.notYet") };
      },
      routineStopNightReplies: async (): Promise<never> => {
        throw { code: "not_yet", message: t("rt.notYet") };
      },
      routineRemove: async (): Promise<never> => {
        throw { code: "not_yet", message: t("rt.notYet") };
      },
    };
    let ui = routinesReduce(ROUTINES_START, { type: "begin", what: "switch", routine: "sched-1" });
    const step = await routineDo(calls, rows, { what: "switch", row: rows[0] });
    ui = routinesReduce(ui, step.action);
    const html = draw(memoryPane(memoryNotYet), routinesPane(ready(step.rows), {}, ui));
    expect(words(between(html, "memory-unavailable"))).toContain(t("rt.notYetShow"));
    expect(words(between(html, "routines-error"))).toContain(t("rt.notYet"));
    expect(words(between(html, "routines"))).toContain("Every Monday at 08:30 Morning brief");
    // the schedule is still on: nothing was changed, and nothing is said about whether it asks first
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/);
    expect(words(between(html, "routine", "routine-switch"))).not.toMatch(/ask/i);
  });
});

describe("removing a routine, as the page draws it", () => {
  const byTestId = (view: ReactElement, id: string, routine?: string) =>
    drawn(view).filter((e) => e.props["data-testid"] === id && (routine === undefined || e.props["data-routine"] === routine));

  async function view(routinesUi: Partial<RoutinesUi>, over: Partial<RoutinesPaneProps> = {}, rows?: RoutineRow[]) {
    const rt = await demo();
    return <CustomizeView memory={memoryPane(ready([]))} routines={routinesPane(ready(rows ?? (await routinesOf(rt))), over, routinesUi)} />;
  }

  it("offers Remove on each of the team's routines, named for the routine, and on nothing the runtime cannot remove", async () => {
    const rt = await demo();
    const team = await routinesOf(rt);
    const schedule: RoutineRow = { id: "sched-1", name: "Stock check", when: "Every day at 18:00", action: null, asksFirst: null, enabled: true, next: BOOT + 3600, timeZone: "Asia/Bangkok", removable: false, nightReplies: null, nightRepliesAllowable: false, nightWindow: null, allowanceOffer: false };
    const html = draw(memoryPane(ready([])), routinesPane(ready([...team, schedule])));
    expect(count(html, 'data-testid="routine-remove"')).toBe(5);
    expect(count(html, 'data-testid="routine"')).toBe(6);
    expect(html).toContain('aria-label="Remove: Morning brief"');
    // the schedule's own row has its switch and no Remove: no session may change it
    const row = between(html.slice(html.indexOf('data-routine="sched-1"')), "routine");
    expect(row).not.toContain('data-testid="routine-remove"');
  });

  it("says Remove in each language, and nothing in the row is an untranslated key", async () => {
    const rt = await demo();
    const rows = await routinesOf(rt);
    for (const l of LANGS) {
      setLang(l);
      const html = draw(memoryPane(ready([])), routinesPane(ready(rows)));
      expect(words(between(html, "routine-remove")), l).toContain(t("routines.remove"));
      expect(html, l).toContain(`aria-label="${t("routines.remove")}: Morning brief"`);
    }
  });

  it("asks in the routine's row, with the routine still shown, what goes and that it cannot be undone, and the safe answer first", async () => {
    const rt = await demo();
    const rows = await routinesOf(rt);
    const html = draw(memoryPane(ready([])), routinesPane(ready(rows), {}, { ask: rows[1].id }));
    const q = words(between(html, "routine-remove-question"));
    expect(q).toContain("Remove this routine?");
    expect(q).toContain("It stops running and its past runs are deleted.");
    expect(q).toContain("This cannot be undone.");
    expect(html).toMatch(/<button[^>]*data-testid="routine-remove-yes"[^>]*>Remove it<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="routine-remove-keep"[^>]*>Keep it<\/button>/);
    // the routine is still there, with its words, until the owner answers; the question is in its row alone
    expect(words(html)).toContain("Weekly growth brief");
    expect(count(html, 'data-testid="routine-remove-question"')).toBe(1);
    expect(count(html, 'data-testid="routine-remove"')).toBe(4);
    expect(count(html, 'data-testid="routine-switch"')).toBe(4);
  });

  it("holds both answers, the other Remove links and every switch while a request is on its way", async () => {
    const rt = await demo();
    const rows = await routinesOf(rt);
    const html = draw(memoryPane(ready([])), routinesPane(ready(rows), {}, { ask: rows[1].id, removing: rows[1].id }));
    const disabled = (id: string) => new RegExp(`<button[^>]*disabled=""[^>]*data-testid="${id}"|<button[^>]*data-testid="${id}"[^>]*disabled=""`);
    expect(html).toMatch(disabled("routine-remove-yes"));
    expect(html).toMatch(disabled("routine-remove-keep"));
    expect(html).toMatch(disabled("routine-remove"));
    expect(html).toMatch(disabled("routine-switch"));
    expect(words(html)).not.toContain("Add routine");
  });

  it("says why the last request did not go, and keeps the question open to try again", async () => {
    const rt = await demo();
    const rows = await routinesOf(rt);
    const html = draw(memoryPane(ready([])), routinesPane(ready(rows), {}, { ask: rows[1].id, error: t("rt.change.noReply") }));
    expect(words(between(html, "routines-error"))).toContain(t("rt.change.noReply"));
    expect(html).toContain('data-testid="routine-remove-question"');
  });

  it("opens the question from Remove, answers it from Remove it, and closes it from Keep it or Escape", async () => {
    const rt = await demo();
    const rows = await routinesOf(rt);
    const dispatch = vi.fn();
    const onRemove = vi.fn();
    const closed = await view({}, { dispatch, onRemove });
    // the first row's Remove, named for its routine
    const [link] = byTestId(closed, "routine-remove");
    expect(link.props["aria-label"]).toBe(`Remove: ${rows[0].name}`);
    (link.props.onClick as () => void)();
    expect(dispatch).toHaveBeenCalledWith({ type: "remove", routine: rows[0].id });

    const asked = await view({ ask: rows[0].id }, { dispatch, onRemove });
    const [yes] = byTestId(asked, "routine-remove-yes");
    (yes.props.onClick as () => void)();
    expect(onRemove).toHaveBeenCalledWith(rows[0]);
    const [keep] = byTestId(asked, "routine-remove-keep");
    expect(keep.props.autoFocus).toBe(true);
    dispatch.mockClear();
    (keep.props.onClick as () => void)();
    expect(dispatch).toHaveBeenCalledWith({ type: "keep" });

    // Escape closes it, unless the key only cancels a composition
    const [row] = byTestId(asked, "routine", rows[0].id);
    const press = (k: string, over: { isComposing?: boolean; keyCode?: number } = {}) => (row.props.onKeyDown as (e: unknown) => void)({ key: k, preventDefault: vi.fn(), ...over });
    dispatch.mockClear();
    press("Escape", { isComposing: true });
    press("Escape", { keyCode: 229 });
    expect(dispatch).not.toHaveBeenCalled();
    press("Escape");
    expect(dispatch).toHaveBeenCalledWith({ type: "keep" });
  });

  it("says in the New routine form, under the stock number, that no stock levels are connected so the routine waits and does not run", async () => {
    const ui = routinesReduce(routinesReduce(ROUTINES_START, { type: "open" }), { type: "set", patch: { when: "stock" } });
    const html = draw(memoryPane(ready([])), routinesPane(ready([]), {}, ui));
    expect(words(between(html, "routine-stock-note"))).toContain("Stock levels are not connected yet, so this routine waits and does not run.");
    // the other times of day say nothing of it
    for (const when of ["daily", "weekly", "monthly", "window"] as const) {
      const other = routinesReduce(routinesReduce(ROUTINES_START, { type: "open" }), { type: "set", patch: { when } });
      expect(draw(memoryPane(ready([])), routinesPane(ready([]), {}, other)), when).not.toContain("routine-stock-note");
    }
  });

  it("says the stock note in every language", async () => {
    const ui = routinesReduce(routinesReduce(ROUTINES_START, { type: "open" }), { type: "set", patch: { when: "stock" } });
    for (const l of LANGS) {
      setLang(l);
      const html = draw(memoryPane(ready([])), routinesPane(ready([]), {}, ui));
      expect(words(between(html, "routine-stock-note")), l).toContain(t("routines.form.stockNote"));
    }
  });
});

describe("the page names the shop its lists were read for", () => {
  it("changes the shop it is told of, and refuses a helped shop in place of a list, through the page's own steps", async () => {
    const store = createStore(new MockRuntime(new MockHost({ now: () => BOOT })), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    store.actions.firstRunEnd();
    const { actions } = store;
    const listed = await actions.routineList();
    const calls = routineCallsFor(actions, listed.shop);
    const first = listed.routines[0];
    const ask = await actions.routineRemoval(listed.shop, first.id, first.name);
    await actions.routineRemovalDecision(listed.shop, ask, true);
    const step = await routineDo(calls, listed.routines, { what: "remove", row: first, approval: ask.id });
    expect(step.rows.map((r) => r.id)).toEqual(listed.routines.slice(1).map((r) => r.id));
    // the same calls for a shop that is not the person's change nothing there, and the page says it in the runtime's words
    const elsewhere = await routineDo(routineCallsFor(actions, "practice:someone-elses"), step.rows, { what: "remove", row: step.rows[0], approval: ask.id });
    expect(elsewhere.action).toEqual({ type: "failed", message: t("rt.notFound") });
    // a shop the person only helps at is its owner's: the page shows the runtime's words in place of the list
    await actions.switchShop(HELPED_SHOP);
    const refused = await routineDo(routineCallsFor(actions, HELPED_SHOP), step.rows, { what: "save", form: { ...FORM_START, name: "Remind me" } });
    expect(refused.action).toMatchObject({ type: "failed" });
    expect(refused.rows).toEqual(step.rows);
  });
});

describe("night replies on a routine's card", () => {
  const byTestId = (view: ReactElement, id: string, routine?: string) =>
    drawn(view).filter((e) => e.props["data-testid"] === id && (routine === undefined || e.props["data-routine"] === routine));
  const press = (el: ReactElement<Record<string, unknown>>) => (el.props.onClick as () => void)();

  async function view(routinesUi: Partial<RoutinesUi>, over: Partial<RoutinesPaneProps> = {}, edit: (rows: RoutineRow[]) => RoutineRow[] = (r) => r) {
    const rt = await demo();
    const rows = edit(await routinesOf(rt));
    return { rows, view: <CustomizeView memory={memoryPane(ready([]))} routines={routinesPane(ready(rows), over, routinesUi)} /> };
  }
  const night = (rows: RoutineRow[]) => rows.find((r) => r.nightRepliesAllowable) as RoutineRow;
  const SAYS = "From 21:00 to 08:00, replies that only say where a customer's project stands go out without asking you. Anything about money, refunds, or a project that cannot be found still asks first.";

  it("offers the switch on the one routine that may have it, never on a brief, a send or a schedule, and still says it asks first", async () => {
    const { rows, view: v } = await view({});
    const [one, ...more] = byTestId(v, "routine-night");
    expect(more).toEqual([]);
    expect(one.props.role).toBe("switch");
    expect(one.props["aria-checked"]).toBe(false);
    const html = draw(memoryPane(ready([])), routinesPane(ready(rows)));
    expect(words(between(html, "routine-night"))).toContain("Night replies without asking");
    expect(words(html)).toContain("Answer order-status questions. Asks first.");
    expect(html).not.toContain('data-testid="routine-night-confirm"');
  });

  it("does not turn it on by one press: the press opens its own confirm, and nothing is sent", async () => {
    const dispatch = vi.fn();
    const onNight = vi.fn();
    const { rows, view: closed } = await view({}, { dispatch, onNight });
    press(byTestId(closed, "routine-night")[0]);
    expect(dispatch).toHaveBeenCalledWith({ type: "nightAsk", routine: night(rows).id });
    expect(onNight).not.toHaveBeenCalled();
  });

  it("says in the confirm exactly what goes without asking and when, with Cancel holding the focus, and turns on only from Turn on", async () => {
    const dispatch = vi.fn();
    const onNight = vi.fn();
    const { rows, view: asked } = await view({ night: "night-replies" }, { dispatch, onNight });
    const html = draw(memoryPane(ready([])), routinesPane(ready(rows), {}, { night: "night-replies" }));
    expect(words(between(html, "routine-night-says"))).toContain(SAYS);
    expect(html).toMatch(/<button[^>]*data-testid="routine-night-yes"[^>]*>Turn on<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="routine-night-cancel"[^>]*>Cancel<\/button>/);
    // the confirm replaces the switch, in this card alone
    expect(html).not.toContain('data-testid="routine-night"');
    expect(byTestId(asked, "routine-night-says")).toHaveLength(1);
    const [cancel] = byTestId(asked, "routine-night-cancel");
    expect(cancel.props.autoFocus).toBe(true);
    press(cancel);
    expect(dispatch).toHaveBeenCalledWith({ type: "nightKeep" });
    expect(onNight).not.toHaveBeenCalled();
    press(byTestId(asked, "routine-night-yes")[0]);
    expect(onNight).toHaveBeenCalledWith(night(rows), true);
    // Escape cancels it, unless the key only cancels a composition
    const [box] = byTestId(asked, "routine-night-confirm");
    const key = (k: string, over: { isComposing?: boolean; keyCode?: number } = {}) => (box.props.onKeyDown as (e: unknown) => void)({ key: k, preventDefault: vi.fn(), ...over });
    dispatch.mockClear();
    key("Escape", { isComposing: true });
    expect(dispatch).not.toHaveBeenCalled();
    key("Escape");
    expect(dispatch).toHaveBeenCalledWith({ type: "nightKeep" });
  });

  it("says once it is on that project-status replies go out on their own in that window, and Turn off acts at once with no confirm", async () => {
    const onNight = vi.fn();
    const dispatch = vi.fn();
    const on = (rows: RoutineRow[]) => rows.map((r) => (r.nightRepliesAllowable ? { ...r, nightReplies: { from: "21:00", to: "08:00", timeZone: "Asia/Bangkok", since: BOOT } } : r));
    const { rows, view: v } = await view({}, { onNight, dispatch }, on);
    const html = draw(memoryPane(ready([])), routinesPane(ready(rows)));
    expect(words(between(html, "routine-night-on"))).toContain("Project-status replies go out on their own from 21:00 to 08:00. Anything else still asks first.");
    expect(html).not.toContain('data-testid="routine-night"');
    expect(html).not.toContain('data-testid="routine-night-confirm"');
    press(byTestId(v, "routine-night-off")[0]);
    expect(onNight).toHaveBeenCalledWith(night(rows), false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("holds the switch and its answers while a request is on its way", async () => {
    const { rows } = await view({});
    const disabled = (id: string) => new RegExp(`<button[^>]*disabled=""[^>]*data-testid="${id}"|<button[^>]*data-testid="${id}"[^>]*disabled=""`);
    expect(draw(memoryPane(ready([])), routinesPane(ready(rows), {}, { switching: "night-replies" }))).toMatch(disabled("routine-night"));
    const html = draw(memoryPane(ready([])), routinesPane(ready(rows), {}, { night: "night-replies", switching: "night-replies" }));
    expect(html).toMatch(disabled("routine-night-yes"));
    expect(html).toMatch(disabled("routine-night-cancel"));
  });

  it("says it in each language, and none of it is an untranslated key", async () => {
    const { rows } = await view({});
    for (const l of LANGS) {
      setLang(l);
      for (const ui of [{}, { night: "night-replies" }] as const) {
        const html = draw(memoryPane(ready([])), routinesPane(ready(rows), {}, ui));
        expect(html, l).not.toMatch(/routines\.night\./);
      }
      expect(words(between(draw(memoryPane(ready([])), routinesPane(ready(rows), {}, { night: "night-replies" })), "routine-night-says")), l).toContain(t("routines.night.says", { from: "21:00", to: "08:00" }));
    }
    setLang("en");
  });
});

describe("Memory's doubts (item 237w), as the StatesSafety board draws them", () => {
  it("shows two facts that disagree together under Which is right?, each with Keep this one, and neither with the team's facts", async () => {
    const html = await drawDemo();
    const known = words(between(html, "memory-known", "memory-doubts"));
    expect(known).not.toContain("Open until");
    const doubts = between(html, "memory-doubts", "memory-check");
    expect(words(doubts)).toContain("Which is right?");
    expect(words(doubts)).toContain("Neither is used until you pick");
    expect(count(doubts, 'data-testid="memory-pair"')).toBe(1);
    expect(doubts).toMatch(/<div[^>]*role="group"[^>]*aria-label="Which is right\?"/);
    expect(count(doubts, 'data-testid="fact-disputed"')).toBe(2);
    expect(count(doubts, 'data-testid="fact-pick"')).toBe(2);
    // Each side is named in its button, and offers nothing that would settle it another way.
    expect(doubts).toContain('aria-label="Keep this one: Open until 6 pm on weekdays"');
    expect(doubts).toContain('aria-label="Keep this one: Open until 8 pm on weekdays"');
    for (const other of ["fact-confirm", "fact-correct", "fact-forget", "fact-still-true"]) expect(doubts).not.toContain(`data-testid="${other}"`);
  });

  it("shows a fact whose source changed to be checked, with Still true and Correct, and never with the team's facts", async () => {
    const html = await drawDemo();
    expect(words(between(html, "memory-known", "memory-doubts"))).not.toContain("A website takes about 3 weeks");
    const check = between(html, "memory-check", "memory-waiting");
    expect(words(check)).toContain("To check");
    expect(words(check)).toContain("Where it came from changed. Not used until you check");
    expect(words(check)).toContain("A website takes about 3 weeks");
    expect(check).toMatch(/<button[^>]*aria-label="Still true: A website takes about 3 weeks"[^>]*data-testid="fact-still-true"[^>]*>Still true<\/button>/);
    expect(count(check, 'data-testid="fact-correct"')).toBe(1);
  });

  it("offers Forget in place of Keep this one on a side kept before memory refused private words, which is never picked, and on no other", () => {
    const f = (id: string, text: string, disputes: string): MemoryFact => ({ id, text, status: "disputed", disputes, source: { kind: "owner" }, at: 1, correctedAt: null, notUsed: null });
    const html = draw(memoryPane(ready([f("f1", "Ships in 2 days", "f2"), f("f2", "Ships in 2 days, PIN 4821", "f1")])), routinesPane(ready([])));
    const doubts = between(html, "memory-doubts", "remember-form");
    expect(count(doubts, 'data-testid="memory-pair"')).toBe(1);
    // The package refuses a pick of the private side (item 364), so only the other side has the button (item 378).
    expect(count(doubts, 'data-testid="fact-pick"')).toBe(1);
    expect(doubts).toContain('aria-label="Keep this one: Ships in 2 days"');
    expect(doubts).not.toContain('aria-label="Keep this one: Ships in 2 days, PIN 4821"');
    expect(count(doubts, 'data-testid="fact-forget"')).toBe(1);
    // The API (from before item 378) says nothing of the side, and the side is drawn as one it names: the reason under its words,
    // Forget naming the reason, and Forget's question for a fact the team does not use.
    expect(count(doubts, 'data-testid="fact-not-used-why"')).toBe(1);
    expect(doubts).toMatch(/<p[^>]*id="not-used-f2"[^>]*data-testid="fact-not-used-why"/);
    expect(words(between(doubts, "fact-not-used-why"))).toContain(t("memory.refuse.kept_looks_like_password"));
    expect(doubts).toMatch(/<button[^>]*aria-label="Forget: Ships in 2 days, PIN 4821"[^>]*aria-describedby="not-used-f2"[^>]*data-testid="fact-forget"/);
    const asked = draw(memoryPane(ready([f("f1", "Ships in 2 days", "f2"), f("f2", "Ships in 2 days, PIN 4821", "f1")]), {}, { ask: { kind: "forget", fact: "f2" } }), routinesPane(ready([])));
    expect(words(between(asked, "forget-question"))).toContain(t("memory.notUsed.forgetAsk"));
    expect(words(between(asked, "forget-question"))).not.toContain(t("memory.forgetAsk"));
  });

  it("shows the side the owner did not pick apart, with only Forget", () => {
    const f = (id: string, text: string, status: MemoryFact["status"]): MemoryFact => ({ id, text, status, disputes: null, source: { kind: "owner" }, at: 1, correctedAt: null, notUsed: null });
    const html = draw(memoryPane(ready([f("f1", "Open until 8", "confirmed"), f("f2", "Open until 6", "overruled")])), routinesPane(ready([])));
    expect(words(between(html, "memory-known", "memory-overruled"))).not.toContain("Open until 6");
    const overruled = between(html, "memory-overruled", "remember-form");
    expect(words(overruled)).toContain("Not used You picked the other one");
    expect(count(overruled, 'data-testid="fact-forget"')).toBe(1);
    expect(count(overruled, "<button")).toBe(1);
  });
});

describe("a fact the team keeps but does not use for its words (item 378), as the page draws it", () => {
  const f = (id: string, text: string, status: MemoryFact["status"], notUsed: MemoryFact["notUsed"] = null, disputes: string | null = null): MemoryFact =>
    ({ id, text, status, disputes, notUsed, source: { kind: "owner" }, at: 1, correctedAt: null });
  // Facts kept before item 364 whose words look private (made-up numbers), and one the team uses.
  const facts = [
    f("f1", "Closed on Mondays", "confirmed"),
    f("f2", "Ships in 2 days, door PIN 4821", "confirmed", "looks_like_password"),
    f("f3", "Pay to card 4111 1111 1111 1111", "waiting", "looks_like_card_number"),
    f("f4", "Owner's ID 1-2345-67890-12-1", "stale", "looks_like_id_number"),
    f("f5", "Words a newer reading holds back", "confirmed", "other"),
  ];

  it("draws each apart from what the team uses, with its words, Not used, the reason and only Forget", () => {
    const html = draw(memoryPane(ready(facts)), routinesPane(ready([])));
    const known = between(html, "memory-known", "memory-not-used");
    expect(count(known, 'data-testid="fact"')).toBe(1);
    expect(words(known)).toContain("Closed on Mondays");
    for (const part of ["memory-waiting", "memory-check", "memory-doubts", "memory-overruled"]) expect(html, part).not.toContain(`data-testid="${part}"`);
    const kept = between(html, "memory-not-used", "remember-form");
    expect(words(kept)).toContain("Kept, not used Each one says why");
    expect(count(kept, 'data-testid="fact-not-used"')).toBe(4);
    expect(count(kept, ">Not used</span>")).toBe(4);
    expect(count(kept, 'data-testid="fact-not-used-why"')).toBe(4);
    // Forget is the one thing it offers: no Correct, no It's true, no Still true, no pick.
    expect(count(kept, "<button")).toBe(4);
    expect(count(kept, 'data-testid="fact-forget"')).toBe(4);
    for (const id of ["fact-correct", "fact-confirm", "fact-still-true", "fact-pick"]) expect(kept, id).not.toContain(`data-testid="${id}"`);
    for (const key of ["memory.refuse.kept_looks_like_password", "memory.refuse.kept_looks_like_card_number", "memory.refuse.kept_looks_like_id_number", "memory.notUsed.other"] as const)
      expect(words(kept), key).toContain(t(key));
    expect(kept).toMatch(/<button[^>]*aria-label="Forget: Ships in 2 days, door PIN 4821"[^>]*aria-describedby="not-used-f2"[^>]*data-testid="fact-forget"/);
    expect(kept).toMatch(/<p[^>]*id="not-used-f2"[^>]*data-testid="fact-not-used-why"/);
  });

  it("says the reason beside one side of a disagreement, in its pair, with Forget in place of Keep this one and the other side to pick", () => {
    const pair = [f("f6", "Open until 6", "disputed", null, "f7"), f("f7", "Open until 8, gate code 2468", "disputed", "other", "f6")];
    const html = draw(memoryPane(ready(pair)), routinesPane(ready([])));
    expect(html).not.toContain('data-testid="memory-not-used"');
    const doubts = between(html, "memory-doubts", "remember-form");
    // A pick of the side the team does not use would be refused, so only the other side has Keep this one.
    expect(count(doubts, 'data-testid="fact-pick"')).toBe(1);
    expect(doubts).toContain('aria-label="Keep this one: Open until 6"');
    expect(doubts).not.toContain('aria-label="Keep this one: Open until 8, gate code 2468"');
    // The API's word is enough for Forget, although this build reads nothing private in the words.
    expect(count(doubts, 'data-testid="fact-forget"')).toBe(1);
    expect(doubts).toMatch(/aria-label="Forget: Open until 8, gate code 2468"[^>]*aria-describedby="not-used-f7"/);
    expect(words(doubts)).toContain(t("memory.notUsed.other"));
  });

  it("offers neither side of a disagreement to pick when the team uses neither, and keeps the other side apart once one is forgotten", async () => {
    const pair = [f("f8", "Gate code 1357", "disputed", "looks_like_password", "f9"), f("f9", "Gate code 2468", "disputed", "looks_like_password", "f8")];
    const doubts = between(draw(memoryPane(ready(pair)), routinesPane(ready([]))), "memory-doubts", "remember-form");
    expect(count(doubts, 'data-testid="memory-pair"')).toBe(1);
    expect(doubts).not.toContain('data-testid="fact-pick"');
    expect(count(doubts, 'data-testid="fact-forget"')).toBe(2);
    expect(count(doubts, 'data-testid="fact-not-used-why"')).toBe(2);
    // Forgetting one side leaves the other naming a fact that is gone: it is kept, not used, never a fact to check.
    const forgets = { memoryForget: async (_shop: string | null, fact: string) => ({ fact }) };
    const forgot = await memoryDo(memoryCallsFor(forgets as never, null), pair, { what: "forget", fact: "f8", approval: "a1" });
    const after = draw(memoryPane(ready(forgot.facts)), routinesPane(ready([])));
    expect(after).not.toContain('data-testid="memory-check"');
    expect(after).not.toContain('data-testid="memory-doubts"');
    const kept = between(after, "memory-not-used", "remember-form");
    expect(count(kept, 'data-testid="fact-not-used"')).toBe(1);
    expect(words(kept)).toContain("Gate code 2468");
    expect(kept).not.toContain('data-testid="fact-pick"');
    expect(kept).not.toContain('data-testid="fact-still-true"');
  });

  it("asks Forget in its row in words that say it is not used now, and draws every other question as before", () => {
    const html = draw(memoryPane(ready(facts), {}, { ask: { kind: "forget", fact: "f2" } }), routinesPane(ready([])));
    const kept = between(html, "memory-not-used", "remember-form");
    expect(words(between(kept, "forget-question"))).toContain(t("memory.notUsed.forgetAsk"));
    expect(count(html, 'data-testid="forget-question"')).toBe(1);
    expect(words(kept)).toContain("Ships in 2 days, door PIN 4821");
    // A reason this build cannot show names no password or number (say only what is known).
    const odd = draw(memoryPane(ready(facts), {}, { ask: { kind: "forget", fact: "f5" } }), routinesPane(ready([])));
    expect(words(between(odd, "forget-question"))).toContain(t("memory.notUsed.forgetAskOther"));
    expect(words(between(odd, "forget-question"))).not.toContain("password or number");
    expect(t("memory.notUsed.forgetAskOther")).not.toBe(t("memory.notUsed.forgetAsk"));
    const plain = draw(memoryPane(ready(facts), {}, { ask: { kind: "forget", fact: "f1" } }), routinesPane(ready([])));
    expect(words(between(plain, "forget-question"))).toContain(t("memory.forgetAsk"));
    expect(t("memory.notUsed.forgetAsk")).not.toBe(t("memory.forgetAsk"));
  });

  it("holds Forget while a request is on its way", () => {
    const html = draw(memoryPane(ready(facts), {}, { busy: true }), routinesPane(ready([])));
    const kept = between(html, "memory-not-used", "remember-form");
    expect(count(kept, 'disabled=""')).toBe(4);
  });

  it("draws the part and its words in every language", () => {
    for (const l of LANGS) {
      setLang(l);
      const kept = between(draw(memoryPane(ready(facts)), routinesPane(ready([]))), "memory-not-used", "remember-form");
      for (const key of ["memory.notUsed.title", "memory.notUsed.note", "memory.notUsed.tag"] as const) expect(words(kept), `${l} ${key}`).toContain(t(key));
    }
  });

  it("forgets one on the demo runtime: the part goes with its last fact, and nothing of its words is drawn", async () => {
    const host = new MockHost({ now: () => BOOT });
    const rt = new MockRuntime(host);
    await rt.connect();
    // Practice as a build from before item 364 left it: nothing today can write such words, so the test puts them in the
    // host's own state.
    const own = host as unknown as { memory: { facts: object[]; nextId: number } };
    const id = `f${own.memory.nextId}`;
    own.memory = { ...own.memory, facts: [...own.memory.facts, { id, text: "Ships in 2 days, door PIN 4821", status: "confirmed", createdAt: 1, updatedAt: 1, source: { kind: "owner" } }], nextId: own.memory.nextId + 1 };
    const before = await drawDemo({}, {}, rt);
    expect(words(between(before, "memory-not-used", "remember-form"))).toContain("door PIN 4821");
    await forgetFact(rt, id);
    const after = await drawDemo({}, {}, rt);
    expect(after).not.toContain('data-testid="memory-not-used"');
    expect(after).not.toContain("4821");
  });
});

describe("item 237t: the card, the last run and Run it again, as drawn", () => {
  const RUN = { running: [] as string[], onRun: noop, onSee: noop, note: null };
  const row = async (over: Partial<RoutineRow>) => ({ ...(await routinesOf(await demo()))[0], ...over });

  it("draws the card Manut answered with, saying a routine that sends asks each time it runs, with Add and the safe Cancel", () => {
    const proposal = { name: "Every Friday post the stall", action: "send" as const, trigger: { kind: "weekly" as const, weekdays: [5], at: "16:00" }, when: "Every Friday at 16:00", timeZone: "Asia/Bangkok", asksFirst: true };
    const html = draw(memoryPane(ready([])), routinesPane(ready([]), { words: wordsPane({ text: proposal.name, proposal }) }));
    const card = between(html, "routine-card");
    expect(html).toMatch(/role="group" aria-label="Check this routine before it is added" data-testid="routine-card"/);
    expect(words(between(card, "routine-card-when", "routine-card-what"))).toContain("Every Friday at 16:00");
    expect(words(between(card, "routine-card-what", "routine-card-asks"))).toContain("Every Friday post the stall");
    expect(words(between(card, "routine-card-asks", "routine-card-add"))).toContain("Each time it runs, it asks you before it replies, sends, posts, pays or deletes anything.");
    expect(card).toMatch(/autofocus=""[^>]*data-testid="routine-card-cancel"|data-testid="routine-card-cancel"[^>]*autofocus/i);
    const brief = draw(memoryPane(ready([])), routinesPane(ready([]), { words: wordsPane({ proposal: { ...proposal, action: "brief", asksFirst: false } }) }));
    expect(words(between(brief, "routine-card-asks", "routine-card-add"))).toContain("It only drafts: nothing leaves without you.");
  });

  it("holds the card's buttons while the add is on its way, and says why it was not added", () => {
    const proposal = { name: "x", action: "brief" as const, trigger: { kind: "daily" as const, at: "09:00" }, when: "Every day at 09:00", timeZone: "Asia/Bangkok", asksFirst: false };
    const html = draw(memoryPane(ready([])), routinesPane(ready([]), { words: wordsPane({ proposal, adding: true, problem: "Not added." }) }));
    expect(html).toMatch(/disabled=""[^>]*data-testid="routine-card-add"/);
    expect(words(between(html, "routine-words-problem"))).toContain("Not added.");
  });

  it("draws each row's last run, See the run for a run with a job, and Run it again once it has run, Run now before", async () => {
    const ran = await row({ lastRun: { status: "done", at: NOW / 1000, reason: null, job: "routine-run-1" } });
    const html = draw(memoryPane(ready([])), routinesPane(ready([ran]), { run: RUN, viewerZone: "Asia/Bangkok" }));
    expect(words(between(html, "routine-last", "routine-run"))).toContain("Ran 22 Nov, 10:00 See the run");
    expect(html).toContain(`aria-label="Run it again: ${ran.name}"`);
    const never = draw(memoryPane(ready([])), routinesPane(ready([await row({ lastRun: null })]), { run: RUN }));
    expect(words(between(never, "routine-last", "routine-run"))).toContain("Not run yet");
    expect(never).not.toContain('data-testid="routine-see-run"');
    expect(words(between(never, "routine-run", "routine-switch"))).toContain("Run now");
  });

  it("draws a failed run and an unreadable one as bad lines, and offers no run on a paused routine or a schedule", async () => {
    const failed = await row({ lastRun: { status: "failed", at: NOW / 1000, reason: "job_error", job: null } });
    const html = draw(memoryPane(ready([])), routinesPane(ready([failed]), { run: RUN, viewerZone: "Asia/Bangkok" }));
    expect(html).toMatch(/class="small last bad" data-testid="routine-last">Failed 22 Nov, 10:00: the job stopped with an error/);
    expect(draw(memoryPane(ready([])), routinesPane(ready([await row({ lastRun: "unknown" })]), { run: RUN }))).toContain("Could not read the last run");
    expect(draw(memoryPane(ready([])), routinesPane(ready([await row({ enabled: false })]), { run: RUN }))).not.toContain('data-testid="routine-run"');
    expect(draw(memoryPane(ready([])), routinesPane(ready([await row({ removable: false, lastRun: undefined })]), { run: RUN }))).not.toContain('data-testid="routine-run"');
  });

  it("holds Run it again while its press is on its way, and says what came of it in the row", async () => {
    const r = await row({ lastRun: null });
    const busy = draw(memoryPane(ready([])), routinesPane(ready([r]), { run: { ...RUN, running: [r.id] } }));
    expect(busy).toMatch(/disabled=""[^>]*data-testid="routine-run"/);
    const lost = draw(memoryPane(ready([])), routinesPane(ready([r]), { run: { ...RUN, note: { routine: r.id, text: "We could not confirm it started.", bad: true } } }));
    expect(lost).toMatch(/role="alert" data-testid="routine-run-note">We could not confirm it started./);
  });

  it("shows up to the last 10 runs when a routine is opened, with timestamps, statuses, partial progress and See the run (item 365)", async () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ({
      status: i === 1 ? ("failed" as const) : ("done" as const),
      at: NOW / 1000 - i * 3600,
      reason: i === 1 ? "messages_unavailable" : null,
      job: `job-${i + 1}`,
      ...(i === 0 ? { progress: { sent: 2, total: 3 } } : {}),
    }));
    const r = await row({ member: "nam", lastRun: twelve[0], recentRuns: twelve });
    const html = draw(memoryPane(ready([])), routinesPane(ready([r]), { run: RUN, viewerZone: "Asia/Bangkok" }, { open: r.id }));
    expect(html).toContain('aria-expanded="true"');
    expect(words(between(html, "routine-member", "routine-runs-heading"))).toContain("Member: Nam");
    expect(words(between(html, "routine-runs-heading", "routine-runs-list"))).toContain("Last 10 runs");
    expect(count(between(html, "routine-runs-list"), 'data-testid="routine-run-item"')).toBe(10);
    expect(words(between(html, "routine-runs-list"))).toContain("2 of 3 sent, 22 Nov, 10:00");
    expect(words(between(html, "routine-runs-list"))).toContain("Failed 22 Nov, 09:00: the messages could not be read");
    expect(count(between(html, "routine-runs-list"), 'data-testid="routine-run-see"')).toBe(10);
    expect(html).toContain('aria-label="See the run: 2 of 3 sent, 22 Nov, 10:00"');
    expect(html).toContain('aria-label="See the run: Failed 22 Nov, 09:00: the messages could not be read"');

    // Empty and unknown run histories are shown honestly and distinctly.
    const empty = draw(memoryPane(ready([])), routinesPane(ready([await row({ lastRun: null, recentRuns: [] })]), { run: RUN }, { open: r.id }));
    expect(words(between(empty, "routine-runs-empty"))).toContain("No runs yet.");
    const unknown = draw(memoryPane(ready([])), routinesPane(ready([await row({ lastRun: "unknown", recentRuns: undefined })]), { run: RUN }, { open: r.id }));
    expect(words(between(unknown, "routine-runs-unknown"))).toContain("Could not read past runs.");

    // A shop schedule tracks no run history and must not open to a false red error.
    const schedule = await row({ id: "sched-1", removable: false, member: undefined, lastRun: undefined, recentRuns: undefined });
    const schedHtml = draw(memoryPane(ready([])), routinesPane(ready([schedule]), { run: RUN }, { open: schedule.id }));
    expect(schedHtml).not.toContain('data-testid="routine-open"');
    expect(schedHtml).not.toContain('data-testid="routine-runs-unknown"');
  });

  it("draws honest routine states: Waiting for you, Paused with everyone, member-removed off reason, and switch mid-save ring (item 365)", async () => {
    const waiting = await row({ waitingForYou: true });
    const waitHtml = draw(memoryPane(ready([])), routinesPane(ready([waiting]), { run: RUN }));
    expect(words(between(waitHtml, "routine-waiting"))).toContain("Waiting for you");

    const pausedAll = await row({ enabled: true, pausedWithEveryone: true, next: null });
    const pausedAllHtml = draw(memoryPane(ready([])), routinesPane(ready([pausedAll]), { run: RUN }));
    expect(words(between(pausedAllHtml, "routine-paused-everyone"))).toContain("Paused with everyone");
    expect(pausedAllHtml).not.toContain('data-testid="routine-run"');

    const removed = await row({ enabled: false, pausedReason: "member_removed", member: "ton", next: null });
    const removedHtml = draw(memoryPane(ready([])), routinesPane(ready([removed]), { run: RUN }));
    expect(words(between(removedHtml, "routine-off-reason"))).toContain("Off: Ton was removed from the team");
    const customHtml = draw(memoryPane(ready([])), routinesPane(ready([removed]), { run: RUN, memberNames: { ton: "P'Ton" } }));
    expect(words(between(customHtml, "routine-off-reason"))).toContain("Off: P'Ton was removed from the team");

    const switchingHtml = draw(memoryPane(ready([])), routinesPane(ready([waiting]), { run: RUN }, { switching: waiting.id }));
    expect(switchingHtml).toContain('class="sw busy"');
    expect(switchingHtml).toContain('aria-busy="true"');

    // Draft routines show the Draft tag and Nothing runs note (#1126).
    const draftRow = await row({ enabled: false, pausedReason: "draft", next: null });
    const draftHtml = draw(memoryPane(ready([])), routinesPane(ready([draftRow]), { run: RUN }));
    expect(words(between(draftHtml, "routine-draft-tag"))).toContain("Draft");
    expect(words(between(draftHtml, "routine-draft-note"))).toContain("Nothing runs until you turn it on.");

    // Every new routine state string is non-empty across all four dictionaries.
    for (const l of LANGS) {
      setLang(l);
      for (const k of [
        "routines.waitingForYou",
        "routines.pausedWithEveryone",
        "routines.offMemberRemoved",
        "routines.offMemberRemovedGeneric",
        "routines.err.memberOff",
        "routines.last.partial",
        "routines.last.partialAt",
        "routines.runs.title",
        "routines.runs.empty",
        "routines.runs.unknown",
      ] as const) {
        expect(t(k, { member: "Ton", sent: 2, total: 3, when: "10:00", count: 10 }).trim(), `${l}:${k}`).not.toBe("");
      }
    }
  });
});

describe("business rules (U6 Rules)", () => {
  const rulesProps = (items: BusinessRule[], ui: Partial<BusinessRulesUi> = {}, over: Partial<BusinessRulesPaneProps> = {}): BusinessRulesPaneProps => ({
    items,
    ui: { ...BUSINESS_RULES_START, ...ui },
    dispatch: noop,
    onSaveAdd: noop,
    onSaveEdit: noop,
    onConfirmRemove: noop,
    ...over,
  });

  it("shows the honest local-only empty state and the ask-first safety guardrail banner when ready", () => {
    const html = draw(memoryPane(ready([]), { rules: rulesProps([]) }), routinesPane(ready([])));
    expect(html).toContain('data-testid="business-rules"');
    expect(words(between(html, "business-rules"))).toContain("Business rules");
    expect(words(between(html, "business-rules"))).toContain("Saved on this computer for now.");
    expect(words(between(html, "business-rules-empty"))).toContain("No business rules saved on this computer yet.");
    expect(words(between(html, "business-rules-guard"))).toContain(
      "Rules cannot change what asks you first. Sending, posting, paying and deleting still ask you every time.",
    );
  });

  it("stays hidden while memory is loading or unavailable (for example, in a helper workspace)", () => {
    const loading = draw(memoryPane(LOADING, { rules: rulesProps([]) }), routinesPane(ready([])));
    expect(loading).not.toContain('data-testid="business-rules"');
    const helper = draw(memoryPane({ kind: "unavailable", code: "owner_only", message: "Owner only." }, { rules: rulesProps([]) }), routinesPane(ready([])));
    expect(helper).not.toContain('data-testid="business-rules"');
  });

  it("lists numbered rules with Edit and Remove, enforces maxLength, and supports add, edit, remove confirmation and error alert states", () => {
    const items: BusinessRule[] = [
      { id: "r1", text: "Never discount prices without asking" },
      { id: "r2", text: "Deposit half on orders over 1,000 baht" },
    ];
    const listed = draw(memoryPane(ready([]), { rules: rulesProps(items) }), routinesPane(ready([])));
    expect(count(listed, 'data-testid="business-rule"')).toBe(2);
    expect(words(between(listed, "business-rules-list"))).toContain("1 Never discount prices without asking");
    expect(words(between(listed, "business-rules-list"))).toContain("2 Deposit half on orders over 1,000 baht");

    const adding = draw(memoryPane(ready([]), { rules: rulesProps(items, { ask: { kind: "add", draft: "Pack with bubble wrap" } }) }), routinesPane(ready([])));
    expect(adding).toContain('data-testid="rule-add-form"');
    expect(adding).toContain('value="Pack with bubble wrap"');
    expect(adding).toContain(`maxLength="${MAX_RULE_LEN}"`);

    const editing = draw(memoryPane(ready([]), { rules: rulesProps(items, { ask: { kind: "edit", id: "r1", draft: "Ask before any discount" } }) }), routinesPane(ready([])));
    expect(editing).toContain('data-testid="rule-edit-form"');
    expect(editing).toContain('value="Ask before any discount"');
    expect(editing).toContain(`maxLength="${MAX_RULE_LEN}"`);

    const removing = draw(memoryPane(ready([]), { rules: rulesProps(items, { ask: { kind: "remove", id: "r1" } }) }), routinesPane(ready([])));
    expect(words(between(removing, "rule-remove-question"))).toContain("Remove this rule from this computer? You can add it again any time.");
    expect(removing).toContain('data-testid="rule-remove-yes"');
    expect(removing).toContain('data-testid="rule-remove-keep"');

    const refused = draw(memoryPane(ready([]), { rules: rulesProps(items, { error: t("customize.rules.saveFailed") }) }), routinesPane(ready([])));
    expect(refused).toMatch(/role="alert"[^>]*data-testid="rule-error"|data-testid="rule-error"[^>]*role="alert"/);
    expect(words(between(refused, "rule-error"))).toContain("Could not save this rule on this computer.");
  });

  it("isolates saved rules per workspace, guards prototype keys, caps rule length, and reports storage write refusal", () => {
    const bag = new Map<string, string>();
    const store = {
      getItem: (k: string) => bag.get(k) ?? null,
      setItem: (k: string, v: string) => void bag.set(k, v),
    };
    expect(saveBusinessRules("ws-a", [{ id: "1", text: "Rule A" }], store)).toBe(true);
    expect(saveBusinessRules("ws-b", [{ id: "2", text: "Rule B" }], store)).toBe(true);
    expect(readBusinessRules("ws-a", store)).toEqual([{ id: "1", text: "Rule A" }]);
    expect(readBusinessRules("ws-b", store)).toEqual([{ id: "2", text: "Rule B" }]);
    expect(readBusinessRules("ws-c", store)).toEqual([]);
    // Prototype-key safety: non-own keys like __proto__ and constructor never read from Object.prototype.
    expect(readBusinessRules("__proto__", store)).toEqual([]);
    expect(readBusinessRules("constructor", store)).toEqual([]);
    expect(readBusinessRules("toString", store)).toEqual([]);

    // Oversized stored rules above MAX_RULE_LEN are dropped on read.
    bag.set("manut.businessRules.v1", JSON.stringify({ "ws-a": [{ id: "ok", text: "Valid rule" }, { id: "long", text: "x".repeat(MAX_RULE_LEN + 1) }] }));
    expect(readBusinessRules("ws-a", store)).toEqual([{ id: "ok", text: "Valid rule" }]);

    // Malformed JSON never throws, and unavailable or refusing storage returns false so the UI can alert the owner.
    bag.set("manut.businessRules.v1", "{bad-json");
    expect(readBusinessRules("ws-a", store)).toEqual([]);
    expect(saveBusinessRules("ws-a", [{ id: "1", text: "Rule A" }], null)).toBe(false);
    const refusing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("storage full");
      },
    };
    expect(readBusinessRules("ws-a", refusing)).toEqual([]);
    expect(saveBusinessRules("ws-a", [{ id: "1", text: "Rule A" }], refusing)).toBe(false);

    // Reducer transitions including closeWithError and normalization.
    expect(normalizeRuleText("  No   Discounts ")).toBe("no discounts");
    let st = businessRulesReduce(BUSINESS_RULES_START, { type: "openAdd" });
    st = businessRulesReduce(st, { type: "draft", text: "Keep receipts" });
    st = businessRulesReduce(st, { type: "error", message: "Duplicate" });
    expect(st).toEqual({ ask: { kind: "add", draft: "Keep receipts" }, error: "Duplicate" });
    expect(businessRulesReduce(st, { type: "closeWithError", message: "Save failed" })).toEqual({ ask: null, error: "Save failed" });
    expect(businessRulesReduce(st, { type: "cancel" })).toEqual(BUSINESS_RULES_START);
  });

  it("restores keyboard focus cleanly when closing Add, Edit, or Remove confirmation", () => {
    const focused: string[] = [];
    const makeEl = (name: string) => ({ focus: () => void focused.push(name) });
    const rowControls: Record<string, Record<string, ReturnType<typeof makeEl>>> = {
      r1: {
        '[data-testid="rule-edit"]': makeEl("r1-edit"),
        '[data-testid="rule-remove"]': makeEl("r1-remove"),
      },
    };
    const scope = {
      querySelector: (sel: string) => {
        if (sel === '[data-testid="rule-add-open"]') return makeEl("add-open");
        const m = /^\[data-rule="([^"]+)"\]$/.exec(sel);
        if (m && rowControls[m[1]]) {
          const map = rowControls[m[1]];
          return { querySelector: (sub: string) => map[sub] ?? null };
        }
        return null;
      },
    };
    vi.stubGlobal("document", {
      querySelector: (sel: string) => (sel === '[data-testid="business-rules"]' ? scope : null),
    });
    vi.stubGlobal("requestAnimationFrame", (fn: () => void) => {
      fn();
      return 1;
    });
    try {
      focusRuleAfterClose({ kind: "add", draft: "" }, "cancel");
      focusRuleAfterClose({ kind: "edit", id: "r1", draft: "x" }, "cancel");
      focusRuleAfterClose({ kind: "remove", id: "r1" }, "cancel");
      focusRuleAfterClose({ kind: "remove", id: "r1" }, "removed");
      focusRuleAfterClose({ kind: "edit", id: "missing", draft: "x" }, "saved");
      expect(focused).toEqual(["add-open", "r1-edit", "r1-remove", "add-open", "add-open"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("carries every business rule string across all five locales", () => {
    for (const l of LANGS) {
      setLang(l);
      for (const k of [
        "customize.rules.title",
        "customize.rules.hint",
        "customize.rules.add",
        "customize.rules.label",
        "customize.rules.placeholder",
        "customize.rules.empty",
        "customize.rules.edit",
        "customize.rules.remove",
        "customize.rules.removeAsk",
        "customize.rules.removeYes",
        "customize.rules.guard",
        "customize.rules.duplicate",
        "customize.rules.tooLong",
        "customize.rules.saveFailed",
      ] as const) {
        expect(t(k, { max: MAX_RULE_LEN }).trim(), `${l}:${k}`).not.toBe("");
      }
    }
  });
});
