// People under the members on My team (TeamPeople.tsx; the redesign's team flow, "Invite a person to help" and "A helper's powers and
// hours"): the owner, the helpers with what they may see as switches, the hours drawn and held, the invites that wait, and each state
// the flow names, drawn with react-dom/server. The data is Settings › People's own (people.ts, PeoplePane.tsx), so what a change
// does and what a refusal says are tested there (PeoplePane.test.tsx); this is how My team draws them. The invite dialog is a portal
// and the saving ring a moment of state, which a string render leaves out: e2e/team-people.spec.ts has both.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { ShopAway, ShopHelper, ShopInvite, ShopPeople } from "../runtime/people";
import { LOADING } from "./load";
import { PEOPLE_START, refusalText, type PeopleUi } from "./people";
import type { PeopleProps } from "./PeoplePane";
import { InviteCard, PeopleSection } from "./TeamPeople";
import { withoutTags } from "../withoutTags";

/** Tuesday 24 November 2026, 10:00 on this computer's clock. */
const NOW = new Date(2026, 10, 24, 10, 0).getTime();
const at = (month: number, day: number, hour = 0, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime() / 1000;

const mint: ShopHelper = { id: "helper-mint", name: "Mint", identity: { kind: "email", address: "mint@example.com" }, joinedAt: at(11, 2, 9), devices: 2, hours: null, mayHours: false, sees: { sales: true, chats: false } };
const nid: ShopHelper = { id: "helper-nid", name: "Nid", identity: { kind: "email", address: "nid@example.com" }, joinedAt: at(11, 9, 9), devices: 1, hours: null, mayHours: false, sees: { sales: false, chats: true } };
const beam: ShopInvite = { id: "inv-beam", name: "Beam", identity: { kind: "line", id: "beam.northlight" }, state: "pending", createdAt: at(11, 24, 9, 20), expiresAt: at(12, 1, 9, 20), link: "https://dev.manut.xyz/join/token-beam" };
const tum: ShopInvite = { id: "inv-tum", name: "Tum", identity: { kind: "email", address: "tum@example.com" }, state: "pending", createdAt: at(11, 22, 14, 5), expiresAt: at(11, 29, 14, 5), link: "https://dev.manut.xyz/join/token-tum" };
const old: ShopInvite = { id: "inv-old", name: "Ice", identity: { kind: "email", address: "ice@example.com" }, state: "expired", createdAt: at(11, 10, 9), expiresAt: at(11, 17, 9), link: null };
const lost: ShopInvite = { ...beam, id: "inv-lost", name: "Lost", link: null };
const people = (over: Partial<ShopPeople> = {}): ShopPeople => ({ shop: "pilot:northlight", owner: { name: "Fon", devices: 1 }, helpers: [mint], invites: [beam, old], away: null, ...over });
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
  onAccess: () => {},
  onAllowHours: () => {},
  onRetry: () => {},
  ...over,
});
const ui = (over: Partial<PeopleUi>): PeopleUi => ({ ...PEOPLE_START, ...over });
const draw = (p: PeopleProps, online = true) => renderToString(<PeopleSection p={p} online={online} />);
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
/** The opening tag of the element with this test id, as the string render wrote it. */
const tag = (html: string, id: string) => html.match(new RegExp(`<[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1;
/** The words from just after the opening tag that holds `marker` (a slice of markup must not begin inside a tag). */
const after = (html: string, marker: string) => words(html.slice(html.indexOf(marker)).replace(/^[^>]*>/, ""));

/** Every element the view itself draws, without running the components it nests (those hold hooks). */
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...drawn(el.props.children as ReactNode)];
}

afterEach(() => setLang("en"));

describe("People on My team", () => {
  it("is a section named People, with the owner first and marked as you", () => {
    setLang("en");
    const html = draw(props());
    expect(html).toMatch(/<section[^>]*aria-labelledby="team-people-title"[^>]*data-testid="team-people"/);
    expect(after(html, 'id="team-people-title"')).toMatch(/^People/);
    expect(after(html, 'data-testid="team-people-owner"')).toMatch(/^Fon \(you\) Owner/);
    // the owner is the list's first row, before every helper
    expect(html.indexOf('data-testid="team-people-owner"')).toBeLessThan(html.indexOf('data-testid="team-people-helper"'));
  });

  it("says You when the owner gave no name", () => {
    setLang("en");
    const html = draw(props({ state: { kind: "ready", value: people({ owner: { name: " ", devices: 1 }, helpers: [], invites: [] }) } }));
    expect(after(html, 'data-testid="team-people-owner"')).toMatch(/^You Owner/);
  });

  it("says a team of one is just you, and offers the invite", () => {
    setLang("en");
    const html = draw(props({ state: { kind: "ready", value: people({ helpers: [], invites: [] }) } }));
    expect(after(html, 'data-testid="team-people-empty"')).toMatch(/^Just you\. Invite someone to help\./);
    expect(count(html, "team-people-helper")).toBe(0);
    expect(tag(html, "team-people-invite-open")).not.toMatch(/aria-disabled|disabled/);
    expect(words(html)).toContain("Invite a helper");
  });

  it("does not say it is just you while a helper or an invite is there", () => {
    expect(draw(props())).not.toContain('data-testid="team-people-empty"');
    expect(draw(props({ state: { kind: "ready", value: people({ helpers: [], invites: [beam] }) } }))).not.toContain('data-testid="team-people-empty"');
  });

  it("opens the invite from its button, and cannot while a question is open", () => {
    const dispatch = vi.fn();
    const [open] = drawn(PeopleSection({ p: props({ dispatch }), online: true })).filter((e) => e.props.testId === "team-people-invite-open");
    expect(open).toBeDefined();
    (open!.props.onClick as () => void)();
    expect(dispatch).toHaveBeenCalledWith({ type: "openInvite" });
    expect(tag(draw(props({ ui: ui({ ask: { kind: "remove", helper: "helper-mint" } }) })), "team-people-invite-open")).toMatch(/disabled/);
  });
});

describe("a helper's powers", () => {
  it("shows their name, since when and account, and what they may see as two switches that say what they are for", () => {
    setLang("en");
    const html = draw(props());
    const row = html.slice(html.indexOf('data-testid="team-people-helper"'), html.indexOf('data-testid="team-people-invite"'));
    expect(words(row)).toContain("Mint Helper since 2 November mint@example.com. Signed in on 2 devices. Helper");
    expect(tag(row, "team-people-sees-sales")).toMatch(/role="switch"[^>]*aria-checked="true"[^>]*aria-label="Let Mint see sales, the AI budget and the plan"/);
    expect(tag(row, "team-people-sees-chats")).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-label="Let Mint see customer chats and orders"/);
    expect(row).toMatch(/aria-label="What Mint can see"/);
  });

  it("draws each helper with their own switches", () => {
    setLang("en");
    const html = draw(props({ state: { kind: "ready", value: people({ helpers: [mint, nid], invites: [] }) } }));
    expect(count(html, "team-people-helper")).toBe(2);
    const second = html.slice(html.indexOf('data-helper="helper-nid"'));
    expect(tag(second, "team-people-sees-sales")).toMatch(/aria-checked="false"[^>]*aria-label="Let Nid see sales/);
    expect(tag(second, "team-people-sees-chats")).toMatch(/aria-checked="true"[^>]*aria-label="Let Nid see customer chats/);
  });

  it("offers Pause everyone as a power that is off and cannot be turned on, with the reason a screen reader hears from beside it", () => {
    setLang("en");
    const html = draw(props());
    const pause = tag(html, "team-people-pause");
    expect(pause).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-label="Pause everyone"[^>]*aria-disabled="true"/);
    const why = "A helper can&#x27;t be given Pause everyone yet. Only you can pause the team.";
    expect(pause).toContain(`title="${why}"`);
    expect(html).toContain(`>${why}</span>`);
  });

  it("says payments and deletes can never be given to a helper, and that no sales, chat or other switch can give them", () => {
    setLang("en");
    const html = draw(props());
    expect(after(html, 'data-testid="team-people-never"')).toMatch(/^Payments and deletes can never be given to a helper\./);
    // there is no power in the list that is a payment or a delete: two things to see, and the held Pause
    const powers = html.slice(html.indexOf('data-testid="team-people-powers"'), html.indexOf('data-testid="team-people-never"'));
    expect(powers.split('role="switch"').length - 1).toBe(3);
    expect(powers).not.toMatch(/pay|delete|refund/i);
  });

  it("draws the hours and holds them: days, from and to cannot be changed, and the row says nothing limits when a helper can help", () => {
    setLang("en");
    const html = draw(props());
    const hours = html.slice(html.indexOf('data-testid="team-people-hours"'), html.indexOf('data-testid="team-people-hours-why"'));
    expect(after(hours, 'data-testid="team-people-hours"')).toMatch(/^Hours Mon Monday Tue Tuesday Wed Wednesday Thu Thursday Fri Friday Sat Saturday Sun Sunday From To/);
    expect(hours.match(/class="k-chip"[^>]*aria-pressed="false"[^>]*disabled=""/g)).toHaveLength(7);
    expect(hours.match(/<input type="time" disabled=""/g)).toHaveLength(2);
    expect(after(html, 'data-testid="team-people-hours-why"')).toMatch(/^Hours for Mint are not available yet, so nothing limits when Mint can help\./);
    // the two fields are described by the sentence, so a screen reader hears why they are held
    const why = html.match(/id="([^"]+-hours-why)" class="ppl-why"/)![1];
    expect(hours.match(new RegExp(`aria-describedby="${why}"`, "g"))).toHaveLength(2);
  });

  it("writes the days as the person's language does, Monday first", () => {
    setLang("ja");
    const html = draw(props());
    expect(words(html.slice(html.indexOf('data-testid="team-people-hours"'), html.indexOf('data-testid="team-people-hours-why"')))).toContain("月 月曜日 火 火曜日");
  });

  it("says a helper is covering while the cover is in force, and only for that helper", () => {
    setLang("en");
    const both = { state: { kind: "ready", value: people({ helpers: [mint, nid], invites: [], away: covering }) } } as const;
    const html = draw(props(both));
    expect(count(html, "team-people-covering")).toBe(1);
    expect(html.slice(html.indexOf('data-helper="helper-mint"'), html.indexOf('data-helper="helper-nid"'))).toContain('data-testid="team-people-covering"');
    expect(draw(props({ state: { kind: "ready", value: people({ away: { ...covering, inForce: false } }) } }))).not.toContain('data-testid="team-people-covering"');
  });
});

describe("asking to remove a helper", () => {
  const asking = ui({ ask: { kind: "remove", helper: "helper-mint" } });

  it("names the helper and the shop, says what stays, and holds the focus on the safe answer", () => {
    setLang("en");
    const html = draw(props({ ui: asking }));
    const q = html.slice(html.indexOf('data-testid="team-people-remove-question"'), html.indexOf('data-testid="team-people-invite"'));
    expect(words(q)).toContain("Remove Mint? Mint can no longer sign in to Northlight Studio. Requests Mint was looking at go back to you.");
    expect(words(q)).toContain("What Mint approved stays as it was.");
    expect(tag(q, "team-people-remove-keep")).toContain('autofocus=""');
    expect(tag(q, "team-people-remove-yes")).not.toContain("autofocus");
    expect(words(q)).toMatch(/Remove Mint Keep Mint/);
  });

  it("puts the question where the switches were, so nothing can be changed under it", () => {
    const html = draw(props({ ui: asking }));
    expect(html).not.toContain('data-testid="team-people-powers"');
    expect(html).not.toContain('data-testid="team-people-hours"');
    // and the other things that change the list wait for the answer
    expect(tag(html, "team-people-remove")).toMatch(/disabled/);
    expect(tag(html, "team-people-cancel-invite")).toMatch(/disabled/);
    expect(tag(html, "team-people-invite-open")).toMatch(/disabled/);
  });

  it("holds both answers while the removal settles", () => {
    const html = draw(props({ ui: ui({ ...asking, busy: true }) }));
    expect(tag(html, "team-people-remove-yes")).toMatch(/disabled/);
    expect(tag(html, "team-people-remove-keep")).toMatch(/disabled/);
  });

  it("asks the question under the helper it was asked for and no other", () => {
    const html = draw(props({ ui: ui({ ask: { kind: "remove", helper: "helper-nid" } }), state: { kind: "ready", value: people({ helpers: [mint, nid], invites: [] }) } }));
    expect(count(html, "team-people-remove-question")).toBe(1);
    expect(html.slice(html.indexOf('data-helper="helper-mint"'), html.indexOf('data-helper="helper-nid"'))).toContain('data-testid="team-people-powers"');
    expect(html.slice(html.indexOf('data-helper="helper-nid"'))).toContain('data-testid="team-people-remove-question"');
  });
});

describe("the invites", () => {
  it("shows an invite that waits with its lines, Copy link and Cancel invite", () => {
    setLang("en");
    const html = draw(props());
    const row = html.slice(html.indexOf('data-invite="inv-beam"'), html.indexOf('data-invite="inv-old"'));
    expect(words(row)).toContain("Beam Invite made today at 09:20. It works once, until Tuesday 1 December.");
    expect(words(row)).toContain("Nobody can open a LINE invite yet: signing in with LINE is not built.");
    expect(row).toContain('data-testid="team-people-invite-tag"');
    expect(after(row, 'data-testid="team-people-invite-tag"')).toMatch(/^Invited/);
    expect(row).toMatch(/aria-label="Copy link: Beam"/);
    expect(row).toMatch(/aria-label="Cancel invite: Beam"/);
  });

  it("shows one that ran out as expired, with no link to copy and nothing to cancel", () => {
    setLang("en");
    const html = draw(props());
    const row = html.slice(html.indexOf('data-invite="inv-old"'));
    expect(row).toContain('data-state="expired"');
    expect(words(row)).toContain("Ice This invite ran out on Tuesday 17 November. Invite again for a new link. Expired");
    expect(row).not.toContain("team-people-copy");
    expect(row).not.toContain("team-people-cancel-invite");
  });

  it("draws an invite stored as pending as expired once its time has passed while the page stayed open, with no link to copy and nothing to cancel (CodeRabbit, 5 Dec 2026)", () => {
    setLang("en");
    // Beam's invite works until Tuesday 1 December 09:20; the page was opened on the 24th and is still open on the 2nd
    const later = new Date(2026, 11, 2, 10, 0).getTime();
    const html = draw(props({ nowMs: later }));
    const row = html.slice(html.indexOf('data-invite="inv-beam"'), html.indexOf('data-invite="inv-old"'));
    expect(row).toContain('data-state="expired"');
    expect(words(row)).toContain("Beam This invite ran out on Tuesday 1 December.");
    expect(after(row, 'data-testid="team-people-invite-tag"')).toMatch(/^Expired/);
    expect(row).not.toContain("team-people-copy");
    expect(row).not.toContain("team-people-cancel-invite");
    expect(row).not.toContain("team-people-no-link");
    // the same invite a moment before its time is still the one that waits, with both buttons
    const before = new Date(2026, 11, 1, 9, 19).getTime();
    const early = draw(props({ nowMs: before }));
    const wait = early.slice(early.indexOf('data-invite="inv-beam"'), early.indexOf('data-invite="inv-old"'));
    expect(wait).toContain('data-state="pending"');
    expect(wait).toMatch(/aria-label="Copy link: Beam"/);
    expect(wait).toMatch(/aria-label="Cancel invite: Beam"/);
  });

  it("says when a link was not kept, instead of a Copy link that has nothing to copy", () => {
    setLang("en");
    const html = draw(props({ state: { kind: "ready", value: people({ invites: [lost] }) } }));
    expect(count(html, "team-people-copy")).toBe(0);
    expect(after(html, 'data-testid="team-people-no-link"')).toMatch(/^The link could not be read\. Cancel this invite and make a new one\./);
  });

  it("opens the link to send in the invite's own row once it is made, and Copy link then says Copied", () => {
    setLang("en");
    const html = draw(props({ ui: ui({ made: "inv-beam", copied: "inv-beam" }) }));
    const row = html.slice(html.indexOf('data-invite="inv-beam"'), html.indexOf('data-invite="inv-old"'));
    expect(row).toContain('data-testid="people-link-box"');
    expect(row).toContain('value="https://dev.manut.xyz/join/token-beam"');
    expect(row).not.toContain('data-testid="team-people-copy"');
    expect(after(row, 'data-testid="people-copy-big"')).toMatch(/^Copied/);
  });

  it("says Copied on the row's own button for the invite just copied", () => {
    setLang("en");
    const html = draw(props({ state: { kind: "ready", value: people({ invites: [beam, tum] }) }, ui: ui({ copied: "inv-tum" }) }));
    expect(words(html.slice(html.indexOf('data-invite="inv-tum"')))).toContain("Copied");
    expect(words(html.slice(html.indexOf('data-invite="inv-beam"'), html.indexOf('data-invite="inv-tum"')))).toContain("Copy link");
  });
});

describe("the places", () => {
  it("holds Invite a helper with the reason once the shop's three places are taken by helpers and invites that wait", () => {
    setLang("en");
    const full = props({ state: { kind: "ready", value: people({ helpers: [mint], invites: [beam, tum] }) } });
    const html = draw(full);
    expect(tag(html, "team-people-invite-open")).toMatch(/aria-disabled="true"/);
    expect(html).toContain("This workspace has its 3 helpers. Remove a helper or cancel an invite to invite someone else.");
  });

  it("does not count an invite that ran out", () => {
    const html = draw(props({ state: { kind: "ready", value: people({ helpers: [mint], invites: [beam, old] }) } }));
    expect(tag(html, "team-people-invite-open")).not.toMatch(/aria-disabled|disabled/);
  });
});

describe("a change on its way", () => {
  it("holds what else changes the list: Remove, Cancel invite, the invite and the switches", () => {
    const html = draw(props({ ui: ui({ busy: true }) }));
    expect(tag(html, "team-people-remove")).toMatch(/disabled/);
    expect(tag(html, "team-people-cancel-invite")).toMatch(/disabled/);
    expect(tag(html, "team-people-invite-open")).toMatch(/disabled/);
    expect(tag(html, "team-people-sees-sales")).toMatch(/disabled/);
    expect(tag(html, "team-people-sees-chats")).toMatch(/disabled/);
  });

  it("says why the last change did not happen, in the list's own words, under People", () => {
    setLang("en");
    const html = draw(props({ ui: ui({ at: "who", error: "Mint's change did not save." }) }));
    expect(html).toMatch(/role="alert"[^>]*data-testid="people-who-error"/);
    expect(words(html)).toContain("Mint's change did not save.");
  });

  it("says what the last change did", () => {
    const html = draw(props({ ui: ui({ at: "who", notice: "Mint can see sales." }) }));
    expect(html).toMatch(/role="status"[^>]*data-testid="people-who-notice"/);
  });
});

describe("offline", () => {
  it("holds each change with the one reason, You're offline, and leaves the reading alone", () => {
    setLang("en");
    const html = draw(props({ state: { kind: "ready", value: people({ invites: [beam] }) } }), false);
    for (const id of ["team-people-invite-open", "team-people-remove", "team-people-cancel-invite", "team-people-sees-sales", "team-people-sees-chats"]) {
      expect(tag(html, id), id).toMatch(/aria-disabled="true"/);
      expect(tag(html, id), id).toContain("You&#x27;re offline");
    }
    // copying a link that is already here needs no connection
    expect(tag(html, "team-people-copy")).not.toMatch(/aria-disabled|disabled/);
    expect(count(html, "team-people-list")).toBe(1);
  });

  it("says offline before it says the places are full: the connection is the first thing to fix", () => {
    setLang("en");
    const html = draw(props({ state: { kind: "ready", value: people({ helpers: [mint], invites: [beam, tum] }) } }), false);
    expect(tag(html, "team-people-invite-open")).toContain("You&#x27;re offline");
    expect(html).not.toContain("This shop has its 3 helpers");
  });

  it("holds the removal's Remove when the connection goes while its question is open, says why beside it, and leaves Keep to press (CodeRabbit, 5 Dec 2026)", () => {
    setLang("en");
    const asking = ui({ ask: { kind: "remove", helper: "helper-mint" } });
    const off = draw(props({ ui: asking }), false);
    expect(tag(off, "team-people-remove-yes")).toMatch(/disabled/);
    // the reason is the one a screen reader hears with the button, and it is on the page for everyone else
    expect(tag(off, "team-people-remove-yes")).toMatch(/aria-describedby="[^"]*-rm-off"/);
    expect(after(off, 'data-testid="team-people-remove-offline"')).toContain("You're offline");
    expect(tag(off, "team-people-remove-keep")).not.toMatch(/\sdisabled/);
    // with the connection open there is nothing to say, and Remove can be pressed
    const on = draw(props({ ui: asking }), true);
    expect(on).not.toContain('data-testid="team-people-remove-offline"');
    expect(tag(on, "team-people-remove-yes")).not.toMatch(/\sdisabled/);
  });
});

describe("the invite's card (CodeRabbit, 5 Dec 2026)", () => {
  const ask = { name: "Beam", contact: "beam.northlight" };
  const card = (online: boolean) => renderToString(<InviteCard ask={ask} p={props()} online={online} />);

  it("holds Make invite link while the connection is down, with the one reason, though the name and the address are fine", () => {
    setLang("en");
    const html = card(false);
    expect(tag(html, "team-people-make")).toMatch(/aria-disabled="true"/);
    expect(tag(html, "team-people-make")).toContain("You&#x27;re offline");
    // cancelling stays possible
    expect(tag(html, "team-people-form-cancel")).not.toMatch(/aria-disabled|\sdisabled/);
  });

  it("makes the link when the connection is open and the name and the address are valid", () => {
    setLang("en");
    expect(tag(card(true), "team-people-make")).not.toMatch(/aria-disabled/);
  });

  it("still says what is missing before it says anything else when the connection is open", () => {
    setLang("en");
    const html = renderToString(<InviteCard ask={{ name: "", contact: "" }} p={props()} online />);
    expect(tag(html, "team-people-make")).toMatch(/aria-disabled="true"/);
    expect(tag(html, "team-people-make")).not.toContain("offline");
  });
});

describe("inviting yourself (item 359: \"You can't invite yourself; the field says so\")", () => {
  const SAID = "That is your own account. You can't invite yourself. Write your helper's LINE ID or email address.";
  const withOwner = (identity: ShopPeople["owner"]["identity"]): PeopleProps => props({ state: { kind: "ready", value: people({ owner: { name: "Fon", devices: 1, ...(identity === undefined ? {} : { identity }) } }) } });
  const email = withOwner({ kind: "email", address: "Fon@Example.com" });
  const cardFor = (contact: string, p: PeopleProps, online = true) => renderToString(<InviteCard ask={{ name: "Me too", contact }} p={p} online={online} />);

  it("says so in the field at once, in its polite line in place of the help, for the owner's own address in any letters", () => {
    setLang("en");
    for (const contact of ["fon@example.com", "FON@EXAMPLE.COM", "  Fon@Example.com "]) {
      const html = cardFor(contact, email);
      expect(words(html), contact).toContain(SAID);
      // one line says one thing: the help that the sentence replaces is not drawn beside it
      expect(words(html), contact).not.toContain("Manut AI does not send the invite. You get a link");
      expect(tag(html, "team-people-contact"), contact).toMatch(/aria-invalid="true"/);
    }
  });

  it("holds Make invite link for it, with that reason, and leaves Cancel to press", () => {
    setLang("en");
    const html = cardFor("fon@example.com", email);
    expect(tag(html, "team-people-make")).toMatch(/aria-disabled="true"/);
    expect(tag(html, "team-people-make")).toContain("You can&#x27;t invite yourself");
    expect(tag(html, "team-people-form-cancel")).not.toMatch(/aria-disabled|\sdisabled/);
  });

  it("compares a LINE ID exactly and never takes an email for a LINE ID", () => {
    setLang("en");
    const line = withOwner({ kind: "line", id: "fon.line" });
    expect(words(cardFor("fon.line", line))).toContain(SAID);
    for (const contact of ["Fon.Line", "fon.line2", "fon@example.com"]) {
      expect(words(cardFor(contact, line)), contact).not.toContain("You can't invite yourself");
      expect(tag(cardFor(contact, line), "team-people-make"), contact).not.toMatch(/aria-disabled/);
    }
  });

  it("says nothing of another address, of a half-typed one, and of an empty box, and lets the invite be made", () => {
    setLang("en");
    for (const contact of ["mint@example.com", "fon@example.co", "fon@example.com.au", ""]) {
      const html = cardFor(contact, email);
      expect(words(html), contact).not.toContain("You can't invite yourself");
      expect(tag(html, "team-people-contact"), contact).not.toMatch(/aria-invalid/);
    }
    expect(tag(cardFor("mint@example.com", email), "team-people-make")).not.toMatch(/aria-disabled/);
  });

  it("says nothing when the runtime does not say who the owner is, and nothing while the list is not read: the runtime's own refusal then stands", () => {
    setLang("en");
    for (const p of [withOwner(undefined), withOwner(null), props({ state: LOADING }), props({ state: { kind: "unavailable", code: "internal", message: "no" } })]) {
      const html = cardFor("fon@example.com", p);
      expect(words(html)).not.toContain("You can't invite yourself");
      expect(tag(html, "team-people-make")).not.toMatch(/aria-disabled/);
    }
  });

  it("still tells a malformed address in the address's own words, never as the owner's", () => {
    setLang("en");
    const html = cardFor("fon@", email);
    expect(words(html)).not.toContain("You can't invite yourself");
    expect(tag(html, "team-people-make")).toMatch(/aria-disabled="true"/);
  });

  it("says it in each language, in words and not in a key", () => {
    const starts = { ja: "それはご自身のアカウントです", ko: "그건 내 계정이에요", zh: "这是你自己的账号" } as const;
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const html = words(cardFor("fon@example.com", email));
      expect(html, lang).toContain(starts[lang]);
      expect(html, lang).not.toMatch(/people\.err|\{\w+\}/);
    }
  });
});

describe("loading and not loading", () => {
  it("shows a skeleton and nothing to press while it reads, and tells a screen reader the section is busy", () => {
    const html = draw(props({ state: LOADING }));
    expect(html).toMatch(/aria-busy="true"[^>]*data-testid="team-people"/);
    expect(html).toContain('data-testid="team-people-loading"');
    expect(html).not.toContain("team-people-invite-open");
    expect(html).not.toContain("team-people-list");
  });

  it("says in the pane's words why it could not read, with Try again", () => {
    setLang("en");
    const html = draw(props({ state: { kind: "unavailable", code: "internal", message: "The server said no." } }));
    expect(html).toMatch(/class="k-banner" data-tone="bad" data-testid="team-people-unavailable"/);
    expect(words(html)).toContain("The server said no.");
    expect(html).toContain('data-testid="team-people-retry"');
    expect(html).not.toContain("team-people-invite-open");
  });

  it("gives a refusal that Try again cannot mend its sentence, and no button", () => {
    for (const code of ["owner_only", "no_shop", "not_found"]) {
      const html = draw(props({ state: { kind: "unavailable", code, message: "raw message" } }));
      expect(html, code).not.toContain("team-people-retry");
      expect(words(html), code).toContain(words(refusalText(code, "raw message")));
    }
  });

  it("says each word in each language", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const html = draw(props());
      expect(words(html), lang).not.toMatch(/team\.people|people\./);
      expect(html, lang).toContain('data-testid="team-people-never"');
    }
  });
});

describe("Item 327b People additions (last here and invite approval card)", () => {
  it("shows Last here on a helper row when lastSeenAt is present and omits it when absent", () => {
    setLang("en");
    const withSeen = draw(props({ state: { kind: "ready", value: people({ helpers: [{ ...mint, lastSeenAt: at(11, 24, 9, 48) }] }) } }));
    expect(after(withSeen, 'data-testid="team-people-last-here"')).toMatch(/^Last here today at 09:48/);
    const withoutSeen = draw(props({ state: { kind: "ready", value: people({ helpers: [{ ...mint, lastSeenAt: null }] }) } }));
    expect(withoutSeen).not.toContain('data-testid="team-people-last-here"');
  });

  it("renders the invite approval card naming the helper, contact, workspace and link honesty, and locks Approve offline", () => {
    setLang("en");
    const approvedAsk = { name: "Tum", contact: "tum@example.com", approval: { id: "ap-inv-1", revision: 1 } };
    const html = renderToString(<InviteCard ask={approvedAsk} p={props()} online />);
    expect(html).toContain('data-testid="team-people-invite-approval"');
    expect(words(html)).toContain("Approve this invite?");
    expect(words(html)).toContain("Tum");
    expect(words(html)).toContain("tum@example.com");
    expect(words(html)).toContain("Northlight Studio");
    expect(words(html)).toContain("Manut AI does not send the invite.");
    expect(tag(html, "team-people-approve-send")).not.toMatch(/aria-disabled="true"/);
    expect(tag(html, "team-people-approve-cancel")).not.toMatch(/disabled/);
    const offlineHtml = renderToString(<InviteCard ask={approvedAsk} p={props()} online={false} />);
    expect(tag(offlineHtml, "team-people-approve-send")).toMatch(/aria-disabled="true"/);
    expect(tag(offlineHtml, "team-people-approve-cancel")).not.toMatch(/disabled/);
  });
});
