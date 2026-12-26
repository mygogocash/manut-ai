// @vitest-environment jsdom
// Needs you's states, groups and keys as plain functions (item 362; docs/design/redesign/flows/approvals.md, "Needs you").
import { describe, expect, it } from "vitest";
import type { Bot, BotStatus } from "../lib/protocol";
import { blankState } from "../state/blank";
import type { AppState, ApprovalItem, ClarifyItem } from "../state/store";
import { ENDED_KEPT, NEEDS_GROUP_OVER, arrange, askRowKey, askTurn, asksRead, groupByMember, holdEnded, isGrouped, keysAreTheirs, movedFrom, movedTo, shownAsks, stepOf, type Held } from "./needsStates";

const bot = (name: string, status: BotStatus = "online"): Bot => ({ name, display_name: name, is_default: false, model: "m", provider: "p", description: "", status, running: false });

/** A state whose team list was read as `botsRead` says, with `roster` listed from `bots` and `chats` as given (only what the page reads of one). */
function state(over: { botsRead?: AppState["botsRead"]; bots?: Bot[]; roster?: string[]; chats?: Record<string, { loaded?: boolean; openError?: string | null }> }): AppState {
  const s = blankState();
  return {
    ...s,
    botsRead: over.botsRead ?? "read",
    bots: over.bots ?? [],
    ui: { ...s.ui, roster: over.roster ?? null },
    chats: { ...over.chats } as unknown as AppState["chats"],
  };
}

describe("when the asks are grouped", () => {
  it("is past twenty: twenty are listed whole and twenty-one are grouped by member", () => {
    expect(NEEDS_GROUP_OVER).toBe(20);
    expect(isGrouped(0)).toBe(false);
    expect(isGrouped(NEEDS_GROUP_OVER)).toBe(false);
    expect(isGrouped(NEEDS_GROUP_OVER + 1)).toBe(true);
  });
});

describe("where the read of what is waiting stands", () => {
  const team = { bots: [bot("Nam"), bot("Mali")], roster: ["Nam", "Mali"] };

  it("is loading until the start's reads are over, and until the team list has answered", () => {
    expect(asksRead(state({ botsRead: "pending" }), true)).toBe("loading");
    expect(asksRead(state({ botsRead: "pending" }), false)).toBe("loading");
    // the team list is here but the members' chats are still being read
    expect(asksRead(state({ botsRead: "read", ...team }), false)).toBe("loading");
  });

  it("is ready when the team and every online member's chat were read, so an empty list is then 'Nothing needs you'", () => {
    expect(asksRead(state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: null }, Mali: { loaded: true } } }), true)).toBe("ready");
    // a team of no one: nothing to ask
    expect(asksRead(state({ botsRead: "read" }), true)).toBe("ready");
  });

  it("is failed when the team list could not be read, whether or not the start is over, and never an empty list", () => {
    expect(asksRead(state({ botsRead: "failed" }), true)).toBe("failed");
    expect(asksRead(state({ botsRead: "failed" }), false)).toBe("failed");
  });

  it("is failed when an online member's chat could not be read, since what that member asks is not known", () => {
    const failed = state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: "connection lost" }, Mali: { loaded: true, openError: null } } });
    expect(asksRead(failed, true)).toBe("failed");
  });

  it("is failed when the read failed with an error that carried no words: the kind of the error says it failed, not its length", () => {
    expect(asksRead(state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: "" } } }), true)).toBe("failed");
  });

  it("is ready again once that chat was read: a read that worked clears its error", () => {
    const failed = state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: "connection lost" } } });
    const again = state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: null } } });
    expect(asksRead(failed, true)).toBe("failed");
    expect(asksRead(again, true)).toBe("ready");
  });

  it("does not call a member who is offline a failure: an offline member's chat is not read at the start", () => {
    const s = state({ botsRead: "read", bots: [bot("Nam", "offline")], roster: ["Nam"], chats: { Nam: { loaded: false, openError: "offline" } } });
    expect(asksRead(s, true)).toBe("ready");
  });

  it("does not count a profile outside the team: only the team's members ask", () => {
    const s = state({ botsRead: "read", bots: [bot("Nam"), bot("Stranger")], roster: ["Nam"], chats: { Stranger: { loaded: true, openError: "x" } } });
    expect(asksRead(s, true)).toBe("ready");
  });
});

describe("grouping the asks by member", () => {
  const row = (who: string, key: string, shop?: string) => ({ who, key, ...(shop ? { shop } : {}) });

  it("makes a group for each member with how many wait, the member with the most first, and each card in its own order", () => {
    const rows = [row("Nam", "n1"), row("Mali", "m1"), row("Mali", "m2"), row("Nam", "n2"), row("Mali", "m3"), row("Pim", "p1")];
    const groups = groupByMember(rows);
    expect(groups.map((g) => [g.who, g.rows.map((r) => r.key)])).toEqual([
      ["Mali", ["m1", "m2", "m3"]],
      ["Nam", ["n1", "n2"]],
      ["Pim", ["p1"]],
    ]);
  });

  it("keeps members with the same count in the order their first card comes", () => {
    const groups = groupByMember([row("Pim", "p1"), row("Nam", "n1"), row("Mali", "m1")]);
    expect(groups.map((g) => g.who)).toEqual(["Pim", "Nam", "Mali"]);
  });

  it("keeps one name in two shops as two groups, and never runs a shop and a name together", () => {
    const groups = groupByMember([row("Buddy", "a", "Ran Pa Noi"), row("Buddy", "b", "Noi Photography"), row("Buddy", "c", "Ran Pa Noi"), row("c", "d", "a|b"), row("b|c", "e", "a")]);
    expect(groups.map((g) => g.rows.map((r) => r.key))).toEqual([["a", "c"], ["b"], ["d"], ["e"]]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(4);
  });

  it("is no group for no asks, and names no member twice", () => {
    expect(groupByMember([])).toEqual([]);
    const names = groupByMember(Array.from({ length: 30 }, (_, i) => row(`m${i % 3}`, `k${i}`))).map((g) => g.who);
    expect(names).toHaveLength(3);
  });

  it("goes by who the member is, not by the name alone, so two members with one name are two groups", () => {
    const groups = groupByMember([{ ...row("Ton", "a"), by: "m-1" }, { ...row("Ton", "b"), by: "m-2" }, { ...row("Ton", "c"), by: "m-1" }]);
    expect(groups.map((g) => g.rows.map((r) => r.key))).toEqual([["a", "c"], ["b"]]);
  });

  it("keeps the order it is given, whatever the counts are now, with a member it does not name at the end", () => {
    const rows = [row("Pim", "p1"), row("Mali", "m1"), row("Mali", "m2"), row("Nam", "n1")];
    const [mali, nam] = [groupByMember([row("Mali", "x")])[0].key, groupByMember([row("Nam", "x")])[0].key];
    expect(groupByMember(rows, [nam, mali]).map((g) => g.who)).toEqual(["Nam", "Mali", "Pim"]);
  });
});

describe("the asks that ended while the page was open", () => {
  const k = (...keys: string[]) => keys.map((key) => ({ key, bot: "nam", request: `r-${key}` }));
  const from = (...keys: string[]): Held => holdEnded(null, "a", k(...keys));

  it("holds none when the page opens, and one that stops waiting from then on", () => {
    const first = from("x", "y", "z");
    expect(first.ended).toEqual([]);
    const second = holdEnded(first, "a", k("x", "z"));
    expect(second.ended).toEqual(["y"]);
    expect(holdEnded(second, "a", k("z")).ended).toEqual(["y", "x"]);
  });

  it("is the very same object while nothing changed, so the page that keeps it does not draw itself again for ever", () => {
    const held = holdEnded(from("x", "y"), "a", k("y"));
    expect(holdEnded(held, "a", k("y"))).toBe(held);
    expect(holdEnded(held, "a", k("y", "new"))).not.toBe(held);
  });

  it("lets go of one that waits again: a question asked again is not over", () => {
    const over = holdEnded(from("x", "y"), "a", k("y"));
    expect(holdEnded(over, "a", k("x", "y")).ended).toEqual([]);
  });

  it("starts again in another workspace, whose page never showed them", () => {
    const over = holdEnded(from("x", "y"), "a", k("y"));
    expect(holdEnded(over, "b", k("y"))).toEqual({ workspace: "b", open: k("y"), ended: [] });
  });

  it("keeps the newest endings, and lets go of the oldest one past the limit", () => {
    const keys = Array.from({ length: ENDED_KEPT + 1 }, (_, i) => `k${i}`);
    let held = from(...keys);
    for (let i = 0; i < ENDED_KEPT; i++) held = holdEnded(held, "a", k(...keys.slice(i + 1)));
    expect(held.ended).toEqual(keys.slice(0, ENDED_KEPT));
    held = holdEnded(held, "a", []);
    expect(held.ended).toEqual(keys.slice(1));
    // many at once, as when a turn is stopped with all of its asks
    expect(holdEnded(from(...keys), "a", []).ended).toEqual(keys.slice(1));
  });

  it("never holds one the app's own setting answered, and such answers do not push out what the person answered", () => {
    const own = new Set(["r-dial"]);
    const byItself = (a: { request: string }) => own.has(a.request);
    let held = holdEnded(from("mine", "dial"), "a", [], byItself);
    expect(held.ended).toEqual(["mine"]);
    for (let i = 0; i < ENDED_KEPT * 2; i++) {
      own.add(`r-step${i}`);
      held = holdEnded(held, "a", k(`step${i}`), byItself);
      held = holdEnded(held, "a", [], byItself);
    }
    expect(held.ended).toEqual(["mine"]);
  });
});

describe("the asks the page shows", () => {
  const ask = (id: string, ts: number, over: Partial<ApprovalItem> = {}): ApprovalItem => ({ kind: "approval", id, ts, request_id: id, title: id, command: "", choices: ["once", "deny"], ...over });
  const question = (id: string, ts: number, over: Partial<ClarifyItem> = {}): ClarifyItem => ({ kind: "clarify", id, ts, request_id: id, question: id, choices: null, ...over }) as ClarifyItem;
  const chats = (map: Record<string, unknown[]>) => ({ ...blankState(), chats: Object.fromEntries(Object.entries(map).map(([k, items]) => [k, { items }])) }) as unknown as AppState;
  const shown = (s: AppState, ended: string[] = []) => shownAsks(s, ended).map((r) => (r.ended ? `${r.ask.item.id} over` : r.ask.item.id));

  it("are those that wait, the oldest first, and never one that ended before the page looked", () => {
    const s = chats({ nam: [ask("b", 20), ask("old", 5, { resolved: "once" })], pim: [question("a", 10), ask("c", 30)] });
    expect(shown(s)).toEqual(["a", "b", "c"]);
  });

  it("keep one that ended in the place it had, among asks of the very same second too", () => {
    const waiting = { nam: [ask("a", 10), ask("b", 10)], pim: [ask("c", 10), question("d", 10)] };
    expect(shown(chats(waiting))).toEqual(["a", "b", "c", "d"]);
    const over = chats({ nam: [ask("a", 10, { resolved: "deny" }), ask("b", 10)], pim: [ask("c", 10), question("d", 10, { answer: "Tuesday" })] });
    expect(shown(over, [askRowKey({ bot: "nam", item: { id: "a" } }), askRowKey({ bot: "pim", item: { id: "d" } })])).toEqual(["a over", "b", "c", "d over"]);
  });

  it("leave out one that ended and is no longer in its chat, or whose chat is gone", () => {
    const s = chats({ nam: [ask("b", 20)] });
    expect(shown(s, ["nam:a", "pim:c"])).toEqual(["b"]);
  });

  it("take the same item id in two chats for two asks", () => {
    const s = chats({ nam: [ask("a", 10, { resolved: "once" })], pim: [ask("a", 20)] });
    expect(shownAsks(s, ["nam:a"]).map((r) => [r.ask.bot, r.ended])).toEqual([["nam", true], ["pim", false]]);
  });
});

describe("what an ask's card asks, to tell when it asks something else", () => {
  const bill: ApprovalItem = { kind: "approval", id: "approval-a", ts: 1, request_id: "a", ask_gen: 1, title: "Pay the printer", command: "Pay ฿450 to Print Shop", choices: ["once", "deny"], recipient: "Print Shop", amountSatang: 45_000, member: "Nam", how: "Bank transfer" };
  const which: ClarifyItem = { kind: "clarify", id: "clarify-b", ts: 1, request_id: "b", ask_gen: 1, question: "Which day?", choices: ["Friday", "Monday"] };

  it("is another text once any of it is another: which asking it is, its words, what a yes does, to whom, for how much, or what may be chosen", () => {
    const changed: Partial<ApprovalItem>[] = [
      { ask_gen: 2 },
      { revision: 2 },
      { title: "Pay the baker" },
      { command: "Pay ฿45,000 to Print Shop" },
      { words: "Other words." },
      { how: "PromptPay" },
      { recipient: "Another Shop" },
      { amountSatang: 4_500_000 },
      { member: "Pim" },
      { shop: { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" } },
      { choices: ["deny"] },
      { passOn: true },
      { passedOn: { name: "Mint", note: "Is this right?", at: 1 } },
      { outdated: true },
      // another kind is another act on the button, and the text to copy is the message of an ask with no words of its own
      { approvalKind: "public_post" },
      { copyText: "Other words." },
    ];
    for (const over of changed) expect(askTurn({ ...bill, ...over }), JSON.stringify(over)).not.toBe(askTurn(bill));
    const asked: Partial<ClarifyItem>[] = [{ ask_gen: 2 }, { question: "Which week?" }, { choices: ["Friday"] }, { questions: [{ qid: "x", question: "Which day?" }] }];
    for (const over of asked) expect(askTurn({ ...which, ...over }), JSON.stringify(over)).not.toBe(askTurn(which));
  });

  it("is the same text when the same ask is told again", () => {
    expect(askTurn(structuredClone(bill))).toBe(askTurn(bill));
    expect(askTurn(structuredClone(which))).toBe(askTurn(which));
  });
});

describe("how the asks are arranged", () => {
  const rows = (n: number, who = "Mali", over = 0) => [
    ...Array.from({ length: n }, () => ({ who })),
    ...Array.from({ length: over }, () => ({ who, ended: true })),
  ];
  const mali = groupByMember([{ who: "Mali" }])[0].key;
  const nam = groupByMember([{ who: "Nam" }])[0].key;

  it("follows the number that wait while the start's reads are on their way, and is settled by the first list after them", () => {
    let now = arrange(null, "a", rows(3), true);
    expect(now).toMatchObject({ groups: null, fixed: false });
    now = arrange(now, "a", rows(NEEDS_GROUP_OVER + 1), true);
    expect(now).toMatchObject({ groups: [mali], fixed: false });
    now = arrange(now, "a", rows(NEEDS_GROUP_OVER), false);
    expect(now).toMatchObject({ groups: null, fixed: true });
  });

  it("stays a flat list when a twenty-first ask arrives, since a regroup would take away the words being written on a card", () => {
    const flat = arrange(null, "a", rows(NEEDS_GROUP_OVER), false);
    expect(arrange(flat, "a", rows(NEEDS_GROUP_OVER + 1), false)).toBe(flat);
  });

  it("stays as it is once the person has stepped into a card, though the reads are still on their way, and in that workspace only", () => {
    const stepped = { ...arrange(null, "a", rows(NEEDS_GROUP_OVER), true), fixed: true };
    expect(arrange(stepped, "a", rows(NEEDS_GROUP_OVER + 1), true)).toBe(stepped);
    expect(arrange(stepped, "b", rows(NEEDS_GROUP_OVER + 1), true)).toMatchObject({ groups: [mali], fixed: false });
    // with nothing left on the page there is no card they are in
    expect(arrange(stepped, "a", [], true)).toMatchObject({ groups: null, fixed: false });
  });

  it("stays grouped as the person answers down to twenty and to none, and keeps the members where they are", () => {
    const many = [...rows(12), ...rows(9, "Nam")];
    const grouped = arrange(null, "a", many, false);
    expect(grouped.groups).toEqual([mali, nam]);
    // Nam has the most now, and stays second
    expect(arrange(grouped, "a", [...rows(1, "Mali", 11), ...rows(9, "Nam")], false)).toBe(grouped);
    expect(arrange(grouped, "a", rows(0, "Mali", 12), false)).toBe(grouped);
  });

  it("adds a member who had nothing waiting after the ones already there", () => {
    const grouped = arrange(null, "a", rows(NEEDS_GROUP_OVER + 1), false);
    expect(arrange(grouped, "a", [...rows(NEEDS_GROUP_OVER + 1), ...rows(30, "Nam")], false).groups).toEqual([mali, nam]);
  });

  it("is worked out again once the page holds nothing, and in another workspace", () => {
    const flat = arrange(null, "a", rows(2), false);
    const none = arrange(flat, "a", [], false);
    expect(none).toMatchObject({ groups: null, fixed: false });
    expect(arrange(none, "a", rows(NEEDS_GROUP_OVER + 1), false).groups).toEqual([mali]);
    expect(arrange(flat, "b", rows(NEEDS_GROUP_OVER + 1), false).groups).toEqual([mali]);
  });

  it("is the very same object while nothing changed", () => {
    for (const reading of [true, false]) {
      for (const list of [[], rows(2), rows(NEEDS_GROUP_OVER + 1)]) {
        const now = arrange(null, "a", list, reading);
        expect(arrange(now, "a", list, reading)).toBe(now);
      }
    }
  });
});

describe("J and K", () => {
  const press = (key: string, over: Partial<{ code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean; keyCode: number }> = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...over,
  });

  it("is forward on J and back on K, and nothing on any other key", () => {
    expect(stepOf(press("j", { code: "KeyJ" }))).toBe(1);
    expect(stepOf(press("k", { code: "KeyK" }))).toBe(-1);
    for (const key of ["l", "h", "ArrowDown", "Enter", " ", "1"]) expect(stepOf(press(key)), key).toBeNull();
  });

  it("is only the bare key: with ⌘, Ctrl, Alt or Shift held it belongs to another shortcut or to a capital letter", () => {
    for (const mod of ["metaKey", "ctrlKey", "altKey", "shiftKey"] as const) {
      expect(stepOf(press("j", { code: "KeyJ", [mod]: true })), mod).toBeNull();
      expect(stepOf(press("k", { code: "KeyK", [mod]: true })), mod).toBeNull();
    }
  });

  it("is nothing while an input method is composing, in either way a browser says so", () => {
    expect(stepOf(press("j", { code: "KeyJ", isComposing: true }))).toBeNull();
    expect(stepOf(press("k", { code: "KeyK", keyCode: 229 }))).toBeNull();
  });

  it("goes by what the key prints on a Latin layout, and by where it is when the layout prints no Latin letter", () => {
    // Thai: the physical J key prints a Thai letter, so its place is what is read
    expect(stepOf(press("า", { code: "KeyJ" }))).toBe(1);
    expect(stepOf(press("ำ", { code: "KeyK" }))).toBe(-1);
    // Dvorak: the key that prints "j" is where C is on QWERTY, and the key where QWERTY has J prints "h"
    expect(stepOf(press("j", { code: "KeyC" }))).toBe(1);
    expect(stepOf(press("h", { code: "KeyJ" }))).toBeNull();
  });
});

describe("where J and K leave the keys alone", () => {
  const inDom = (html: string, pick: string): Element => {
    document.body.innerHTML = html;
    return document.body.querySelector(pick)!;
  };

  it("is anything the person types in: a field, a text area, a menu of choices, anything editable, and the roles that stand in for one", () => {
    for (const [html, pick] of [
      ["<input>", "input"],
      ["<textarea></textarea>", "textarea"],
      ["<select><option>a</option></select>", "select"],
      ['<div contenteditable="true"><span id="t">x</span></div>', "#t"],
      ['<div contenteditable=""><b>x</b></div>', "b"],
      ['<div role="textbox"></div>', "div"],
      ['<div role="combobox"></div>', "div"],
      ['<div role="searchbox"></div>', "div"],
      ['<div role="spinbutton"></div>', "div"],
    ] as const) {
      expect(keysAreTheirs(inDom(html, pick)), html).toBe(true);
    }
  });

  it("is anything open that holds the keyboard for itself: a dialog, an alert dialog, a menu, a list of choices, a modal", () => {
    for (const html of [
      '<div role="dialog"><button id="b">x</button></div>',
      '<div role="alertdialog"><button id="b">x</button></div>',
      '<div role="menu"><button id="b">x</button></div>',
      '<div role="listbox"><button id="b">x</button></div>',
      '<div aria-modal="true"><button id="b">x</button></div>',
      '<dialog open><button id="b">x</button></dialog>',
    ]) {
      expect(keysAreTheirs(inDom(html, "#b")), html).toBe(true);
    }
  });

  it("is not a card, a button, the page, a window or nothing", () => {
    expect(keysAreTheirs(inDom('<ul><li data-ask><button id="b">x</button></li></ul>', "#b"))).toBe(false);
    expect(keysAreTheirs(document.body)).toBe(false);
    expect(keysAreTheirs(inDom('<div contenteditable="false"><button id="b">x</button></div>', "#b"))).toBe(false);
    expect(keysAreTheirs(window)).toBe(false);
    expect(keysAreTheirs(document)).toBe(false);
    expect(keysAreTheirs(null)).toBe(false);
  });
});

describe("where a step lands", () => {
  it("is nowhere when there is nothing to land on", () => {
    expect(movedTo(0, -1, 1)).toBe(-1);
    expect(movedTo(0, 0, -1)).toBe(-1);
  });

  it("is the first card for J and the last for K when the focus is on none", () => {
    expect(movedTo(5, -1, 1)).toBe(0);
    expect(movedTo(5, -1, -1)).toBe(4);
  });

  it("moves one card at a time", () => {
    expect(movedTo(5, 2, 1)).toBe(3);
    expect(movedTo(5, 2, -1)).toBe(1);
  });

  it("stops at the ends and does not wrap, so the end of the list is felt", () => {
    expect(movedTo(5, 4, 1)).toBe(4);
    expect(movedTo(5, 0, -1)).toBe(0);
    expect(movedTo(1, 0, 1)).toBe(0);
    expect(movedTo(1, 0, -1)).toBe(0);
  });

  it("from an ask that is over, which is no card to stop at, is the next card below it for J and above it for K", () => {
    expect(movedFrom(3, 1, 1)).toBe(1);
    expect(movedFrom(3, 1, -1)).toBe(0);
    expect(movedFrom(3, 0, 1)).toBe(0);
    expect(movedFrom(3, 3, -1)).toBe(2);
  });

  it("from an ask that is over, past the first or the last card, is nowhere", () => {
    expect(movedFrom(3, 0, -1)).toBe(-1);
    expect(movedFrom(3, 3, 1)).toBe(-1);
    expect(movedFrom(0, 0, 1)).toBe(-1);
  });
});
