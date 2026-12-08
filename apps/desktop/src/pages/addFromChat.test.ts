// Unit tests for Add pre-filled from chat (addFromChat.ts, item 327b): matching explicit add-member requests across EN/TH/JA/KO/ZH,
// mapping role hints to nam/pim/ton, rejecting negations and human-helper invites, and filtering against the current roster.
import { describe, expect, it } from "vitest";
import type { ChatItem } from "../state/types";
import { availableChatAdd, latestUserMessage, matchAddFromChat } from "./addFromChat";

describe("matchAddFromChat", () => {
  it("matches explicit requests with a clear single role hint across languages", () => {
    expect(matchAddFromChat("Add a team member for customer replies on LINE")).toEqual({ template: "nam" });
    expect(matchAddFromChat("Can we set up a new assistant for Instagram posts?")).toEqual({ template: "pim" });
    expect(matchAddFromChat("I need a teammate for accounting and payment slips")).toEqual({ template: "ton" });
    expect(matchAddFromChat("Add Nam")).toEqual({ template: "nam" });
    expect(matchAddFromChat("เพิ่มสมาชิกตอบลูกค้าในไลน์")).toEqual({ template: "nam" });
    expect(matchAddFromChat("投稿を作るメンバーを追加して")).toEqual({ template: "pim" });
    expect(matchAddFromChat("회계 장부 담당자 추가해 줘")).toEqual({ template: "ton" });
    expect(matchAddFromChat("帮我添加一个客服成员")).toEqual({ template: "nam" });
  });

  it("opens on the role picker when add intent has no specific role or mentions multiple roles", () => {
    expect(matchAddFromChat("Add a new team member")).toEqual({ template: null });
    expect(matchAddFromChat("Add one more team member")).toEqual({ template: null });
    expect(matchAddFromChat("Add one more teammate for LINE")).toEqual({ template: "nam" });
    expect(matchAddFromChat("Add a teammate for LINE replies and accounting")).toEqual({ template: null });
  });

  it("ignores ordinary chat, negated requests, bare 'add one' sentences, human-helper invites, and huge pastes", () => {
    expect(matchAddFromChat("How many orders came in today?")).toBeNull();
    expect(matchAddFromChat("Add one more order to the report")).toBeNull();
    expect(matchAddFromChat("Add one more post for tomorrow")).toBeNull();
    expect(matchAddFromChat("Add another one to the invoice")).toBeNull();
    expect(matchAddFromChat("Please don't add a new team member yet")).toBeNull();
    expect(matchAddFromChat("Don\u2019t add Nam")).toBeNull();
    expect(matchAddFromChat("Please do not ever add Nam")).toBeNull();
    expect(matchAddFromChat("Never really add a new team member")).toBeNull();
    expect(matchAddFromChat("Don't just add Pim yet")).toBeNull();
    expect(matchAddFromChat("I don't need a teammate for accounting.")).toBeNull();
    expect(matchAddFromChat("Don\u2019t want a new assistant for Instagram")).toBeNull();
    expect(matchAddFromChat("I do not need a team member for LINE")).toBeNull();
    expect(matchAddFromChat("ไม่ต้องเพิ่มสมาชิกตอนนี้")).toBeNull();
    expect(matchAddFromChat("メンバーを追加しないで")).toBeNull();
    expect(matchAddFromChat("メンバーを追加しません")).toBeNull();
    expect(matchAddFromChat("メンバーを追加したくない")).toBeNull();
    expect(matchAddFromChat("メンバーを追加せず、このまま続けます")).toBeNull();
    // Negative forms of the other accepted add verbs (作成, 雇, 入れ, 만들, 고용, เอา) must refuse too.
    expect(matchAddFromChat("アシスタントを作成しないで")).toBeNull();
    expect(matchAddFromChat("アシスタントを作成せず")).toBeNull();
    expect(matchAddFromChat("メンバーを雇わないで")).toBeNull();
    expect(matchAddFromChat("メンバーを入れないで")).toBeNull();
    expect(matchAddFromChat("회계 담당자를 만들지 마세요")).toBeNull();
    expect(matchAddFromChat("회계 담당자를 만들지 말고")).toBeNull();
    expect(matchAddFromChat("담당자를 고용하지 마세요")).toBeNull();
    expect(matchAddFromChat("อย่าเอาผู้ช่วยตอนนี้")).toBeNull();
    // Positive forms stay eligible.
    expect(matchAddFromChat("アシスタントを作成して")).toEqual({ template: null });
    expect(matchAddFromChat("회계 담당자를 만들어 주세요")).toEqual({ template: "ton" });
    expect(matchAddFromChat("不用创建成员")).toBeNull();
    expect(matchAddFromChat("别创建成员")).toBeNull();
    // "分别创建" means "create separately", so its 别 is not a negation.
    expect(matchAddFromChat("请分别创建客服成员和财务成员")).toEqual({ template: null });
    // "各区分别" ("for each district, separately") stays a positive request.
    expect(matchAddFromChat("请给各区分别创建成员")).toEqual({ template: null });
    // 分 that ends a word (部分, "part") leaves 别 as a refusal.
    expect(matchAddFromChat("这部分别创建成员")).toBeNull();
    // Mixed positive 分别 followed by a real 别 refusal still blocks.
    expect(matchAddFromChat("请分别创建客服成员，不过别增加机器人")).toBeNull();
    expect(matchAddFromChat("创建成员")).toEqual({ template: null });
    expect(matchAddFromChat("メンバーを追加して")).toEqual({ template: null });
    expect(matchAddFromChat("Invite a helper to approve messages")).toBeNull();
    expect(matchAddFromChat(`Add a team member ${"x".repeat(500)}`)).toBeNull();
  });
});

describe("availableChatAdd", () => {
  it("hides suggestions when the matched template is already on the team or the team is fixed", () => {
    expect(availableChatAdd({ template: "nam" }, [{ name: "buddy" }, { name: "nam" }], true)).toBeNull();
    expect(availableChatAdd({ template: "nam" }, [{ name: "buddy" }], false)).toBeNull();
    expect(availableChatAdd({ template: "nam" }, [{ name: "buddy" }], true)).toEqual({ template: "nam" });
  });

  it("hides generic suggestions once all ready templates are on the team", () => {
    const full = [{ name: "buddy" }, { name: "nam" }, { name: "pim" }, { name: "ton" }];
    expect(availableChatAdd({ template: null }, full, true)).toBeNull();
    expect(availableChatAdd({ template: null }, [{ name: "buddy" }, { name: "nam" }], true)).toEqual({ template: null });
  });
});

describe("latestUserMessage", () => {
  it("returns the newest non-empty user message and ignores assistant messages", () => {
    const items: ChatItem[] = [
      { kind: "user", id: "u1", text: "Add Nam", ts: 1 },
      { kind: "assistant", id: "a1", text: "Sure", ts: 2 },
      { kind: "user", id: "u2", text: "Actually check orders", ts: 3 },
      { kind: "assistant", id: "a2", text: "Done", ts: 4 },
    ];
    expect(latestUserMessage(items)).toEqual({ id: "u2", text: "Actually check orders" });
    expect(latestUserMessage([])).toBeNull();
    expect(latestUserMessage(undefined)).toBeNull();
  });
});
