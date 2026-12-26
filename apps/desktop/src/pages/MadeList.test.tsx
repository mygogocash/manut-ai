// The list of what the team made (item 237q, MadeList.tsx), drawn from the state it is given: five rows while reading, a failed
// read with Try again that is not the empty state, the empty state with one way to start, a chip with nothing in it, what the
// workspace keeps nowhere yet, the next page and its limit, and the item opened beside the list. And the publish ask a Share…
// opens in Practice, which shows what would be published with its Yes off.
import { beforeEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang, t } from "../i18n";
import { MADE_HELD_MAX, type MadeItem } from "../runtime/made";
import { withoutTags } from "../withoutTags";
import { ArtifactsView, type ArtifactsViewProps } from "./ArtifactsPage";
import { MadeView, menuLines, type ChangeProps, type MadeViewProps } from "./MadeList";
import type { MadeState } from "./made";

const NOW = Date.UTC(2026, 11, 9, 5);
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const POST: MadeItem = { id: "p1", kind: "post", title: "Spring teaser", who: "pim", at: NOW / 1000 - 60, status: "draft", body: { format: "text", text: "Spring is here." }, chat: { bot: "pim", job: "j1" } };
const SHEET: MadeItem = { id: "s1", kind: "sheet", title: "Price list", who: "ton", at: NOW / 1000 - 120, status: "done", body: { format: "rows", rows: [["Item", "Price"], ["Tea", "40"]] }, chat: null };
const MAKING: MadeItem = { id: "m1", kind: "page", title: "About page", who: "kit", at: NOW / 1000 - 30, status: "making", body: null, chat: null };
const ready = (over: Partial<Extract<MadeState, { kind: "ready" }>> = {}): MadeState =>
  ({ kind: "ready", shop: "ws-a", items: [POST, SHEET], next: null, missing: [], older: false, more: "idle", capped: false, ...over });

function draw(over: Partial<MadeViewProps> & { practice?: boolean }): string {
  const noop = () => {};
  return renderToString(
    <MadeView state={ready()} chip="all" who={null} team={["pim", "ton"]} open={null} nowMs={NOW} copied={false} note={null} canShare nameOf={(b) => b.toUpperCase()}
      onChip={noop} onWho={noop} onShowAll={noop} onOpen={noop} onRetry={noop} onMore={noop} onChat={noop} onCopy={noop} onShare={noop} onAsk={noop} {...over} />,
  );
}
const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1;

beforeEach(() => setLang("en"));

describe("the list's states", () => {
  it("keeps five rows' shape while reading, and lists nothing", () => {
    const html = draw({ state: { kind: "reading" } });
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/made-skel/g)).toHaveLength(5);
    expect(count(html, "made-item")).toBe(0);
  });

  it("says a failed read failed, with Try again, and never says the team made nothing", () => {
    const html = draw({ state: { kind: "failed", message: "No connection" } });
    expect(words(html)).toContain("Couldn't load what your team made. No connection");
    expect(count(html, "made-retry")).toBe(1);
    expect(count(html, "made-empty")).toBe(0);
  });

  it("says nothing was made yet with one way to start, only when the list is empty and there is no more", () => {
    const html = draw({ state: ready({ items: [] }) });
    expect(words(html)).toContain("Nothing made yet");
    expect(count(html, "made-ask")).toBe(1);
    expect(count(draw({ state: ready({ items: [], next: "x" }) }), "made-empty")).toBe(0);
  });

  it("says older work is not read, not that nothing was made, when the newest work holds none of it (CodeRabbit on #863)", () => {
    const html = draw({ state: ready({ items: [], older: true }) });
    expect(count(html, "made-older")).toBe(1);
    expect(count(html, "made-empty")).toBe(0);
    expect(words(html)).toContain("Only recent work is listed.");
    expect(words(html)).not.toContain("Nothing made yet");
    // with the whole history read, it is nothing
    expect(count(draw({ state: ready({ items: [] }) }), "made-empty")).toBe(1);
  });

  it("says what happens on the list through one polite region, and no message of its own is an alert", () => {
    for (const over of [
      { note: "Couldn't copy." },
      { copied: true, state: ready({ items: [POST], }), open: "p1" },
      { state: ready({ more: "failed", next: "x" }) },
      { state: { kind: "failed", message: "No connection" } },
    ] as Partial<MadeViewProps>[]) {
      const html = draw(over);
      expect(count(html, "made-live")).toBe(1);
      expect(html).toMatch(/role="status" aria-live="polite" data-testid="made-live"/);
      expect(html).not.toContain('role="alert"');
    }
    expect(draw({ note: "Couldn't copy." })).toMatch(/data-testid="made-live">Couldn&#x27;t copy\.</);
    expect(draw({ state: ready({ items: [POST], more: "failed", next: "x" }) })).toContain(`data-testid="made-live">${t("made.moreFailed").replace(/'/g, "&#x27;")}<`);
    // a failed next page is said even while an older note (a failed copy) is still set
    expect(draw({ note: "Couldn't copy.", state: ready({ items: [POST], more: "failed", next: "x" }) })).not.toMatch(/data-testid="made-live">Couldn&#x27;t copy/);
    expect(draw({})).toMatch(/data-testid="made-live"><\/span>/);
  });

  it("lists each item with its kind, who made it, and its tag, newest first, a ring for one being made", () => {
    const html = draw({ state: ready({ items: [MAKING, POST, SHEET] }) });
    expect(count(html, "made-item")).toBe(3);
    expect(html).toContain('role="listbox"');
    expect(words(html)).toContain("PIM ·");
    expect(html).toContain('data-status="making"');
    expect(html).toContain('title="Spring teaser"');
  });
});

describe("the filter chips", () => {
  it("are a radio group, the chosen one checked, and filter the list to one kind", () => {
    const html = draw({ chip: "sheet" });
    expect(html).toContain('role="radiogroup"');
    expect(html).toMatch(/aria-checked="true"[^>]*data-chip="sheet"/);
    expect(count(html, "made-item")).toBe(1);
    expect(html).toContain('data-id="s1"');
  });

  it("say a chip with nothing in it is empty, and offer Show all", () => {
    const html = draw({ chip: "file" });
    expect(words(html)).toContain("Nothing in Files yet.");
    expect(count(html, "made-showall")).toBe(1);
  });
});

describe("the people who made it (item 381b)", () => {
  const names = (html: string) => [...html.matchAll(/data-testid="made-person" data-who="([^"]*)"/g)].map((m) => m[1]);

  it("are a radio group of their own above the kinds, Everyone first, each with the face and the name", () => {
    const html = draw({});
    expect(names(html)).toEqual(["", "pim", "ton"]);
    expect(html).toMatch(/role="radiogroup" aria-label="Made by" data-testid="made-people"/);
    expect(html.indexOf('data-testid="made-people"')).toBeLessThan(html.indexOf('data-testid="made-chips"'));
    expect(html).toMatch(/aria-checked="true"[^>]*data-who=""/);
    const people = html.slice(html.indexOf('data-testid="made-people"'), html.indexOf('data-testid="made-chips"'));
    expect(words(people)).toMatch(/Everyone\s*PIM\s*TON/);
    expect(people).toContain('data-face="pim"');
    // everyone is nobody's face
    expect(people.match(/data-face=/g)).toHaveLength(2);
  });

  it("filter the list to one person, on top of the kind", () => {
    const one = draw({ who: "ton" });
    expect(one).toMatch(/aria-checked="true"[^>]*data-who="ton"/);
    expect(count(one, "made-item")).toBe(1);
    expect(one).toContain('data-id="s1"');
    expect(count(draw({ who: "ton", chip: "sheet" }), "made-item")).toBe(1);
    expect(count(draw({ who: "ton", chip: "post" }), "made-item")).toBe(0);
  });

  it("wear their face in each row they made, just before their name", () => {
    const rows = draw({}).split('data-testid="made-item"').slice(1);
    expect(rows.map((row) => row.match(/class="l2 made-by"><span[^>]* data-face="([^"]*)"/)?.[1])).toEqual(["pim", "ton"]);
    expect(rows.map((row) => words(row).match(/(PIM|TON) · /)?.[1])).toEqual(["PIM", "TON"]);
  });

  it("are not offered while one person made all of it", () => {
    const html = draw({ state: ready({ items: [POST] }) });
    expect(count(html, "made-people")).toBe(0);
    // and the kinds still are
    expect(count(html, "made-chips")).toBe(1);
  });

  it("say what is not here in the words of what was chosen, and only of what is listed", () => {
    expect(words(draw({ who: "ton", chip: "post" }))).toContain("Nothing by TON in Posts.");
    // the person's last item went while they were chosen
    const gone = draw({ who: "ton", state: ready({ items: [POST] }) });
    expect(words(gone)).toContain("Nothing by TON here.");
    expect(names(gone)).toEqual(["", "pim", "ton"]);
    expect(count(gone, "made-showall")).toBe(1);
  });
});

describe("what is not listed", () => {
  it("names the kinds the workspace keeps nowhere yet", () => {
    expect(words(draw({ state: ready({ missing: ["page", "sheet"] }) }))).toContain("so they are not listed: Pages, Sheets.");
  });

  it("offers the next page, says when it failed, and says when the page holds its most", () => {
    expect(count(draw({ state: ready({ next: "s1" }) }), "made-more")).toBe(1);
    expect(count(draw({ state: ready({ next: "s1", more: "failed" }) }), "made-more-failed")).toBe(1);
    const capped = draw({ state: ready({ capped: true }) });
    expect(words(capped)).toContain(`Showing the newest ${MADE_HELD_MAX}.`);
    expect(count(capped, "made-more")).toBe(0);
  });
});

describe("an item opened beside the list", () => {
  it("shows the thing itself with Open chat, Copy and Share…", () => {
    const html = draw({ open: "p1" });
    expect(count(html, "made-canvas")).toBe(1);
    expect(words(html)).toContain("Spring is here.");
    for (const id of ["made-chat", "made-copy", "made-share", "made-close"]) expect(count(html, id), id).toBe(1);
  });

  it("draws a sheet as a table, never an HTML page's code as a page", () => {
    expect(draw({ open: "s1" })).toContain("<th scope=\"col\">Item</th>");
    const page: MadeItem = { ...POST, id: "h1", kind: "page", body: { format: "html", text: "<script>x()</script>" } };
    const html = draw({ state: ready({ items: [page] }), open: "h1" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("offers no Copy or Share for an item still being made, and says who is making it", () => {
    const html = draw({ state: ready({ items: [MAKING] }), open: "m1" });
    expect(words(html)).toContain("KIT is still making this.");
    expect(html).toMatch(/disabled=""[^>]*data-testid="made-copy"/);
    expect(html).toMatch(/disabled=""[^>]*data-testid="made-share"/);
  });

  it("holds Share… while another ask is open", () => {
    expect(draw({ open: "p1", canShare: false })).toMatch(/disabled=""[^>]*data-testid="made-share"/);
  });
});

describe("the publish ask a Share… opens in Practice", () => {
  it("shows what would be published, says Practice publishes nothing, and keeps its Yes off", () => {
    const noop = () => {};
    const p: ArtifactsViewProps = {
      state: { kind: "practice" }, links: [], busy: false, error: null, notice: null, copied: null, nowMs: NOW,
      ask: { kind: "share", id: "a1", practice: true, plan: { shop: "ws-a", title: "Spring teaser", kind: "markdown", text: "Spring is here.", bytes: 15 } },
      onShare: noop, onAnswer: noop, onOpen: noop, onCopy: noop, onRemove: noop, onSettings: noop, onRetry: noop,
    };
    const html = renderToString(<ArtifactsView {...p} />);
    expect(words(html)).toContain("Publish “Spring teaser” as a public link?");
    expect(words(html)).toContain("This is Practice, so nothing is published.");
    expect(html).toMatch(/disabled=""[^>]*data-testid="art-ask-yes"/);
    const connected = renderToString(<ArtifactsView {...p} state={{ kind: "ready", shop: "ws-a", publishing: "on" }} ask={{ ...p.ask!, practice: undefined } as ArtifactsViewProps["ask"]} />);
    expect(connected).not.toMatch(/disabled=""[^>]*data-testid="art-ask-yes"/);
  });
});

describe("an open item's menu, rename form and removal ask (item 237q2)", () => {
  const noop = () => {};
  const KEPT: MadeItem = { ...SHEET, changeable: true };
  const changes = (state: ChangeProps["state"] = { kind: "idle" }, note: ChangeProps["note"] = null): ChangeProps => ({
    state, note, onRename: noop, onType: noop, onSave: noop, onCancel: noop, onDownload: noop, onDelete: noop, onConfirm: noop,
  });

  it("offers Rename and Delete… only for an item the person may change, and Download for one with something in it", () => {
    expect(menuLines(KEPT)).toEqual(["rename", "download", "delete"]);
    expect(menuLines(SHEET)).toEqual(["download"]);
    expect(menuLines({ ...MAKING, changeable: true })).toEqual(["rename", "delete"]);
    expect(menuLines(MAKING)).toEqual([]);
    const html = draw({ state: ready({ items: [KEPT] }), open: "s1", changes: changes() });
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain(`aria-label="More for Price list"`);
    // Nothing to offer, no menu button.
    expect(count(draw({ state: ready({ items: [MAKING] }), open: "m1", changes: changes() }), "made-menu-btn")).toBe(0);
    // A row stays an option with no button inside it.
    expect(html).not.toMatch(/role="option"[^>]*>(?:(?!<\/li>).)*<button/);
  });

  it("draws the rename form with its label, the person's words and why a name is refused", () => {
    const html = draw({ state: ready({ items: [KEPT] }), open: "s1",
      changes: changes({ kind: "renaming", shop: "ws-a", id: "s1", was: "Price list", draft: "", busy: false, error: "Give it a name." }) });
    expect(html).toContain('<label for="made-rename-name">Name</label>');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="made-rename-err"');
    expect(words(html)).toContain("Give it a name.");
    // The menu cannot be opened again while the form is open.
    expect(html).toMatch(/class="btn ghost made-menu-btn"[^>]*disabled=""/);
  });

  it("names the item in the removal ask, says what Delete does, and says Practice deletes only the sample", () => {
    const ask = (live: boolean) => changes({ kind: "deleting", shop: "ws-a", id: "s1", name: "Price list", live, busy: false, error: null });
    const kept = draw({ state: ready({ items: [KEPT] }), open: "s1", changes: ask(false) });
    expect(kept).toContain('role="alertdialog"');
    expect(words(kept)).toContain("Delete “Price list”?");
    expect(words(kept)).toContain("This deletes it from Manut AI. It can't be undone.");
    expect(count(kept, "made-ask-practice")).toBe(0);
    const live = draw({ state: ready({ items: [KEPT] }), open: "s1", changes: ask(true), practice: true });
    expect(words(live)).toContain("This takes it off this list only. What went out stays where it went");
    expect(words(live)).toContain("This is Practice, so only the sample is deleted.");
    // The ask is about the open item only.
    expect(count(draw({ state: ready({ items: [POST, KEPT] }), open: "p1", changes: ask(false) }), "made-ask")).toBe(0);
  });

  it("says a change's outcome in one polite region that is there before anything is said, under the list", () => {
    const quiet = draw({ state: ready({ items: [KEPT] }), changes: changes() });
    expect(quiet).toMatch(/aria-live="polite" data-testid="made-change-note"><\/p>/);
    const ok = draw({ state: ready({ items: [KEPT] }), changes: changes({ kind: "idle" }, { kind: "ok", text: "Deleted." }) });
    expect(ok).toMatch(/class="art-msg" aria-live="polite" data-testid="made-change-note">Deleted\./);
    const err = draw({ state: ready({ items: [KEPT] }), open: "s1", changes: changes({ kind: "idle" }, { kind: "err", text: "Nothing was saved. Try again." }) });
    expect(err).toMatch(/class="art-msg err" aria-live="polite" data-testid="made-change-note">Nothing was saved/);
    expect(count(err, "made-change-note")).toBe(1);
  });

  it("keeps that region mounted, and says the note, when the last item was deleted and the list is empty (CodeRabbit on #900)", () => {
    const html = draw({ state: ready({ items: [] }), changes: changes({ kind: "idle" }, { kind: "ok", text: "Deleted." }) });
    expect(html).toMatch(/aria-live="polite" data-testid="made-change-note">Deleted\./);
    expect(count(html, "made-change-note")).toBe(1);
    // And while older items are still to read, with no Show more yet drawn for the empty page.
    expect(count(draw({ state: ready({ items: [], next: "x" }), changes: changes() }), "made-change-note")).toBe(1);
  });

  it("keeps an unconfirmed delete's ask, with its error and Keep, on screen when the list no longer holds the item", () => {
    const lost = changes({ kind: "deleting", shop: "ws-a", id: "gone", name: "Price list", live: false, busy: false, error: "We could not confirm it was deleted." });
    const html = draw({ state: ready({ items: [POST] }), changes: lost });
    expect(count(html, "made-orphan")).toBe(1);
    expect(count(html, "made-ask-no")).toBe(1);
    expect(words(html)).toContain("We could not confirm it was deleted.");
    // With the item still listed the ask is in its canvas, never twice.
    const there = draw({ state: ready({ items: [KEPT] }), open: "s1", changes: changes({ kind: "deleting", shop: "ws-a", id: "s1", name: "Price list", live: false, busy: false, error: null }) });
    expect(count(there, "made-ask")).toBe(1);
    expect(count(there, "made-orphan")).toBe(0);
    // An emptied list shows it too, and so does a list being read again or one whose read failed: the form's draft and the ask's Keep
    // must stay reachable until a read succeeds (CodeRabbit on #943).
    expect(count(draw({ state: ready({ items: [] }), changes: lost }), "made-orphan")).toBe(1);
    expect(count(draw({ state: { kind: "reading" }, changes: lost }), "made-orphan")).toBe(1);
    expect(count(draw({ state: { kind: "failed", message: "No connection" }, changes: lost }), "made-orphan")).toBe(1);
    expect(count(draw({ state: { kind: "failed", message: "No connection" }, changes: changes() }), "made-orphan")).toBe(0);
  });
});
