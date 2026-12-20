// A card of Kit's work in the Simple view (item 328, ownerCard.ts): the lane's one mark in an owner's words. Each rule has a test that
// fails without it: the tone is always the mark's, every state has a card, only the cards that want the person have the primary button,
// a settled card never has it, a merged request is Done unless Kit is at it again or it asks, progress is only for work in progress, and
// only a change into a card that wants the person is said aloud.
import { describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import type { LaneStatus } from "./lane";
import { laneMarkOf } from "./laneMark";
import { cardNews, ownerCardOf, sayAgain, type CardKind } from "./ownerCard";

const STATES: LaneStatus[] = ["needs_you", "working", "failed", "reverted", "checked", "tests_failed", "unconfirmed", "stale", "not_run"];

describe("a card", () => {
  it("is in the tone the lane's own mark is drawn in, for every state, seen or not", () => {
    for (const status of STATES) {
      for (const notLooked of [false, true]) {
        const mark = laneMarkOf(status, notLooked);
        const card = ownerCardOf({ status, notLooked });
        expect(card.tone, status).toBe(mark.tone);
        expect(card.pulses, status).toBe(mark.pulses);
        expect(card.notLooked, status).toBe(mark.notLooked);
      }
    }
  });

  it("says each state in the flow's words for an owner", () => {
    const said = Object.fromEntries(STATES.map((status) => [status, t(ownerCardOf({ status }).state)]));
    expect(said).toEqual({
      needs_you: "Needs you",
      working: "Building",
      failed: "Kit stopped",
      reverted: "Taken back",
      checked: "Ready for you",
      tests_failed: "A check failed",
      unconfirmed: "Ready for you",
      stale: "Ready for you",
      not_run: "Ready for you",
    });
  });

  it("has one sentence for every kind, in every language, and no key stands in for a missing one", () => {
    const kinds: CardKind[] = ["building", "needs", "ready", "check", "stopped", "back", "done"];
    try {
      for (const lang of LANGS) {
        setLang(lang);
        for (const kind of kinds) {
          for (const key of [`room.state.${kind}`, `room.line.${kind}`] as const) {
            expect(t(key), `${lang} ${key}`).not.toBe(key);
            expect(t(key).trim(), `${lang} ${key}`).not.toBe("");
          }
        }
      }
    } finally {
      setLang("en");
    }
  });

  it("has the primary button only while it wants the person: it asks, Kit finished, a check failed or Kit stopped", () => {
    const primary = Object.fromEntries(STATES.map((status) => [status, ownerCardOf({ status }).primary]));
    expect(primary).toEqual({ needs_you: true, working: false, failed: true, reverted: false, checked: true, tests_failed: true, unconfirmed: true, stale: true, not_run: true });
  });

  it("never has the primary button once it settled, since the person dealt with it or left it", () => {
    for (const status of STATES) expect(ownerCardOf({ status }, "settled").primary, status).toBe(false);
    // a lane in any other place keeps what its state says
    expect(ownerCardOf({ status: "needs_you" }, "pinned").primary).toBe(true);
    expect(ownerCardOf({ status: "checked" }, "normal").primary).toBe(true);
  });

  it("is Done once its request merged, in the ok tone, unless Kit is at work on it again or it asks", () => {
    const done = ownerCardOf({ status: "checked", merged: true });
    expect(done).toMatchObject({ kind: "done", tone: "ok", state: "room.state.done", primary: false });
    expect(ownerCardOf({ status: "tests_failed", merged: true }).kind).toBe("done");
    expect(ownerCardOf({ status: "working", merged: true }).kind).toBe("building");
    expect(ownerCardOf({ status: "needs_you", merged: true }).kind).toBe("needs");
  });

  it("carries progress only while Kit builds, so a finished card never reads 5 of 5", () => {
    const progress = { done: 3, total: 5 };
    expect(ownerCardOf({ status: "working", progress }).progress).toEqual(progress);
    expect(ownerCardOf({ status: "working" }).progress).toBeNull();
    for (const status of STATES.filter((s) => s !== "working")) expect(ownerCardOf({ status, progress }).progress, status).toBeNull();
  });
});

describe("what a screen reader is told", () => {
  const was = (entries: [string, CardKind][]) => new Map(entries);

  it("is a card that turned into one that wants the person, by its title", () => {
    expect(cardNews(was([["a", "building"]]), [{ id: "a", title: "Order form", kind: "ready" }])).toEqual({ key: "room.news.ready", title: "Order form" });
    expect(cardNews(was([["a", "building"]]), [{ id: "a", title: "Order form", kind: "needs" }])).toEqual({ key: "room.news.needs", title: "Order form" });
    expect(cardNews(was([["a", "building"]]), [{ id: "a", title: "Order form", kind: "check" }])).toEqual({ key: "room.news.check", title: "Order form" });
    expect(cardNews(was([["a", "building"]]), [{ id: "a", title: "Order form", kind: "stopped" }])).toEqual({ key: "room.news.stopped", title: "Order form" });
    expect(t("room.news.ready", { title: "Order form" })).toBe("Order form is ready for you");
  });

  it("is nothing when a card stays as it was, turns into one that does not want the person, or is new to the list", () => {
    expect(cardNews(was([["a", "ready"]]), [{ id: "a", title: "A", kind: "ready" }])).toBeNull();
    expect(cardNews(was([["a", "needs"]]), [{ id: "a", title: "A", kind: "building" }])).toBeNull();
    expect(cardNews(was([["a", "ready"]]), [{ id: "a", title: "A", kind: "done" }])).toBeNull();
    // opening the room, or a lane that has just started, reads nothing out
    expect(cardNews(was([]), [{ id: "a", title: "A", kind: "needs" }])).toBeNull();
  });

  it("is the last such change in the list's order when two change at once, since a polite region says one thing at a time", () => {
    const news = cardNews(
      was([
        ["a", "building"],
        ["b", "building"],
      ]),
      [
        { id: "a", title: "Order form", kind: "ready" },
        { id: "b", title: "Shop page", kind: "needs" },
      ],
    );
    expect(news).toEqual({ key: "room.news.needs", title: "Shop page" });
  });

  it("is said again when the same card wants the person a second time: the region's text changes by a space no one hears", () => {
    const words = "Order form is ready for you";
    const once = sayAgain("", words);
    expect(once).toBe(words);
    const twice = sayAgain(once, words);
    expect(twice).not.toBe(once);
    expect(twice.trim()).toBe(words);
    // and a third time back again, so the text changes every time
    expect(sayAgain(twice, words)).toBe(once);
    // other news is put in as it is
    expect(sayAgain(twice, "Shop page needs you")).toBe("Shop page needs you");
  });
});
