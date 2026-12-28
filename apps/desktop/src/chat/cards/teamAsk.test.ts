// What an ask of Manut or a team member is, which words a yes would send, and what the card's main button says (item 380b), as data only.
import { APPROVAL_KINDS } from "@manut/approval-core";
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, type Lang } from "../../i18n";
import type { ApprovalItem } from "../../state/store";
import { actText, goesOut, isTeamAsk, kindText, langOf, messageOf, shownMessage } from "./teamAsk";

const ask = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({
  kind: "approval",
  id: "approval-r1",
  ts: 1_795_396_200,
  request_id: "r1",
  title: "Reply to a customer",
  command: "Send on LINE: “Yes, we do.”",
  choices: ["once", "deny"],
  ...over,
});

afterEach(() => setLang("en"));

describe("isTeamAsk", () => {
  it("is every kind approval-core names, and an ask that carries the words it would send", () => {
    for (const approvalKind of APPROVAL_KINDS) expect(isTeamAsk(ask({ approvalKind })), approvalKind).toBe(true);
    expect(isTeamAsk(ask({ words: "Yes, we do.", revision: 1 }))).toBe(true);
  });

  it("is not a coding agent's ask, one that starts on a plan, one of a kind this build does not know, or one that names nothing", () => {
    expect(isTeamAsk(ask({ command: "git status" }))).toBe(false);
    expect(isTeamAsk(ask({ approvalKind: "refund_partial" }))).toBe(false);
    expect(isTeamAsk(ask({ approvalKind: "command", tool: { kind: "command", line: "git status" } }))).toBe(false);
    expect(isTeamAsk(ask({ words: "Yes", tool: { kind: "other", name: "Send" } }))).toBe(false);
    expect(isTeamAsk(ask({ approvalKind: "command", plan: "1. Tidy the folder" }))).toBe(false);
  });
});

describe("messageOf", () => {
  it("is the ask's own words, or the text its runtime gave for a reply or a message, exactly as they stand", () => {
    expect(messageOf(ask({ words: "  First.\n\n Second. ", revision: 1 }))).toBe("  First.\n\n Second. ");
    expect(messageOf(ask({ approvalKind: "reply", copyText: "Yes, we do." }))).toBe("Yes, we do.");
    expect(messageOf(ask({ approvalKind: "message", copyText: "Your parcel left." }))).toBe("Your parcel left.");
    // the words that can be changed win over the text copied from the first draft
    expect(messageOf(ask({ approvalKind: "reply", words: "New.", revision: 2, copyText: "Old." }))).toBe("New.");
  });

  it("is never taken from the sentence, and is none for an ask read whole, for blank words, or for a kind that sends no message", () => {
    expect(messageOf(ask({ approvalKind: "reply" }))).toBeNull();
    // a browser write's text is its whole sentence: the page, the form and every value, not a message
    expect(messageOf(ask({ approvalKind: "reply", whole: true, copyText: "On the page, type “Yes”." }))).toBeNull();
    expect(messageOf(ask({ words: "  \n ", revision: 1 }))).toBeNull();
    expect(messageOf(ask({ approvalKind: "reply", copyText: "" }))).toBeNull();
    for (const approvalKind of ["money", "command", "payment_confirmation", "public_post"]) expect(messageOf(ask({ approvalKind, copyText: "A title" })), approvalKind).toBeNull();
  });
});

describe("shownMessage", () => {
  it("shows plain words as they are, with nothing to say about them", () => {
    expect(shownMessage("Yes, we do.\nIt takes 2 days.")).toEqual({ text: "Yes, we do.\nIt takes 2 days.", key: false, hidden: false });
  });

  it("never masks a key, because the key would be sent: it says that one may be there", () => {
    const words = "Here it is: API_KEY=made-up-4f9a2c7b1d";
    expect(shownMessage(words)).toEqual({ text: words, key: true, hidden: false });
  });

  it("draws each character that does not show as a visible mark, and says so", () => {
    expect(shownMessage("Pay 100\u202e001 baht")).toEqual({ text: "Pay 100⟨U+202E⟩001 baht", key: false, hidden: true });
  });
});

describe("langOf", () => {
  it("is Thai for a message with Thai words in it, and nothing for an English one that names a sum in baht", () => {
    expect(langOf("ขอบคุณที่รอค่ะ")).toBe("th");
    expect(langOf("ยอดรวม ฿1,480.00")).toBe("th");
    expect(langOf("Your total is ฿1,480.00.")).toBeUndefined();
  });
});

describe("goesOut", () => {
  it("is every yes that reaches someone else: a message, a reply, a post, a payment, and telling a customer that theirs arrived", () => {
    for (const approvalKind of ["message", "reply", "public_post", "money", "payment_confirmation"]) expect(goesOut(ask({ approvalKind })), approvalKind).toBe(true);
    // words with no kind are the words the member would send
    expect(goesOut(ask({ words: "Yes.", revision: 1 }))).toBe(true);
  });

  it("is not a command, which changes the workspace's own records, and is asked of every kind there is", () => {
    expect(goesOut(ask({ approvalKind: "command" }))).toBe(false);
    expect(APPROVAL_KINDS.filter((approvalKind) => !goesOut(ask({ approvalKind })))).toEqual(["command"]);
  });

  it("is no ask of a coding agent, whatever its step is, and none this build does not know", () => {
    expect(goesOut(ask({ command: "git push" }))).toBe(false);
    expect(goesOut(ask({ approvalKind: "public_post", tool: { kind: "other", name: "post" } }))).toBe(false);
    expect(goesOut(ask({ approvalKind: "refund_partial" }))).toBe(false);
  });
});

// What the review calls the ask, and Home's list one with no title of its own (item 382c).
describe("kindText", () => {
  it("is a customer's reply, a payment or a public post, for every kind approval-core names but a command", () => {
    const says = Object.fromEntries(APPROVAL_KINDS.map((approvalKind) => [approvalKind, kindText(ask({ approvalKind }))]));
    expect(says).toEqual({ reply: "Customer reply", message: "Customer reply", money: "Payment", payment_confirmation: "Payment", public_post: "Public post", command: null });
  });

  it("is a reply for words of no kind, and nothing where the ask does not say", () => {
    expect(kindText(ask({ words: "Yes, we do." }))).toBe("Customer reply");
    expect(kindText(ask())).toBeNull();
    expect(kindText(ask({ approvalKind: "refund_partial" }))).toBeNull();
  });
});

describe("actText", () => {
  const SAYS: Record<Lang, { send: string; post: string; paySum: string; approve: string }> = {
    en: { send: "Send it", post: "Post it", paySum: "Pay ฿1,480.00", approve: "Approve" },
    th: { send: "ส่งเลย", post: "โพสต์เลย", paySum: "จ่าย ฿1,480.00", approve: "อนุมัติ" },
    ja: { send: "送信する", post: "投稿する", paySum: "฿1,480.00 を支払う", approve: "承認" },
    ko: { send: "보내기", post: "올리기", paySum: "฿1,480.00 결제하기", approve: "승인" },
    zh: { send: "发送", post: "发布", paySum: "付款 ฿1,480.00", approve: "批准" },
  };

  it.each(LANGS)("names what a yes does, by the ask's kind (%s)", (lang) => {
    setLang(lang);
    const say = SAYS[lang];
    expect(actText(ask({ approvalKind: "reply" }))).toBe(say.send);
    expect(actText(ask({ approvalKind: "message" }))).toBe(say.send);
    // words with no kind are the words the member would send (lib/protocol.ts)
    expect(actText(ask({ words: "Yes.", revision: 1 }))).toBe(say.send);
    expect(actText(ask({ approvalKind: "public_post" }))).toBe(say.post);
    expect(actText(ask({ approvalKind: "money", amountSatang: 148_000 }))).toBe(say.paySum);
    // without a sum nothing says that it pays: a refund and a changed order are money too (approval-core)
    expect(actText(ask({ approvalKind: "money", command: "Refund ฿120 for order RP-118" }))).toBe(say.approve);
    expect(actText(ask({ approvalKind: "command" }))).toBe(say.approve);
    // it tells a customer that their payment arrived (approval-core), and pays nobody
    expect(actText(ask({ approvalKind: "payment_confirmation", amountSatang: 148_000 }))).toBe(say.approve);
  });

  it("says the exact sum, with its satang and its thousands", () => {
    expect(actText(ask({ approvalKind: "money", amountSatang: 50 }))).toBe("Pay ฿0.50");
    expect(actText(ask({ approvalKind: "money", amountSatang: 123_456_705 }))).toBe("Pay ฿1,234,567.05");
  });
});
