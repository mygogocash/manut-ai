// Which answer carries Regenerate and what it sends again (item 302).
import { describe, expect, it } from "vitest";
import type { TimelineItem } from "../../state/store";
import { regenerateTarget } from "./regenerate";

const user = (id: string, text: string, over: Record<string, unknown> = {}) => ({ kind: "user", id, ts: 1, text, ...over }) as unknown as TimelineItem;
const bot = (id: string, text: string, over: Record<string, unknown> = {}) => ({ kind: "assistant", id, ts: 2, text, ...over }) as unknown as TimelineItem;
const card = { kind: "system", id: "s", ts: 3, text: "note" } as unknown as TimelineItem;

describe("regenerateTarget", () => {
  it("is the last answer, with the person's last message as typed", () => {
    expect(regenerateTarget([user("u1", "first"), bot("a1", "one"), user("u2", "second"), bot("a2", "two")])).toEqual({ answer: "a2", text: "second" });
  });

  it("is the last of several answers to one message, and ignores notes and cards between", () => {
    expect(regenerateTarget([user("u1", "go"), bot("a1", "step one"), card, bot("a2", "step two"), card])).toEqual({ answer: "a2", text: "go" });
  });

  it("is none for an empty chat, a chat with no answer yet, or one that ends with the person's own message", () => {
    expect(regenerateTarget([])).toBeNull();
    expect(regenerateTarget([user("u1", "hi")])).toBeNull();
    expect(regenerateTarget([user("u1", "hi"), bot("a1", "hello"), user("u2", "and?")])).toBeNull();
    expect(regenerateTarget([bot("a1", "welcome")])).toBeNull();
  });

  it("is none when the message cannot be one plain turn to send again", () => {
    for (const over of [
      { error: "offline" },
      { wait: "queued" },
      { held: true },
      { steered: true },
      { steerUnknown: true },
      { files: [{ name: "a.png" }] },
      { kept: [{ name: "receipt.pdf", chars: 1200 }] },
    ]) {
      expect(regenerateTarget([user("u1", "hi", over), bot("a1", "hello")]), JSON.stringify(over)).toBeNull();
    }
    expect(regenerateTarget([user("u1", "hi", { kept: [] }), bot("a1", "hello")])).toEqual({ answer: "a1", text: "hi" });
    expect(regenerateTarget([user("u1", "  "), bot("a1", "hello")])).toBeNull();
  });

  it("is none for an automation's answer, and for an answer with no words", () => {
    expect(regenerateTarget([user("u1", "hi"), bot("a1", "report", { watch: { name: "Daily", ts: 1 } })])).toBeNull();
    expect(regenerateTarget([user("u1", "hi"), bot("a1", "  ")])).toBeNull();
  });
});

describe("the one way round approvals (item 302)", () => {
  it("is sent by `sendAway` in the main chat, which is the typed message's `sendIn` with the Reply there chip off, by `threadSend` in a thread, and by nothing of its own", async () => {
    const { readFileSync } = await import("node:fs");
    const main = readFileSync(new URL("../Chat.tsx", import.meta.url), "utf8");
    const thread = readFileSync(new URL("../../threads/ThreadChat.tsx", import.meta.url), "utf8");
    const timeline = readFileSync(new URL("./Timeline.tsx", import.meta.url), "utf8");
    // the Composer's send and Regenerate's reach the one `sendIn`, so a turn's cards (approval, question) are asked as ever. Regenerate
    // goes by `sendAway`, which is that `sendIn` without the chat box's "Reply there" chip: a replay of words already in the chat is not
    // the next message the chip was set for (item 324). The chip-off behaviour itself is pinned where the store is tested (store.test.ts
    // and steerQueue.test.ts, a replay with a chip set)
    // The box's words go by `sendWords`, which only asks the store whether the box's workspace is still shown (item 375) and then hands
    // them to that same send: it sends nothing of its own and asks for no approval
    expect(main).toContain("onSend={(text, how, _key, shop, _settle, typed) => sendWords(s, shop, () => void s.send(text, how, typed))}");
    expect(main).toContain("onRegenerate={(text) => void s.sendAway(bot.name, text)}");
    // the answer row's Regenerate and a failed turn's Try again are one handler, so neither can take the chip alone
    expect(timeline).toContain("onRegenerate={regen?.answer === it.id ? () => regenerateAnswer(regen) : undefined}");
    // the press is remembered for the "1 / 2" flip and then goes through that same handler, with nothing sent of its own
    expect(timeline).toMatch(/const regenerateAnswer = [^]*?onRegenerate\?\.\(r\.text\);/);
    expect(timeline).toContain("onRetry={end.retry !== undefined && onRegenerate ? () => onRegenerate(end.retry as string) : undefined}");
    const store = readFileSync(new URL("../../state/createStore.ts", import.meta.url), "utf8");
    // the typed message's send is that `sendIn` and nothing more; what became of the message is for a sender who is not in the chat (item 382b)
    expect(store).toMatch(/\n {4}async send\(text, how, mayGive\) \{\n {6}await sendIn\(state\.selectedBot, text, how, true, mayGive\);\n {4}\},\n/);
    const away = store.slice(store.indexOf("async sendAway("), store.indexOf("setReplyTo(chip, bot) {"));
    expect(away).toContain("sendIn(bot, text, undefined, false, mayGive)");
    expect(away).not.toMatch(/guardedSend|bridge|approv\w*\(/);
    // a thread's box has no Reply there chip, so its replay has nothing to leave alone and goes by the thread's own send
    expect(thread).not.toMatch(/reply=|onClearReply|replyTo/);
    expect(thread).toContain("onSend={(text, how, _key, shop, _settle, typed) => sendWords(s, shop, () => void s.threadSend(bot.name, thread, text, how, typed))}");
    expect(thread).toContain("onRegenerate={(text) => void s.threadSend(bot.name, thread, text)}");
    const mine = readFileSync(new URL("./regenerate.ts", import.meta.url), "utf8");
    expect(mine).not.toMatch(/approv\w*\(|bridge|request\(/);
    const words = readFileSync(new URL("../box/sendWords.ts", import.meta.url), "utf8");
    expect(words).toContain("go();");
    expect(words).not.toMatch(/approv\w*\(|bridge|request\(/);
  });
});

describe("regenerateTarget and clarification notes (item 324b, #710)", () => {
  it("offers nothing when the last assistant row is a clarification note", () => {
    expect(regenerateTarget([user("u1", "go"), bot("a1", "one"), user("u2", "go"), bot("clarify-note-r1", "context")])).toBeNull();
  });
});
