// Settings › People for the shop's owner (people.ts, PeoplePane.tsx): the canvas's list, its form, its question and its cover drawn
// with react-dom/server in each state the boards draw, the words for each answer the routes can give, the roles table held to
// approval-core's own rule, and above all that a change goes to the shop its list was read for and a refusal is said in plain words.
// The views use no hooks, so a test calls them as plain functions to read the handlers a string render leaves out.
import { mayDecide, type ApprovalKind } from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang, t } from "../i18n";
import type { ShopAway, ShopHelper, ShopInvite, ShopPeople } from "../runtime/people";
import { LOADING } from "./load";
import { OwnerCodePane } from "./OwnerCodePane";
import {
  canText,
  contactKind,
  countLine,
  coverLine,
  coverReady,
  deviceLines,
  deviceName,
  devicesLine,
  endOfDay,
  helperLines,
  helperShopWords,
  hoursLine,
  hoursReady,
  identityOf,
  inviteLines,
  inviteReady,
  isSelfInvite,
  nameTooLong,
  ownerLine,
  PEOPLE_START,
  peopleDo,
  invitePending,
  nextExpiryDelay,
  placesFull,
  accessNotice,
  peopleReduce,
  refusalText,
  removedNotice,
  roleRows,
  todayField,
  weekdayDay,
  type PeopleAction,
  type PeopleCalls,
  type PeopleUi,
} from "./people";
import { PeopleView, peopleOffered, RolesPane, SafetyPane, type MineProps, type PeopleProps } from "./PeoplePane";
import { OWNER_LOOK } from "@manut/faces";
import { personFace } from "../ui/face";
import { PersonFace } from "../ui";
import { withoutTags } from "../withoutTags";

/** Tuesday 24 November 2026, 10:00 on this computer's clock. */
const NOW = new Date(2026, 10, 24, 10, 0).getTime();
const at = (month: number, day: number, hour = 0, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime() / 1000;
const SHOP = "pilot:northlight";

const mint: ShopHelper = { id: "helper-mint", name: "Mint", identity: { kind: "email", address: "mint@example.com" }, joinedAt: at(11, 2, 9), devices: 2, hours: null, mayHours: false, sees: { sales: false, chats: false } };
const beam: ShopInvite = { id: "inv-beam", name: "Beam", identity: { kind: "line", id: "beam.northlight" }, state: "pending", createdAt: at(11, 24, 9, 20), expiresAt: at(12, 1, 9, 20), link: "https://dev.manut.xyz/join/token-beam" };
const tum: ShopInvite = { id: "inv-tum", name: "Tum", identity: { kind: "email", address: "tum@example.com" }, state: "pending", createdAt: at(11, 22, 14, 5), expiresAt: at(11, 29, 14, 5), link: "https://dev.manut.xyz/join/token-tum" };
const old: ShopInvite = { id: "inv-old", name: "Ice", identity: { kind: "email", address: "ice@example.com" }, state: "expired", createdAt: at(11, 10, 9), expiresAt: at(11, 17, 9), link: null };
const people = (over: Partial<ShopPeople> = {}): ShopPeople => ({ shop: SHOP, owner: { name: "Fon", devices: 1 }, helpers: [mint], invites: [beam], away: null, ...over });
const covering: ShopAway = { helperId: "helper-mint", name: "Mint", until: at(11, 27, 23, 59), inForce: true };

const props = (over: Partial<PeopleProps> = {}): PeopleProps => ({
  state: { kind: "ready", value: people() },
  ui: PEOPLE_START,
  nowMs: NOW,
  shop: "Northlight Studio",
  only: null,
  dispatch: () => {},
  onInvite: () => {},
  onRemove: () => {},
  onCancel: () => {},
  onCopy: () => {},
  onCover: () => {},
  onEndCover: () => {},
  onAllowHours: () => {},
  onAccess: () => {},
  onRetry: () => {},
  ...over,
});
const words = (html: string) =>
  withoutTags(html)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const view = (p: PeopleProps) => renderToString(<PeopleView p={p} />);

/** Every element a view draws, with its own components expanded. A person's face is the app's own component, with hooks of
 *  its own, so it is taken as it is drawn (a leaf with nothing to press) rather than called here. */
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (el.type === PersonFace) return [];
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const tree = (p: PeopleProps) => drawn(PeopleView({ p }));
const byTestId = (p: PeopleProps, id: string) => tree(p).filter((e) => e.props["data-testid"] === id);
const ui = (...actions: PeopleAction[]): PeopleUi => actions.reduce(peopleReduce, PEOPLE_START);

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

describe("how the people are said", () => {
  it("counts the owner and the helpers as people, and an invite that waits as invited, not an invite that ran out", () => {
    expect(countLine({ helpers: [], invites: [] })).toBe("1 person");
    expect(countLine({ helpers: [mint], invites: [] })).toBe("2 people");
    expect(countLine({ helpers: [mint], invites: [beam] })).toBe("2 people, 1 invited");
    expect(countLine({ helpers: [mint], invites: [beam, tum, old] })).toBe("2 people, 2 invited");
    expect(countLine({ helpers: [mint], invites: [old] })).toBe("2 people");
  });

  it("says on how many devices someone is signed in", () => {
    expect([0, 1, 2].map(devicesLine)).toEqual(["Not signed in on any device", "Signed in on 1 device", "Signed in on 2 devices"]);
    expect(ownerLine({ owner: { name: "Fon", devices: 1 } })).toBe("Signed in on 1 device");
    expect(ownerLine({ owner: { name: "Fon", devices: null } })).toBe("");
  });

  it("says when a helper joined and which account they signed in with, as the canvas does", () => {
    expect(helperLines(mint, NOW)).toEqual(["Helper since 2 November", "mint@example.com. Signed in on 2 devices."]);
    expect(helperLines({ ...mint, identity: { kind: "line", id: "mint.line" }, devices: 0 }, NOW)[1]).toBe("LINE ID mint.line. Not signed in on any device.");
  });

  it("says when an invite was made and until when it works, and for a LINE ID that nobody can open it yet", () => {
    expect(inviteLines(beam, NOW)).toEqual(["Invite made today at 09:20. It works once, until Tuesday 1 December.", "Nobody can open a LINE invite yet: signing in with LINE is not built."]);
    expect(inviteLines(tum, NOW)).toEqual(["Invite made 22 November at 14:05. It works once, until Sunday 29 November."]);
    expect(inviteLines(old, NOW)).toEqual(["This invite ran out on Tuesday 17 November. Invite again for a new link."]);
  });

  it("writes a day with its weekday, with the year when it is not this year", () => {
    expect(weekdayDay(at(11, 27, 23, 59), NOW)).toBe("Friday 27 November");
    expect(weekdayDay(new Date(2027, 0, 3, 12).getTime() / 1000, NOW)).toBe("Sunday 3 January 2027");
  });

  it("says who covers and until when, or that the cover is over, or nothing when it was never set", () => {
    expect(coverLine(covering, NOW)).toBe("You are away until Friday 27 November. Mint is covering messages.");
    expect(coverLine({ ...covering, inForce: false, until: at(11, 20, 23, 59) }, NOW)).toBe("The cover for Mint ended on Friday 20 November. Nobody is covering now.");
    expect(coverLine({ ...covering, name: "" }, NOW)).toBe("You are away until Friday 27 November. Helper is covering messages.");
    expect(coverLine(null, NOW)).toBeNull();
  });

  it("says what a removal did: signed out everywhere, then only what the API says it also did, and how to bring them back", () => {
    expect(removedNotice("Mint", { helper: "h", sessionsEnded: 2, invitesRevoked: 0, coverEnded: false })).toBe(
      "Mint was removed and signed out on every device. To let Mint back, invite them again.",
    );
    expect(removedNotice("Mint", { helper: "h", sessionsEnded: 2, invitesRevoked: 1, coverEnded: true })).toBe(
      "Mint was removed and signed out on every device. 1 pending invite for them was cancelled. Their cover has ended. To let Mint back, invite them again.",
    );
    expect(removedNotice("Mint", { helper: "h", sessionsEnded: 0, invitesRevoked: 3, coverEnded: false })).toContain("3 pending invites for them were cancelled.");
    // Japanese and Chinese run their sentences on after the full stop
    setLang("ja");
    expect(removedNotice("ミント", { helper: "h", sessionsEnded: 1, invitesRevoked: 0, coverEnded: false })).toBe(`${t("people.removed", { name: "ミント" })}${t("people.removedAgain", { name: "ミント" })}`);
  });

  it("says no Undo: a removal ends every session of theirs, so the notice says they can be invited again instead", () => {
    const notice = removedNotice("Mint", { helper: "h", sessionsEnded: 2, invitesRevoked: 0, coverEnded: false });
    expect(notice).not.toMatch(/undo/i);
    for (const lang of LANGS) {
      setLang(lang);
      const text = removedNotice("Mint", { helper: "h", sessionsEnded: 2, invitesRevoked: 0, coverEnded: false });
      expect(text, lang).toContain("Mint");
      expect(text, lang).not.toMatch(/undo|元に戻|되돌|撤销/i);
    }
  });
});

describe("what each role can do", () => {
  const rows = () => Object.fromEntries(roleRows().map((r) => [r.id, [r.owner, r.helper]]));

  it("reads the approval rows from approval-core's own rule, so they cannot say something it does not", () => {
    const pairs: [string, ApprovalKind[]][] = [
      ["messages", ["message", "reply"]],
      ["money", ["money"]],
      ["posts", ["public_post"]],
      ["payments", ["payment_confirmation"]],
    ];
    for (const [id, kinds] of pairs) {
      const [owner, helper] = rows()[id]!;
      expect(owner, id).toBe(kinds.every((k) => mayDecide("owner", k)) ? "yes" : "no");
      expect(helper, id).toBe(kinds.every((k) => mayDecide("helper", k)) ? "yes" : "asks");
    }
    // and says what the canvas says: a helper decides messages and replies, and asks the owner about money, posts and payments
    expect(rows().messages).toEqual(["yes", "yes"]);
    expect(rows().money).toEqual(["yes", "asks"]);
    expect(rows().posts).toEqual(["yes", "asks"]);
    expect(rows().payments).toEqual(["yes", "asks"]);
  });

  it("holds only rows that are true of the app as built: the owner's two switches are kept, the canvas's Code row is not", () => {
    expect(roleRows().map((r) => r.id)).toEqual(["messages", "money", "posts", "payments", "see", "sales", "chats", "knows", "change"]);
    // what a helper's session reaches: the requests that wait, what the owner allows them, and nothing of what the team knows
    // or does (403 owner_only)
    expect(rows().see).toEqual(["yes", "yes"]);
    expect(rows().sales).toEqual(["yes", "allow"]);
    expect(rows().chats).toEqual(["yes", "allow"]);
    expect(rows().knows).toEqual(["yes", "no"]);
    expect(rows().change).toEqual(["yes", "no"]);
    const html = words(renderToString(<RolesPane />));
    expect(html).not.toMatch(/Use Code|example|Usually online/i);
    expect(html).toBe(
      "What each role can do What Owner Helper " +
        "Approve messages and replies to customers Yes Yes " +
        "Approve money: refunds, discounts, payments Yes No, asks you " +
        "Approve public posts Yes No, asks you " +
        "Confirm that a payment arrived Yes No, asks you " +
        "See the requests that wait for an answer Yes Yes " +
        "See sales, the AI budget and the plan Yes If you allow " +
        "See customer chats and orders Yes If you allow " +
        "See what the team knows and its past work Yes No " +
        "Change the team, rules, connections and settings Yes No " +
        "A request a helper can't approve waits for you. A helper can pass it on to you with a note. " +
        '"If you allow" is set for each helper in their row above. It is off until you turn it on, and it only lets them look: it never changes what they can approve.',
    );
    expect([canText("yes"), canText("no"), canText("asks"), canText("allow")]).toEqual(["Yes", "No", "No, asks you", "If you allow"]);
  });

  it("makes no claim about a helper in any language that is not the English one", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const text = words(renderToString(<RolesPane />));
      expect(text, lang).not.toMatch(/\{\w+\}/);
      for (const key of ["people.role.messages", "people.role.change", "people.roles.hint"] as const) expect(text, `${lang} ${key}`).toContain(DICT[lang][key]);
    }
  });
});

describe("sign-in and safety", () => {
  it("says what is true of how everyone signs in, which is Apple, and not what the canvas says of LINE", () => {
    const text = words(renderToString(<SafetyPane />));
    expect(text).toBe(
      "Sign-in and safety Everyone signs in with their own Apple ID. Nobody shares a password. Signing in with LINE is not available yet. Every approval is recorded with who made it. Each helper's devices are listed in Security, where you can sign one out.",
    );
    expect(text).not.toMatch(/LINE or email/);
  });
});

describe("what is typed", () => {
  it("reads one box as a LINE ID or an email, as the canvas has one box for both", () => {
    expect(identityOf("  beam.northlight ")).toEqual({ kind: "line", id: "beam.northlight" });
    expect(identityOf(" tum@example.com ")).toEqual({ kind: "email", address: "tum@example.com" });
    expect([contactKind(""), contactKind("  "), contactKind("beam"), contactKind("a@b.co")]).toEqual([null, null, "line", "email"]);
  });

  it("is ready to send only with a name the shop keeps and an account the rules accept", () => {
    expect(inviteReady("Beam", "beam.northlight")).toBe(true);
    expect(inviteReady("Beam", "beam@example.com")).toBe(true);
    for (const [name, contact] of [["", "beam"], ["  ", "beam"], ["Beam", ""], ["Beam", "   "], ["Beam", "no-at@"], ["Beam", "a b@c.com"], ["x".repeat(81), "beam"], ["Beam\u0007", "beam"]]) {
      expect(inviteReady(name, contact), `${name} / ${contact}`).toBe(false);
    }
    expect([nameTooLong("x".repeat(80)), nameTooLong("x".repeat(81)), nameTooLong("🙂".repeat(80)), nameTooLong("🙂".repeat(81)), nameTooLong("")]).toEqual([false, true, false, true, false]);
  });

  // Item 359 ("You can't invite yourself; the field says so"): the page compares what is typed with the owner's own account, as the
  // rules do (`invite` in @manut/people-rules), when the runtime says what that account is.
  describe("the owner's own account (item 359)", () => {
    const owner = { kind: "email", address: "Fon@Example.com" } as const;
    const lineOwner = { kind: "line", id: "fon.line" } as const;

    it("takes the owner's own email in any letters, and with outer spaces, for the owner's", () => {
      for (const typed of ["fon@example.com", "FON@EXAMPLE.COM", "  Fon@Example.com  "]) expect(isSelfInvite(typed, owner), typed).toBe(true);
    });

    it("takes the owner's own LINE ID, compared exactly, for the owner's", () => {
      expect(isSelfInvite("fon.line", lineOwner)).toBe(true);
      expect(isSelfInvite(" fon.line ", lineOwner)).toBe(true);
      expect(isSelfInvite("Fon.Line", lineOwner)).toBe(false);
    });

    it("never takes another account, another kind of account, or a half-typed address for the owner's", () => {
      expect(isSelfInvite("mint@example.com", owner)).toBe(false);
      expect(isSelfInvite("fon@example.co", owner)).toBe(false);
      expect(isSelfInvite("fon@example.com.au", owner)).toBe(false);
      expect(isSelfInvite("fon", owner)).toBe(false);
      expect(isSelfInvite("fon.line", owner)).toBe(false);
      expect(isSelfInvite("fon@example.com", lineOwner)).toBe(false);
      expect(isSelfInvite("", owner)).toBe(false);
    });

    it("says nothing when the runtime does not say who the owner is, which is not a guess that they differ", () => {
      for (const unknown of [undefined, null]) {
        expect(isSelfInvite("fon@example.com", unknown)).toBe(false);
        expect(inviteReady("Fon", "fon@example.com", unknown)).toBe(true);
      }
      // an owner account it cannot read is no account, so it cannot match one and nothing throws
      for (const unreadable of [{ kind: "email" }, { kind: "email", address: 7 }, { kind: "line", id: "" }, { kind: "sms", id: "x" }, "fon@example.com", 7]) {
        expect(isSelfInvite("fon@example.com", unreadable as never), JSON.stringify(unreadable)).toBe(false);
      }
    });

    it("holds the form's send for the owner's own account, and for nothing else it did not hold", () => {
      expect(inviteReady("Me", "fon@example.com", owner)).toBe(false);
      expect(inviteReady("Mint", "mint@example.com", owner)).toBe(true);
      expect(inviteReady("Beam", "beam.northlight", owner)).toBe(true);
      // a malformed address is still not ready, whoever the owner is
      expect(inviteReady("Mint", "no-at@", owner)).toBe(false);
    });

    it("words the runtime's refusal, in every language and with no slot left open", () => {
      for (const lang of LANGS) {
        setLang(lang);
        expect(refusalText("is_owner", "x"), lang).toBe(t("people.err.self"));
        expect(refusalText("is_owner", "x"), lang).not.toMatch(/\{\w+\}|^x$|people\.err/);
      }
      setLang("en");
      expect(refusalText("is_owner", "x")).toBe("That is your own account. You can't invite yourself. Write your helper's LINE ID or email address.");
    });
  });

  it("makes the end of the chosen day on this computer's calendar, and refuses what is not a day", () => {
    expect(endOfDay("2026-11-27")).toBe(new Date(2026, 10, 27, 23, 59, 59).getTime() / 1000);
    for (const bad of ["", "27/11/2026", "2026-02-30", "2026-13-01", "2026-11-31", "tomorrow", "2026-1-5"]) expect(endOfDay(bad), bad).toBeNull();
    expect(todayField(NOW)).toBe("2026-11-24");
    // The last day of February in a leap year exists; in another year it does not.
    expect(endOfDay("2028-02-29")).not.toBeNull();
    expect(endOfDay("2026-02-29")).toBeNull();
  });

  it("is ready to set cover only with a helper and a day that has not passed", () => {
    expect(coverReady("helper-mint", "2026-11-27", NOW)).toBe(true);
    expect(coverReady("helper-mint", "2026-11-24", NOW)).toBe(true); // today: it lasts to the end of today
    expect(coverReady("helper-mint", "2026-11-23", NOW)).toBe(false);
    expect(coverReady("", "2026-11-27", NOW)).toBe(false);
    expect(coverReady("helper-mint", "", NOW)).toBe(false);
    expect(coverReady("helper-mint", "2026-02-30", NOW)).toBe(false);
  });
});

describe("how the page moves between asking, waiting and done", () => {
  it("opens the form with empty fields, takes what is typed only while it is open, and closes it on Cancel", () => {
    expect(ui({ type: "name", text: "x" }).ask).toBeNull();
    const open = ui({ type: "openInvite" }, { type: "name", text: "Beam" }, { type: "contact", text: "beam.northlight" });
    expect(open.ask).toEqual({ kind: "invite", name: "Beam", contact: "beam.northlight" });
    expect(open.at).toBe("who");
    expect(peopleReduce(open, { type: "cancel" }).ask).toBeNull();
  });

  it("asks one question at a time, and none while a change is on its way", () => {
    const asking = ui({ type: "askRemove", helper: "helper-mint" });
    expect(asking.ask).toEqual({ kind: "remove", helper: "helper-mint" });
    const busy = peopleReduce(asking, { type: "begin", at: "who" });
    expect(busy.busy).toBe(true);
    for (const a of [{ type: "openInvite" }, { type: "askRemove", helper: "x" }, { type: "cancel" }, { type: "coverHelper", helper: "x" }, { type: "coverDay", day: "2026-11-27" }] as PeopleAction[]) {
      expect(peopleReduce(busy, a), a.type).toBe(busy);
    }
    expect(peopleReduce(busy, { type: "name", text: "typed while busy" })).toBe(busy);
  });

  it("closes the question and says what was done when a change is done, and keeps the invite whose link is open", () => {
    const sent = ui({ type: "openInvite" }, { type: "begin", at: "who" });
    const done = peopleReduce(sent, { type: "done", notice: "The invite is ready.", made: "inv-1" });
    expect(done).toMatchObject({ ask: null, busy: false, error: null, notice: "The invite is ready.", made: "inv-1" });
    // a later change that names no invite leaves the open link as it was; naming none closes it
    expect(peopleReduce(done, { type: "done", notice: "Removed." }).made).toBe("inv-1");
    expect(peopleReduce(done, { type: "done", notice: "Cancelled.", made: null }).made).toBeNull();
    expect(peopleReduce(done, { type: "dismiss" }).made).toBeNull();
  });

  it("keeps the form open when a refusal comes, so it can be fixed, unless what it was about is gone", () => {
    const sent = peopleReduce(ui({ type: "openInvite" }, { type: "name", text: "Beam" }), { type: "begin", at: "who" });
    const kept = peopleReduce(sent, { type: "failed", message: "That did not work.", close: false });
    expect(kept).toMatchObject({ busy: false, error: "That did not work.", notice: null });
    expect(kept.ask).toEqual({ kind: "invite", name: "Beam", contact: "" });
    expect(peopleReduce(sent, { type: "failed", message: "Gone.", close: true }).ask).toBeNull();
  });

  it("shows a change's words where it was asked, and keeps the cover's fields until the cover is set", () => {
    const typed = ui({ type: "coverHelper", helper: "helper-mint" }, { type: "coverDay", day: "2026-11-27" });
    expect(typed.cover).toEqual({ helper: "helper-mint", day: "2026-11-27" });
    expect(peopleReduce(typed, { type: "begin", at: "cover" }).at).toBe("cover");
    expect(peopleReduce(typed, { type: "done", notice: "x", resetCover: true }).cover).toEqual({ helper: "", day: "" });
    expect(peopleReduce(typed, { type: "failed", message: "x", close: false }).cover).toEqual({ helper: "helper-mint", day: "2026-11-27" });
  });

  it("marks a link as copied for a moment, and starts again on reset", () => {
    const copied = peopleReduce(PEOPLE_START, { type: "copied", invite: "inv-beam" });
    expect(copied.copied).toBe("inv-beam");
    expect(peopleReduce(copied, { type: "uncopy" }).copied).toBeNull();
    expect(peopleReduce(ui({ type: "openInvite" }, { type: "begin", at: "who" }), { type: "reset" })).toBe(PEOPLE_START);
  });
});

/** The calls a fake runtime answers, each recording the shop it was sent for. */
function calls(over: Partial<PeopleCalls> = {}) {
  const sent: { op: string; shop: string }[] = [];
  const note = (op: string, shop: string) => sent.push({ op, shop });
  const fake: PeopleCalls = {
    invite: async (shop, name, identity) => (note("invite", shop), { invite: { ...tum, id: "inv-new", name, identity, link: "https://dev.manut.xyz/join/new" } }),
    cancelInvite: async (shop, invite) => (note("cancel", shop), { invite }),
    remove: async (shop, helper) => (note("remove", shop), { helper, sessionsEnded: 2, invitesRevoked: 0, coverEnded: false }),
    setAway: async (shop, helper, until) => (note("away", shop), { away: { helperId: helper, name: "Mint", until, inForce: true } }),
    clearAway: async (shop) => (note("back", shop), { away: null }),
    allowHours: async (shop, helper, allowed) => (note("allowHours", shop), { helper, mayHours: allowed }),
    setAccess: async (shop, helper, access, on) => (note("access", shop), { helper, sees: { sales: false, chats: false, [access]: on } }),
    ...over,
  };
  return { fake, sent };
}
/** An error as the runtime throws it. */
const refused = (code: string, message = "words") => Object.assign(new Error(message), { code, message });

describe("the usual-hours grant", () => {
  it("turns it on and off for the one helper on the shop the list was read for, and off takes their hours away", async () => {
    const { fake, sent } = calls();
    const data = people({ helpers: [{ ...mint, mayHours: true, hours: { from: "18:00", to: "22:00" } }] });
    const off = await peopleDo(fake, data, { what: "allowHours", helper: "helper-mint", allowed: false });
    expect(off.data.helpers[0]).toMatchObject({ mayHours: false, hours: null });
    expect(off.action).toEqual({ type: "done", notice: "Mint can no longer set their usual hours, and the hours they set are gone." });
    const on = await peopleDo(fake, off.data, { what: "allowHours", helper: "helper-mint", allowed: true });
    expect(on.data.helpers[0]).toMatchObject({ mayHours: true, hours: null });
    expect(on.action).toEqual({ type: "done", notice: "Mint can now set their usual hours." });
    expect(sent).toEqual([{ op: "allowHours", shop: SHOP }, { op: "allowHours", shop: SHOP }]);
  });

  it("says a helper who is gone in plain words, closes nothing it should not, and reads the list again", async () => {
    const { fake } = calls({ allowHours: async () => { throw refused("not_a_helper"); } });
    const step = await peopleDo(fake, people(), { what: "allowHours", helper: "helper-mint", allowed: true });
    expect(step.action).toMatchObject({ type: "failed", message: "That person is no longer a helper. The list was refreshed." });
    expect(step.reread).toBe(true);
    expect(step.data.helpers[0]?.mayHours).toBe(false);
  });
});

describe("a helper's own usual hours", () => {
  const mine = (over: Partial<MineProps> = {}): MineProps => ({
    state: { kind: "ready", value: { shop: SHOP, hours: null, mayHours: true } },
    owner: "Noi",
    from: "",
    to: "",
    busy: false,
    error: null,
    notice: null,
    onFrom: () => {},
    onTo: () => {},
    onSave: () => {},
    onClear: () => {},
    onReload: () => {},
    ...over,
  });
  const helperPage = (m: MineProps) => props({ only: "Only Noi can see and change who can use Manut AI for Ran Pa Noi.", shop: "Ran Pa Noi", state: LOADING, mine: m });

  it("says whom to ask until the owner lets them, and shows no fields", () => {
    const p = helperPage(mine({ state: { kind: "ready", value: { shop: SHOP, hours: null, mayHours: false } } }));
    expect(words(view(p))).toContain("Your usual hours Noi has not let you set usual hours at Ran Pa Noi. Ask Noi if you would like to.");
    expect(byTestId(p, "people-mine-form")).toEqual([]);
  });

  it("offers a reload, reading only the person's own hours, after a read that failed and while the owner has not let them", () => {
    const reads: string[] = [];
    const onReload = () => reads.push("mine");
    const failed = helperPage(mine({ state: { kind: "unavailable", code: "unreachable", message: "No connection" }, onReload }));
    (byTestId(failed, "people-mine-retry")[0]!.props.onClick as () => void)();
    const waiting = helperPage(mine({ state: { kind: "ready", value: { shop: SHOP, hours: null, mayHours: false } }, onReload }));
    (byTestId(waiting, "people-mine-reload")[0]!.props.onClick as () => void)();
    expect(reads).toEqual(["mine", "mine"]);
    // the owner's own retry is not the helper's
    expect(byTestId(failed, "people-retry")).toEqual([]);
    expect(byTestId(helperPage(mine({ onReload })), "people-mine-reload")).toEqual([]);
  });

  it("shows the two times once let, saves only two different times, and clears what is set", () => {
    const saved: string[] = [];
    const ready = helperPage(mine({ from: "18:00", to: "22:00", onSave: () => saved.push("save") }));
    const html = words(view(ready));
    expect(html).toContain("Your usual hours In the workspace's time (Bangkok). Noi sees them on the People page as words only");
    expect(html).toContain("You have not set usual hours.");
    expect(byTestId(ready, "people-mine-save")[0]?.props.disabled).toBe(false);
    expect(byTestId(ready, "people-mine-clear")).toEqual([]);
    (byTestId(ready, "people-mine-form")[0]!.props.onSubmit as (e: { preventDefault(): void }) => void)({ preventDefault: () => {} });
    expect(saved).toEqual(["save"]);
    expect(byTestId(helperPage(mine({ from: "18:00", to: "18:00" })), "people-mine-save")[0]?.props.disabled).toBe(true);
    expect(byTestId(helperPage(mine({ from: "18:00", to: "" })), "people-mine-save")[0]?.props.disabled).toBe(true);
    const set = helperPage(mine({ state: { kind: "ready", value: { shop: SHOP, hours: { from: "18:00", to: "22:00" }, mayHours: true } } }));
    expect(words(view(set))).toContain("Usually online 18:00 to 22:00");
    expect(byTestId(set, "people-mine-clear")).toHaveLength(1);
  });

  it("is drawn only at a shop the person helps at, never in the owner's page", () => {
    expect(byTestId(props({ mine: mine() }), "people-mine")).toEqual([]);
    expect(hoursLine(null)).toBeNull();
    expect(hoursReady("22:00", "02:00")).toBe(true);
    expect(hoursReady("25:00", "02:00")).toBe(false);
  });
});

describe("the Security page's words", () => {
  it("names each kind of device, and says when it signed in and when it was last seen", () => {
    expect([deviceName("iphone"), deviceName("app"), deviceName(null)]).toEqual(["iPhone", "Manut AI app", "Another device"]);
    expect(deviceLines({ id: "hs-1", kind: "iphone", signedInAt: at(11, 2, 9), lastSeenAt: at(11, 24, 9, 48) }, NOW)).toEqual(["Signed in 2 November", "Last seen today at 09:48"]);
  });

  it("says a device that is gone in plain words, and the list moves on", () => {
    expect(refusalText("unknown_device", "x")).toBe("That device is not signed in any more. The list was refreshed.");
    expect(refusalText("bad_hours", "x")).toBe("Choose two different times of day.");
    expect(refusalText("helper_only", "x")).toBe("Only a helper has usual hours here.");
  });
});

describe("making a change", () => {
  it("names the shop the list was read for in every change, never another", async () => {
    const data = people({ away: covering });
    const { fake, sent } = calls();
    await peopleDo(fake, data, { what: "invite", name: "Tum", contact: "tum@example.com" });
    await peopleDo(fake, data, { what: "cancel", invite: "inv-beam" });
    await peopleDo(fake, data, { what: "remove", helper: "helper-mint" });
    await peopleDo(fake, data, { what: "away", helper: "helper-mint", until: at(11, 27, 23, 59) });
    await peopleDo(fake, data, { what: "back" });
    expect(sent).toEqual([
      { op: "invite", shop: SHOP },
      { op: "cancel", shop: SHOP },
      { op: "remove", shop: SHOP },
      { op: "away", shop: SHOP },
      { op: "back", shop: SHOP },
    ]);
  });

  it("puts a new invite first in the list, opens its link, and says it is ready", async () => {
    const step = await peopleDo(calls().fake, people(), { what: "invite", name: "Tum", contact: "tum@example.com" });
    expect(step.data.invites.map((i) => i.id)).toEqual(["inv-new", "inv-beam"]);
    expect(step.action).toEqual({ type: "done", notice: "The invite for Tum is ready.", made: "inv-new" });
    expect(step.reread).toBe(false);
  });

  it("takes a cancelled invite out of the list, names it in the words, and closes its link", async () => {
    const step = await peopleDo(calls().fake, people({ invites: [beam, tum] }), { what: "cancel", invite: "inv-beam" });
    expect(step.data.invites.map((i) => i.id)).toEqual(["inv-tum"]);
    expect(step.action).toEqual({ type: "done", notice: "The invite for Beam was cancelled.", made: null });
  });

  it("takes a removed helper out, with the invites that waited for their account and their cover, as many as the API counted", async () => {
    const mintInvite: ShopInvite = { ...tum, id: "inv-mint", name: "Mint", identity: { kind: "email", address: "MINT@example.com" } };
    const data = people({ invites: [beam, mintInvite], away: covering });
    const { fake } = calls({ remove: async (_shop, helper) => ({ helper, sessionsEnded: 2, invitesRevoked: 1, coverEnded: true }) });
    const step = await peopleDo(fake, data, { what: "remove", helper: "helper-mint" });
    expect(step.data.helpers).toEqual([]);
    // the invite for Mint's account (compared without case) goes; Beam's, for another account, stays
    expect(step.data.invites.map((i) => i.id)).toEqual(["inv-beam"]);
    expect(step.data.away).toBeNull();
    expect(step.action).toMatchObject({ type: "done" });
    expect((step.action as { notice: string }).notice).toBe(
      "Mint was removed and signed out on every device. 1 pending invite for them was cancelled. Their cover has ended. To let Mint back, invite them again.",
    );
    // with none counted, nothing else is taken out of the list
    const plain = await peopleDo(calls().fake, data, { what: "remove", helper: "helper-mint" });
    expect(plain.data.invites.map((i) => i.id)).toEqual(["inv-beam", "inv-mint"]);
    expect(plain.data.away).toEqual(covering);
  });

  it("sets the cover to what the API answers and says until when, and ends it", async () => {
    const until = at(11, 27, 23, 59);
    const step = await peopleDo(calls().fake, people(), { what: "away", helper: "helper-mint", until }, NOW);
    expect(step.data.away).toEqual({ helperId: "helper-mint", name: "Mint", until, inForce: true });
    expect(step.action).toEqual({ type: "done", notice: "Mint covers messages until Friday 27 November.", resetCover: true });
    const back = await peopleDo(calls().fake, people({ away: covering }), { what: "back" });
    expect(back.data.away).toBeNull();
    expect(back.action).toEqual({ type: "done", notice: "The cover has ended." });
  });

  it("says each refusal of the routes in plain words, and leaves the list as it was", async () => {
    const cases: [string, string][] = [
      ["already_invited", t("people.err.alreadyInvited")],
      ["already_helper", t("people.err.alreadyHelper")],
      ["bad_identity", t("people.err.identity")],
      ["invalid_name", t("people.err.name", { max: 80 })],
      ["invalid_request", t("people.err.invite")],
      ["unknown_invite", t("people.err.inviteGone")],
      ["not_pending", t("people.err.notPending")],
      ["not_a_helper", t("people.err.notHelper")],
      ["bad_date", t("people.err.date")],
      ["owner_only", t("people.err.ownerOnly")],
      ["no_shop", t("people.err.noShop")],
      ["not_found", t("people.err.notFound")],
    ];
    for (const [code, message] of cases) {
      const data = people();
      const { fake } = calls({ invite: async () => Promise.reject(refused(code, "the runtime's own words")) });
      const step = await peopleDo(fake, data, { what: "invite", name: "Tum", contact: "tum@example.com" });
      expect(step.data, code).toBe(data);
      expect(step.action, code).toMatchObject({ type: "failed", message });
    }
  });

  it("closes the question and reads the list again when what it was about is gone, and for a refusal that says the list moved on", async () => {
    for (const code of ["not_a_helper", "unknown_invite", "not_pending"]) {
      const { fake } = calls({ remove: async () => Promise.reject(refused(code)), cancelInvite: async () => Promise.reject(refused(code)) });
      for (const todo of [{ what: "remove", helper: "helper-mint" }, { what: "cancel", invite: "inv-beam" }] as const) {
        const step = await peopleDo(fake, people(), todo);
        expect(step.action, `${code} ${todo.what}`).toMatchObject({ type: "failed", close: true });
        expect(step.reread, `${code} ${todo.what}`).toBe(true);
      }
    }
    for (const code of ["already_invited", "already_helper"]) {
      const { fake } = calls({ invite: async () => Promise.reject(refused(code)) });
      const step = await peopleDo(fake, people(), { what: "invite", name: "Tum", contact: "tum@example.com" });
      expect(step.action).toMatchObject({ type: "failed", close: false });
      expect(step.reread).toBe(true);
    }
  });

  it("reads the list again when a change's outcome is unknown, and not when nothing was sent", async () => {
    const unknown = calls({ remove: async () => Promise.reject(refused("unavailable", t("rt.change.noReply"))) });
    const step = await peopleDo(unknown.fake, people(), { what: "remove", helper: "helper-mint" });
    expect(step.action).toEqual({ type: "failed", message: t("rt.change.noReply"), close: false });
    expect(step.reread).toBe(true);
    for (const code of ["offline", "signed_out", "bad_identity", "owner_only", "bad_date"]) {
      const none = calls({ invite: async () => Promise.reject(refused(code)) });
      expect((await peopleDo(none.fake, people(), { what: "invite", name: "Tum", contact: "tum@example.com" })).reread, code).toBe(false);
    }
  });

  it("says a failure it has no words for as the page's own, and a refusal it does not know in the runtime's words", async () => {
    const plain = await peopleDo(calls({ clearAway: async () => Promise.reject(new TypeError("boom")) }).fake, people(), { what: "back" });
    expect(plain.action).toMatchObject({ type: "failed", message: t("people.err.failed") });
    const other = await peopleDo(calls({ clearAway: async () => Promise.reject(refused("offline", "Offline: the Manut AI API cannot be reached.")) }).fake, people(), { what: "back" });
    expect(other.action).toMatchObject({ type: "failed", message: "Offline: the Manut AI API cannot be reached." });
    expect(refusalText("something_else", "its words")).toBe("its words");
  });

  it("says the same refusal in every language, with no slot left open", async () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const code of ["already_invited", "bad_date", "not_a_helper", "owner_only", "invalid_name", "helper_limit"]) expect(refusalText(code, "x"), `${lang} ${code}`).not.toMatch(/\{\w+\}|^x$/);
      expect(accessNotice("Mint", { sales: false, chats: false }, { sales: true, chats: true }), lang).not.toMatch(/\{\w+\}/);
    }
  });

  it("sets one helper's switches on the shop its list was read for, and shows what the runtime answered it now holds", async () => {
    const { fake, sent } = calls({ setAccess: async (shop, helper) => (sent.push({ op: "access", shop }), { helper, sees: { sales: true, chats: false } }) });
    const step = await peopleDo(fake, people(), { what: "access", helper: "helper-mint", access: "chats", on: true });
    expect(sent).toEqual([{ op: "access", shop: SHOP }]);
    expect(step.data.helpers[0]!.sees).toEqual({ sales: true, chats: false });
    expect(step.action).toEqual({ type: "done", notice: "Mint can now see sales and the AI budget." });
    expect(accessNotice("Mint", { sales: true, chats: false }, { sales: false, chats: true })).toBe(
      "Mint can no longer see sales and the AI budget. Mint can now see customer chats and orders.",
    );
    expect(accessNotice("Mint", { sales: true, chats: false }, { sales: true, chats: false })).toBe("Nothing changed for Mint.");
    // A helper the owner removed elsewhere: said in words, the list read again.
    const gone = await peopleDo(calls({ setAccess: async () => Promise.reject(refused("not_a_helper", "x")) }).fake, people(), { what: "access", helper: "helper-mint", access: "sales", on: true });
    expect(gone).toMatchObject({ action: { type: "failed", message: t("people.err.notHelper") }, reread: true });
  });

  it("says the limit in words when an invite is refused for it, and reads the list again", async () => {
    const step = await peopleDo(calls({ invite: async () => Promise.reject(refused("helper_limit", "x")) }).fake, people(), { what: "invite", name: "Nok", contact: "nok@example.com" });
    expect(step).toMatchObject({ action: { type: "failed", message: "A workspace can have up to 3 helpers, and invites that wait count too. Remove a helper or cancel an invite first." }, reread: true });
  });
});

describe("the page, drawn", () => {
  it("draws the canvas's list: the owner marked you, each helper with when they joined, then the invites that wait", () => {
    const html = words(view(props()));
    expect(html.startsWith("People Invite a helper Who can use Manut AI for Northlight Studio 2 people, 1 invited Helpers are free, up to 3. An invite that waits counts as one. ")).toBe(true);
    expect(html).toContain("Fon (you) Signed in on 1 device Owner");
    expect(html).toContain(
      "Mint Helper since 2 November mint@example.com. Signed in on 2 devices. May set their usual hours Helper Remove What Mint can see See sales, the AI budget and the plan See customer chats and orders",
    );
    expect(html).toContain("Beam Invite made today at 09:20. It works once, until Tuesday 1 December. Nobody can open a LINE invite yet: signing in with LINE is not built. Invited Copy link Cancel invite");
    // the canvas's words for what the page could not say as built are not on it, and no price but free
    expect(html).not.toMatch(/Usually online|Undo|We send the invite|Send invite|Use Code|฿|baht|\(example\)/);
  });

  it("shows a helper's usual hours as words, and the owner's switch for them, off until the owner turns it on (item 237k)", () => {
    const off = byTestId(props(), "people-hours-switch");
    expect(off).toHaveLength(1);
    expect(off[0]?.props.role).toBe("switch");
    expect(off[0]?.props["aria-checked"]).toBe(false);
    expect(off[0]?.props["aria-label"]).toBe("Mint may set their usual hours");
    const turned: [string, boolean][] = [];
    const press = { stopPropagation: () => {} };
    (byTestId(props({ onAllowHours: (h, a) => turned.push([h, a]) }), "people-hours-switch")[0]!.props.onClick as (e: typeof press) => void)(press);
    expect(turned).toEqual([["helper-mint", true]]);
    const withHours = people({ helpers: [{ ...mint, mayHours: true, hours: { from: "18:00", to: "22:00" } }] });
    const html = words(view(props({ state: { kind: "ready", value: withHours } })));
    expect(html).toContain("Signed in on 2 devices. Usually online 18:00 to 22:00 May set their usual hours");
    expect(byTestId(props({ state: { kind: "ready", value: withHours } }), "people-hours-switch")[0]?.props["aria-checked"]).toBe(true);
    // Nothing can be turned while a change is on its way or a question is open.
    expect(byTestId(props({ ui: ui({ type: "begin", at: "who" }) }), "people-hours-switch")[0]?.props.disabled).toBe(true);
    expect(byTestId(props({ ui: ui({ type: "askRemove", helper: "x" }) }), "people-hours-switch")[0]?.props.disabled).toBe(true);
  });

  it("gives each helper two switches of their own, off until the owner turns them on, named for that helper", () => {
    const ice: ShopHelper = { ...mint, id: "helper-ice", name: "Ice", sees: { sales: true, chats: false } };
    const seen: [string, unknown][] = [];
    const p = props({ state: { kind: "ready", value: people({ helpers: [mint, ice] }) }, onAccess: (helper, access, on) => seen.push([helper, { access, on }]) });
    const sales = byTestId(p, "people-sees-sales");
    const chats = byTestId(p, "people-sees-chats");
    expect(sales.map((s) => [s.props.role, s.props["aria-checked"]])).toEqual([["switch", false], ["switch", true]]);
    expect(chats.map((s) => s.props["aria-checked"])).toEqual([false, false]);
    expect(sales.map((s) => s.props["aria-label"])).toEqual(["Let Mint see sales, the AI budget and the plan", "Let Ice see sales, the AI budget and the plan"]);
    expect(chats[0]!.props["aria-label"]).toBe("Let Mint see customer chats and orders");
    // Each change names only the switch pressed, so the other is never sent from what this window read (CodeRabbit, 4 Dec 2026).
    const press = (el: (typeof sales)[number]) => (el.props.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: () => {} });
    press(chats[1]!);
    press(sales[0]!);
    expect(seen).toEqual([
      ["helper-ice", { access: "chats", on: true }],
      ["helper-mint", { access: "sales", on: true }],
    ]);
    // Nothing can be switched while a change is on its way or a question is open.
    for (const locked of [props({ ui: ui({ type: "begin", at: "who" }) }), props({ ui: ui({ type: "askRemove", helper: "helper-x" }) })]) {
      expect(byTestId(locked, "people-sees-sales").map((s) => s.props.disabled)).toEqual([true]);
    }
  });

  it("says the limit of three, and once every place is taken says so and offers no invite", () => {
    const helper = (id: string): ShopHelper => ({ ...mint, id, name: id });
    const full = props({ state: { kind: "ready", value: people({ helpers: [mint, helper("ice")], invites: [beam, old] }) } });
    expect(words(view(full))).toContain("This workspace has its 3 helpers. Remove a helper or cancel an invite to invite someone else.");
    expect(byTestId(full, "people-invite")[0]!.props.disabled).toBe(true);
    // An invite that ran out holds no place.
    const open = props({ state: { kind: "ready", value: people({ helpers: [mint], invites: [beam, old] }) } });
    expect(words(view(open))).toContain("Helpers are free, up to 3. An invite that waits counts as one.");
    expect(byTestId(open, "people-invite")[0]!.props.disabled).toBe(false);
    expect([placesFull(people({ helpers: [mint, helper("a"), helper("b")], invites: [] })), placesFull(people({ helpers: [], invites: [old, old, old] }))]).toEqual([true, false]);
    // A pending invite whose time has passed holds no place either, though the page still has it stored as pending.
    const lapsed = { ...beam, expiresAt: 1 };
    const three = people({ helpers: [mint, helper("a")], invites: [lapsed] });
    expect([placesFull(three, 999), placesFull(three, 1_000)]).toEqual([true, false]);
  });

  it("names the workspace in the heading, or says your workspace when none names it", () => {
    expect(words(view(props({ shop: "" })))).toContain("Who can use Manut AI for your workspace");
    expect(words(view(props({ shop: "Suan Dok Mai" })))).toContain("Who can use Manut AI for Suan Dok Mai");
  });

  it("says there is nobody else yet, and offers to invite", () => {
    const html = words(view(props({ state: { kind: "ready", value: people({ helpers: [], invites: [] }) } })));
    expect(html).toContain("1 person");
    expect(html).toContain("No helpers yet. Invite a helper to let someone else approve messages and replies.");
  });

  it("shows an invite that ran out as one that ran out, with neither Copy link nor Cancel invite", () => {
    const p = props({ state: { kind: "ready", value: people({ invites: [old] }) } });
    const html = words(view(p));
    expect(html).toContain("Ice This invite ran out on Tuesday 17 November. Invite again for a new link. Expired");
    expect(byTestId(p, "people-copy")).toHaveLength(0);
    expect(byTestId(p, "people-cancel-invite")).toHaveLength(0);
    // the owner and Mint are the two people; an invite that ran out is not invited
    expect(words(view(p))).toContain("Who can use Manut AI for Northlight Studio 2 people Helpers are free");
  });

  it("says plainly that Manut AI does not send the invite, in the form and beside the link", () => {
    const form = props({ ui: ui({ type: "openInvite" }) });
    const formHtml = words(view(form));
    expect(formHtml).toContain("Invite a helper Name 1 to 80 letters. This is how you will see them here. LINE ID or email Manut AI does not send the invite. You get a link to send them yourself. It works once, for 7 days.");
    expect(formHtml).not.toContain("We send");
    const made = props({ ui: ui({ type: "begin", at: "who" }, { type: "done", notice: t("people.inv.made", { name: "Beam" }), made: "inv-beam" }) });
    const madeHtml = words(view(made));
    expect(madeHtml).toContain("The invite for Beam is ready.");
    expect(madeHtml).toContain("Send this link to Beam yourself. Manut AI does not send it.");
    expect(madeHtml).toContain("Copy link");
    const link = byTestId(made, "people-link")[0]!;
    expect([link.props.value, link.props.readOnly]).toEqual(["https://dev.manut.xyz/join/token-beam", true]);
  });

  it("warns live in the Settings People invite form and disables submit when the owner types their own account (item 359b)", () => {
    const withOwner = people({ owner: { name: "Fon", devices: 1, identity: { kind: "email", address: "fon@example.com" } } });
    const selfUi = ui({ type: "openInvite" }, { type: "name", text: "Me" }, { type: "contact", text: " FON@example.com " });
    const selfProps = props({ state: { kind: "ready", value: withOwner }, ui: selfUi });
    expect(words(view(selfProps))).toContain(t("people.err.self"));
    expect(byTestId(selfProps, "people-contact-self")).toHaveLength(1);
    expect(byTestId(selfProps, "people-contact")[0]?.props["aria-invalid"]).toBe(true);
    expect(byTestId(selfProps, "people-make")[0]?.props.disabled).toBe(true);

    // Another address is accepted normally.
    const otherUi = ui({ type: "openInvite" }, { type: "name", text: "Tum" }, { type: "contact", text: "tum@example.com" });
    const otherProps = props({ state: { kind: "ready", value: withOwner }, ui: otherUi });
    expect(byTestId(otherProps, "people-contact-self")).toHaveLength(0);
    expect(byTestId(otherProps, "people-make")[0]?.props.disabled).toBe(false);
  });

  it("says what the kind of account typed needs: a LINE ID cannot be opened yet, an email only by an Apple ID that uses it", () => {
    const note = (contact: string) => {
      const p = props({ ui: ui({ type: "openInvite" }, { type: "contact", text: contact }) });
      return byTestId(p, "people-contact-note").map((e) => words(renderToString(e.props.children as ReactNode)));
    };
    expect(note("")).toEqual([]);
    expect(note("beam.northlight")).toEqual(["Signing in with LINE is not built yet, so an invite for a LINE ID cannot be opened until it is. To invite someone now, use their email address."]);
    expect(note("beam@example.com")).toEqual(["This invite opens only for someone who signs in with an Apple ID that uses this address."]);
  });

  it("says in the invite row that nobody can open a LINE invite yet, and not for an email", () => {
    const p = props({ state: { kind: "ready", value: people({ invites: [tum, beam] }) } });
    const rows = byTestId(p, "people-invite-row");
    const lines = rows.map((r) => drawn(r.props.children as ReactNode).filter((e) => e.props["data-testid"] === "people-invite-line").length);
    expect(lines).toEqual([1, 2]);
  });

  it("is not ready to make a link until there is a name and an account the rules accept, and is when there is", () => {
    const make = (name: string, contact: string) =>
      byTestId(props({ ui: ui({ type: "openInvite" }, { type: "name", text: name }, { type: "contact", text: contact }) }), "people-make")[0]!.props.disabled;
    expect([make("", ""), make("Beam", ""), make("", "beam"), make("Beam", "beam"), make("Beam", "beam@example.com")]).toEqual([true, true, true, false, false]);
  });

  it("makes the link only from a form that is ready, on Enter or on the button, and cancels on Escape", () => {
    const onInvite = vi.fn();
    const dispatch = vi.fn();
    const p = props({ ui: ui({ type: "openInvite" }, { type: "name", text: "Beam" }, { type: "contact", text: "beam" }), onInvite, dispatch });
    const form = byTestId(p, "people-invite-form")[0]!;
    const submit = form.props.onSubmit as (e: { preventDefault(): void }) => void;
    const preventDefault = vi.fn();
    submit({ preventDefault });
    expect([preventDefault.mock.calls.length, onInvite.mock.calls.length]).toEqual([1, 1]);
    // not ready: an Enter in the form sends nothing
    const empty = props({ ui: ui({ type: "openInvite" }), onInvite });
    (byTestId(empty, "people-invite-form")[0]!.props.onSubmit as (e: { preventDefault(): void }) => void)({ preventDefault });
    expect(onInvite).toHaveBeenCalledTimes(1);
    (form.props.onKeyDown as (e: { key: string; preventDefault(): void }) => void)({ key: "Escape", preventDefault });
    expect(dispatch).toHaveBeenCalledWith({ type: "cancel" });
    // typing goes to the page's state
    (byTestId(p, "people-name")[0]!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Beam B" } });
    expect(dispatch).toHaveBeenCalledWith({ type: "name", text: "Beam B" });
  });

  it("asks about removing a helper in the helper's row, with the canvas's words, and the safe answer holding the focus", () => {
    const p = props({ ui: ui({ type: "askRemove", helper: "helper-mint" }) });
    const html = words(view(p));
    expect(html).toContain(
      "Remove Mint? Mint can no longer sign in to Northlight Studio. Requests Mint was looking at go back to you. What Mint approved stays as it was. Manut AI keeps Mint's name with it. Remove Mint Keep Mint",
    );
    // the question stands in the row: the row's own buttons are not drawn beside it
    expect(byTestId(p, "people-helper")).toHaveLength(0);
    const keep = byTestId(p, "people-remove-keep")[0]!;
    expect(keep.props.autoFocus).toBe(true);
    expect(byTestId(p, "people-remove-yes")[0]!.props.autoFocus).toBeUndefined();
    expect(words(view(props({ ui: ui({ type: "askRemove", helper: "helper-mint" }), shop: "" })))).toContain("Mint can no longer sign in to this workspace.");
  });

  it("removes only when the owner says so, and Keep and Escape change nothing", () => {
    const onRemove = vi.fn();
    const dispatch = vi.fn();
    const p = props({ ui: ui({ type: "askRemove", helper: "helper-mint" }), onRemove, dispatch });
    (byTestId(p, "people-remove-yes")[0]!.props.onClick as () => void)();
    expect(onRemove).toHaveBeenCalledTimes(1);
    (byTestId(p, "people-remove-keep")[0]!.props.onClick as () => void)();
    expect(dispatch).toHaveBeenLastCalledWith({ type: "cancel" });
    (byTestId(p, "people-remove-question")[0]!.props.onKeyDown as (e: { key: string; preventDefault(): void }) => void)({ key: "Escape", preventDefault: () => {} });
    expect(dispatch).toHaveBeenLastCalledWith({ type: "cancel" });
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("asks nothing and offers nothing while a change is on its way or a question is open", () => {
    const busy = props({ ui: ui({ type: "begin", at: "who" }) });
    expect([byTestId(busy, "people-remove")[0]!.props.disabled, byTestId(busy, "people-cancel-invite")[0]!.props.disabled, byTestId(busy, "people-invite")[0]!.props.disabled]).toEqual([true, true, true]);
    const asking = props({ ui: ui({ type: "askRemove", helper: "helper-mint" }) });
    expect(byTestId(asking, "people-cancel-invite")[0]!.props.disabled).toBe(true);
    expect(byTestId(asking, "people-invite")[0]!.props.disabled).toBe(true);
    const idle = props();
    expect([byTestId(idle, "people-remove")[0]!.props.disabled, byTestId(idle, "people-cancel-invite")[0]!.props.disabled]).toEqual([false, false]);
  });

  it("draws Copy link for an invite with a link, says so when it has none, and copies exactly that link", () => {
    const onCopy = vi.fn();
    const p = props({ onCopy, state: { kind: "ready", value: people({ invites: [beam, { ...tum, link: null }] }) } });
    const [copy] = byTestId(p, "people-copy");
    (copy!.props.onClick as () => void)();
    expect(onCopy).toHaveBeenCalledWith("inv-beam", "https://dev.manut.xyz/join/token-beam");
    expect(byTestId(p, "people-copy")).toHaveLength(1);
    expect(words(view(p))).toContain("The link could not be read. Cancel this invite and make a new one.");
    // a link just made says it was copied for a moment
    const made = props({ ui: ui({ type: "done", notice: "x", made: "inv-beam" }, { type: "copied", invite: "inv-beam" }) });
    expect(words(renderToString(<PeopleView p={made} />))).toContain("Copied");
  });

  it("draws each person round, keeps their colour when the list around them changes, and keeps the owner's for the owner", () => {
    // a person's face (item 322): its box says whose it is, and its ground is the first thing its drawing fills
    const colour = (html: string, person: string) => new RegExp(`class="ui-av round"[^>]*data-person="${person}"[^>]*><svg[^]*?<rect width="512" height="512" fill="(#[0-9A-F]{6})"`).exec(html)?.[1];
    const before = view(props({ state: { kind: "ready", value: people({ helpers: [mint], invites: [beam, tum] }) } }));
    // Mint is removed and Tum's invite cancelled: Beam keeps the colour it had
    const after = view(props({ state: { kind: "ready", value: people({ helpers: [], invites: [beam] }) } }));
    expect(colour(before, beam.id)).toBeDefined();
    expect(colour(after, beam.id)).toBe(colour(before, beam.id));
    expect(colour(before, mint.id)).toBe(colour(view(props()), mint.id));
    expect(colour(before, "owner")).toBe(OWNER_LOOK.ground);
    // a round face is a circle, never the members' rounded square, and wears nothing
    expect(before).toMatch(/data-person="owner"[^>]*><svg[^>]*><defs><clipPath id="[^"]+"><circle cx="256" cy="256" r="256"\/>/);
    // nobody but the owner is drawn in the owner's colour, whatever their id
    for (const id of ["a", "helper-mint", "inv-beam", "practice-helper-mint", "practice-invite-beam", "x".repeat(300), ""]) {
      expect(personFace(id), id).toEqual(personFace(id));
      expect(personFace(id).ground, id).not.toBe(OWNER_LOOK.ground);
    }
  });

  it("marks the helper who covers while the cover is in force, and not once it is over", () => {
    const on = props({ state: { kind: "ready", value: people({ away: covering }) } });
    expect(byTestId(on, "people-covering")).toHaveLength(1);
    const over = props({ state: { kind: "ready", value: people({ away: { ...covering, inForce: false } }) } });
    expect(byTestId(over, "people-covering")).toHaveLength(0);
  });
});

describe("while you are away, drawn", () => {
  const away = (state: Partial<ShopPeople>, over: Partial<PeopleProps> = {}) => props({ state: { kind: "ready", value: people(state) }, ...over });

  it("offers one helper and a day, with the canvas's line that money, posts and settings still wait", () => {
    const html = words(view(away({})));
    expect(html).toContain("While you are away Choose one helper to cover messages until a day you choose. Money, public posts and settings still wait for you. Helper who covers Choose a helper Mint Away until Cover lasts to the end of that day. Set cover");
  });

  it("is not ready until a helper and a day that has not passed are chosen, then sets the cover", () => {
    const onCover = vi.fn();
    const set = (helper: string, day: string) => byTestId(away({}, { ui: ui({ type: "coverHelper", helper }, { type: "coverDay", day }), onCover }), "people-cover-set")[0]!.props.disabled;
    expect([set("", ""), set("helper-mint", ""), set("", "2026-11-27"), set("helper-mint", "2026-11-23"), set("helper-mint", "2026-11-27")]).toEqual([true, true, true, true, false]);
    const p = away({}, { ui: ui({ type: "coverHelper", helper: "helper-mint" }, { type: "coverDay", day: "2026-11-27" }), onCover });
    const preventDefault = vi.fn();
    (byTestId(p, "people-cover-form")[0]!.props.onSubmit as (e: { preventDefault(): void }) => void)({ preventDefault });
    expect(onCover).toHaveBeenCalledTimes(1);
    // the date field's earliest day is today, on this computer
    expect(byTestId(p, "people-cover-day")[0]!.props.min).toBe("2026-11-24");
  });

  it("says who covers and offers to end it, while it is in force, with no form beside it", () => {
    const onEndCover = vi.fn();
    const p = away({ away: covering }, { onEndCover });
    expect(words(view(p))).toContain("You are away until Friday 27 November. Mint is covering messages. End cover");
    expect(byTestId(p, "people-cover-form")).toHaveLength(0);
    (byTestId(p, "people-cover-end")[0]!.props.onClick as () => void)();
    expect(onEndCover).toHaveBeenCalledTimes(1);
  });

  it("says the cover is over once its day has passed, and offers the form again", () => {
    const p = away({ away: { ...covering, inForce: false, until: at(11, 20, 23, 59) } });
    const html = words(view(p));
    expect(html).toContain("The cover for Mint ended on Friday 20 November. Nobody is covering now.");
    expect(byTestId(p, "people-cover-end")).toHaveLength(0);
    expect(byTestId(p, "people-cover-form")).toHaveLength(1);
  });

  it("asks for a helper first when there is none to cover", () => {
    const p = away({ helpers: [] });
    expect(words(view(p))).toContain("Invite a helper first. Cover is one of your helpers, until a day you choose.");
    expect(byTestId(p, "people-cover-form")).toHaveLength(0);
  });

  it("shows what the last change said in the part it was made in, and nowhere else", () => {
    const cover = away({}, { ui: ui({ type: "begin", at: "cover" }, { type: "failed", message: "Choose a day that has not passed yet.", close: false }) });
    expect(byTestId(cover, "people-cover-error")).toHaveLength(1);
    expect(byTestId(cover, "people-who-error")).toHaveLength(0);
    const who = away({}, { ui: ui({ type: "begin", at: "who" }, { type: "done", notice: "Mint was removed." }) });
    expect(byTestId(who, "people-who-notice")).toHaveLength(1);
    expect(byTestId(who, "people-cover-notice")).toHaveLength(0);
  });
});

describe("when the list cannot be shown", () => {
  it("says it is reading, and shows no list, no roles and no Invite a helper", () => {
    const html = words(view(props({ state: LOADING })));
    expect(html).toBe("People Reading who can use Manut AI…");
  });

  it("says each refusal in words of its own, and offers Try again only where trying again can help", () => {
    const shown = (code: string, message = "the runtime's words") => view(props({ state: { kind: "unavailable", code, message } }));
    expect(words(shown("owner_only"))).toContain("Only the workspace's owner sees and changes who can use Manut AI for it.");
    expect(words(shown("no_shop"))).toContain("No workspace is linked to your account yet, so there is nobody to manage here.");
    expect(words(shown("not_found"))).toContain("There is no list of people for this workspace.");
    expect(words(shown("offline", "Offline: the Manut AI API cannot be reached."))).toContain("Offline: the Manut AI API cannot be reached. Try again");
    expect(words(shown("unavailable", t("people.err.unavailable")))).toContain("The people list did not answer. Try again. Try again");
    for (const code of ["owner_only", "no_shop", "not_found"]) expect(shown(code), code).not.toContain("people-retry");
    for (const code of ["offline", "unavailable", "signed_out", "unlinked"]) expect(shown(code), code).toContain("people-retry");
    for (const code of ["owner_only", "offline"]) expect(words(shown(code)), code).not.toMatch(/Invite a helper|What each role can do/);
  });

  it("asks again with Try again", () => {
    const onRetry = vi.fn();
    const p = props({ state: { kind: "unavailable", code: "unavailable", message: "x" }, onRetry });
    (byTestId(p, "people-retry")[0]!.props.onClick as () => void)();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("says a shop the person only helps at is its owner's, in the owner's name, and shows nothing else", () => {
    const only = helperShopWords({ name: "Ran Pa Noi", owner: "Noi" });
    expect(only).toBe("Only Noi can see and change who can use Manut AI for Ran Pa Noi. Ask Noi if someone should be added or removed.");
    const p = props({ only, state: LOADING });
    const html = words(view(p));
    expect(html).toBe(`People ${only}`);
    expect(helperShopWords({ name: "", owner: "" })).toContain("this workspace");
    // even a list that had been read for another shop is not shown while this one is
    expect(words(view(props({ only })))).toBe(`People ${only}`);
  });
});

describe("where People is offered", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is offered on Practice and Connected, and not on the loopback bridge the Playwright suite uses, which logs what it is sent", () => {
    expect(peopleOffered()).toBe(true);
    vi.stubGlobal("window", { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:1/?token=e2e" });
    expect(peopleOffered()).toBe(false);
    // a page that asks for its own runtime has People even where the suite's bridge is configured
    vi.stubGlobal("window", { __MANUT_BRIDGE_URL__: async () => "ws://127.0.0.1:1/?token=e2e", __MANUT_IN_PROCESS__: true });
    expect(peopleOffered()).toBe(true);
  });
});

describe("in every language", () => {
  it("draws every state of the page with no key missing and no slot left open", () => {
    const states: PeopleProps[] = [
      props(),
      props({ ui: ui({ type: "openInvite" }, { type: "name", text: "Tum" }, { type: "contact", text: "tum@example.com" }) }),
      props({ ui: ui({ type: "openInvite" }, { type: "contact", text: "beam.line" }) }),
      props({ ui: ui({ type: "askRemove", helper: "helper-mint" }) }),
      props({ ui: ui({ type: "done", notice: "ok", made: "inv-beam" }) }),
      props({ state: { kind: "ready", value: people({ away: covering, invites: [beam, tum, old] }) } }),
      props({ state: { kind: "ready", value: people({ helpers: [], invites: [] }) } }),
      props({ state: { kind: "unavailable", code: "unavailable", message: "x" } }),
      props({ only: helperShopWords({ name: "Ran Pa Noi", owner: "Noi" }) }),
      props({ state: LOADING }),
    ];
    for (const lang of LANGS) {
      setLang(lang);
      for (const [n, p] of states.entries()) {
        const html = words(view(p));
        expect(html, `${lang} state ${n}`).not.toMatch(/\{\w+\}|undefined|\[object/);
        expect(html, `${lang} state ${n}`).toContain(DICT[lang]["set.people"]);
      }
    }
  });

  it("keeps the product's name and the invitee's in the words about who sends the link, in each language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(t("people.form.contactHelp"), lang).toContain("Manut AI");
      expect(t("people.inv.send", { name: "Beam" }), lang).toContain("Beam");
      expect(t("people.inv.send", { name: "Beam" }), lang).toContain("Manut AI");
    }
  });
});

// Link a shop to your account (OwnerCodePane.tsx, ownerCode.ts): which of the page's states offer the code, and who is told why they
// see no shop. The section's own states are OwnerCodePane.test.tsx's. It has hooks, so these draw the page with react-dom/server only.
describe("the link code on the page", () => {
  const apple = { email: false, practice: false };
  const email = { email: true, practice: false };
  const noShop = (over: Partial<PeopleProps> = {}) => props({ state: { kind: "unavailable", code: "no_shop", message: "x" }, link: apple, ...over });
  const here = (html: string) => html.includes('data-testid="people-code"');
  const only = helperShopWords({ name: "Ran Pa Noi", owner: "Noi" });

  it("is last on a shop's page, in the words for another shop, with no explanation of a missing shop", () => {
    const html = view(props({ link: email }));
    expect(here(html)).toBe(true);
    expect(html.indexOf('data-testid="people-code"')).toBeGreaterThan(html.indexOf('data-testid="people-safety"'));
    expect(words(html)).toContain(t("linkcode.leadMore"));
    expect(words(html)).not.toContain(t("linkcode.whyEmail"));
  });

  it("is on the page of a shop the person only helps at, below the line that says so", () => {
    const html = view(props({ only, link: apple }));
    expect(words(html)).toContain(only);
    expect(here(html)).toBe(true);
    expect(html.indexOf('data-testid="people-code"')).toBeGreaterThan(html.indexOf('data-testid="people-only"'));
  });

  it("is on the page of a person in no shop, and tells a person who signed in by email why they see none", () => {
    const withEmail = words(view(noShop({ link: email })));
    expect(withEmail).toContain(t("people.err.noShop"));
    expect(withEmail).toContain(t("linkcode.whyEmail"));
    expect(withEmail).toContain(t("linkcode.lead"));
    expect(withEmail).not.toContain(t("linkcode.leadMore"));
    // an Apple sign-in is not an email's: it is offered the code without that explanation
    const withApple = words(view(noShop()));
    expect(withApple).toContain(t("linkcode.lead"));
    expect(withApple).not.toContain(t("linkcode.whyEmail"));
  });

  it("is not drawn while the list loads or when the list could not be read, where a retry is what the person needs", () => {
    expect(here(view(props({ state: LOADING, link: email })))).toBe(false);
    expect(here(view(props({ state: { kind: "unavailable", code: "unavailable", message: "x" }, link: email })))).toBe(false);
  });

  it("is not drawn where the page gives no link, as the page's other tests draw it", () => {
    expect(here(view(props()))).toBe(false);
    expect(here(view(props({ only })))).toBe(false);
    expect(here(view(noShop({ link: undefined })))).toBe(false);
  });

  it("starts the section afresh for another account, so a code never outlives the sign-in it was asked with", () => {
    // `PeopleView` has no hooks, so the page's tree can be read as it is: the section's key is what React starts it afresh on
    const keyFor = (account: string | undefined): string | null => {
      const found: { key: string | null }[] = [];
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) node.forEach(walk);
        else if (isValidElement<{ children?: unknown }>(node)) {
          if (node.type === OwnerCodePane) found.push(node);
          walk(node.props.children);
        }
      };
      walk(PeopleView({ p: props({ link: { email: false, practice: false, account } }) }));
      expect(found).toHaveLength(1);
      return found[0]!.key;
    };
    expect(keyFor("apple:owner-1")).toBe("apple:owner-1");
    expect(keyFor("apple:owner-1")).toBe(keyFor("apple:owner-1"));
    expect(keyFor("apple:owner-2")).not.toBe(keyFor("apple:owner-1"));
    // signed out is a key of its own, not the last account's
    expect(keyFor("")).not.toBe(keyFor("apple:owner-1"));
  });

  it("says in Practice that the code is pretend", () => {
    expect(words(view(props({ link: { email: false, practice: true } })))).toContain(t("linkcode.practice"));
    expect(words(view(props({ link: apple })))).not.toContain(t("linkcode.practice"));
  });

  it("is drawn in every language with no key missing and no slot left open", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const [n, p] of [props({ link: email }), props({ only, link: apple }), noShop({ link: email }), noShop()].entries()) {
        const html = words(view(p));
        expect(html, `${lang} state ${n}`).not.toMatch(/\{\w+\}|undefined|\[object/);
        expect(html, `${lang} state ${n}`).toContain(DICT[lang]["linkcode.title"]);
      }
    }
  });
});

describe("whether an invite still waits", () => {
  it("is the API's word and the clock's together: stored as pending, and its time not yet passed", () => {
    const a = { ...beam, expiresAt: 100 };
    // `expiresAt` is in seconds and the clock in milliseconds; the instant it ends is the first at which it no longer waits
    expect(invitePending(a, 99_999)).toBe(true);
    expect(invitePending(a, 100_000)).toBe(false);
    expect(invitePending(a, 100_001)).toBe(false);
    expect(invitePending({ ...a, state: "expired" }, 0)).toBe(false);
  });
});

describe("the timer that frees a place when an invite runs out", () => {
  it("asks again after each expiry, so the second invite gets its own timer, and holds the delay under a timer's largest", () => {
    const a = { ...beam, expiresAt: 100 };
    const b = { ...tum, expiresAt: 200 };
    expect(nextExpiryDelay([b, a], 0)).toBe(100_050);
    // After the first has passed, the same call finds the second: this is what each redraw's effect relies on.
    expect(nextExpiryDelay([b, a], 100_100)).toBe(100_000 - 100 + 50);
    expect(nextExpiryDelay([b, a], 200_000)).toBeNull();
    expect(nextExpiryDelay([{ ...a, state: "expired" }], 0)).toBeNull();
    expect(nextExpiryDelay([{ ...a, expiresAt: 2 ** 40 }], 0)).toBe(2 ** 31 - 1);
  });
});

describe("Item 327b People approval card and helper lastSeenAt", () => {
  it("renders Last here on a helper row when lastSeenAt is present", () => {
    const html = view(props({ state: { kind: "ready", value: people({ helpers: [{ ...mint, lastSeenAt: at(11, 24, 9, 48) }] }) } }));
    expect(html).toContain('data-testid="people-helper-last-here"');
    expect(words(html)).toContain("Last here today at 09:48");
  });

  it("opens, approves, and clears invite approvals through peopleReduce and peopleDo", async () => {
    const approval = { id: "ap-inv-1", revision: 1 };
    const opened = ui({ type: "openInvite" }, { type: "name", text: "Tum" }, { type: "contact", text: "tum@example.com" }, { type: "inviteApproval", approval });
    expect(opened.ask).toEqual({ kind: "invite", name: "Tum", contact: "tum@example.com", approval });
    // Editing name or contact is frozen once the approval card is open.
    expect(peopleReduce(opened, { type: "name", text: "Changed" }).ask).toEqual(opened.ask);
    // Rendering InviteForm with an open approval shows the approval card with Cancel autoFocus.
    const html = view(props({ ui: opened }));
    expect(html).toContain('data-testid="people-invite-approval"');
    expect(html).toContain('data-testid="people-approve-cancel"');
    expect(words(html)).toContain("Approve this invite?");
    // peopleDo runs openInviteApproval -> inviteApproval action, and approveInvite -> decision + invite(approval.id).
    const calls: PeopleCalls = {
      inviteApproval: vi.fn(async () => ({ approval })),
      inviteApprovalDecision: vi.fn(async () => ({})),
      invite: vi.fn(async () => ({ invite: tum })),
      cancelInvite: vi.fn(),
      remove: vi.fn(),
      setAway: vi.fn(),
      clearAway: vi.fn(),
      allowHours: vi.fn(),
      setAccess: vi.fn(),
    };
    const step1 = await peopleDo(calls, people(), { what: "openInviteApproval", name: "Tum", contact: "tum@example.com" }, NOW);
    expect(step1.action).toEqual({ type: "inviteApproval", approval });
    const step2 = await peopleDo(calls, people(), { what: "approveInvite", name: "Tum", contact: "tum@example.com", approval }, NOW);
    expect(calls.inviteApprovalDecision).toHaveBeenCalledWith(SHOP, approval, true);
    expect(calls.invite).toHaveBeenCalledWith(SHOP, "Tum", { kind: "email", address: "tum@example.com" }, "ap-inv-1");
    expect(step2.action).toMatchObject({ type: "done", made: tum.id });
    // Expired/declined approval refusal clears the approval card so the owner returns to the form cleanly.
    const expired = peopleReduce(opened, { type: "failed", message: "Timed out", close: false, clearApproval: true });
    expect(expired.ask).toEqual({ kind: "invite", name: "Tum", contact: "tum@example.com", approval: null });

    // Partial failure: if step 2 (decision) succeeded and step 3 (invite) fails, clearApproval is true so the card is never stuck.
    const step3Fail = await peopleDo(
      { ...calls, invite: vi.fn(async () => { throw refused("unavailable", "No reply"); }) },
      people(),
      { what: "approveInvite", name: "Tum", contact: "tum@example.com", approval },
      NOW,
    );
    expect(step3Fail.action).toMatchObject({ type: "failed", close: false, clearApproval: true });
    expect(step3Fail.reread).toBe(true);

    // Terminal step-2 approval refusals clear the card with localized words; transient offline leaves the card open.
    for (const code of ["already_decided", "approval_not_found", "approval_owner_mismatch"]) {
      const step2Terminal = await peopleDo(
        { ...calls, inviteApprovalDecision: vi.fn(async () => { throw refused(code, "raw"); }) },
        people(),
        { what: "approveInvite", name: "Tum", contact: "tum@example.com", approval },
        NOW,
      );
      expect(step2Terminal.action, code).toMatchObject({ type: "failed", close: false, clearApproval: true });
      if (step2Terminal.action.type === "failed") expect(step2Terminal.action.message, code).not.toBe("raw");
    }
    const step2Offline = await peopleDo(
      { ...calls, inviteApprovalDecision: vi.fn(async () => { throw refused("offline", "Offline"); }) },
      people(),
      { what: "approveInvite", name: "Tum", contact: "tum@example.com", approval },
      NOW,
    );
    expect(step2Offline.action).toEqual({ type: "failed", message: "Offline", close: false });
  });
});
