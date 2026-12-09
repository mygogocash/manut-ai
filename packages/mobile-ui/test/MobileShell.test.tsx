// The shell as a page sees it (src/shell/MobileShell.tsx, item 336), drawn in a stand-in host with stand-in pages: the three
// tabs and the pinned ones, the active tab, the tuck with the keyboard, the tablet's sidebar and its inert, Back, the
// Practice pill, and an ask drawn over the shell that no tab, Back or closing gesture answers.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { MobileHostProvider, type MobileHost } from "../src/host";
import { MobileShell, type MobileShellProps, type ShellWords } from "../src/shell/MobileShell";
import { ShellDrawer } from "../src/shell/ShellDrawer";
import type { PinnedTab, TabId } from "../src/shell/model";

const words: ShellWords = {
  home: "Home",
  manut: "Manut",
  more: "More",
  back: "Back",
  menu: "Menu",
  tabs: "Sections",
  practice: "Practice",
  exitPractice: "Exit",
};

function host(pinnedTabs?: readonly PinnedTab[]): MobileHost {
  return { YourMac: () => null, ...(pinnedTabs ? { pinnedTabs } : {}) };
}

function draw(over: Partial<MobileShellProps> = {}, pinned?: readonly PinnedTab[], children: ReactNode = <p>page</p>) {
  const onTab = vi.fn();
  const props: MobileShellProps = { words, tab: "home", onTab, title: "Home", keyboard: 0, wide: false, modal: false, children, ...over };
  const view = render(
    <MobileHostProvider host={host(pinned)}>
      <MobileShell {...props} />
    </MobileHostProvider>,
  );
  return { onTab, ...view };
}

const tabs = () => [...screen.getByTestId("shell-tabs").querySelectorAll("button")];

describe("the tab bar", () => {
  it("holds Home, Manut and More by name, and no pinned tab by default", () => {
    draw();
    expect(tabs().map((b) => b.getAttribute("aria-label"))).toEqual(["Home", "Manut", "More"]);
    expect(screen.getByRole("navigation", { name: "Sections" })).toBeTruthy();
  });

  it("draws Manut's tab as Manut's face", () => {
    draw();
    expect(screen.getByTestId("shell-tab-manut").querySelector("[data-face=manut]")).toBeTruthy();
  });

  it("marks the tab the page belongs to as the page, and only that one", () => {
    draw({ tab: "manut" });
    expect(tabs().map((b) => b.getAttribute("aria-current"))).toEqual([null, "page", null]);
  });

  it("tells the host which tab was pressed", () => {
    const { onTab } = draw();
    fireEvent.click(screen.getByTestId("shell-tab-more"));
    expect(onTab).toHaveBeenCalledWith("more");
  });

  it("adds up to two tabs the host pinned, after the three, with a count where one waits", () => {
    const { onTab } = draw({ tab: "pin:needs" }, [
      { id: "needs", label: "Needs you", badge: 2 },
      { id: "files", label: "Files" },
      { id: "voice", label: "Voice" },
    ]);
    expect(tabs().map((b) => b.getAttribute("aria-label"))).toEqual(["Home", "Manut", "More", "Needs you, 2", "Files"]);
    expect(screen.getByTestId("shell-tab-pin:needs").getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByTestId("shell-tab-pin:files"));
    expect(onTab).toHaveBeenCalledWith("pin:files");
  });

  it("leaves out a pinned tab the page cannot open", () => {
    draw({ pinnable: (id) => id === "needs" }, [{ id: "files", label: "Files" }, { id: "needs", label: "Needs you" }]);
    expect(tabs().map((b) => b.getAttribute("aria-label"))).toEqual(["Home", "Manut", "More", "Needs you"]);
  });
});

describe("the keyboard", () => {
  it("tucks the tab bar away while it is up, and the page's pill stays, docked above it", () => {
    const { rerender } = draw({ pill: <p data-testid="pill">ask</p> });
    expect(screen.getByTestId("shell-tabs").hidden).toBe(false);
    rerender(
      <MobileHostProvider host={host()}>
        <MobileShell words={words} tab="home" onTab={() => undefined} title="Home" keyboard={300} wide={false} modal={false} pill={<p data-testid="pill">ask</p>}>
          <p>page</p>
        </MobileShell>
      </MobileHostProvider>,
    );
    expect(screen.getByTestId("shell-tabs").hidden).toBe(true);
    const frame = screen.getByTestId("phone-frame");
    expect(frame.hasAttribute("data-kb")).toBe(true);
    expect(frame.style.getPropertyValue("--pf-kb")).toBe("300px");
    expect(screen.getByTestId("pill")).toBeTruthy();
  });
});

describe("the top", () => {
  it("has the drawer's round button on a phone, naming the drawer it opens", () => {
    const onOpen = vi.fn();
    draw({ menu: { open: false, controls: "drawer-1", onOpen } });
    const menu = screen.getByTestId("phone-menu");
    expect(menu.getAttribute("aria-label")).toBe("Menu");
    expect(menu.getAttribute("aria-controls")).toBe("drawer-1");
    fireEvent.click(menu);
    expect(onOpen).toHaveBeenCalled();
    // no opaque bar: the chrome is a header of buttons and the title, with no class of the old bar
    expect(document.querySelector(".pf-bar")).toBeNull();
    expect(screen.getByTestId("phone-title").tagName).toBe("H1");
  });

  it("puts Back where the menu was on a page opened from another, and Back goes back", () => {
    const back = vi.fn();
    draw({ back, menu: { open: false, controls: "d", onOpen: () => undefined } });
    expect(screen.queryByTestId("phone-menu")).toBeNull();
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("holds the page's own button on the top right", () => {
    draw({ action: <button type="button">Voice</button> });
    expect(screen.getByRole("button", { name: "Voice" }).closest(".ps-slot-end")).toBeTruthy();
  });
});

describe("Practice", () => {
  it("is one compact pill, Practice and Exit, that a screen reader hears whole", () => {
    const exit = vi.fn();
    draw({ practice: { note: "Practice: a pretend Mac. Nothing leaves this phone.", exit } });
    const pill = screen.getByTestId("phone-practice-note");
    expect(pill.textContent).toContain("Practice: a pretend Mac. Nothing leaves this phone.");
    expect(screen.getByTestId("phone-practice-tag").textContent).toBe("Practice");
    fireEvent.click(within(pill).getByRole("button", { name: "Exit" }));
    expect(exit).toHaveBeenCalled();
    // not a banner across the page
    expect(document.querySelector(".k-banner, .banner")).toBeNull();
  });

  it("drops the empty end slot so the title keeps its width, and keeps it when the page has a button", () => {
    const { unmount } = draw({ practice: { note: "Practice only." } });
    expect(document.querySelector(".ps-slot-end")?.hasAttribute("data-empty")).toBe(true);
    unmount();
    draw({ practice: { note: "Practice only." }, action: <button type="button">Voice</button> });
    expect(document.querySelector(".ps-slot-end")?.hasAttribute("data-empty")).toBe(false);
  });

  it("has no Exit where there is no way out", () => {
    draw({ practice: { note: "Practice only.", testId: "phone-practice-only" } });
    expect(within(screen.getByTestId("phone-practice-only")).queryByRole("button")).toBeNull();
  });
});

describe("the tablet", () => {
  function Tablet({ sheet, practice, sidebar = true }: { sheet: boolean; practice?: boolean; sidebar?: boolean }) {
    return (
      <MobileHostProvider host={host()}>
        <MobileShell
          words={words}
          tab="home"
          onTab={() => undefined}
          title="Home"
          keyboard={0}
          wide
          modal={sheet}
          menu={null}
          practice={practice ? { note: "Practice only." } : null}
          sidebar={!sidebar ? undefined : <ShellDrawer words={{ menu: "Menu", closeMenu: "Close" }} brand="Manut AI" rows={[{ id: "today", label: "Home", icon: null, current: true, onClick: () => undefined }]} modal={false} open close={() => undefined} id="side" />}
          drawer={<p data-testid="phone-only-drawer">over</p>}
          overlay={sheet ? <div role="dialog" data-testid="sheet" /> : null}
        >
          <p>page</p>
        </MobileShell>
      </MobileHostProvider>
    );
  }

  it("docks the drawer as a sidebar beside the page, with no menu button and no drawer over the page", () => {
    render(<Tablet sheet={false} />);
    expect(screen.getByTestId("phone-frame").hasAttribute("data-wide")).toBe(true);
    expect(screen.getByTestId("shell-drawer").classList.contains("side")).toBe(true);
    expect(screen.queryByTestId("phone-menu")).toBeNull();
    expect(screen.queryByTestId("phone-only-drawer")).toBeNull();
    expect(screen.getByTestId("shell-drawer").closest("[inert]")).toBeNull();
  });

  it("draws no tab bar where the sidebar is drawn, so there is one way to move between tabs", () => {
    render(<Tablet sheet={false} />);
    expect(screen.queryByTestId("shell-tabs")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Tabs" })).toBeNull();
    expect(screen.queryByTestId("shell-tab-home")).toBeNull();
  });

  it("keeps the tab bar, and the Practice pill in the title's row, at a narrow width, whatever the sidebar prop", () => {
    draw({ practice: { note: "Practice only." }, sidebar: <nav data-testid="unused-side" /> });
    expect(screen.getByTestId("shell-tabs")).toBeTruthy();
    expect(screen.queryByTestId("unused-side")).toBeNull();
    expect(screen.getByTestId("phone-title").closest(".ps-row")?.contains(screen.getByTestId("phone-practice-note"))).toBe(true);
    expect(document.querySelector(".ps-top > .ps-practice")).toBeNull();
  });

  it("brings the tab bar back when a wide shell has no sidebar to show", () => {
    render(<Tablet sheet={false} sidebar={false} />);
    expect(screen.getByTestId("shell-tabs")).toBeTruthy();
  });

  it("treats a sidebar of false as no sidebar, so the tab bar stays and nothing is left without a way round", () => {
    render(
      <MobileHostProvider host={host()}>
        <MobileShell words={words} tab="home" onTab={() => undefined} title="Home" keyboard={0} wide modal={false} menu={null} sidebar={false}>
          <p>page</p>
        </MobileShell>
      </MobileHostProvider>,
    );
    expect(screen.getByTestId("shell-tabs")).toBeTruthy();
    expect(document.querySelector(".ps-side")).toBeNull();
  });

  // Item crfd (CodeRabbit on #569).
  const crossing = (wide: boolean, over: Partial<Parameters<typeof MobileShell>[0]> = {}, page: ReactNode = <p>page</p>) => (
    <MobileHostProvider host={host()}>
      <MobileShell
        words={words}
        tab="home"
        onTab={() => undefined}
        title="Home"
        keyboard={0}
        wide={wide}
        modal={false}
        menu={null}
        practice={{ note: "Practice only.", exit: () => undefined }}
        sidebar={<nav data-testid="the-side">side</nav>}
        {...over}
      >
        {page}
      </MobileShell>
    </MobileHostProvider>
  );

  it("treats an empty array, true and an empty string as no sidebar, so a wide shell keeps its tab bar", () => {
    for (const sidebar of [[], true, ""] as const) {
      const { unmount } = render(crossing(true, { sidebar }));
      expect(screen.getByTestId("shell-tabs"), String(sidebar)).toBeTruthy();
      expect(document.querySelector(".ps-side")).toBeNull();
      unmount();
    }
  });

  it("keeps the focus on Exit when the Practice pill moves as the screen crosses the tablet width", () => {
    const { rerender } = render(crossing(false));
    screen.getByTestId("phone-leave-practice").focus();
    expect(document.activeElement).toBe(screen.getByTestId("phone-leave-practice"));
    rerender(crossing(true));
    expect(document.activeElement).toBe(screen.getByTestId("phone-leave-practice"));
    rerender(crossing(false));
    expect(document.activeElement).toBe(screen.getByTestId("phone-leave-practice"));
  });

  it("hands the focus to the page's title when the focused tab's bar is taken away", () => {
    const { rerender } = render(crossing(false));
    screen.getByTestId("shell-tab-manut").focus();
    rerender(crossing(true));
    expect(screen.queryByTestId("shell-tabs")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("phone-title"));
  });

  it("hands the focus to the page's own heading, not the hidden title, when the page has one (crfh, CodeRabbit on #616)", () => {
    const page = <h1 data-testid="own-heading">Needs you</h1>;
    const { rerender } = render(crossing(false, { titleHidden: true }, page));
    screen.getByTestId("shell-tab-manut").focus();
    rerender(crossing(true, { titleHidden: true }, page));
    expect(document.activeElement).toBe(screen.getByTestId("own-heading"));
  });

  it("leaves one level-one heading: the page's own when it has one, the title's when it has none", () => {
    const { rerender } = render(crossing(false, { titleHidden: true }, <h1>Needs you</h1>));
    expect(screen.getAllByRole("heading", { level: 1, hidden: true })).toHaveLength(1);
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByTestId("phone-title").tagName).not.toBe("H1");
    expect(screen.getByTestId("phone-title").textContent).toBe("Home");
    rerender(crossing(false, {}));
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByTestId("phone-title").tagName).toBe("H1");
  });

  it("falls back to the title when the page has no heading of its own, hidden title or not", () => {
    const { rerender } = render(crossing(false, { titleHidden: true }));
    screen.getByTestId("shell-tab-manut").focus();
    rerender(crossing(true, { titleHidden: true }));
    expect(document.activeElement).toBe(screen.getByTestId("phone-title"));
  });

  it("keeps the focus on the title when it changes from a hidden div to the heading, as Back to Home does (CodeRabbit on #889)", () => {
    const { rerender } = render(crossing(false, { titleHidden: true }));
    screen.getByTestId("phone-title").focus();
    expect(document.activeElement).toBe(screen.getByTestId("phone-title"));
    rerender(crossing(false, {}));
    expect(screen.getByTestId("phone-title").tagName).toBe("H1");
    expect(document.activeElement).toBe(screen.getByTestId("phone-title"));
  });

  it("leaves the focus alone when it was somewhere else as the layout changes", () => {
    const inPage = <button type="button" data-testid="in-page">page</button>;
    const { rerender } = render(crossing(false, {}, inPage));
    screen.getByTestId("in-page").focus();
    rerender(crossing(true, {}, inPage));
    expect(document.activeElement).toBe(screen.getByTestId("in-page"));
  });

  it("puts the Practice pill in the title's row beside the sidebar", () => {
    render(<Tablet sheet={false} practice />);
    const row = screen.getByTestId("phone-title").closest(".ps-row");
    expect(row?.contains(screen.getByTestId("phone-practice-note"))).toBe(true);
  });

  it("makes the sidebar inert, with the page, while a sheet or modal is up", () => {
    const { rerender } = render(<Tablet sheet />);
    expect(screen.getByTestId("shell-drawer").closest("[inert]")).not.toBeNull();
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(true);
    // the sheet is drawn over the shell, outside the page and outside anything that moves
    expect(screen.getByTestId("sheet").closest("main")).toBeNull();
    rerender(<Tablet sheet={false} />);
    expect(screen.getByTestId("shell-drawer").closest("[inert]")).toBeNull();
  });
});

describe("an ask over the shell", () => {
  // A host's page with an ask in a sheet over the shell, whose only answer is its own button. The page's tabs and Back
  // move the person and close the sheet, as Answer later does.
  function WithAsk({ answer }: { answer: () => void }) {
    const [tab, setTab] = useState<TabId>("manut");
    const [sheet, setSheet] = useState(true);
    const [deep, setDeep] = useState(true);
    return (
      <MobileHostProvider host={host()}>
        <MobileShell
          words={words}
          tab={tab}
          onTab={(next) => {
            setSheet(false);
            setTab(next);
          }}
          title="Chat"
          back={
            deep
              ? () => {
                  setSheet(false);
                  setDeep(false);
                }
              : null
          }
          keyboard={0}
          wide={false}
          modal={sheet}
          overlay={
            sheet ? (
              <div role="dialog" data-testid="sheet">
                <button type="button" onClick={answer}>
                  Allow once
                </button>
                <button type="button" onClick={() => setSheet(false)}>
                  Answer later
                </button>
              </div>
            ) : null
          }
        >
          <p>chat</p>
        </MobileShell>
      </MobileHostProvider>
    );
  }

  it("holds the page, its tabs and Back still while the sheet is up", () => {
    render(<WithAsk answer={() => undefined} />);
    const main = document.querySelector("main.pf-main")!;
    expect(main.hasAttribute("inert")).toBe(true);
    expect(main.contains(screen.getByTestId("shell-tabs"))).toBe(true);
    expect(main.contains(screen.getByTestId("shell-back"))).toBe(true);
  });

  it("is answered by no tab, no Back and no swipe: only its own button answers", () => {
    const answer = vi.fn();
    const first = render(<WithAsk answer={answer} />);
    // a swipe across the shell and on the sheet
    const frame = screen.getByTestId("phone-frame");
    fireEvent.pointerDown(frame, { pointerId: 3, pointerType: "touch", clientX: 300, clientY: 400, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 3, pointerType: "touch", clientX: 40, clientY: 404 });
    // Still open straight after the swipe: Home below would clear the sheet and hide a swipe that had already dismissed it.
    expect(screen.getByTestId("sheet")).toBeTruthy();
    fireEvent.pointerDown(screen.getByTestId("sheet"), { pointerId: 4, pointerType: "touch", clientX: 200, clientY: 500, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 4, pointerType: "touch", clientX: 200, clientY: 700 });
    expect(screen.getByTestId("sheet")).toBeTruthy();
    // a tab (jsdom does not keep a click out of an inert element, so the handler itself is what is held to it)
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(answer).not.toHaveBeenCalled();
    first.unmount();
    render(<WithAsk answer={answer} />);
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(answer).not.toHaveBeenCalled();
  });
});
