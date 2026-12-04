// The Code room's switch between Simple and Developer (item 328, CodeViewSwitch.tsx): a two-option radio group with one Tab stop, drawn
// by the kit's segmented control, whose arrows, Home and End move between the two and choose, and which sets the one choice of view the
// app keeps (codeView.ts), on this Mac, for the person at it. The view is drawn with react-dom/server and its presses read from the elements it returns, as KitPanel.test.tsx does.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { CODE_VIEW_KEY, codeView, resetCodeView, setCodeView, type CodeView } from "./codeView";
import { CodeViewSwitch, CodeViewSwitchView } from "./CodeViewSwitch";

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const options = (view: CodeView, onPick = vi.fn()) => drawn(CodeViewSwitchView({ view, onPick })).filter((e) => e.props.role === "radio");

/** A key press on option `i` of the switch, with the option its focus would move to standing in for the page's buttons. `order` is
 *  what happened, in the order it happened. `held` are the keys held with it. */
function press(view: CodeView, i: number, key: string, held: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}) {
  const order: string[] = [];
  const onPick = vi.fn(() => void order.push("pick"));
  const focus = vi.fn(() => void order.push("focus"));
  const found: string[] = [];
  const preventDefault = vi.fn();
  const target = { parentElement: { querySelector: (sel: string) => (found.push(sel), { focus }) } };
  (options(view, onPick)[i].props.onKeyDown as (e: unknown) => void)({ key, ...held, preventDefault, currentTarget: target });
  return { onPick, focus, found, preventDefault, order };
}
/** A press on option `i`, by a pointer that focused the option (`focused`) or did not. */
function click(view: CodeView, i: number, focused: boolean, onPick = vi.fn()) {
  const order: string[] = [];
  const pick = vi.fn((v: CodeView) => (order.push("pick"), onPick(v)));
  const button = { focus: vi.fn(() => void order.push("focus")) };
  vi.stubGlobal("document", { activeElement: focused ? button : null });
  (options(view, pick)[i].props.onClick as (e: unknown) => void)({ currentTarget: button });
  return { pick, focus: button.focus, order };
}

let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
  resetCodeView();
  setLang("en");
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetCodeView();
  setLang("en");
});

describe("the switch", () => {
  it("is a radio group named View with Simple and Developer, the chosen one checked", () => {
    for (const view of ["owner", "developer"] as const) {
      const html = renderToString(<CodeViewSwitchView view={view} onPick={vi.fn()} />);
      expect(html).toMatch(/^<div class="ui-modes k-seg" role="radiogroup" aria-label="View" data-testid="code-view-switch" data-view="(owner|developer)">/);
      const [simple, developer] = options(view);
      expect(simple.props.children).toBe("Simple");
      expect(developer.props.children).toBe("Developer");
      expect(simple.props["aria-checked"]).toBe(view === "owner");
      expect(developer.props["aria-checked"]).toBe(view === "developer");
    }
  });

  it("is drawn by the kit's segmented control, so its look is the kit's one copy and none of the room's own", () => {
    // the group is Modes' and Segmented's (packages/ui-kit/controls.css: .ui-modes, and .k-seg for the board's hover and ring)
    for (const o of options("owner")) expect(o.props.className).toBe("ui-mode");
    expect(renderToString(<CodeViewSwitchView view="owner" onPick={vi.fn()} />)).not.toContain("room-view");
  });

  it("is one Tab stop, the chosen option, as any radio group is", () => {
    expect(options("owner").map((o) => o.props.tabIndex)).toEqual([0, -1]);
    expect(options("developer").map((o) => o.props.tabIndex)).toEqual([-1, 0]);
  });

  it("says on each option what that view shows", () => {
    const [simple, developer] = options("owner");
    expect(simple.props.title).toBe(t("room.view.simpleTip"));
    expect(developer.props.title).toBe(t("room.view.developerTip"));
  });

  it("chooses the other view on a press, and does nothing on a press of the view already chosen", () => {
    const press = click("owner", 1, false);
    expect(press.pick).toHaveBeenCalledWith("developer");
    const again = click("owner", 0, true);
    expect(again.pick).not.toHaveBeenCalled();
    expect(again.focus).not.toHaveBeenCalled();
  });

  it("keeps the focus on the option pressed once the view is drawn, when the press had put it there, and leaves it alone otherwise", () => {
    // the box of the view now drawn takes the focus as it is drawn, so the focus is put back after the pick, never before it
    expect(click("owner", 1, true).order).toEqual(["pick", "focus"]);
    expect(click("developer", 0, true).order).toEqual(["pick", "focus"]);
    // a browser that does not focus a pressed button (WebKit's) leaves the focus where the person had it
    expect(click("owner", 1, false).order).toEqual(["pick"]);
  });

  it("moves to the other option with the arrows, choosing it and taking the focus with it once the view is drawn, both ways round", () => {
    for (const key of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) {
      const fromSimple = press("owner", 0, key);
      expect(fromSimple.onPick, key).toHaveBeenCalledWith("developer");
      expect(fromSimple.found, key).toEqual(['[data-testid="code-view-developer"]']);
      expect(fromSimple.focus, key).toHaveBeenCalledOnce();
      expect(fromSimple.order, key).toEqual(["pick", "focus"]);
      expect(fromSimple.preventDefault, key).toHaveBeenCalledOnce();
      const fromDeveloper = press("developer", 1, key);
      expect(fromDeveloper.onPick, key).toHaveBeenCalledWith("owner");
      expect(fromDeveloper.found, key).toEqual(['[data-testid="code-view-simple"]']);
    }
  });

  it("goes to the ends with Home and End, as the kit's segmented control does, choosing and taking the focus along", () => {
    const home = press("developer", 1, "Home");
    expect(home.onPick).toHaveBeenCalledWith("owner");
    expect(home.found).toEqual(['[data-testid="code-view-simple"]']);
    expect(home.order).toEqual(["pick", "focus"]);
    const end = press("owner", 0, "End");
    expect(end.onPick).toHaveBeenCalledWith("developer");
    expect(end.found).toEqual(['[data-testid="code-view-developer"]']);
    expect(end.order).toEqual(["pick", "focus"]);
  });

  it("keeps Home on the first and End on the last from the page, and changes nothing, since that option is chosen already", () => {
    for (const [view, i, key] of [["owner", 0, "Home"], ["developer", 1, "End"]] as const) {
      const p = press(view, i, key);
      expect(p.preventDefault, key).toHaveBeenCalledOnce();
      expect(p.onPick, key).not.toHaveBeenCalled();
      expect(p.focus, key).not.toHaveBeenCalled();
    }
  });

  it("leaves every other key alone: Tab leaves the group, and Space and Enter press the option as a button does", () => {
    for (const key of ["Tab", "Enter", " ", "d", "Escape"]) {
      const p = press("owner", 0, key);
      expect(p.onPick, key).not.toHaveBeenCalled();
      expect(p.preventDefault, key).not.toHaveBeenCalled();
      expect(p.focus, key).not.toHaveBeenCalled();
    }
  });

  it("leaves an arrow, Home or End held with ⌘, ⌃ or ⌥ to the browser and the app's own keys", () => {
    for (const held of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
        const p = press("owner", 0, key, held);
        expect(p.onPick, `${key} ${JSON.stringify(held)}`).not.toHaveBeenCalled();
        expect(p.preventDefault, `${key} ${JSON.stringify(held)}`).not.toHaveBeenCalled();
      }
    }
  });

  it("reads in all four languages, each its own words", () => {
    const words = LANGS.map((lang) => {
      setLang(lang);
      const html = renderToString(<CodeViewSwitchView view="owner" onPick={vi.fn()} />);
      for (const key of ["room.view", "room.view.simple", "room.view.developer"] as const) expect(html, `${lang} ${key}`).toContain(t(key).replace(/'/g, "&#x27;"));
      return `${t("room.view.simple")}|${t("room.view.developer")}`;
    });
    expect(new Set(words).size).toBe(LANGS.length);
  });
});

describe("the switch on the Code page", () => {
  it("shows the view this Mac keeps", () => {
    for (const view of ["owner", "developer"] as const) {
      saved.set(CODE_VIEW_KEY, view);
      resetCodeView();
      expect(renderToString(<CodeViewSwitch />), view).toContain(`data-view="${view}"`);
    }
  });

  it("sets the one choice of view the app keeps, which Settings and the first visit set too, and it outlasts a quit", () => {
    saved.set(CODE_VIEW_KEY, "owner");
    const onPick = vi.fn(setCodeView);
    click(codeView(), 1, false, onPick);
    expect(onPick).toHaveBeenCalledWith("developer");
    expect(codeView()).toBe("developer");
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
    // after a quit the choice is still the person's
    resetCodeView();
    expect(codeView()).toBe("developer");
    expect(renderToString(<CodeViewSwitch />)).toContain('data-view="developer"');
  });
});
