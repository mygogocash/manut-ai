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
/** The switch's options. `why` holds the switch for that reason: the view cannot change while New project's GitHub step is under way. */
const options = (view: CodeView, onPick = vi.fn(), why?: string) => drawn(CodeViewSwitchView({ view, onPick, why })).filter((e) => e.props.role === "radio");

/** A key press on option `i` of the switch, with the option its focus would move to standing in for the page's buttons. `order` is
 *  what happened, in the order it happened. `held` are the keys held with it. */
function press(view: CodeView, i: number, key: string, held: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}, why?: string) {
  const order: string[] = [];
  const onPick = vi.fn(() => void order.push("pick"));
  const focus = vi.fn(() => void order.push("focus"));
  const found: string[] = [];
  const preventDefault = vi.fn();
  const target = { parentElement: { querySelector: (sel: string) => (found.push(sel), { focus }) } };
  (options(view, onPick, why)[i].props.onKeyDown as (e: unknown) => void)({ key, ...held, preventDefault, currentTarget: target });
  return { onPick, focus, found, preventDefault, order };
}
/** A press on option `i`, by a pointer that focused the option (`focused`) or did not. */
function click(view: CodeView, i: number, focused: boolean, onPick = vi.fn(), why?: string) {
  const order: string[] = [];
  const pick = vi.fn((v: CodeView) => (order.push("pick"), onPick(v)));
  const button = { focus: vi.fn(() => void order.push("focus")) };
  vi.stubGlobal("document", { activeElement: focused ? button : null });
  (options(view, pick, why)[i].props.onClick as (e: unknown) => void)({ currentTarget: button });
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

// New project's GitHub step cannot be taken away while its ask is opening (the request's id is not known yet, so nothing could take it
// back) or an answer to it is settling (a Yes runs once and its result is shown in that panel only). The Developer view draws that
// panel and the Simple view does not, so the page holds this switch for that time (CodePage.tsx), and the switch says why the way
// the kit's controls do: still in the tab order, marked unavailable, the reason as the tooltip and as the description (CodeRabbit on #476).
describe("the switch while the page holds it", () => {
  const WHY = "New project is still working with GitHub. You can change the view when it is done.";
  const all = (view: CodeView, why?: string) => drawn(CodeViewSwitchView({ view, onPick: vi.fn(), why }));

  it("says why on each option: in the tab order, marked unavailable, the reason as its tooltip and as its description", () => {
    for (const view of ["owner", "developer"] as const) {
      const drawnHeld = all(view, WHY);
      const radios = drawnHeld.filter((e) => e.props.role === "radio");
      const reason = drawnHeld.find((e) => e.props.className === "k-vh");
      expect(reason?.props.children, view).toBe(WHY);
      expect(radios, view).toHaveLength(2);
      for (const o of radios) {
        expect(o.props["aria-disabled"], view).toBe(true);
        // never the browser's own `disabled`, which would take the option the person is on out of the tab order
        expect(o.props.disabled, view).toBeUndefined();
        expect(o.props.title, view).toBe(WHY);
        expect(o.props["aria-describedby"], view).toBe(reason?.props.id);
      }
      // it is still one Tab stop, the chosen option, and still names the view that is chosen
      expect(radios.map((o) => o.props.tabIndex), view).toEqual(view === "owner" ? [0, -1] : [-1, 0]);
      expect(radios.map((o) => o.props["aria-checked"]), view).toEqual(view === "owner" ? [true, false] : [false, true]);
    }
  });

  it("draws the reason beside the options, read as their description, and nothing of it when the switch is free", () => {
    const html = renderToString(<CodeViewSwitchView view="developer" onPick={vi.fn()} why={WHY} />);
    expect(html).toContain(`<span id="code-view-hold" class="k-vh">${WHY}</span>`);
    expect(html.match(/aria-describedby="code-view-hold"/g)).toHaveLength(2);
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/);
    // free, it is the switch it was: no mark, no description, no reason, and each option's own tip as its tooltip
    const free = renderToString(<CodeViewSwitchView view="developer" onPick={vi.fn()} />);
    expect(free).not.toMatch(/aria-disabled|aria-describedby|k-vh|code-view-hold/);
    const [simple, developer] = options("developer");
    expect(simple.props.title).toBe(t("room.view.simpleTip"));
    expect(developer.props.title).toBe(t("room.view.developerTip"));
  });

  it("takes no press while held, so the view stays as it is and the person is not moved", () => {
    for (const [view, i] of [["owner", 1], ["developer", 0]] as const) {
      const p = click(view, i, true, vi.fn(), WHY);
      expect(p.pick, view).not.toHaveBeenCalled();
      expect(p.focus, view).not.toHaveBeenCalled();
    }
  });

  it("takes no arrow, Home or End while held: each stays the switch's own key, but chooses nothing and moves nothing", () => {
    for (const [view, i] of [["owner", 0], ["developer", 1]] as const) {
      for (const key of ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End"]) {
        const p = press(view, i, key, {}, WHY);
        expect(p.onPick, `${view} ${key}`).not.toHaveBeenCalled();
        expect(p.focus, `${view} ${key}`).not.toHaveBeenCalled();
        expect(p.found, `${view} ${key}`).toEqual([]);
        // the arrow does not scroll the page either: the switch owns these keys held or free
        expect(p.preventDefault, `${view} ${key}`).toHaveBeenCalledOnce();
      }
    }
  });

  it("chooses again as soon as it is let go", () => {
    expect(click("owner", 1, false, vi.fn(), undefined).pick).toHaveBeenCalledWith("developer");
    expect(press("developer", 1, "ArrowLeft", {}, undefined).onPick).toHaveBeenCalledWith("owner");
  });

  it("gives its reason in all four languages, each its own words", () => {
    const said = LANGS.map((lang) => {
      setLang(lang);
      expect(t("room.view.hold"), lang).not.toBe("room.view.hold");
      return t("room.view.hold");
    });
    expect(new Set(said).size).toBe(LANGS.length);
  });

  it("is held by the connected switch when the page hands it a reason", () => {
    saved.set(CODE_VIEW_KEY, "developer");
    resetCodeView();
    const html = renderToString(<CodeViewSwitch why={WHY} />);
    expect(html).toContain('data-view="developer"');
    expect(html).toContain(`<span id="code-view-hold" class="k-vh">${WHY}</span>`);
    expect(renderToString(<CodeViewSwitch />)).not.toContain("code-view-hold");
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
