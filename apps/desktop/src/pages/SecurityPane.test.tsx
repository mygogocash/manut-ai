// Settings › Security for the shop's owner (item 237k, SecurityPane.tsx): each helper's devices drawn with their kind, when they signed
// in and when they were last seen; "Sign out this device" asking once in the device's row with the safe answer holding the focus; the
// sign-out sent for the shop the list was read for and that one device only; a refusal said in plain words; and the page listed
// only at a shop the person owns. The view uses no hooks, so a test calls it as a plain function to read its handlers.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import type { TeamState } from "../runtime/mission";
import type { ShopSecurity } from "../runtime/people";
import { LOADING } from "./load";
import { PauseSwitchView, SECURITY_START, SecurityView, heldReadFailure, pendingSignOuts, securityOffered, signOutStep, type SecurityProps } from "./SecurityPane";

const NOW = new Date(2026, 11, 4, 10, 0).getTime();
const at = (month: number, day: number, hour = 0, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime() / 1000;
const SHOP = "pilot:northlight";

const security = (): ShopSecurity => ({
  shop: SHOP,
  helpers: [
    {
      id: "helper-mint",
      name: "Mint",
      devices: [
        { id: "hs-phone", kind: "iphone", signedInAt: at(11, 12, 9), lastSeenAt: at(12, 4, 9, 48) },
        { id: "hs-app", kind: "app", signedInAt: at(12, 1, 14), lastSeenAt: at(12, 2, 20, 5) },
      ],
    },
    { id: "helper-beam", name: "Beam", devices: [] },
  ],
});

const props = (over: Partial<SecurityProps> = {}): SecurityProps => ({
  state: { kind: "ready", value: security() },
  ui: SECURITY_START,
  nowMs: NOW,
  onAsk: () => {},
  onKeep: () => {},
  onSignOut: () => {},
  onRetry: () => {},
  ...over,
});
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byTestId = (p: SecurityProps, id: string) => drawn(SecurityView({ p })).filter((e) => e.props["data-testid"] === id);
const refused = (code: string, message = "words") => Object.assign(new Error(message), { code, message });

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

describe("the Security page, drawn", () => {
  it("lists each helper with the devices they are signed in on, by kind, signed in and last seen", () => {
    const html = words(renderToString(<SecurityView p={props()} />));
    expect(html).toContain("Security The devices each helper is signed in on.");
    expect(html).toContain("Mint iPhone Signed in 12 November Last seen today at 09:48 Sign out this device Manut AI app Signed in 1 December Last seen 2 December at 20:05 Sign out this device");
    expect(html).toContain("Beam Not signed in on any device.");
    expect(byTestId(props(), "security-sign-out")).toHaveLength(2);
  });

  it("asks once in the device's row before anything is signed out, with Keep signed in holding the focus", () => {
    const asked: [string, string][] = [];
    (byTestId(props({ onAsk: (h, d) => asked.push([h, d]) }), "security-sign-out")[0]!.props.onClick as () => void)();
    expect(asked).toEqual([["helper-mint", "hs-phone"]]);
    const open = props({ ui: { ...SECURITY_START, ask: { helper: "helper-mint", device: "hs-phone" } } });
    const html = words(renderToString(<SecurityView p={open} />));
    expect(html).toContain("Sign Mint out on this device (iPhone)? Mint will need to sign in again on it. Their other devices stay signed in. Sign out Keep signed in");
    expect(byTestId(open, "security-keep")[0]?.props.autoFocus).toBe(true);
    expect(byTestId(open, "security-yes")[0]?.props.autoFocus).toBeUndefined();
    // While the question is open no other device can be asked about.
    expect(byTestId(open, "security-sign-out").every((b) => b.props.disabled === true)).toBe(true);
  });

  it("says when there are no helpers, while it reads, and why it could not, with Try again only where it could help", () => {
    expect(words(renderToString(<SecurityView p={props({ state: { kind: "ready", value: { shop: SHOP, helpers: [] } } })} />))).toContain("This workspace has no helpers yet.");
    expect(byTestId(props({ state: LOADING }), "security-loading")).toHaveLength(1);
    const owner = props({ state: { kind: "unavailable", code: "owner_only", message: "x" } });
    expect(words(renderToString(<SecurityView p={owner} />))).toContain("Only the workspace's owner");
    expect(byTestId(owner, "security-retry")).toEqual([]);
    expect(byTestId(props({ state: { kind: "unavailable", code: "unavailable", message: "x" } }), "security-retry")).toHaveLength(1);
  });

  it("is listed only at a shop the person owns", () => {
    expect(securityOffered({ role: "owner" })).toBe(true);
    expect(securityOffered({ role: "helper" })).toBe(false);
    expect(securityOffered(null)).toBe(false);
  });
});

describe("the sign-outs on their way", () => {
  it("counts them per visit, so a pending one at another shop does not hide this visit's failed read", () => {
    const p = pendingSignOuts();
    p.begin(1);
    expect(p.count(2)).toBe(0);
    p.begin(2);
    p.end(1);
    expect(p.count(1)).toBe(0);
    expect(p.count(2)).toBe(1);
    p.end(2);
    expect(p.count(2)).toBe(0);
  });
});

describe("a failed recovery read while a sign-out is on its way", () => {
  it("is held for that visit and turn, and shown once, when the sign-out ends", () => {
    const h = heldReadFailure<string>();
    h.hold(1, 3, "could not read");
    expect(h.release(1, 3)).toBe("could not read");
    expect(h.release(1, 3)).toBeNull();
  });

  it("is dropped when a newer read, a retry or another visit has come since", () => {
    const h = heldReadFailure<string>();
    h.hold(1, 3, "x");
    expect(h.release(1, 4)).toBeNull();
    h.hold(1, 3, "x");
    expect(h.release(2, 3)).toBeNull();
    h.hold(1, 3, "x");
    h.clear();
    expect(h.release(1, 3)).toBeNull();
  });
});

describe("signing a device out", () => {
  it("sends the shop the list was read for and that one device, and takes only it off the list", async () => {
    const sent: [string, string, string][] = [];
    const step = await signOutStep(async (shop, helper, device) => (sent.push([shop, helper, device]), { helper, device }), security(), { helper: "helper-mint", device: "hs-phone" });
    expect(sent).toEqual([[SHOP, "helper-mint", "hs-phone"]]);
    expect(step.data.helpers[0]?.devices.map((d) => d.id)).toEqual(["hs-app"]);
    expect(step.ui).toEqual({ ...SECURITY_START, notice: "Mint was signed out on that device (iPhone)." });
    expect(step.reread).toBe(false);
  });

  it("says a device that is gone in plain words, keeps the list as it was, and reads it again", async () => {
    const step = await signOutStep(async () => {
      throw refused("unknown_device");
    }, security(), { helper: "helper-mint", device: "hs-phone" });
    expect(step.ui.error).toBe("That device is not signed in any more. The list was refreshed.");
    expect(step.data.helpers[0]?.devices).toHaveLength(2);
    expect(step.reread).toBe(true);
  });
});

// Pause everyone on this page (item 359): a row that only asks My team for its own question. The row is a function of its props, so the
// tests call it as a plain function; the hook that feeds it the store's workspace is in SecurityPane.pause.test.tsx.
const teamOf = (over: Partial<TeamState> = {}): TeamState => ({ paused: false, since: null, members: ["nam", "pim"], routines: 2, running: [], holds: "team", ...over });
type PauseRow = Parameters<typeof PauseSwitchView>[0];
const rowOf = (over: Partial<PauseRow> = {}): PauseRow => ({ team: teamOf(), online: true, nowMs: NOW, onAsk: () => {}, ...over });
const pauseBy = (id: string, over: Partial<PauseRow> = {}) => drawn(PauseSwitchView(rowOf(over))).filter((e) => e.props["data-testid"] === id);
const pausedSince = (over: Partial<TeamState> = {}) => teamOf({ paused: true, since: at(12, 4, 9, 30), ...over });

describe("Pause everyone on the Security page (item 359)", () => {
  it("offers one button that only asks, with the hint's words, while the team is not paused", () => {
    const asked: string[] = [];
    const over = { onAsk: () => void asked.push("ask") };
    expect(words(renderToString(<PauseSwitchView {...rowOf(over)} />))).toBe(
      "My team Pause everyone One button stops the whole team at the next safe point. Use it when something looks wrong and you want to look first. Pause everyone",
    );
    const button = pauseBy("security-pause-open", over);
    expect(button).toHaveLength(1);
    expect(button[0]!.props.disabled).toBe(false);
    (button[0]!.props.onClick as () => void)();
    expect(asked).toEqual(["ask"]);
  });

  it("says the team is paused in the banner's words and offers nothing while it is paused", () => {
    const paused = { team: pausedSince() };
    expect(words(renderToString(<PauseSwitchView {...rowOf(paused)} />))).toBe("My team Pause everyone Everyone is paused since 09:30. Nothing is drafted, sent, posted or paid.");
    expect(pauseBy("security-pause-open", paused)).toEqual([]);
  });

  it("words the hint and the banner by what a pause holds on this runtime, as My team and the banner do", () => {
    expect(words(renderToString(<PauseSwitchView {...rowOf({ team: teamOf({ holds: "routines" }) })} />))).toContain("One button stops every routine of the team.");
    expect(words(renderToString(<PauseSwitchView {...rowOf({ team: pausedSince({ holds: "routines" }) })} />))).toContain("No routine runs until you resume.");
    expect(words(renderToString(<PauseSwitchView {...rowOf({ team: pausedSince({ holds: "jobs" }) })} />))).toContain("running jobs stop at the next safe point.");
  });

  it("still offers the button while the team has not been read: My team reads it and says what it cannot do", () => {
    const unread = { team: null };
    expect(words(renderToString(<PauseSwitchView {...rowOf(unread)} />))).toContain("One button stops the whole team at the next safe point.");
    expect(pauseBy("security-pause-open", unread)[0]!.props.disabled).toBe(false);
  });

  it("draws no row where the team is Manut alone: nobody to pause, and My team offers no button either", () => {
    expect(renderToString(<PauseSwitchView {...rowOf({ team: teamOf({ members: [] }) })} />)).toBe("");
  });

  it("holds the button and says why while offline, and says nothing of it once the team is paused or while online", () => {
    const off = { online: false };
    expect(pauseBy("security-pause-open", off)[0]!.props.disabled).toBe(true);
    expect(pauseBy("security-pause-offline", off)).toHaveLength(1);
    expect(words(renderToString(<PauseSwitchView {...rowOf(off)} />))).toContain("You're offline");
    expect(pauseBy("security-pause-offline")).toEqual([]);
    const pausedOff = { online: false, team: pausedSince() };
    expect(pauseBy("security-pause-offline", pausedOff)).toEqual([]);
    expect(pauseBy("security-pause-open", pausedOff)).toEqual([]);
  });

  it("holds the button while a switch of workspaces is on its way, so no ask is made for one about to be left", () => {
    expect(pauseBy("security-pause-open", { held: true })[0]!.props.disabled).toBe(true);
    expect(pauseBy("security-pause-offline", { held: true })).toEqual([]);
  });

  it("is a section of its own under a band that says whose it is, not one more device of the last helper's, and not a switch", () => {
    const [section] = pauseBy("security-pause");
    expect(section!.props["aria-label"]).toBe("My team");
    const html = renderToString(<PauseSwitchView {...rowOf()} />);
    expect(html).toContain('<div class="band"><h2 class="bh">My team</h2></div>');
    // pressing it flips nothing here, so it is a button and does not claim to be a switch
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain("aria-checked");
  });

  it("speaks all four languages", () => {
    const drawnIn = new Set<string>();
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      const html = words(renderToString(<PauseSwitchView {...rowOf()} />));
      expect(html).toContain(t("pause.button"));
      expect(html).toContain(t("pause.hint"));
      drawnIn.add(html);
    }
    // four different drawings: no language fell back to another's words
    expect(drawnIn.size).toBe(4);
  });

  it("comes last on the page, after each helper's devices, as the flow orders it", () => {
    const html = renderToString(<SecurityView p={props()} pause={<PauseSwitchView {...rowOf()} />} />);
    expect(html.lastIndexOf('data-testid="security-helper"')).toBeGreaterThan(-1);
    expect(html.lastIndexOf('data-testid="security-helper"')).toBeLessThan(html.indexOf('data-testid="security-pause"'));
    // a page given no row draws none
    expect(renderToString(<SecurityView p={props()} />)).not.toContain("security-pause");
  });
});
