// Kit's work as cards in the Code room's Simple view (item 251e drew rows, item 328 made them cards; OwnerWork.tsx), drawn from props
// with react-dom/server. The view uses no hooks, so a card's button is pressed from the elements it returns, as the Lanes band's tests
// do. Each guard in the view has a test that fails without it: the order and what is put away, the empty list, the one mark's tone, the
// owner's words, the progress, the request's words, what a card leaves out, which button is the primary one, and that a card only opens
// its lane.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import type { LanePull } from "../tasks/pulls";
import { laneRowOf, type LaneRow } from "./Lanes";
import { emptyLane, type LaneStatus } from "./lane";
import { laneMarkOf, tagTone } from "./laneMark";
import { ownerCardOf } from "./ownerCard";
import { OwnerWorkView, ownerRequestWords, type OwnerWorkProps } from "./OwnerWork";
import { withoutTags } from "../withoutTags";

const row = (id: string, over: Partial<LaneRow> = {}): LaneRow => ({
  ...laneRowOf({ rec: { id, agent: "claude", cwd: "/shop", status: "running", title: id }, agent: "Claude Code", lane: emptyLane(), turn: null, asks: [] }),
  ...over,
});
const props = (rows: LaneRow[], over: Partial<OwnerWorkProps> = {}): OwnerWorkProps => ({ rows, now: 10_000, onOpen: vi.fn(), ...over });
const draw = (rows: LaneRow[], over: Partial<OwnerWorkProps> = {}) => renderToString(<OwnerWorkView {...props(rows, over)} />);
/** The text a person would read: tags removed, entities decoded. */
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const at = (html: string, id: string) => html.indexOf(`data-testid="owner-lane-${id}"`);
/** What the kit's tag holds after its dot, which is the words a screen reader reads (the dot is hidden from it). */
const DOT = '<i aria-hidden="true"></i>';
/** A card's state tag as drawn: the mark's own tone, the tag's tone that draws it, and the words. */
const STATE = /data-mark="([^"]*)" data-tone="([^"]*)" data-testid="owner-lane-state"><i aria-hidden="true"><\/i>([^<]*)</;
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
afterEach(() => setLang("en"));

const open: LanePull = { source: "github", repo: "shop/app", number: 12, title: "Totals", state: "open" };

describe("a card of Kit's work", () => {
  it("is the title, the state in an owner's words, one sentence, the request's state and one button, and nothing else", () => {
    const pull: LanePull = { ...open, checks: { passed: 2, failed: 0, pending: 0, total: 2 }, review: "required", conflict: true };
    const html = draw([row("a", { title: "Fix the totals", status: "checked", pull })]);
    expect(html).toMatch(/data-testid="owner-lane-title">Fix the totals</);
    expect(html).toMatch(new RegExp(`data-testid="owner-lane-state"[^>]*>${DOT}Ready for you<`));
    expect(html).toMatch(/data-testid="owner-lane-line">Kit finished. Have a look.</);
    expect(html).toMatch(/data-testid="owner-lane-request">Open · Checks passed · Review needed · Conflicts with its base</);
    expect(html).toMatch(/data-testid="owner-lane-open"[^>]*>Look at it</);
    // five things: one title, one state, one sentence, one line for the request, one button
    for (const id of ["title", "state", "line", "request", "open"]) expect(html.match(new RegExp(`data-testid="owner-lane-${id}"`, "g"))).toHaveLength(1);
    expect(html.match(/<button/g)).toHaveLength(1);
  });

  it("is headed in Kit's work, over the box that asks what Kit should build", () => {
    const html = draw([row("a")]);
    expect(html).toContain('data-testid="owner-work"');
    expect(words(html)).toContain("Kit's work");
    expect(html.indexOf('data-testid="owner-work-band"')).toBeLessThan(at(html, "a"));
  });

  it("says every state the lane's own mark says in an owner's words, and in the mark's own tone, so no two places disagree", () => {
    const states: LaneStatus[] = ["needs_you", "working", "failed", "reverted", "checked", "tests_failed", "unconfirmed", "not_run"];
    const html = draw(states.map((status) => row(status, { status })));
    expect(html.match(/data-testid="owner-lane-state"/g)).toHaveLength(states.length);
    for (const status of states) {
      const mark = laneMarkOf(status);
      const one = html.slice(at(html, status)).match(STATE)!;
      expect(one[3], status).toBe(t(ownerCardOf({ status }).state));
      // the mark's own tone, and the kit's tag's that draws it
      expect(one[1], status).toBe(mark.tone || "plain");
      expect(one[2], status).toBe(tagTone(mark.tone));
    }
    // the words the flow gives an owner
    const said = words(html);
    for (const w of ["Needs you", "Building", "Kit stopped", "Taken back", "Ready for you", "A check failed"]) expect(said, w).toContain(w);
    // and none of the developer's: a check's result is the developer's word for it
    for (const w of ["Working", "Checked", "Tests failed", "Not confirmed", "Not run"]) expect(said, w).not.toContain(w);
  });

  it("says a lane whose request merged is done, unless Kit is at it again or it asks", () => {
    const html = draw([row("merged", { status: "checked", merged: true }), row("again", { status: "working", merged: true }), row("asks", { status: "needs_you", merged: true })]);
    const state = (id: string) => {
      const one = html.slice(at(html, id)).match(STATE)!;
      return [one[1], one[3]];
    };
    expect(state("merged")).toEqual(["ok", "Done"]);
    expect(state("again")[1]).toBe("Building");
    expect(state("asks")[1]).toBe("Needs you");
  });

  it("is read by a screen reader as its title and its state, and its progress while Kit builds", () => {
    const html = draw([row("form", { title: "Order form", status: "working", progress: { done: 3, total: 5 } }), row("page", { title: "Shop page", status: "checked" })]);
    expect(html).toMatch(/role="group" aria-label="Order form, Building, 3 of 5"/);
    expect(html).toMatch(/role="group" aria-label="Shop page, Ready for you"/);
  });
});

describe("the progress of a card Kit is building", () => {
  it("is the count of its agent's own list, in words and as a bar a screen reader can read", () => {
    const html = draw([row("a", { status: "working", progress: { done: 3, total: 5 } })]);
    expect(html).toMatch(new RegExp(`data-testid="owner-lane-state"[^>]*>${DOT}Building · 3 of 5<`));
    expect(html).toMatch(/role="progressbar" aria-label="3 of 5 steps done" aria-valuemin="0" aria-valuemax="5" aria-valuenow="3" data-testid="owner-lane-bar"/);
    expect(html).toMatch(/data-testid="owner-lane-bar"><span style="width:60%"/);
  });

  it("is not drawn while the agent keeps no list, since a bar that fills by time would be a guess", () => {
    const html = draw([row("a", { status: "working" })]);
    expect(html).toMatch(new RegExp(`data-testid="owner-lane-state"[^>]*>${DOT}Building<`));
    expect(html).not.toContain("owner-lane-bar");
    expect(html).not.toContain(" of ");
  });

  it("is never drawn on a card that is not building, whatever the row carries", () => {
    const html = draw([row("a", { status: "checked", progress: { done: 5, total: 5 } }), row("b", { status: "needs_you", progress: { done: 2, total: 5 } })]);
    expect(html).not.toContain("owner-lane-bar");
    expect(html).not.toContain(" of 5");
  });
});

describe("a card's one button", () => {
  const kinds: [string, Partial<LaneRow>, boolean][] = [
    ["asks", { status: "needs_you" }, true],
    ["ready", { status: "checked" }, true],
    ["check", { status: "tests_failed" }, true],
    ["stopped", { status: "failed" }, true],
    ["building", { status: "working" }, false],
    ["back", { status: "reverted" }, false],
    ["done", { status: "checked", merged: true }, false],
  ];

  it("is the primary one only while the card wants the person: it asks, Kit finished, a check failed or Kit stopped", () => {
    const html = draw(kinds.map(([id, over]) => row(id, over)));
    for (const [id, , primary] of kinds) {
      const card = html.slice(at(html, id)).split("</li>")[0];
      // the kit's primary button, marked as the one the card wants pressed; any other card has the kit's plain one and no such mark
      const button = card.match(/<button[^>]*data-testid="owner-lane-open"[^>]*>/)![0];
      expect(button, id).toMatch(primary ? /class="k-btn k-primary"/ : /class="k-btn"/);
      expect(button.includes('data-primary="true"'), id).toBe(primary);
      expect(card.match(/<button/g), id).toHaveLength(1);
    }
    // exactly one button on every card, and every one says the same: it opens the lane, whatever the lane's state
    expect(html.match(/data-testid="owner-lane-open"[^>]*>Look at it</g)).toHaveLength(kinds.length);
  });

  it("is never the primary one on a settled card: the person dealt with it or left it", () => {
    const html = draw([row("settled", { status: "checked" })], { marks: { "session:settled": { settled: true } } });
    expect(html).toMatch(/data-place="settled"/);
    expect(html).not.toContain("k-primary");
  });
});

describe("what a card leaves out", () => {
  it("draws none of what the developer's band adds to a lane: no branch, no file path, no log, no agent, no port", () => {
    const pull: LanePull = { ...open, checks: { passed: 1, failed: 1, pending: 0, total: 2 } };
    const html = draw([
      row("a", {
        title: "Fix the totals",
        branch: { name: "kit/totals", kind: "own", base: "main" },
        ports: [{ port: 3000, label: "Web", target: "a" }],
        pull,
        step: "Editing src/totals.ts",
        line: { key: "lane.line.asks", vars: { ask: "Which year?" } },
        error: "boom",
        canBringBack: true,
        helper: { lead: "lead", n: 1, leadTitle: "Lead" },
        job: "j",
      }),
    ]);
    const said = words(html);
    for (const gone of ["kit/totals", "Claude Code", "#12", "Editing src/totals.ts", "Which year?", "boom", "Bring it back", "Lead"]) expect(said, gone).not.toContain(gone);
    for (const id of ["lane-branch", "lane-pr", "lane-pull-line", "lane-line", "lane-back", "lane-helper-of", "lane-more", "lane-pin", "lane-job-j", "lanes", "lane-away", "lane-board"]) {
      expect(html, id).not.toContain(`data-testid="${id}"`);
    }
    expect(html).not.toContain("data-port=");
    expect(html).not.toContain('draggable="true"');
  });
});

describe("the request's state", () => {
  it("says an open request, then what its list said of its checks, its review and a conflict", () => {
    expect(ownerRequestWords({ pull: open })).toEqual(["Open"]);
    expect(ownerRequestWords({ pull: { ...open, checks: { passed: 3, failed: 0, pending: 0, total: 3 } } })).toEqual(["Open", "Checks passed"]);
    expect(ownerRequestWords({ pull: { ...open, checks: { passed: 1, failed: 2, pending: 0, total: 3 }, review: "changes" } })).toEqual(["Open", "2 failing", "Changes asked"]);
    expect(ownerRequestWords({ pull: { ...open, checks: { passed: 0, failed: 0, pending: 2, total: 2 }, conflict: true } })).toEqual(["Open", "2 running", "Conflicts with its base"]);
  });

  it("says a draft is a draft and not that it is open, whatever its list said", () => {
    expect(ownerRequestWords({ pull: { ...open, state: "draft" } })).toEqual(["Draft"]);
    expect(ownerRequestWords({ pull: { ...open, state: "draft", checks: { passed: 0, failed: 1, pending: 0, total: 1 }, conflict: true } })).toEqual(["Draft"]);
  });

  it("says nothing of checks the list did not say, since not knowing is not none", () => {
    // a request the app noted itself as it opened it: no list has said anything of it yet
    expect(ownerRequestWords({ pull: { ...open, checks: null } })).toEqual(["Open"]);
    // a list that said there are none says so
    expect(ownerRequestWords({ pull: { ...open, checks: { passed: 0, failed: 0, pending: 0, total: 0 } } })).toEqual(["Open", "No checks"]);
  });

  it("says Merged for a request the host said merged, and nothing for a lane with no request", () => {
    expect(ownerRequestWords({ merged: true })).toEqual(["Merged"]);
    expect(ownerRequestWords({})).toEqual([]);
    // an open request from the same branch takes the place of the merged one
    expect(ownerRequestWords({ pull: open, merged: true })).toEqual(["Open"]);
  });

  it("is drawn only for a lane that has something to say, and a row with none keeps its title and mark", () => {
    const html = draw([row("none"), row("merged", { merged: true }), row("draft", { pull: { ...open, state: "draft" } })]);
    const request = (id: string) => html.slice(at(html, id)).split("</li>")[0].match(/data-testid="owner-lane-request">([^<]*)</)?.[1];
    expect(request("none")).toBeUndefined();
    expect(request("merged")).toBe("Merged");
    expect(request("draft")).toBe("Draft");
    expect(html.slice(at(html, "none")).split("</li>")[0]).toContain('data-testid="owner-lane-state"');
  });
});

describe("the order, and what is put away", () => {
  const marks = {
    "session:pinned": { pinned: 1 },
    "session:settled": { settled: true as const },
    "session:archived": { archived: 1 },
    "session:snoozed": { snoozed: 50_000 },
    "session:woken": { snoozed: 5_000 },
  };
  const rows = () => ["settled", "archived", "normal", "snoozed", "pinned", "woken"].map((id) => row(id));

  it("lists the lanes in the order the side menu does: pinned on top, then the rest, then the settled", () => {
    const html = draw(rows(), { marks });
    expect([...html.matchAll(/data-testid="owner-lane-(\w+)"/g)].map((m) => m[1]).filter((id) => !["open", "title", "state", "line", "bar", "request"].includes(id))).toEqual(["pinned", "normal", "woken", "settled"]);
    expect(html).toMatch(/data-testid="owner-lane-pinned"[^>]*data-place="pinned"/);
    expect(html).toMatch(/data-testid="owner-lane-settled"[^>]*data-place="settled"/);
    // a settled lane is drawn quieter, as the band draws it
    expect(html).toMatch(/<li class="room-card settled" data-testid="owner-lane-settled"/);
  });

  it("leaves out a lane the person put away, since this view has no menu to bring one back with", () => {
    const html = draw(rows(), { marks });
    expect(at(html, "archived")).toBe(-1);
    expect(at(html, "snoozed")).toBe(-1);
    // a snooze that ended is a lane again
    expect(at(html, "woken")).toBeGreaterThan(-1);
  });

  it("brings back a snoozed lane that asks, as the band and the side menu do", () => {
    const html = draw([row("snoozed", { status: "needs_you" })], { marks });
    expect(at(html, "snoozed")).toBeGreaterThan(-1);
    expect(words(html)).toContain("Needs you");
  });

  it("draws nothing at all while there is no lane to show, and nothing when every one is put away", () => {
    expect(draw([])).toBe("");
    expect(draw([row("archived"), row("snoozed")], { marks })).toBe("");
  });

  it("draws a job's lanes and a helper's as cards like any other, with none of the band's grouping", () => {
    const html = draw([row("lead", { job: "j" }), row("helper", { job: "j", helper: { lead: "lead", n: 1, leadTitle: "Lead" } }), row("solo")]);
    expect(at(html, "lead")).toBeGreaterThan(-1);
    expect(at(html, "helper")).toBeGreaterThan(at(html, "lead"));
    expect(at(html, "solo")).toBeGreaterThan(-1);
    for (const id of ["lane-job-j", "lane-with-helpers-lead", "lane-helpers-lead"]) expect(html).not.toContain(id);
  });
});

describe("a lane whose turn ended while the person was elsewhere", () => {
  it("has its title in weight 600 and a word for a screen reader, until the person opens it", () => {
    const unseen = draw([row("done", { status: "checked", notLooked: true })]);
    expect(unseen).toMatch(/data-not-looked="true"/);
    expect(unseen).toMatch(/class="room-card-t unread" data-testid="owner-lane-title"/);
    expect(words(unseen)).toContain(`, ${t("lane.notLooked")}`);
    const seen = draw([row("done", { status: "checked" })]);
    expect(seen).not.toContain("data-not-looked");
    expect(seen).not.toContain("unread");
    expect(words(seen)).not.toContain(t("lane.notLooked"));
  });

  it("says nothing of it for a lane that asks, since the ask takes over", () => {
    // `notLooked` is only ever set for the states that read by their tests or a rewind (laneMark.ts); a row that says it of an ask is not drawn as unseen
    const html = draw([row("asking", { status: "needs_you", notLooked: true })]);
    expect(html).not.toContain("data-not-looked");
    expect(html).not.toContain("unread");
  });
});

describe("a card only opens its lane", () => {
  it("has one button for the card, which opens that lane and does nothing else", () => {
    const onOpen = vi.fn();
    const rowsHere = [row("a", { pull: open }), row("b", { status: "needs_you" })];
    const els = drawn(OwnerWorkView(props(rowsHere, { onOpen })));
    const handlers = els.filter((e) => typeof e.props.onClick === "function");
    // one press target for each card, and none anywhere else: not the request's line, not the state, not the bar, not the heading
    expect(handlers.map((e) => e.props["data-testid"])).toEqual(["owner-lane-open", "owner-lane-open"]);
    expect(handlers.every((e) => e.type === "button" && e.props.type === "button")).toBe(true);
    (handlers[1].props.onClick as () => void)();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith("b");
    (handlers[0].props.onClick as () => void)();
    expect(onOpen).toHaveBeenLastCalledWith("a");
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("offers no control a person could answer or settle anything with", () => {
    const html = draw([row("asking", { status: "needs_you", line: { key: "lane.line.asks", vars: { ask: "Run pnpm add qrcode?" } } }), row("done", { pull: open })]);
    // the only controls in the list are the cards' own buttons: no Yes, no Allow, no Merge, no Send for review, no Put it online, no menu
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(words(html)).not.toMatch(/\b(Allow|Deny|Approve|Merge|Send for review|Put up for review|Put it online|Looks good|Answer)\b/);
  });
});

describe("what a screen reader is told", () => {
  it("is in a polite region that is always there while there are cards, so what is put in it is heard", () => {
    const quiet = draw([row("a")]);
    expect(quiet).toMatch(/<p class="vh" role="status" aria-live="polite" data-testid="owner-news"><\/p>/);
    const said = draw([row("a")], { news: "Order form is ready for you" });
    expect(said).toMatch(/data-testid="owner-news">Order form is ready for you</);
  });
});

describe("in all four languages", () => {
  it("reads the heading, the states, the sentences, the button and the request's words in each dictionary", () => {
    const pull: LanePull = { ...open, checks: { passed: 2, failed: 0, pending: 0, total: 2 } };
    for (const lang of LANGS) {
      setLang(lang);
      const html = draw([row("a", { status: "needs_you", pull }), row("b", { merged: true }), row("c", { status: "working", progress: { done: 1, total: 4 } })]);
      const said = words(html);
      expect(said, lang).toContain(t("kit.work"));
      expect(said, lang).toContain(t("room.state.needs"));
      expect(said, lang).toContain(t("room.line.needs"));
      expect(said, lang).toContain(t("room.state.building"));
      expect(said, lang).toContain(t("room.progress", { done: 1, total: 4 }));
      expect(said, lang).toContain(t("room.look"));
      expect(said, lang).toContain(t("tasks.st.open"));
      expect(said, lang).toContain(t("prs.checks.passed"));
      expect(said, lang).toContain(t("tasks.st.merged"));
      // no key stands in for a word that is missing
      expect(said, lang).not.toMatch(/\b(kit|ss|tasks|prs|lane|room)\.[a-zA-Z.]+/);
    }
    for (const key of ["kit.work", "room.state.needs", "room.look"] as const) expect(new Set(LANGS.map((l) => { setLang(l); return t(key); })).size, key).toBe(LANGS.length);
  });
});
