import { describe, expect, it } from "vitest";
import { proposeFromWords } from "./routineWords";

const ZONE = "Asia/Bangkok";
const read = (words: string) => proposeFromWords(words, ZONE);

describe("Practice's reading of a routine from the owner's words (item 237t)", () => {
  it("reads how often, when and what, and names the routine with the owner's own words", () => {
    expect(read("  Every Friday at 4pm, post where tomorrow's market stall will be ")).toEqual({ ok: true, proposal: {
      name: "Every Friday at 4pm, post where tomorrow's market stall will be", action: "send",
      trigger: { kind: "weekly", weekdays: [5], at: "16:00" }, when: "Every Friday at 16:00", timeZone: ZONE, asksFirst: true } });
    expect(read("Every morning summarise yesterday's orders")).toMatchObject({ ok: true, proposal: {
      action: "brief", trigger: { kind: "daily", at: "09:00" }, asksFirst: false } });
    expect(read("Weekdays at 8:30 draft a post")).toMatchObject({ ok: true, proposal: {
      action: "draft", trigger: { kind: "weekly", weekdays: [1, 2, 3, 4, 5], at: "08:30" } } });
    expect(read("On the 1st of each month at 10 send the invoice reminders")).toMatchObject({ ok: true, proposal: {
      action: "send", trigger: { kind: "monthly", day: 1, at: "10:00" } } });
    expect(read("On the last day of the month write a report")).toMatchObject({ ok: true, proposal: {
      action: "draft", trigger: { kind: "monthly", day: "last", at: "09:00" } } });
    expect(read("Every night reply to order questions")).toMatchObject({ ok: true, proposal: {
      action: "reply", trigger: { kind: "window", from: "22:00", to: "08:00" }, when: "Every night after 22:00", asksFirst: true } });
    // An explicit time starts the night there, and an invalid one is unclear, never the default window.
    expect(read("Every night at 21:00 reply to order questions")).toMatchObject({ ok: true, proposal: {
      trigger: { kind: "window", from: "21:00", to: "08:00" } } });
    expect(read("Every night at 27 reply to order questions")).toEqual({ ok: false, reason: "unclear_when" });
    // A ratio in the task is no clock, and a time after "until" is the night's end, not its start (CodeRabbit on #939).
    expect(read("Every night reply to 1:1 messages")).toMatchObject({ ok: true, proposal: {
      trigger: { kind: "window", from: "22:00", to: "08:00" } } });
    expect(read("Every night until 6am reply to orders")).toMatchObject({ ok: true, proposal: {
      trigger: { kind: "window", from: "22:00", to: "06:00" } } });
    expect(read("Every night at 21:00 until 6am reply to orders")).toMatchObject({ ok: true, proposal: {
      trigger: { kind: "window", from: "21:00", to: "06:00" } } });
    expect(read("Every night until 27 reply to orders")).toEqual({ ok: false, reason: "unclear_when" });
    // The whole endpoint is read: a malformed one is unclear, and valid "6" and "6:00" are accepted (CodeRabbit on #964)
    expect(read("Every night until 6:999 reply to orders")).toEqual({ ok: false, reason: "unclear_when" });
    expect(read("Every night until 6 reply to orders")).toMatchObject({ ok: true, proposal: { trigger: { kind: "window", from: "22:00", to: "06:00" } } });
    expect(read("Every night until 6:00 reply to orders")).toMatchObject({ ok: true, proposal: { trigger: { kind: "window", from: "22:00", to: "06:00" } } });
    // only a clock before "until" can start the night
    expect(read("Every night until 6am reply to orders at 9pm")).toMatchObject({ ok: true, proposal: { trigger: { kind: "window", from: "22:00", to: "06:00" } } });
    expect(read("Every Monday and Thursday at 12am answer reviews")).toMatchObject({ ok: true, proposal: {
      trigger: { kind: "weekly", weekdays: [1, 4], at: "00:00" } } });
  });

  it("keeps the ask on every routine that replies, sends, pays or deletes", () => {
    for (const [words, action] of [["Every day at 9 reply to messages", "reply"], ["Every day at 9 send the report", "send"],
      ["Every day at 9 pay the supplier", "pay"], ["Every day at 9 delete old drafts", "delete"]] as const) {
      expect(read(words)).toMatchObject({ ok: true, proposal: { action, asksFirst: true } });
    }
  });

  it("says what it could not read, never a guess", () => {
    expect(read("")).toEqual({ ok: false, reason: "empty" });
    expect(read("   ")).toEqual({ ok: false, reason: "empty" });
    expect(read("Post the new arrivals")).toEqual({ ok: false, reason: "unclear_when" });
    expect(read("Every day at 27 post")).toEqual({ ok: false, reason: "unclear_when" });
    expect(read("Every day at 13pm post")).toEqual({ ok: false, reason: "unclear_when" });
    expect(read("On the 31st of each month send it")).toEqual({ ok: false, reason: "unclear_when" });
    expect(read("Every day at 9 think about things")).toEqual({ ok: false, reason: "unclear_what" });
    expect(read("毎朝9時に昨日の注文をまとめて")).toEqual({ ok: false, reason: "unclear_when" });
  });

  it("takes 80 characters, as the package takes a name, and refuses 81", () => {
    const base = "Every day at 9 post ";
    const at80 = base + "x".repeat(80 - base.length);
    expect(read(at80)).toMatchObject({ ok: true, proposal: { name: at80 } });
    expect(read(`${at80}x`)).toEqual({ ok: false, reason: "too_long" });
    // Counted in code points, as the package counts a name: an emoji is one, though it is two UTF-16 units.
    expect(read(base + "🙂".repeat(60))).toMatchObject({ ok: true });
    expect(read(base + "🙂".repeat(61))).toEqual({ ok: false, reason: "too_long" });
  });
});
