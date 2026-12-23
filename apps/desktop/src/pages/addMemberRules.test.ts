// The Add a member dialog's rules, apart from drawing it (addMemberRules.ts; the redesign's team flow, "Add a member"): which roles
// are on offer and why Add cannot be pressed, the name a member may have, what each power says and which answers it can take, and
// which steps the dialog has for a role.
import { powersOf } from "@manut/member-grants";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { AddRaced, AddSuperseded, AddUnsure } from "../state/teamAdd";
import { MEMBER_TEMPLATES } from "../runtime/mission";
import { addFailureText, addMemberOffer, addsAt, addTeamMember, afterAdd, finalName, focusStart, heldRole, makeAddId, MAX_MEMBER_NAME, memberNeedsSignIn, nameLength, nameProblem, needsSignIn, otherMemberNames, powerRows, stepsFor, typedName, undoKey, undoRemoval } from "./addMemberRules";

afterEach(() => setLang("en"));

describe("a member's name", () => {
  it("drops what cannot be in a name as it is typed: emoji, symbols and the marks that make a symbol", () => {
    expect(typedName("Nok 🌸")).toBe("Nok ");
    expect(typedName("Nok ❤️")).toBe("Nok ");
    expect(typedName("Mali#1 <b>")).toBe("Mali1 b");
    expect(finalName("  Nok 🌸  ")).toBe("Nok");
  });

  it("drops a keycap emoji whole, the digit, # or * in it too, and keeps a digit typed as a digit (CodeRabbit, 5 Dec 2026)", () => {
    expect(typedName("1\u{FE0F}\u{20E3} Nok")).toBe("Nok");
    expect(typedName("Nok 2\u{FE0F}\u{20E3}")).toBe("Nok ");
    // sent without the variation selector, and as # and *
    expect(typedName("Nok3\u{20E3}")).toBe("Nok");
    expect(typedName("#\u{FE0F}\u{20E3}Nok*\u{FE0F}\u{20E3}")).toBe("Nok");
    expect(typedName("Nok 12")).toBe("Nok 12");
    expect(nameProblem("1\u{FE0F}\u{20E3}", [])).toBe("empty");
  });

  it("keeps Thai letters with their vowel and tone marks, digits, and an apostrophe, a full stop and a hyphen", () => {
    expect(typedName("ฝ้าย")).toBe("ฝ้าย");
    expect(typedName("น้องฝ้าย 2")).toBe("น้องฝ้าย 2");
    expect(typedName("O'Neil Jr.-2")).toBe("O'Neil Jr.-2");
  });

  it("squeezes runs of spaces and keeps no space at the start, but keeps one at the end while the next letter is on its way", () => {
    expect(typedName("  Nok   Mali ")).toBe("Nok Mali ");
    expect(finalName("  Nok   Mali ")).toBe("Nok Mali");
  });

  it("counts characters as a person does: a Thai letter with its tone mark is two, and an emoji, which is dropped, none", () => {
    expect(nameLength("ฝ้าย")).toBe(4);
    expect(nameLength(typedName("Nok 🌸"))).toBe(4);
    expect(nameLength("")).toBe(0);
  });

  it("is a problem when nothing is typed, when it is over 20 characters, and when the team already has it", () => {
    expect(nameProblem("", [])).toBe("empty");
    expect(nameProblem("   ", [])).toBe("empty");
    // a name made only of what is dropped is nothing
    expect(nameProblem("🌸🌸", [])).toBe("empty");
    expect(nameProblem("a".repeat(MAX_MEMBER_NAME), [])).toBeNull();
    expect(nameProblem("a".repeat(MAX_MEMBER_NAME + 1), [])).toBe("long");
    expect(nameProblem("Nok", ["Mali", "Arm"])).toBeNull();
    expect(nameProblem("Mali", ["Mali", "Arm"])).toBe("taken");
  });

  it("compares names without regard to case or the spaces around them: mali and Mali are one person", () => {
    expect(nameProblem("mali", ["Mali"])).toBe("taken");
    expect(nameProblem(" MALI ", ["  Mali"])).toBe("taken");
    expect(nameProblem("ฝ้าย", ["ฝ้าย"])).toBe("taken");
  });

  it("compares names in one normal form: a listed name with a combining mark is the typed name with the one character (CodeRabbit, 5 Dec 2026)", () => {
    const composed = "Caf\u00e9"; // what is typed: made NFC as it goes
    const combining = "Cafe\u0301"; // what a runtime may list for the same name
    expect(composed).not.toBe(combining);
    expect(nameProblem(composed, [combining])).toBe("taken");
    expect(nameProblem(combining, [composed])).toBe("taken");
    // a name that only looks near is another name
    expect(nameProblem("Cafe", [combining])).toBeNull();
  });

  it("compares names by the key the tiles use, which folds a case lower-casing alone keeps apart: οσ is ΟΣ (CodeRabbit, 5 Dec 2026)", () => {
    // lower-cased alone, "ΟΣ" ends in the final sigma and "οσ" does not
    expect("ΟΣ".toLowerCase()).not.toBe("οσ".toLowerCase());
    expect(nameProblem("οσ", ["ΟΣ"])).toBe("taken");
    expect(nameProblem("ΟΣ", ["οσ"])).toBe("taken");
  });

  it("counts Thai at the limit by the characters a person sees typed: twenty, then twenty-one", () => {
    expect(nameProblem("ก".repeat(20), [])).toBeNull();
    expect(nameProblem("ก".repeat(21), [])).toBe("long");
  });
});

describe("a member's powers", () => {
  it("lists each power of the role from the one roster the rules read, in words", () => {
    setLang("en");
    expect(powerRows("nam").map((p) => p.label)).toEqual(["Read orders", "Check order status", "Reply to customers", "Place orders", "Change orders"]);
    expect(powerRows("pim").map((p) => p.label)).toEqual(["Draft posts", "Publish posts"]);
    expect(powerRows("ton").map((p) => p.label)).toEqual([
      "Read payments",
      "Check payment slips",
      "Draft the books",
      "Confirm a payment",
      "Send the books",
      "Ask for a refund",
      "Add a month's books to your sheet",
    ]);
  });

  it("says what a member does today: a read is Allowed, and anything that sends, posts or pays asks first", () => {
    const by = Object.fromEntries(powerRows("nam").map((p) => [p.id, p.standing]));
    expect(by).toEqual({ read_orders: "allowed", order_status: "allowed", reply_customers: "ask", place_orders: "ask", change_orders: "ask" });
    expect(Object.fromEntries(powerRows("pim").map((p) => [p.id, p.standing]))).toEqual({ draft_posts: "allowed", publish_posts: "ask" });
  });

  it("draws the three answers in the flow's order for every power, and money and posting can never be Allowed", () => {
    for (const p of powerRows("nam")) expect(p.choices.map((c) => c.answer)).toEqual(["allowed", "ask", "never"]);
    const may = (member: string, id: string) => Object.fromEntries(powerRows(member).find((p) => p.id === id)!.choices.map((c) => [c.answer, c.may]));
    expect(may("nam", "place_orders")).toEqual({ allowed: false, ask: true, never: true });
    expect(may("nam", "change_orders")).toEqual({ allowed: false, ask: true, never: true });
    expect(may("ton", "ask_refund")).toEqual({ allowed: false, ask: true, never: true });
    expect(may("pim", "publish_posts")).toEqual({ allowed: false, ask: true, never: true });
    // a read can be Allowed
    expect(may("nam", "read_orders")).toEqual({ allowed: true, ask: true, never: true });
  });

  it("has words for every power of every role the dialog offers, so none is left out and none is shown by its id", () => {
    for (const member of Object.keys(MEMBER_TEMPLATES)) {
      expect(powerRows(member).length, member).toBe(powersOf(member).length);
      for (const p of powerRows(member)) expect(p.label, `${member} ${p.id}`).not.toMatch(/^addm\.|_/);
    }
  });

  it("is in each language's words, and nothing for a member the roster does not have", () => {
    setLang("zh");
    expect(powerRows("pim").map((p) => p.label)).toEqual(["起草帖子", "发布帖子"]);
    expect(powerRows("nobody")).toEqual([]);
  });

  it("says a role needs a sign-in when any of its jobs run through one, and a member the roster lacks needs none", () => {
    for (const member of Object.keys(MEMBER_TEMPLATES)) expect(needsSignIn(member), member).toBe(true);
    expect(needsSignIn("buddy")).toBe(false);
    expect(needsSignIn("nobody")).toBe(false);
  });
});

describe("the roles on offer", () => {
  const base = { templates: ["pim", "ton"], unread: false, online: true, names: ["Buddy", "Nam"], renames: true };

  it("lists each template not on the team, by its own name and in the onboarding's words for what it does", () => {
    setLang("en");
    const offer = addMemberOffer(base);
    expect(offer.roles).toEqual([
      { name: "pim", displayName: "Pim", role: "Drafts posts and captions" },
      { name: "ton", displayName: "Ton", role: "Drafts a daily summary of your numbers and flags what needs a look" },
    ]);
    expect(offer).toMatchObject({ why: null, failed: false, names: ["Buddy", "Nam"], renames: true });
  });

  it("leaves out a template this build has no words for, instead of showing its id", () => {
    expect(addMemberOffer({ ...base, templates: ["pim", "mystery"] }).roles.map((r) => r.name)).toEqual(["pim"]);
  });

  it("says why Add cannot be pressed while the person is offline, and still lists the roles", () => {
    setLang("en");
    const offer = addMemberOffer({ ...base, online: false });
    expect(offer.why).toBe("You're offline");
    expect(offer.roles).toHaveLength(2);
  });

  it("says Practice has a fixed team when the runtime lists no templates at all", () => {
    setLang("en");
    const offer = addMemberOffer({ ...base, templates: undefined });
    expect(offer.roles).toEqual([]);
    expect(offer.why).toBe("Practice has a fixed team. Adding a member works on your real team.");
    expect(offer.failed).toBe(false);
  });

  it("says the roles did not load when the team was never read, and that is not a fixed team", () => {
    const offer = addMemberOffer({ ...base, templates: undefined, unread: true });
    expect(offer.failed).toBe(true);
    expect(offer.roles).toEqual([]);
    expect(offer.why).toBeNull();
  });

  it("offers no role once every template is on the team, which is not a failure", () => {
    const offer = addMemberOffer({ ...base, templates: [] });
    expect(offer.roles).toEqual([]);
    expect(offer.failed).toBe(false);
    expect(offer.why).toBeNull();
  });

  it("puts being offline before a fixed team: the connection is the first thing to fix", () => {
    setLang("en");
    expect(addMemberOffer({ ...base, templates: undefined, online: false }).why).toBe("You're offline");
  });
});

describe("the steps", () => {
  it("is the role, the name, then a sign-in for a role that works through one; before a role is chosen it counts the longest", () => {
    expect(stepsFor(null)).toEqual(["role", "name", "connect"]);
    expect(stepsFor("pim")).toEqual(["role", "name", "connect"]);
    expect(stepsFor("buddy")).toEqual(["role", "name"]);
  });

  it("adds at the last step the role has, and picking a role never adds", () => {
    expect(addsAt("pim", "name")).toBe(false);
    expect(addsAt("pim", "connect")).toBe(true);
    expect(addsAt("buddy", "name")).toBe(true);
    expect(addsAt(null, "role")).toBe(false);
    expect(addsAt(null, "name")).toBe(false);
    expect(addsAt("pim", "role")).toBe(false);
    expect(addsAt("buddy", "role")).toBe(false);
  });
});

describe("the role the dialog holds while the team is read again (CodeRabbit, 5 Dec 2026)", () => {
  const nam = { name: "nam", displayName: "Nam", role: "Drafts replies to customers" };
  const pim = { name: "pim", displayName: "Pim", role: "Drafts posts and captions" };

  it("is none before a role is picked", () => {
    expect(heldRole(null, [nam, pim])).toEqual({ role: null, gone: false });
  });

  it("is the offer's own copy while the role is still offered, so a newer read's words are the ones drawn", () => {
    const newer = { ...nam, role: "Replies to customers" };
    expect(heldRole(nam, [newer, pim])).toEqual({ role: newer, gone: false });
  });

  it("keeps the picked role, marked gone, once the offer no longer lists it, so the step still draws it and says why Add is held", () => {
    expect(heldRole(nam, [pim])).toEqual({ role: nam, gone: true });
    expect(heldRole(nam, [])).toEqual({ role: nam, gone: true });
  });
});

describe("where the focus starts at each step (CodeRabbit, 5 Dec 2026)", () => {
  it("is the role, then the name where the runtime renames or Next where the name is its own, then Connect", () => {
    expect(focusStart("role", true)).toBe("role");
    expect(focusStart("role", false)).toBe("role");
    expect(focusStart("name", true)).toBe("name");
    expect(focusStart("name", false)).toBe("next");
    expect(focusStart("connect", true)).toBe("connect");
    expect(focusStart("connect", false)).toBe("connect");
  });

  // `useDialogFocus` moves the focus only to a target that is not the one before it, and the button that was pressed goes with its step: two
  // steps that start on the same target leave the focus on the page body. Every move between steps the dialog makes, forward or back, for
  // a runtime that renames and for one that does not, is a move to another target.
  it.each([true, false])("never starts two neighbouring steps on the same target (renames: %s)", (renames) => {
    for (const role of ["pim", "buddy"]) {
      const steps = stepsFor(role);
      for (let i = 1; i < steps.length; i += 1) {
        const [from, to] = [steps[i - 1]!, steps[i]!];
        expect(focusStart(from, renames), `${from} to ${to}`).not.toBe(focusStart(to, renames));
        expect(focusStart(to, renames), `${to} back to ${from}`).not.toBe(focusStart(from, renames));
      }
    }
  });
});

describe("adding the member", () => {
  const team = { paused: false, since: null, members: ["pim"], routines: 0, running: [], holds: "team" as const, templates: ["ton"] };
  const pim = { name: "pim", displayName: "Pim" };

  it("adds from the template and keeps the template's name when the person left it", async () => {
    const calls: string[] = [];
    const out = await addTeamMember({ member: pim, typed: "Pim", renames: true, add: async (m) => (calls.push(`add ${m}`), team), rename: async (m, n) => void calls.push(`rename ${m} ${n}`) });
    expect(calls).toEqual(["add pim"]);
    expect(out).toEqual({ team, displayName: "Pim" });
  });

  it("renames once it is on the team where the runtime renames and another name was chosen", async () => {
    const calls: string[] = [];
    const out = await addTeamMember({ member: pim, typed: "  Nok 🌸 ", renames: true, add: async (m) => (calls.push(`add ${m}`), team), rename: async (m, n) => void calls.push(`rename ${m} ${n}`) });
    // the add comes first, so a rename never reaches a member that is not there
    expect(calls).toEqual(["add pim", "rename pim Nok"]);
    expect(out.displayName).toBe("Nok");
  });

  it("never renames where the runtime cannot: the member goes by its template's name", async () => {
    // a spy and not a stub that throws: a call that was made and refused would be caught by the rule that keeps the member under its own
    // name, and the test would pass over it (CodeRabbit, 5 Dec 2026)
    const rename = vi.fn(async () => {
      throw new Error("must not be called");
    });
    const out = await addTeamMember({ member: pim, typed: "Nok", renames: false, add: async () => team, rename });
    expect(rename).not.toHaveBeenCalled();
    expect(out.displayName).toBe("Pim");
  });

  it("keeps the member on the team under its own name when the rename is refused, and says that name", async () => {
    const out = await addTeamMember({
      member: pim,
      typed: "Nok",
      renames: true,
      add: async () => team,
      rename: async () => {
        throw new Error("refused");
      },
    });
    expect(out).toEqual({ team, displayName: "Pim" });
  });

  it("hands over the team the moment the add answers, before the rename is awaited, so a pause that settles meanwhile is not undone (CodeRabbit, 5 Dec 2026)", async () => {
    const calls: string[] = [];
    let renamed!: () => void;
    const waiting = new Promise<void>((res) => (renamed = res));
    const done = addTeamMember({
      member: pim,
      typed: "Nok",
      renames: true,
      add: async () => team,
      rename: async () => {
        calls.push("rename starts");
        await waiting;
      },
      onTeam: (t) => calls.push(`team ${t.members.join()}`),
    });
    // the rename is still waiting, and the team has been told already
    await vi.waitFor(() => expect(calls).toEqual(["team pim", "rename starts"]));
    calls.push("a pause settles");
    renamed();
    await expect(done).resolves.toEqual({ team, displayName: "Nok" });
    // the team is told once, and not again when the rename ends
    expect(calls).toEqual(["team pim", "rename starts", "a pause settles"]);
  });

  it("hands over the team too when the rename is refused, and not at all when the add is", async () => {
    const heard: string[] = [];
    await addTeamMember({
      member: pim,
      typed: "Nok",
      renames: true,
      add: async () => team,
      rename: async () => {
        throw new Error("refused");
      },
      onTeam: (t) => heard.push(t.members.join()),
    });
    expect(heard).toEqual(["pim"]);
    await expect(
      addTeamMember({
        member: pim,
        typed: "Nok",
        renames: true,
        add: async () => {
          throw new Error("Not yet");
        },
        rename: async () => {},
        onTeam: (t) => heard.push(t.members.join()),
      }),
    ).rejects.toThrow("Not yet");
    expect(heard).toEqual(["pim"]);
  });

  it("throws when the add is refused, and renames nothing", async () => {
    const renamed: string[] = [];
    await expect(
      addTeamMember({
        member: pim,
        typed: "Nok",
        renames: true,
        add: async () => {
          throw Object.assign(new Error("Not yet"), { code: "not_yet" });
        },
        rename: async (m) => void renamed.push(m),
      }),
    ).rejects.toMatchObject({ code: "not_yet" });
    expect(renamed).toEqual([]);
  });
});

describe("Undo for a removal (CodeRabbit, 5 Dec 2026)", () => {
  const back = { paused: false, since: null, members: ["pim"], routines: 0, running: [], holds: "team" as const, templates: [] };

  it("adds the member again from its own template, in the shop that removed it", async () => {
    const asked: string[] = [];
    const out = await undoRemoval({ member: "pim", shop: "pilot:northlight", viewing: () => "pilot:northlight", add: async (m) => (asked.push(m), back) });
    expect(out).toEqual({ kind: "restored", team: back });
    expect(asked).toEqual(["pim"]);
  });

  it("asks the runtime nothing once another of the owner's shops is shown: team.add names no shop, so it would add the member there", async () => {
    const add = vi.fn(async () => back);
    const out = await undoRemoval({ member: "pim", shop: "pilot:northlight", viewing: () => "pilot:ran-dok", add });
    expect(out).toEqual({ kind: "elsewhere" });
    expect(add).not.toHaveBeenCalled();
  });

  it("reads the shop as Undo is pressed, not as the toast was made, so a switch and a switch back leave it working", async () => {
    let shown = "pilot:northlight";
    const add = vi.fn(async () => back);
    shown = "pilot:ran-dok";
    expect(await undoRemoval({ member: "pim", shop: "pilot:northlight", viewing: () => shown, add })).toEqual({ kind: "elsewhere" });
    shown = "pilot:northlight";
    expect(await undoRemoval({ member: "pim", shop: "pilot:northlight", viewing: () => shown, add })).toEqual({ kind: "restored", team: back });
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("works where the runtime shows no shops, which is the same place before and after", async () => {
    expect(await undoRemoval({ member: "pim", shop: null, viewing: () => null, add: async () => back })).toEqual({ kind: "restored", team: back });
  });

  it("says failed when the runtime refuses, and does not throw", async () => {
    const out = await undoRemoval({
      member: "pim",
      shop: null,
      viewing: () => null,
      add: async () => {
        throw Object.assign(new Error("Not yet"), { code: "not_yet" });
      },
    });
    expect(out).toEqual({ kind: "failed" });
  });

  it("says switching, not failed, when the store refused it before it went out because a switch of shops is on its way (CodeRabbit, 5 Dec 2026)", async () => {
    const refused = Object.assign(new Error("Shops are switching."), { code: "shop_switching" });
    const out = await undoRemoval({ member: "pim", shop: "pilot:northlight", viewing: () => "pilot:northlight", add: () => Promise.reject(refused) });
    expect(out).toEqual({ kind: "switching" });
  });

  it("says unsure, not failed, when the add's reply was lost and the team could not be read: the member may be back (CodeRabbit, 5 Dec 2026)", async () => {
    const out = await undoRemoval({ member: "pim", shop: null, viewing: () => null, add: () => Promise.reject(new AddUnsure({ message: "No reply from the API." })) });
    expect(out).toEqual({ kind: "unsure" });
  });
});

describe("what the dialog does once the member is on the team (CodeRabbit, 5 Dec 2026)", () => {
  const still = { current: "pilot:northlight", switching: null };

  it("opens Customize for the sign-in after Connect while the shop the member was added in is still the one shown", () => {
    expect(afterAdd({ connect: true, signIn: true, addedIn: "pilot:northlight", shops: still })).toEqual({ customize: true, later: false });
    expect(afterAdd({ connect: true, signIn: true, addedIn: null, shops: { current: null, switching: null } })).toEqual({ customize: true, later: false });
  });

  it("leaves the sign-in for later instead once another shop is shown, or while a switch is on its way: Customize would be that shop's", () => {
    expect(afterAdd({ connect: true, signIn: true, addedIn: "pilot:northlight", shops: { current: "pilot:ran-dok", switching: null } })).toEqual({ customize: false, later: true });
    expect(afterAdd({ connect: true, signIn: true, addedIn: "pilot:northlight", shops: { current: "pilot:northlight", switching: "pilot:ran-dok" } })).toEqual({ customize: false, later: true });
  });

  it("says the sign-in is for later when the person chose later, and says nothing of a sign-in for a role that has none", () => {
    expect(afterAdd({ connect: false, signIn: true, addedIn: "pilot:northlight", shops: still })).toEqual({ customize: false, later: true });
    expect(afterAdd({ connect: false, signIn: false, addedIn: "pilot:northlight", shops: still })).toEqual({ customize: false, later: false });
  });
});

describe("what the dialog says of an add that did not go through (CodeRabbit, 5 Dec 2026)", () => {
  it("says nothing was created for a refusal, which made nothing", () => {
    expect(addFailureText(new Error("The team could not take another member."), "Mali")).toBe("Couldn't add Mali. Nothing was created.");
  });

  it("does not say it when the add got no reply and the team could not be read to say: the member may be on the team", () => {
    const text = addFailureText(new AddUnsure({ message: "No reply from the API." }), "Mali");
    expect(text).toBe("Couldn't tell whether Mali was added. Check your team, then try again.");
    expect(text).not.toContain("Nothing was created");
  });

  it("says a lost-reply add that was later removed needs starting again (`AddSuperseded`), across all 4 locales", () => {
    setLang("en");
    expect(addFailureText(new AddSuperseded("Already decided"), "Nam")).toBe("Nam was added and then removed. Start again to add this member.");
    setLang("ja");
    expect(addFailureText(new AddSuperseded(), "Nam")).toContain("削除");
    setLang("ko");
    expect(addFailureText(new AddSuperseded(), "Nam")).toContain("삭제");
    setLang("zh");
    expect(addFailureText(new AddSuperseded(), "Nam")).toContain("移除");
  });

  it("says each in the other languages too, in that language's own words, so a dictionary that fell back to English is caught (CodeRabbit, 5 Dec 2026)", () => {
    const said = {
      ja: ["Maliを追加できませんでした。何も作られていません。", "Maliが追加されたかどうか確認できませんでした。チームを確認してから、もう一度試してください。"],
      ko: ["Mali을(를) 추가하지 못했어요. 아무것도 만들어지지 않았어요.", "Mali이(가) 추가되었는지 확인하지 못했어요. 팀을 확인한 뒤 다시 시도해 주세요."],
      zh: ["无法添加 Mali。没有创建任何东西。", "无法确认 Mali 是否已添加。请先查看团队，再重试。"],
    };
    for (const [lang, [refused, unsure]] of Object.entries(said) as [keyof typeof said, string[]][]) {
      setLang(lang);
      expect(addFailureText(new Error("x"), "Mali"), lang).toBe(refused);
      expect(addFailureText(new AddUnsure(null), "Mali"), lang).toBe(unsure);
    }
  });
});

describe("where a removal's Undo stands on the shelf (CodeRabbit, 5 Dec 2026)", () => {
  it("is one place for a member of a shop, so the next removal of it and its return find the same one", () => {
    expect(undoKey("pilot:northlight", "pim")).toBe(undoKey("pilot:northlight", "pim"));
  });

  it("is another place for another member, and for the same member in another shop", () => {
    expect(undoKey("pilot:northlight", "pim")).not.toBe(undoKey("pilot:northlight", "nam"));
    expect(undoKey("pilot:northlight", "pim")).not.toBe(undoKey("pilot:ran-dok", "pim"));
    expect(undoKey(null, "pim")).not.toBe(undoKey("pilot:northlight", "pim"));
  });

  it("is told apart by what its parts are, not by how they run together", () => {
    expect(undoKey("a|b", "c")).not.toBe(undoKey("a", "b|c"));
    expect(undoKey(null, "pim")).not.toBe(undoKey("", "pim"));
  });
});

describe("Item 327b rules (plan limit, Needs LINE, makeAddId, AddRaced)", () => {
  const team = { paused: false, since: null, members: ["nam"], routines: 0, running: [], holds: "team" as const, templates: ["pim", "ton"] };

  it("blocks Add proactively when memberCount reaches memberLimit", () => {
    const atCap = addMemberOffer({ templates: ["pim", "ton"], unread: false, online: true, names: ["Manut", "Nam"], renames: true, memberCount: 2, memberLimit: 2 });
    expect(atCap.atLimit).toBe(true);
    expect(atCap.limit).toBe(2);
    expect(atCap.why).toBe("This workspace has reached its limit of 2 team members.");
    const room = addMemberOffer({ templates: ["pim", "ton"], unread: false, online: true, names: ["Manut", "Nam"], renames: true, memberCount: 1, memberLimit: 2 });
    expect(room.atLimit).toBe(false);
    expect(room.why).toBeNull();
  });

  it("decides persistent Needs LINE / Needs a sign-in from vault sign-ins and session Later adds", () => {
    // Working sign-in covers the member -> nothing needed.
    expect(memberNeedsSignIn("nam", [{ members: ["nam"], state: "working" }], new Set(["nam"]))).toBeNull();
    // Broken or missing website sign-ins -> generic "other" ("Needs a sign-in"), never "line" (e.g. when LINE is connected with an empty vault).
    expect(memberNeedsSignIn("nam", [], new Set())).toBe("other");
    expect(memberNeedsSignIn("nam", [{ members: ["nam"], state: "broken" }], new Set())).toBe("other");
    expect(memberNeedsSignIn("pim", [], new Set())).toBe("other");
    expect(memberNeedsSignIn("buddy", [], new Set(["buddy"]))).toBeNull();
    // Unknown sign-ins (null): only members explicitly added with Later show the line.
    expect(memberNeedsSignIn("nam", null, new Set())).toBeNull();
    expect(memberNeedsSignIn("nam", null, new Set(["nam"]))).toBe("line");
  });

  it("generates URL-safe addIds and reports AddRaced without calling rename", async () => {
    const id = makeAddId();
    expect(id).toMatch(/^[a-zA-Z0-9._-]{8,64}$/);
    const rename = vi.fn();
    await expect(
      addTeamMember({
        member: { name: "nam", displayName: "Nam" },
        typed: "Mali",
        renames: true,
        addId: id,
        add: async () => {
          throw new AddRaced(team, "Already added");
        },
        rename,
      }),
    ).rejects.toBeInstanceOf(AddRaced);
    expect(rename).not.toHaveBeenCalled();
    expect(addFailureText(new AddRaced(team), "Nam")).toContain("another device");
    // Undo treats AddRaced as restored (the member is already back on the team).
    const undone = await undoRemoval({
      member: "nam",
      shop: "s1",
      viewing: () => "s1",
      add: async () => {
        throw new AddRaced(team);
      },
    });
    expect(undone).toEqual({ kind: "restored", team });
  });

  it("keeps other members' names blocked during an uncertain retry while allowing the member's own name", () => {
    const others = otherMemberNames(["Manut", "Nam", "Pim"], "Nam");
    expect(others).toEqual(["Manut", "Pim"]);
    expect(nameProblem("Nam", others)).toBeNull();
    expect(nameProblem("Pim", others)).toBe("taken");
    expect(nameProblem("pim", others)).toBe("taken");
    expect(nameProblem("", others)).toBe("empty");
    expect(nameProblem("a".repeat(MAX_MEMBER_NAME + 1), others)).toBe("long");
    // Drops at most one occurrence matching ownName (case/NFC-insensitive), and keeps every name when ownName is absent.
    expect(otherMemberNames(["Manut", "nam", "Nam"], "Nam")).toEqual(["Manut", "Nam"]);
    expect(otherMemberNames(["Manut", "Nam"], null)).toEqual(["Manut", "Nam"]);
  });
});
