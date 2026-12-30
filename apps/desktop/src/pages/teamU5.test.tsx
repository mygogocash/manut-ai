// @vitest-environment jsdom
// U5 App Screens (Team, Member tabs, AddMember sentence match, LookEditor Cast heads, PauseAll checklist, and CSS token rules).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAST_HEADS, LEGACY_ACCESSORY_HEAD, parsePick, type FacePick } from "@manut/faces";
import { setLang } from "../i18n";
import type { Bot } from "../lib/protocol";
import type { JobRow, TeamState } from "../runtime/mission";
import { getStore } from "../state/store";
import { matchRoleSentence } from "./AddMember";
import { powerRows, type AddRole } from "./addMemberRules";
import { LOADING } from "./load";
import { LookEditorCard } from "./LookEditor";
import { commitLook, draftOf, lookChanged, lookWords, pickFromDraft } from "./lookDraft";
import { MemberPageView, type MemberPageProps } from "./MemberPage";
import { PAUSE_START } from "./pause";
import { TeamView, type TeamPauseProps, type TeamRow } from "./TeamPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2026, 11, 28, 10, 0).getTime();
const noop = () => {};
const bot = (name: string, display_name: string) => ({ name, display_name, status: "online", running: false }) as unknown as Bot;
const row = (over: Partial<TeamRow> = {}): TeamRow => ({
  name: "nam",
  displayName: "Nam",
  description: "Customer replies",
  status: "idle",
  open: noop,
  ...over,
});
const pauseProps = (over: Partial<TeamPauseProps> = {}, stateOver: Partial<TeamState> = {}): TeamPauseProps => ({
  state: {
    kind: "ready",
    value: { paused: false, since: null, members: ["nam", "pim"], routines: 2, running: [], holds: "team", templates: ["ton"], ...stateOver },
  },
  ui: PAUSE_START,
  nowMs: NOW,
  nameOf: (b) => b,
  onAsk: noop,
  onKeep: noop,
  onPause: noop,
  onResume: noop,
  onOpenJob: noop,
  ...over,
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLang("en");
  const s = getStore();
  s.dispatch({ type: "bots", bots: [bot("buddy", "Manut"), bot("nam", "Nam"), bot("pim", "Pim")] });
  s.dispatch({ type: "shops", list: [], current: null, left: [] });
  s.dispatch({ type: "conn", status: "open" });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLang("en");
});

describe("U5 Team summary, tinted tiles, and PauseAll checklist", () => {
  it("shows accurate member, working, waiting, and paused summary counts", () => {
    const members = [
      row({ name: "buddy", displayName: "Manut", lead: true, status: "working" }),
      row({ name: "nam", displayName: "Nam", status: "needs" }),
      row({ name: "pim", displayName: "Pim", status: "idle" }),
    ];
    const html = renderToString(<TeamView members={members} pause={pauseProps({}, { paused: true, since: 1000 })} />);
    expect(html).toContain('data-testid="team-summary"');
    expect(html).toContain("3 AI members");
    expect(html).toContain("1 working");
    expect(html).toContain("1 waiting for you");
    expect(html).toContain("Everyone is paused");
  });

  it("applies validated hex tints and ignores malformed tint values", () => {
    const tints = new Map<string, string>([
      ["nam", "#F6D5CB"],
      ["pim", "javascript:alert(1)"],
    ]);
    const html = renderToString(
      <TeamView
        members={[row({ name: "nam" }), row({ name: "pim", displayName: "Pim" })]}
        tints={tints}
        pause={pauseProps()}
      />,
    );
    expect(html).toContain("--u5-tint:#F6D5CB");
    expect(html).not.toContain("javascript:");
  });

  it("renders PauseAll confirmation with structured stop and safe checklist", () => {
    const html = renderToString(
      <TeamView
        members={[row({ name: "nam" })]}
        pause={pauseProps({ ui: { ...PAUSE_START, ask: true } })}
      />,
    );
    expect(html).toContain('data-testid="pause-dialog"');
    expect(html).toContain('data-testid="pause-steps"');
    expect(html).toContain("u5-pause-step u5-stop");
    expect(html).toContain("u5-pause-step u5-safe");
  });
});

describe("U5 Member profile tabs and keyboard navigation", () => {
  const memberProps = (over: Partial<MemberPageProps> = {}): MemberPageProps => ({
    member: { name: "nam", displayName: "Nam", role: "Customer replies", status: "idle" },
    powers: powerRows("nam"),
    jobs: { kind: "ready", value: [{ id: "j1", title: "Reply to customer", bot: "nam", stage: "checked", at: NOW / 1000 - 120 }] as JobRow[] },
    nowMs: NOW,
    onBack: noop,
    onMessage: noop,
    onOpenJob: noop,
    onRetry: noop,
    onEditLook: vi.fn(),
    ...over,
  });

  it("navigates all 4 tabs with keyboard arrows, Home, and End without adding interactive power controls", () => {
    const props = memberProps();
    act(() => root.render(<MemberPageView {...props} />));
    expect(host.querySelector('[data-testid="member-hero"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="member-edit-look"]')).not.toBeNull();
    const workPanel = host.querySelector<HTMLElement>('[role="tabpanel"][data-testid="member-panel-work"]');
    expect(workPanel).not.toBeNull();
    // All Work tab content (permissions summary + recent jobs) lives inside the Work tabpanel (U5-4).
    expect(workPanel?.querySelector('[data-testid="member-powers"]')).not.toBeNull();
    expect(workPanel?.querySelector('[data-testid="member-jobs-h"]')).not.toBeNull();

    const tablist = host.querySelector<HTMLElement>('[data-testid="member-tabs"]')!;
    const workTab = host.querySelector<HTMLButtonElement>('[data-testid="member-tab-work"]')!;
    workTab.focus();

    act(() => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(host.querySelector('[data-testid="member-panel-style"]')).not.toBeNull();
    expect(document.activeElement?.getAttribute("data-testid")).toBe("member-tab-style");

    act(() => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(host.querySelector('[data-testid="member-panel-powers"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="member-powers-safety"]')).not.toBeNull();
    // No select, checkbox, or switch controls; read powers never render any control.
    expect(host.querySelectorAll("select, input[type=checkbox], [role=switch]")).toHaveLength(0);
    const readRow = host.querySelector('[data-testid="member-power-read_orders"]')!;
    expect(readRow.textContent).toContain("Nam can read orders.");
    expect(readRow.querySelectorAll("button, select, input, [role=radio], [role=radiogroup], [role=switch]")).toHaveLength(0);
    // Write power (reply_customers) shows a plain sentence and never renders "Can do directly" or "Allowed".
    const replyRow = host.querySelector('[data-testid="member-power-reply_customers"]')!;
    expect(replyRow.textContent).toContain("Nam asks you first before replying to customers.");
    expect(replyRow.textContent).not.toContain("Can do directly");
    expect(replyRow.textContent).not.toContain("Allowed");
    expect(replyRow.textContent).toContain("Asks first");

    act(() => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(host.querySelector('[data-testid="member-panel-cost"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="member-cost-jobs-count"]')?.textContent).toBe("1");
    expect(host.querySelector('[data-testid="member-cost-note"]')?.textContent).toContain("Settings");

    act(() => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(host.querySelector('[data-testid="member-panel-work"]')).not.toBeNull();
    expect(document.activeElement?.getAttribute("data-testid")).toBe("member-tab-work");
  });

  it("shows dash for job count while loading and hides powers tab and Edit look when helper controls restrict powers", () => {
    act(() =>
      root.render(
        <MemberPageView
          {...memberProps({
            jobs: LOADING,
            initialTab: "cost",
            specialist: {
              controls: { showPowers: false, canOpenJobs: false, canMessageMember: false, canMessageLead: true, canManageTeam: false, restricted: true, restrictionNote: "Restricted" },
            },
          })}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="member-tab-powers"]')).toBeNull();
    expect(host.querySelector('[data-testid="member-edit-look"]')).toBeNull();
    expect(host.querySelector('[data-testid="member-cost-jobs-count"]')?.textContent).toBe("-");
  });

  it("resets active tab back to work when switching to another member", () => {
    act(() => root.render(<MemberPageView {...memberProps()} />));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-tab-cost"]')!.click());
    expect(host.querySelector('[data-testid="member-panel-cost"]')).not.toBeNull();
    act(() =>
      root.render(
        <MemberPageView
          {...memberProps({
            member: { name: "pim", displayName: "Pim", role: "Social posts", status: "idle" },
            powers: powerRows("pim"),
          })}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="member-panel-work"]')).not.toBeNull();
  });
});

describe("U5 AddMember sentence matching", () => {
  const roles: AddRole[] = [
    { name: "nam", displayName: "Nam", role: "Drafts replies to customers" },
    { name: "pim", displayName: "Pim", role: "Drafts posts and captions" },
    { name: "ton", displayName: "Ton", role: "Drafts the daily sales summary and flags refunds" },
  ];

  it("matches English and Thai job descriptions to the closest ready role", () => {
    expect(matchRoleSentence("answer customers on LINE", roles)?.name).toBe("nam");
    expect(matchRoleSentence("ช่วยตอบลูกค้าทางไลน์", roles)?.name).toBe("nam");
    expect(matchRoleSentence("write social posts and captions", roles)?.name).toBe("pim");
    expect(matchRoleSentence("ช่วยเช็กใบเสร็จและยอดขายให้หน่อย", roles)?.name).toBe("ton");
    expect(matchRoleSentence("", roles)).toBeNull();
    expect(matchRoleSentence("something completely unrelated zzz", roles)).toBeNull();
  });
});

describe("U5 LookEditor Cast heads, plain toggle, and allow-list validation (N4-1)", () => {
  it("renders all 6 selectable Cast heads, wear/plain switch, and never offers Manut's reserved head", () => {
    const html = renderToString(<LookEditorCard member="nam" onClose={noop} onSaved={noop} />);
    expect(html).toContain('data-testid="look-heads"');
    expect(html).toContain('data-testid="look-plain-toggle"');
    for (const h of CAST_HEADS) {
      expect(html).toContain(`data-testid="look-head-${h}"`);
    }
    expect(html).not.toContain('data-testid="look-head-manut"');
    expect(html).toContain('data-testid="look-name-count"');
  });

  it("preserves head and plain across draftOf, colour edits, plain toggles, and commitLook without silent stripping", async () => {
    // Round-trip a head + plain pick through a colour-only edit: neither head nor plain is dropped.
    const plainStart = draftOf({ colour: "peach", accessory: "none", head: "ploy", plain: true }, "Nam");
    expect(plainStart).toEqual({ colour: "peach", accessory: "none", head: "ploy", plain: true, name: "Nam" });
    expect(lookWords(plainStart, "nam")).toBe("Nam, peach");

    const recoloured = { ...plainStart, colour: "mint" as const };
    expect(lookChanged(plainStart, recoloured)).toBe(true);
    expect(pickFromDraft(recoloured)).toEqual({ colour: "mint", accessory: "none", head: "ploy", plain: true });

    const saved: FacePick[] = [];
    await commitLook(
      {
        renameBot: async () => undefined,
        setFaceLook: (_bot, pick) => {
          if (pick) saved.push(pick);
        },
      },
      "nam",
      "practice",
      recoloured,
      { rename: null, look: true },
    );
    expect(saved).toEqual([{ colour: "mint", accessory: "none", head: "ploy", plain: true }]);

    // Toggling plain from true to false is detected by lookChanged and preserves head.
    const wearing = { ...plainStart, accessory: "beret" as const, plain: false };
    expect(lookChanged(plainStart, wearing)).toBe(true);
    expect(pickFromDraft(wearing)).toEqual({ colour: "peach", accessory: "beret", head: "ploy", plain: false });

    // Malformed / reserved head fails closed and is stripped before saving.
    const unsafe = draftOf({ colour: "peach", accessory: "headset", head: "manut" as unknown as "mali" }, "Nam");
    expect(unsafe.head).toBeUndefined();
  });

  it("toggles wear/plain live in the editor and updates the preview label", () => {
    act(() => root.render(<LookEditorCard member="nam" onClose={noop} onSaved={noop} />));
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="look-plain-toggle"]')!;
    const preview = host.querySelector<HTMLElement>('[data-testid="look-preview"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(preview.getAttribute("aria-label")).toBe("Nam, peach, with a headset");

    // Take off the worn item (plain mode).
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(preview.getAttribute("aria-label")).toBe("Nam, peach");

    // Switch head to Nok while plain: stays plain.
    const nokRadio = host.querySelector<HTMLInputElement>('[data-testid="look-head-nok"]')!;
    act(() => nokRadio.click());
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(preview.getAttribute("aria-label")).toBe("Nam, peach");

    // Turn wear back on: puts Nok's default glasses on.
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(preview.getAttribute("aria-label")).toBe("Nam, peach, with glasses");
  });

  it("renders distinct accessory thumbnails and keeps head, label, and parsePick round-trips aligned when picking accessories (U5-1)", () => {
    act(() => root.render(<LookEditorCard member="nam" onClose={noop} onSaved={noop} />));

    // Each non-"none" accessory thumbnail draws its mapped Cast head rather than duplicating the current head.
    for (const [acc, expectedHead] of Object.entries(LEGACY_ACCESSORY_HEAD)) {
      const radio = host.querySelector<HTMLInputElement>(`[data-testid="look-thing-${acc}"]`);
      const svg = radio?.parentElement?.querySelector("svg");
      expect(svg?.getAttribute("data-head"), `thumbnail for ${acc}`).toBe(expectedHead);
    }

    // Picking Cap on Mali switches head to kit, draws kit's cap, announces "with a cap", and round-trips through parsePick.
    const capRadio = host.querySelector<HTMLInputElement>('[data-testid="look-thing-cap"]')!;
    act(() => capRadio.click());
    const preview = host.querySelector<HTMLElement>('[data-testid="look-preview"]')!;
    expect(preview.getAttribute("aria-label")).toBe("Nam, peach, with a cap");
    expect(preview.querySelector("svg")?.getAttribute("data-head")).toBe("kit");
    expect(host.querySelector<HTMLInputElement>('[data-testid="look-head-kit"]')?.checked).toBe(true);
    const capPick = pickFromDraft({ colour: "peach", accessory: "cap", head: "kit", plain: false, name: "Nam" });
    expect(parsePick(capPick)).toEqual(capPick);

    // Picking Bow tie maps to arm, preserves bowtie on round-trip through parsePick, and draws arm.
    const bowtieRadio = host.querySelector<HTMLInputElement>('[data-testid="look-thing-bowtie"]')!;
    act(() => bowtieRadio.click());
    expect(preview.getAttribute("aria-label")).toBe("Nam, peach, with a bow tie");
    expect(preview.querySelector("svg")?.getAttribute("data-head")).toBe("arm");
    expect(host.querySelector<HTMLInputElement>('[data-testid="look-head-arm"]')?.checked).toBe(true);
    const bowtiePick = pickFromDraft({ colour: "peach", accessory: "bowtie", head: "arm", plain: false, name: "Nam" });
    expect(parsePick(bowtiePick)).toEqual(bowtiePick);

    // Picking None keeps the current head (arm) plain and round-trips cleanly through parsePick.
    const noneRadio = host.querySelector<HTMLInputElement>('[data-testid="look-thing-none"]')!;
    act(() => noneRadio.click());
    expect(preview.getAttribute("aria-label")).toBe("Nam, peach");
    expect(preview.querySelector("svg")?.getAttribute("data-head")).toBe("arm");
    expect(host.querySelector<HTMLButtonElement>('[data-testid="look-plain-toggle"]')?.getAttribute("aria-checked")).toBe("false");
    const nonePick = pickFromDraft({ colour: "peach", accessory: "none", head: "arm", plain: true, name: "Nam" });
    expect(parsePick(nonePick)).toEqual(nonePick);
  });
});

describe("U5 CSS semantic token, 13px floor, and hygiene contract", () => {
  const sheets = [
    ["teamU5.css", readFileSync(join(__dirname, "teamU5.css"), "utf8")],
    ["lookEditor.css", readFileSync(join(__dirname, "lookEditor.css"), "utf8")],
  ] as const;

  for (const [name, css] of sheets) {
    it(`${name} uses no font-size under 13px, no Thai-clipping 1.35/1.45 line-height, no hardcoded corner radii, no raw linear(), and no --aui-yes`, () => {
      expect(css).not.toMatch(/var\(--fs-(?:9|10|11|12)(?:-\d)?\)/);
      expect(css).not.toMatch(/font-size:\s*(?:[0-9]|1[0-7])(?:\.\d+)?px/);
      expect(css).not.toMatch(/line-height:\s*(?:1\.35|1\.45)\b/);
      expect(css).not.toMatch(/\blinear\(/);
      expect(css).not.toMatch(/--aui-(?:on-)?yes\b/);
      expect(css).not.toMatch(/@font-face/i);
      // Every border-radius declaration must use a semantic token, 50%, 30%, 0, or inherit.
      for (const m of css.matchAll(/border-radius:\s*([^;]+);/g)) {
        const val = m[1] ?? "";
        expect(val.trim(), `${name}: border-radius: ${val}`).toMatch(/^(?:var\(--rad(?:-(?:xs|sm|lg|xl|pill))?\)|50%|30%|0|inherit)$/);
      }
    });
  }
});
