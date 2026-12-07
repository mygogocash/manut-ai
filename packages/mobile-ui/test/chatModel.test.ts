// The chat screen's rules apart from its drawing (src/chat/model.ts, item 338): how answers are drawn, which chat is the
// companion, and the honest receipt of a message the person sent, which never claims it was seen.
import type { MessageView } from "@manut/machine-client";
import { describe, expect, it } from "vitest";
import { answerStyle, finalRefusal, isCompanion, landed, receiptOf, reconcile, reconciledKeys, stillOutgoing, threadReceipt, withReceipt, type Outgoing } from "../src/chat/model";

const mine = (id: string, text: string): MessageView => ({ id, role: "user", text, ts: 1 });
const theirs = (id: string, text: string): MessageView => ({ id, role: "assistant", text, ts: 1 });
const out = (key: number, text: string, receipt: Outgoing["receipt"], before: string[] = []): Outgoing => ({ key, text, receipt, before: new Set(before) });

describe("how a chat's answers are drawn (Gate G7)", () => {
  it("is in bubbles in the companion, and full width in a task or code chat", () => {
    expect(answerStyle(true)).toBe("bubble");
    expect(answerStyle(false)).toBe("flat");
  });
});

describe("the companion", () => {
  it("is Manut's own conversation, and no member's task or coding lane", () => {
    expect(isCompanion("buddy")).toBe(true);
    expect(isCompanion("manut")).toBe(true);
    expect(isCompanion("agent:7")).toBe(false);
    expect(isCompanion("launch")).toBe(false);
    expect(isCompanion("kit")).toBe(false);
  });
});

describe("a receipt", () => {
  it("is Queued once the Mac took the message, and Didn't send when it refused it or did not answer", () => {
    expect(receiptOf({ t: "done" })).toBe("queued");
    expect(receiptOf({ t: "refused", reason: "level" })).toBe("failed");
    expect(receiptOf(null)).toBe("failed");
    expect(receiptOf(undefined)).toBe("failed");
  });

  it("changes for the one message it belongs to", () => {
    const list = [out(0, "a", "sending"), out(1, "b", "sending")];
    expect(withReceipt(list, 1, "queued").map((o) => o.receipt)).toEqual(["sending", "queued"]);
  });
});

describe("a refusal sending again cannot change (item 342)", () => {
  it("is the Mac's level, a passkey not given or not accepted, and a Mac that forgot this phone; never a missed answer", () => {
    for (const note of ["level", "passkey_failed", "passkey_refused", "forgotten"]) expect(finalRefusal(note)).toBe(true);
    for (const note of ["no_answer", "late", "busy", "in_use", "done", null, undefined]) expect(finalRefusal(note)).toBe(false);
  });
});

describe("a message the chat now holds", () => {
  it("has landed when one of the person's messages with its words was not there when it was sent", () => {
    expect(landed(out(0, "Ship it", "queued", ["m1"]), [mine("m1", "Ship it")])).toBe(false);
    expect(landed(out(0, "Ship it", "queued", ["m1"]), [mine("m1", "Ship it"), mine("m2", "Ship it")])).toBe(true);
    expect(landed(out(0, "Ship it", "queued"), [theirs("m2", "Ship it")])).toBe(false);
    expect(landed(out(0, " Ship it \n", "queued"), [mine("m2", "Ship it")])).toBe(true);
  });

  it("carries no receipt any more, even one this phone took for lost, so Try again is never offered for it", () => {
    const list = [out(0, "first", "queued"), out(1, "second", "failed"), out(2, "third", "sending"), out(3, "fourth", "failed")];
    const left = stillOutgoing(list, [mine("m1", "first"), mine("m2", "second")]);
    expect(left.map((o) => o.text)).toEqual(["third", "fourth"]);
  });

  it("matches each arriving message to at most one send, so a failed twin keeps its Try again", () => {
    const list = [out(0, "continue", "queued"), out(1, "continue", "failed")];
    expect(stillOutgoing(list, [mine("m1", "continue")]).map((o) => o.key)).toEqual([1]);
    expect([...reconciledKeys(list, [mine("m1", "continue")])]).toEqual([0]);
    expect(stillOutgoing(list, [mine("m1", "continue"), mine("m2", "continue")])).toEqual([]);
  });

  it("keeps a message claimed by a send that was then dropped from answering that send's failed twin", () => {
    const list = [out(0, "continue", "queued"), out(1, "continue", "failed")];
    const held = [mine("m1", "continue")];
    const claimed = new Set(reconcile(list, held).values());
    const left = list.filter((o) => o.key !== 0);
    expect(stillOutgoing(left, held).length).toBe(0);
    expect(stillOutgoing(left, held, claimed).map((o) => o.key)).toEqual([1]);
    expect(stillOutgoing(left, [...held, mine("m2", "continue")], claimed)).toEqual([]);
  });
});

describe("what the Mac says of the person's newest message in the chat (item 343b)", () => {
  it("is Seen only with the Mac's read acknowledgement, Queued only while it says its agent holds it, and else nothing", () => {
    expect(threadReceipt([{ ...mine("a", "one"), seenAt: 5 }, theirs("b", "ok")], [])).toEqual({ id: "a", receipt: "seen" });
    expect(threadReceipt([{ ...mine("a", "one"), seenAt: 5 }, { ...mine("c", "two"), queued: true }], [])).toEqual({ id: "c", receipt: "queued" });
    expect(threadReceipt([{ ...mine("a", "one"), seenAt: 5 }, mine("c", "two")], [])).toBeNull();
    expect(threadReceipt([theirs("b", "ok")], [])).toBeNull();
  });

  it("waits while a message of this phone's is still on its way, whose own receipt is the newer word", () => {
    expect(threadReceipt([{ ...mine("a", "one"), seenAt: 5 }], [out(1, "two", "sending")])).toBeNull();
  });

  it("counts one sent with a file as arrived only when the chat's message names a file", () => {
    const sent: Outgoing = { ...out(1, "see", "queued"), file: { name: "a.txt", text: "x" } };
    expect(landed(sent, [mine("m", "see")])).toBe(false);
    expect(landed(sent, [{ ...mine("m", "see"), files: [{ name: "a.txt" }] }])).toBe(true);
  });

  it("answers a file sent with no words only by a message with no words that names a file (item 343c)", () => {
    const file = { ...out(0, "", "queued", ["m0"]), file: { name: "a.txt", text: "x" } };
    const wordless = { ...mine("m1", ""), files: [{ name: "a.txt" }] };
    expect([...reconciledKeys([file], [mine("m1", "")])]).toEqual([]);
    expect([...reconciledKeys([file], [mine("m1", "hello")])]).toEqual([]);
    expect([...reconciledKeys([file], [wordless])]).toEqual([0]);
  });

  it("takes a file the Mac refused as final", () => {
    expect(finalRefusal("bad_file")).toBe(true);
  });
});
