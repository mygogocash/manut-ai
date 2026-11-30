import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { computerWords } from "../chat/cards/computerCard";
import { answeringOnSend, awaitingFirstToken } from "../chat/parts/Typing";
import { LANGS, setLang } from "../i18n";
import { initialState, reduce, selectTimeline } from "../state/store";

const text = fc.string({ unit: "binary", maxLength: 80 });
const now = fc.integer({ min: 1_000_000_000_000, max: 2_000_000_000_000 });
afterEach(() => setLang("en"));

describe("exact computer cards and Connected progress properties", () => {
  it("keeps every generated app, control, window and replacement text whole in every language (87, 92)", () => {
    fc.assert(fc.property(text, text, text, text, fc.integer({ min: 1, max: 1_000_000 }), (app, control, window, value, count) => {
      for (const language of LANGS) {
        setLang(language);
        const replacement = `first\n${value}\nsk-live-${"X".repeat(36)}`;
        const shown = computerWords({ act: "replace", app, control, window, text: replacement, replaces: count });
        expect(shown.title).toContain(app);
        expect(shown.title).toContain(control);
        expect(shown.title).toContain(String(count));
        for (const original of [app, control, window, replacement]) expect(shown.lines).toContain(original);
        expect(shown.title).not.toBe(computerWords({ act: "set", app, control, text: replacement }).title);
      }
    }), propertyOptions);
  });

  it("shows writing only while a generated local message is actually on its way (fix/connected-answering)", () => {
    fc.assert(fc.property(text, now, fc.integer({ min: 0, max: 10_000 }), (value, sentAt, delay) => {
      const send = (id: string, held?: true) => reduce(initialState(), {
        type: "local.user", bot: "buddy", id, text: value, now: sentAt, ...(held ? { held } : {}),
      });
      const state = send("local-property");
      expect(answeringOnSend(state.chats.buddy)).toBe(true);
      expect(answeringOnSend(send("history-property").chats.buddy)).toBe(false);
      expect(answeringOnSend(send("local-held", true).chats.buddy)).toBe(false);
      const received = reduce(state, { type: "send.ok", bot: "buddy", id: "local-property", now: sentAt + delay });
      const refused = reduce(state, { type: "send.failed", bot: "buddy", id: "local-property", error: "Refused by the generated stand-in." });
      for (const ended of [received, refused]) expect(answeringOnSend(ended.chats.buddy)).toBe(false);
      const started = reduce(state, { type: "event", ev: { event: "turn.start", bot: "buddy" }, now: sentAt + delay });
      expect(answeringOnSend(started.chats.buddy)).toBe(false);
      expect(awaitingFirstToken(started.chats.buddy)).toBe(true);
    }), propertyOptions);
  });

  it("counts a generated response from send time but never accepts an implausible clock (fix/connected-no-model-menu)", () => {
    fc.assert(fc.property(now, fc.integer({ min: 0, max: 1_200_000 }), fc.boolean(),
      fc.integer({ min: 0, max: 10_000 }), (receivedAt, distance, future, duration) => {
        const beganAt = receivedAt + (future ? distance : -distance);
        const expected = !future && distance <= 600_000 ? beganAt : receivedAt;
        const started = reduce(initialState(), { type: "event", ev: { event: "turn.start", bot: "buddy", since: beganAt }, now: receivedAt });
        const ended = reduce(started, { type: "event", ev: { event: "turn.end", bot: "buddy", outcome: "done" }, now: receivedAt + duration });
        const turn = selectTimeline(ended, "buddy").flatMap((i) => i.kind === "activity" ? [i.turn] : [])[0];
        expect(turn?.startedAt).toBe(expected);
        expect(turn?.endedAt).toBe(receivedAt + duration);
        expect(turn!.endedAt! - turn!.startedAt).toBeGreaterThanOrEqual(0);
      }), propertyOptions);
  });
});
