// "What this machine is for" in Settings (item 278e; docs/multi-machine.md, part 14), drawn with react-dom/server from props, and its controls
// read from the elements it returns (the view uses no hooks), the recipe of code/BringBack.test.tsx. What a choice does to what is kept is in
// remote/role.test.ts, and the page's own Playwright spec (e2e/remote-settings.spec.ts) presses these in the app.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { ANYTHING, ROLE_PROJECTS_MAX, type MachineRole, type RoleProject } from "../remote/role";
import { RoleView, type RoleViewProps } from "./MachineRole";
import { withoutTags } from "../withoutTags";

const shop: RoleProject = { id: "shop-id", name: "Shop website" };
const till: RoleProject = { id: "till-id", name: "Till" };
const old: RoleProject = { id: "old-id", name: "Old shop" };
const only = (...projects: RoleProject[]): MachineRole => ({ kind: "projects", projects });
const props = (over: Partial<RoleViewProps> = {}): RoleViewProps => ({ role: ANYTHING, listed: [shop, till], failed: false, readFailed: false, onRetry: vi.fn(), onKind: vi.fn(), onTick: vi.fn(), ...over });

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byId = (p: RoleViewProps, id: string) => drawn(RoleView(p)).filter((e) => e.props["data-testid"] === id);
const radios = (p: RoleViewProps) => drawn(RoleView(p)).filter((e) => e.props.role === "radio");
const html = (p: RoleViewProps) => renderToString(createElement(RoleView, p));
const words = (p: RoleViewProps) => withoutTags(html(p)).replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const tickAs = (box: ReactElement<Record<string, unknown>>, checked: boolean) => (box.props.onChange as (e: { currentTarget: { checked: boolean } }) => void)({ currentTarget: { checked } });

afterEach(() => setLang("en"));

describe("What this machine is for", () => {
  it("starts as Anything: the three roles to choose from, Anything chosen, and no list of projects", () => {
    const p = props();
    expect(radios(p).map((r) => [r.props.children, r.props["aria-checked"]])).toEqual([["Anything", true], ["These projects only", false], ["Only when picked by name", false]]);
    expect(html(p)).toContain('role="radiogroup"');
    expect(byId(p, "machine-role-pick")).toHaveLength(0);
    const text = words(p);
    expect(text).toContain("What this machine is for");
    expect(text).toContain("New work from afar may start in any project on this machine.");
    expect(text).toContain("Chosen here, for every device that reaches this machine. It narrows the new work this machine takes on from afar and never gives a device more than its level allows.");
  });

  // The switch is the kit's Modes, whose arrow keys move and choose only where a caller asks (Segmented does). Here they
  // must stay off: an arrow would change the role as focus moved, and leaving "These projects only" empties its list.
  it("never changes the role as focus moves: its switch has no key handler, so only a click, Enter or Space picks", () => {
    const p = props({ role: only(shop) });
    const group = drawn(RoleView(p)).find((e) => e.props.role === "radiogroup");
    expect(group).toBeDefined();
    expect(group?.props.onKeyDown).toBeUndefined();
    expect(p.onKind).not.toHaveBeenCalled();
  });

  it("hands the page the kind that is picked, and does nothing when the one already chosen is picked again", () => {
    const p = props();
    (radios(p)[0].props.onClick as () => void)();
    expect(p.onKind).not.toHaveBeenCalled();
    (radios(p)[1].props.onClick as () => void)();
    (radios(p)[2].props.onClick as () => void)();
    expect((p.onKind as ReturnType<typeof vi.fn>).mock.calls).toEqual([["projects"], ["named"]]);
  });

  it("explains how this build handles the named role, with no project list", () => {
    const p = props({ role: { kind: "named" } });
    expect(radios(p).map((r) => r.props["aria-checked"])).toEqual([false, false, true]);
    expect(words(p)).toContain("This machine reports this choice to paired devices. The choice does not restrict new work from afar in this build.");
    expect(byId(p, "machine-role-pick")).toHaveLength(0);
    expect(words(p)).not.toContain("Projects this machine is for");
  });

  it("lists the projects this machine lists for These projects only, none ticked at first, and says nothing starts until one is", () => {
    const p = props({ role: only() });
    expect(radios(p).map((r) => r.props["aria-checked"])).toEqual([false, true, false]);
    const boxes = byId(p, "machine-role-pick");
    expect(boxes.map((b) => [b.props["aria-label"], b.props.checked, b.props.disabled])).toEqual([["Shop website", false, false], ["Till", false, false]]);
    const text = words(p);
    expect(text).toContain("Projects this machine is for");
    expect(text).toContain(`New work from afar starts only in the projects ticked below, at most ${ROLE_PROJECTS_MAX}. Work already running is not changed.`);
    expect(text).toContain("Tick the projects this machine is for. Until you do, nothing starts here from afar.");
  });

  it("shows the ticked projects and hands the page each tick and untick with the project it is for", () => {
    const p = props({ role: only(shop) });
    const boxes = byId(p, "machine-role-pick");
    expect(boxes.map((b) => b.props.checked)).toEqual([true, false]);
    expect(boxes.map((b) => b.props["data-project"])).toEqual(["shop-id", "till-id"]);
    tickAs(boxes[1], true);
    tickAs(boxes[0], false);
    expect((p.onTick as ReturnType<typeof vi.fn>).mock.calls).toEqual([[till, true], [shop, false]]);
    // With one ticked there is nothing left to prompt for.
    expect(words(p)).not.toContain("Tick the projects this machine is for.");
  });

  it("names a project of the role that this machine no longer lists, and says so once when none of them is left", () => {
    const some = props({ role: only(shop, old) });
    expect(words(some)).toContain("Old shop is no longer on this machine.");
    expect(words(some)).not.toContain("Shop website is no longer on this machine.");
    expect(words(some)).not.toContain("None of these projects is on this machine now.");
    // The ticked one that is still listed stays ticked.
    expect(byId(some, "machine-role-pick").map((b) => b.props.checked)).toEqual([true, false]);

    const none = props({ role: only(old, { id: "older-id", name: "Older shop" }), listed: [till] });
    expect(words(none)).toContain("None of these projects is on this machine now. Choose again.");
    expect(html(none)).toContain('role="alert"');
    // One line for all of them, not one for each.
    expect(words(none)).not.toContain("is no longer on this machine.");
    // Other roles have no projects to lose, and the list is still being read: nothing is said of what is gone.
    for (const quiet of [props({ role: { kind: "named" }, listed: [] }), props({ role: ANYTHING, listed: [] }), props({ role: only(old), listed: null })]) {
      expect(words(quiet)).not.toContain("is no longer on this machine.");
      expect(words(quiet)).not.toContain("None of these projects");
    }
  });

  it("stops at twenty: the twenty-first box is disabled and the page says why, and with room left no box is", () => {
    const many = Array.from({ length: ROLE_PROJECTS_MAX + 1 }, (_, n) => ({ id: `p-${n}`, name: `Project ${n}` }));
    const full = props({ role: only(...many.slice(0, ROLE_PROJECTS_MAX)), listed: many });
    const boxes = byId(full, "machine-role-pick");
    expect(boxes).toHaveLength(ROLE_PROJECTS_MAX + 1);
    // A ticked box stays enabled, so one can always be unticked to make room.
    expect(boxes.map((b) => b.props.disabled)).toEqual([...Array(ROLE_PROJECTS_MAX).fill(false), true]);
    expect(words(full)).toContain(`At most ${ROLE_PROJECTS_MAX} projects. Untick one to choose another.`);

    const room = props({ role: only(...many.slice(0, ROLE_PROJECTS_MAX - 1)), listed: many });
    expect(byId(room, "machine-role-pick").some((b) => b.props.disabled)).toBe(false);
    expect(words(room)).not.toContain("Untick one to choose another.");
  });

  it("says it is reading the projects, and that none are listed, without asking to tick anything in either", () => {
    const reading = props({ role: only(), listed: null });
    expect(words(reading)).toContain("Reading this machine's projects...");
    expect(byId(reading, "machine-role-pick")).toHaveLength(0);
    expect(words(reading)).not.toContain("Tick the projects this machine is for.");

    const empty = props({ role: only(), listed: [] });
    expect(words(empty)).toContain("This machine lists no projects yet. Open a project in Manut AI first.");
    expect(byId(empty, "machine-role-pick")).toHaveLength(0);
    expect(words(empty)).not.toContain("Tick the projects this machine is for.");
  });

  it("says when a choice could not be kept, and says nothing of it otherwise", () => {
    const failed = props({ failed: true });
    expect(words(failed)).toContain("Could not keep this choice. It stays as it was.");
    expect(html(failed)).toContain('role="alert"');
    expect(words(props())).not.toContain("Could not keep this choice.");
  });

  it("draws in every language the dictionaries carry, with the project's name and the limit put where each sentence has them and no slot left showing", () => {
    const p = props({ role: only(shop, old), listed: [shop] });
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      const text = words(p);
      expect(text, lang).toContain("Old shop");
      expect(text, lang).toContain("Shop website");
      expect(text, lang).toContain(String(ROLE_PROJECTS_MAX));
      expect(text, lang).not.toMatch(/\{\w+\}/);
    }
  });
});
