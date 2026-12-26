// Change and Ask again on an approval card (item 237n), through the app's own store on the Practice runtime, whose scripted reply ask
// is an approval-core request revised by `reviseTransition` and decided at the revision an answer names. Every case records the
// requests that reached the runtime, so "nothing was sent" is counted, not assumed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import { ASK_WORDS_MAX } from "../../lib/askWords";
import { MockHost, MockRuntime } from "../../runtime/mock";
import { REPLY_ASK_LIFETIME_MS } from "../../runtime/mock/host";
import { APPROVAL_SEED } from "../../runtime/mock/seed";
import { createStore, selectAsks, type ApprovalItem } from "../../state/store";
import { askAgainOutcome, changeAndSettle, settleApprovalOutcome } from "./respond";

const NEW_WORDS = "Your logo files will arrive on Friday at 9.";

/** Nam's scripted reply ask waiting on the Practice runtime, with every request the app made recorded by op. `fail` makes the next
 *  request of an op reject as a lost reply would, after it reached the runtime. */
async function waiting() {
  const runtime = new MockRuntime(new MockHost());
  const sent: { op: string; params: Record<string, unknown> }[] = [];
  const lose = new Set<string>();
  const request = runtime.request.bind(runtime);
  runtime.request = (async (op: string, params?: unknown) => {
    sent.push({ op, params: params as Record<string, unknown> });
    const out = await request(op as never, params as never);
    if (lose.delete(op)) throw { code: "disconnected", message: "the reply was lost" };
    return out;
  });
  const store = createStore(runtime, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  await store.actions.selectBot("nam");
  const asked = store.actions.send("/approve");
  await vi.advanceTimersByTimeAsync(2_000);
  await asked;
  const item = selectAsks(store.getState())[0].item as ApprovalItem;
  const card = () => store.getState().chats.nam.items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === item.id)!;
  const ops = (op: string) => sent.filter((s) => s.op === op);
  const said = () => store.getState().chats.nam.items.filter((i) => i.kind === "assistant").map((i) => (i as { text: string }).text);
  return { runtime, store, item, card, ops, said, lose };
}

beforeEach(() => {
  setLang("en");
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("Change, then Save and send", () => {
  it("revises the ask by approval-core's rule and sends the new words, never the first", async () => {
    const { store, item, card, ops, said } = await waiting();
    expect(item).toMatchObject({ words: APPROVAL_SEED.words, revision: 1, askAgain: true });
    const out = await changeAndSettle(store, "nam", { ...item, revision: 1 }, `  ${NEW_WORDS}  `, { from: "card" });
    expect(out).toEqual({ kind: "accepted", choice: "once" });
    // the words went trimmed, from the revision the card showed, and the answer named the revision they made
    expect(ops("approval.revise").map((s) => s.params)).toEqual([{ bot: "nam", request_id: item.request_id, revision: 1, words: NEW_WORDS }]);
    expect(ops("approval.respond").map((s) => s.params)).toEqual([{ bot: "nam", request_id: item.request_id, choice: "once", revision: 2 }]);
    expect(card()).toMatchObject({ resolved: "once", revision: 2, words: NEW_WORDS, command: APPROVAL_SEED.commandOf(NEW_WORDS) });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(said().at(-1)).toBe(APPROVAL_SEED.done("once", NEW_WORDS));
    expect(said().some((s) => s.includes(APPROVAL_SEED.words))).toBe(false);
  });

  it("sends once when Save and send is pressed twice, and a replay afterwards sends nothing", async () => {
    const { store, item, ops } = await waiting();
    const first = changeAndSettle(store, "nam", { ...item, revision: 1 }, NEW_WORDS, { from: "card" });
    const second = changeAndSettle(store, "nam", { ...item, revision: 1 }, NEW_WORDS, { from: "card" });
    expect(await first).toEqual({ kind: "accepted", choice: "once" });
    expect(await second).toMatchObject({ kind: "elsewhere", how: "decided", choice: "once" });
    expect(await changeAndSettle(store, "nam", { ...item, revision: 1 }, NEW_WORDS, { from: "card" })).toMatchObject({ kind: "elsewhere", how: "decided" });
    expect(ops("approval.revise")).toHaveLength(1);
    expect(ops("approval.respond")).toHaveLength(1);
  });

  it("is refused with nothing sent when the ask was changed elsewhere since Change opened", async () => {
    const { runtime, store, item, card, ops } = await waiting();
    // another window changed it first, from the same revision
    await runtime.request("approval.revise", { bot: "nam", request_id: item.request_id, revision: 1, words: "Other words." });
    expect(card()).toMatchObject({ revision: 2, words: "Other words." });
    const before = ops("approval.revise").length;
    const out = await changeAndSettle(store, "nam", { ...item, revision: 1 }, NEW_WORDS, { from: "card" });
    expect(out).toEqual({ kind: "refused", why: "stale_view", words: "This ask changed while you were editing. Your words are still here. Look at it again before you send" });
    expect(ops("approval.revise")).toHaveLength(before);
    expect(ops("approval.respond")).toHaveLength(0);
    expect(card()).toMatchObject({ revision: 2, words: "Other words." });
    expect(card().resolved).toBeUndefined();
  });

  it("is refused by the runtime when the ask moved on between the check and the revise", async () => {
    const { runtime, store, item, card, ops } = await waiting();
    // the card still shows revision 1 when the press is judged; the runtime has moved on by the time the revise reaches it
    const request = runtime.request.bind(runtime);
    let raced = false;
    runtime.request = (async (op: string, params?: unknown) => {
      if (op === "approval.revise" && !raced) {
        raced = true;
        await request("approval.revise", { bot: "nam", request_id: item.request_id, revision: 1, words: "Other words." });
      }
      return request(op as never, params as never);
    });
    const out = await changeAndSettle(store, "nam", { ...item, revision: 1 }, NEW_WORDS, { from: "card" });
    expect(out).toMatchObject({ kind: "refused", why: "stale_view" });
    expect(ops("approval.respond")).toHaveLength(0);
    expect(card()).toMatchObject({ revision: 2, words: "Other words." });
  });

  it("is refused with nothing sent once the ask has timed out", async () => {
    const { store, item, card, ops } = await waiting();
    await vi.advanceTimersByTimeAsync(REPLY_ASK_LIFETIME_MS);
    expect(card().expired).toBe("timeout");
    expect(await changeAndSettle(store, "nam", { ...item, revision: 1 }, NEW_WORDS, { from: "card" })).toMatchObject({ kind: "elsewhere", how: "ended", words: "Timed out" });
    expect(ops("approval.revise")).toHaveLength(0);
    expect(ops("approval.respond")).toHaveLength(0);
  });

  it("answers nothing when the person may no longer answer once the new words were taken, and says why", async () => {
    const { store, item, card, ops } = await waiting();
    // asked before the revise and again before the answer
    const barred = vi.fn<() => string | null>().mockReturnValueOnce(null).mockReturnValue("Outside your usual hours.");
    const out = await changeAndSettle(store, "nam", { ...item, revision: 1 }, NEW_WORDS, { from: "card", barred });
    expect(out).toEqual({ kind: "refused", why: "not_allowed", words: "Outside your usual hours." });
    expect(ops("approval.revise")).toHaveLength(1);
    expect(ops("approval.respond")).toHaveLength(0);
    expect(card()).toMatchObject({ revision: 2, words: NEW_WORDS });
    expect(card().resolved).toBeUndefined();
  });

  it("answers nothing when the revise's reply was lost, and says it could not confirm", async () => {
    const { store, item, ops, lose } = await waiting();
    lose.add("approval.revise");
    const out = await changeAndSettle(store, "nam", { ...item, revision: 1 }, NEW_WORDS, { from: "card" });
    expect(out).toEqual({ kind: "unknown", words: "We could not confirm the change. Look at the ask again before you answer" });
    expect(ops("approval.revise")).toHaveLength(1);
    expect(ops("approval.respond")).toHaveLength(0);
  });

  it("refuses empty words and words past the limit before anything goes, and takes words at the limit", async () => {
    const { store, item, ops } = await waiting();
    expect(await changeAndSettle(store, "nam", { ...item, revision: 1 }, "   ", { from: "card" })).toMatchObject({ kind: "refused", words: "Write the words to send first" });
    expect(await changeAndSettle(store, "nam", { ...item, revision: 1 }, "x".repeat(ASK_WORDS_MAX + 1), { from: "card" })).toMatchObject({ kind: "refused", words: `Keep the words to ${ASK_WORDS_MAX} characters` });
    expect(ops("approval.revise")).toHaveLength(0);
    expect(await changeAndSettle(store, "nam", { ...item, revision: 1 }, "x".repeat(ASK_WORDS_MAX), { from: "card" })).toEqual({ kind: "accepted", choice: "once" });
  });

  it("refuses an Approve given to the first words once they were changed", async () => {
    const { runtime, store, item, ops } = await waiting();
    await runtime.request("approval.revise", { bot: "nam", request_id: item.request_id, revision: 1, words: NEW_WORDS });
    // the card as it was drawn before the change: the press is refused before anything goes
    expect(await settleApprovalOutcome(store, "nam", item, "once", undefined, { from: "card" })).toMatchObject({ kind: "refused", why: "stale_view" });
    expect(ops("approval.respond")).toHaveLength(0);
    // and the runtime, asked directly without a revision (the first words), refuses it as changed
    await expect(runtime.request("approval.respond", { bot: "nam", request_id: item.request_id, choice: "once" })).rejects.toMatchObject({ code: "changed" });
    await expect(runtime.request("approval.respond", { bot: "nam", request_id: item.request_id, choice: "once", revision: 1 })).rejects.toMatchObject({ code: "changed" });
  });
});

describe("the runtime's revise", () => {
  it("refuses a stale revision, bad words and a revise of a settled ask", async () => {
    const { runtime, item } = await waiting();
    const revise = (revision: number, words: string) => runtime.request("approval.revise", { bot: "nam", request_id: item.request_id, revision, words });
    await expect(revise(1, "x".repeat(ASK_WORDS_MAX + 1))).rejects.toMatchObject({ code: "bad_request" });
    await expect(revise(1, " ")).rejects.toMatchObject({ code: "bad_request" });
    expect(await revise(1, NEW_WORDS)).toEqual({ revision: 2, words: NEW_WORDS, command: APPROVAL_SEED.commandOf(NEW_WORDS) });
    await expect(revise(1, "Again.")).rejects.toMatchObject({ code: "changed" });
    await runtime.request("approval.respond", { bot: "nam", request_id: item.request_id, choice: "once", revision: 2 });
    await expect(revise(2, "Late.")).rejects.toMatchObject({ code: "not_found" });
    await expect(runtime.request("approval.revise", { bot: "pim", request_id: item.request_id, revision: 2, words: "Wrong chat." })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Ask again", () => {
  it("has the member prepare a new ask under a new id, and leaves the old one timed out", async () => {
    const { store, item, card, ops } = await waiting();
    await vi.advanceTimersByTimeAsync(REPLY_ASK_LIFETIME_MS);
    expect(card().expired).toBe("timeout");
    const first = askAgainOutcome(store, "nam", card());
    const twice = askAgainOutcome(store, "nam", card());
    const out = await first;
    expect(await twice).toEqual(out);
    expect(out.kind).toBe("asked");
    const fresh = out.kind === "asked" ? out.requestId : "";
    expect(fresh).not.toBe(item.request_id);
    expect(ops("approval.ask_again")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    const asks = store.getState().chats.nam.items.filter((i): i is ApprovalItem => i.kind === "approval");
    expect(asks.map((a) => [a.request_id, a.expired ?? "waiting"])).toEqual([
      [item.request_id, "timeout"],
      [fresh, "waiting"],
    ]);
    expect(asks[1]).toMatchObject({ words: APPROVAL_SEED.words, revision: 1 });
    // asked again for the same old ask later (a retry after a lost reply), the runtime gives the same new ask and makes no other
    expect(await askAgainOutcome(store, "nam", card())).toEqual({ kind: "asked", requestId: fresh });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(store.getState().chats.nam.items.filter((i) => i.kind === "approval")).toHaveLength(2);
  });

  it("asks again in the words the ask had last", async () => {
    const { runtime, store, item, card } = await waiting();
    await runtime.request("approval.revise", { bot: "nam", request_id: item.request_id, revision: 1, words: NEW_WORDS });
    await vi.advanceTimersByTimeAsync(REPLY_ASK_LIFETIME_MS);
    const out = await askAgainOutcome(store, "nam", card());
    await vi.advanceTimersByTimeAsync(1_000);
    const fresh = store.getState().chats.nam.items.find((i): i is ApprovalItem => i.kind === "approval" && out.kind === "asked" && i.request_id === out.requestId);
    expect(fresh).toMatchObject({ words: NEW_WORDS, revision: 1, command: APPROVAL_SEED.commandOf(NEW_WORDS) });
  });

  it("is refused with nothing asked while the chat is busy, and is not offered on a waiting ask", async () => {
    const { store, card, ops } = await waiting();
    expect(await askAgainOutcome(store, "nam", card())).toEqual({ kind: "refused", words: "This one cannot be asked again" });
    expect(ops("approval.ask_again")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(REPLY_ASK_LIFETIME_MS);
    const busy = store.actions.send("hello");
    await vi.advanceTimersByTimeAsync(50);
    expect(await askAgainOutcome(store, "nam", card())).toEqual({ kind: "refused", words: "This chat is busy. Try again once it is free" });
    await vi.advanceTimersByTimeAsync(3_000);
    await busy;
    expect(store.getState().chats.nam.items.filter((i) => i.kind === "approval")).toHaveLength(1);
  });
});
