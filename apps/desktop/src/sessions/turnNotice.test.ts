// Item 216b: what a turn's end, kept by the core, says outside the window. The rules for showing it stay `noteFor`'s; this only
// picks the event it is said as.
import { expect, test } from "vitest";
import { heldByCore, noticeEvent } from "./turnNotice";

test("a finished turn says what the agent last said, and one with nothing said says nothing", () => {
  expect(noticeEvent({ outcome: "done", text: "All three files are fixed." }, false)).toEqual({ event: "message", text: "All three files are fixed." });
  expect(noticeEvent({ outcome: "done", text: "  " }, true)).toBeNull();
  expect(noticeEvent({ outcome: "done" }, true)).toBeNull();
});

test("a failed turn says its error to a person who asked to hear of errors, and otherwise what the agent last said", () => {
  expect(noticeEvent({ outcome: "error", error: "API Error: 529 overloaded", text: "Trying." }, true)).toEqual({ event: "turn.end", outcome: "error", error: "API Error: 529 overloaded" });
  expect(noticeEvent({ outcome: "error", error: "API Error: 529 overloaded", text: "Trying." }, false)).toEqual({ event: "message", text: "Trying." });
  expect(noticeEvent({ outcome: "error" }, true)).toEqual({ event: "turn.end", outcome: "error" });
  expect(noticeEvent({ outcome: "error" }, false)).toBeNull();
});

test("a turn the person stopped says nothing", () => {
  expect(noticeEvent({ outcome: "interrupted", text: "Half way." }, true)).toBeNull();
});

test("only a numbered message or turn end of a host that gives notices is held by the core", () => {
  expect(heldByCore({ event: "message", text: "x", chat_seq: 3 }, true)).toBe(true);
  expect(heldByCore({ event: "turn.end", outcome: "done", chat_seq: 4 }, true)).toBe(true);
  expect(heldByCore({ event: "message", text: "x", chat_seq: 3 }, false)).toBe(false);
  expect(heldByCore({ event: "message", text: "x" }, true)).toBe(false);
  expect(heldByCore({ event: "approval.request", request_id: "r", chat_seq: 5 }, true)).toBe(false);
});
