// How long the member has been silent, and which line that earns (item 324, the flow's "Loading": 10s and 60s).
import { describe, expect, it } from "vitest";
import type { Chat } from "../../state/store";
import { SLOWER_MS, SLOW_MS, silentSince, slowOf } from "./slow";

const chat = (over: Record<string, unknown>) => ({ items: [], turn: null, ...over }) as unknown as Chat;
const turn = (startedAt: number, steps: { endedAt?: number }[] = []) => ({ id: "t1", startedAt, steps, status: "", skills: [], streaming: "" });

describe("slowOf", () => {
  it("is the flow's own times: ten seconds and a minute", () => {
    expect(SLOW_MS).toBe(10_000);
    expect(SLOWER_MS).toBe(60_000);
  });

  it("adds nothing under ten seconds, the sentence from ten, and the two ways out from a minute", () => {
    expect(slowOf(0)).toBe(0);
    expect(slowOf(9_999)).toBe(0);
    expect(slowOf(10_000)).toBe(1);
    expect(slowOf(59_999)).toBe(1);
    expect(slowOf(60_000)).toBe(2);
    expect(slowOf(10 * 60_000)).toBe(2);
  });
});

describe("silentSince", () => {
  it("is the turn's start while it has shown nothing", () => {
    expect(silentSince(chat({ turn: turn(5_000) }))).toBe(5_000);
  });

  it("starts again at the end of the last finished step: a model that works through its tools is not slow", () => {
    expect(silentSince(chat({ turn: turn(5_000, [{ endedAt: 8_000 }, { endedAt: 20_000 }]) }))).toBe(20_000);
  });

  it("is nobody's silence while a step still runs: the member waits on the tool, and the activity line says so", () => {
    expect(silentSince(chat({ turn: turn(5_000, [{ endedAt: 8_000 }, {}]) }))).toBeUndefined();
  });

  it("is the person's message for a runtime that answers on send, in ms, when no turn runs", () => {
    expect(silentSince(chat({ items: [{ kind: "user", id: "local-1", ts: 12, text: "hi" }] }))).toBe(12_000);
  });

  it("is nobody's when the last thing in the chat is not the person's message and no turn runs", () => {
    expect(silentSince(chat({ items: [{ kind: "assistant", id: "a1", ts: 12, text: "hi" }] }))).toBeUndefined();
    expect(silentSince(chat({}))).toBeUndefined();
    expect(silentSince(undefined)).toBeUndefined();
  });
});
