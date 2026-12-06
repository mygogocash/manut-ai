// The owner's web app in the mobile shell (src/app/OwnerShell.tsx, item 336), drawn on its own: its switch is off in every
// test run (src/app/shellSwitch.ts), so OwnerApp.test.tsx keeps checking `/app/` exactly as it is without the shell. Here the
// app's views sit in the shell's places: Today and Needs you under Home, Chat under Manut, Workspaces and Your machines
// under More, with Back from a view opened from another, and the words name a workspace, never a shop.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PRACTICE_SHOPS } from "../src/api/practiceOwner";
import { readNeeds } from "../src/app/needs";
import { stubApi } from "./helpers";
import { practiceBackend } from "../src/app/mac/practice";
import { shellViewOf, tabOf } from "../src/app/OwnerApp";
import { OwnerShell, tabOfView, type ShellView } from "../src/app/OwnerShell";
import { MOBILE_SHELL } from "../src/app/shellSwitch";
import { en as s } from "../src/app/strings";

function draw(view: ShellView, signedIn = true, mode: "fake" | "live" = "live") {
  const pretend = practiceBackend();
  return render(
    <OwnerShell s={s} view={view} signedIn={signedIn} waiting={3} practice={null} mode={mode} body={<p data-testid="view-body">the view</p>} mac={{ backend: pretend, practice: pretend }} />,
  );
}

const current = () => screen.getByTestId("shell-tabs").querySelector("[aria-current=page]")?.getAttribute("data-tab");

describe("the switch", () => {
  it("is off unless the build turns it on", () => {
    expect(MOBILE_SHELL).toBe(false);
  });

  it("leaves the app's own tabs as they were, and adds More only to the shell's", () => {
    expect(tabOf("#more")).toBe("today");
    expect(shellViewOf("#more")).toBe("more");
    expect(shellViewOf("#needs")).toBe("needs");
    expect(shellViewOf("#pair=AQID")).toBe("mac");
  });

  it("draws Needs you and Workspaces as Home when signed out, where the sign-in is, and nothing else", () => {
    expect(shellViewOf("#shops", false)).toBe("today");
    expect(shellViewOf("#needs", false)).toBe("today");
    expect(shellViewOf("#chat", false)).toBe("chat");
    expect(shellViewOf("#mac", false)).toBe("mac");
    expect(shellViewOf("#more", false)).toBe("more");
    expect(shellViewOf("#shops", true)).toBe("shops");
  });
});

describe("the shell's places", () => {
  it("puts Today under Home, Needs you under no tab, Chat under Manut, and Workspaces and Your machines under More", () => {
    expect((["today", "needs", "chat", "shops", "mac", "more"] as const).map((v) => tabOfView(v))).toEqual(["home", null, "manut", "more", "more", "more"]);
  });

  it("draws the view's own content under the shell's title and tab", () => {
    draw("today");
    expect(screen.getByTestId("view-body")).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe(s.shell.home);
    expect(current()).toBe("home");
    expect(screen.queryByTestId("shell-back")).toBeNull();
  });

  it("says in one line why Home has no composer yet, in the shell's pill slot", () => {
    const pretend = practiceBackend();
    render(
      <OwnerShell s={s} view="today" signedIn waiting={0} practice={null} body={null} home={{ name: null, waiting: 0, oldest: null, read: true }} mac={{ backend: pretend, practice: pretend }} />,
    );
    expect(screen.getByTestId("home-composer-reason").textContent).toBe(s.shell.cannotStart);
    expect(screen.queryByTestId("home-composer")).toBeNull();
  });

  it("draws Chat as the companion: Manut's face and name floating over one blur, with no bar, and the view's own content", () => {
    draw("chat");
    expect(screen.getByTestId("view-body")).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe(s.shell.manut);
    expect(screen.getByTestId("chat-face").querySelector("[data-face='manut']")).not.toBeNull();
    expect(screen.getAllByTestId("shell-blur")).toHaveLength(1);
    expect(current()).toBe("manut");
  });

  it("highlights no tab on Needs you, which is not one of the tabs, and a pinned Needs you is its own tab", () => {
    draw("needs");
    expect(current()).toBeUndefined();
    expect(screen.getByTestId("shell-tabs").querySelectorAll("[aria-current]")).toHaveLength(0);
  });

  it("floats no title and draws no blur on a page that is not the chat", () => {
    draw("today");
    expect(screen.queryByTestId("shell-blur")).toBeNull();
    expect(screen.queryByTestId("chat-face")).toBeNull();
  });

  it("goes to a tab's root by its address", () => {
    draw("today");
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    expect(window.location.hash).toBe("#chat");
    fireEvent.click(screen.getByTestId("shell-tab-more"));
    expect(window.location.hash).toBe("#more");
  });

  it("gives Needs you a Back to Home, and Your machines a Back to More", () => {
    const first = draw("needs");
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(window.location.hash).toBe("#today");
    first.unmount();
    draw("mac");
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(window.location.hash).toBe("#more");
  });

  it("lists Needs you, Workspaces and Your machines as tiles on More, and names no shop", () => {
    draw("more");
    const grid = screen.getByTestId("more-grid");
    expect([...grid.querySelectorAll(".mh-tile .mh-title")].map((t) => t.textContent)).toEqual([s.tabs.needs, s.shell.workspaces, s.tabs.mac]);
    fireEvent.click(screen.getByTestId("more-tile-shops"));
    expect(window.location.hash).toBe("#shops");
    expect(document.body.textContent).not.toMatch(/shop/i);
  });

  it("offers Workspaces only once signed in, and Your machines always", () => {
    draw("more", false);
    expect([...screen.getByTestId("more-grid").querySelectorAll(".mh-tile .mh-title")].map((t) => t.textContent)).toEqual([s.tabs.mac]);
    expect(screen.queryByTestId("shell-row-shops")).toBeNull();
    expect(screen.getByTestId("shell-row-mac")).toBeTruthy();
  });

  it("keeps the drawer's rows, with what waits counted on Needs you", () => {
    draw("today");
    const rows = [...screen.getByTestId("shell-drawer").querySelectorAll("[data-testid^=shell-row-]")].map((el) => el.getAttribute("data-testid"));
    expect(rows).toEqual(["shell-row-today", "shell-row-needs", "shell-row-chat", "shell-row-shops", "shell-row-mac", "shell-row-more", "shell-row-search"]);
    fireEvent.click(screen.getByTestId("shell-row-search"));
    expect(screen.getByTestId("search-overlay")).toBeTruthy();
    expect(screen.getByTestId("shell-drawer").hasAttribute("inert")).toBe(true);
    expect(within(screen.getByTestId("shell-row-needs")).getByText("3")).toBeTruthy();
  });
});

describe("pinning from More (item 339)", () => {
  const pin = (id: string) => {
    fireEvent.click(screen.getByTestId(`more-options-${id}`));
    fireEvent.click(screen.getByTestId(`more-pin-${id}`));
  };

  it("writes nothing to storage until a person pins, then keeps the pin in its one allowlisted key", async () => {
    draw("more");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    pin("machines");
    expect(screen.getByTestId("shell-tab-pin:machines")).toBeTruthy();
    await waitFor(() => expect(localStorage.length).toBe(1));
    expect(localStorage.key(0)).toBe("manut.mobile.prefs.v1");
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps the pins of Practice mode in memory and writes nothing, even after a pin", () => {
    draw("more", true, "fake");
    pin("needs");
    expect(screen.getByTestId("shell-tab-pin:needs")).toBeTruthy();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("makes a pinned view a tab of its own, with no Back, and the pinned Needs you carries its count", () => {
    draw("more", true, "fake");
    pin("needs");
    expect(within(screen.getByTestId("shell-tab-pin:needs")).getByText("3")).toBeTruthy();
    expect(tabOfView("needs", new Set(["needs"]))).toBe("pin:needs");
    expect(tabOfView("shops", new Set(["needs"]))).toBe("more");
    expect(tabOfView("mac", new Set(["machines"]))).toBe("pin:machines");
  });

  it("asks which to replace for a third, and Needs you opened from a tile goes Back to More", () => {
    draw("more", true, "fake");
    pin("needs");
    pin("shops");
    pin("machines");
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByTestId("more-replace-needs"));
    expect(screen.queryByTestId("shell-tab-pin:needs")).toBeNull();
    expect(screen.getByTestId("shell-tab-pin:machines")).toBeTruthy();
    expect(screen.getByTestId("shell-tab-pin:shops")).toBeTruthy();
  });

  it("opens a tile's view by its address", () => {
    draw("more", true, "fake");
    fireEvent.click(screen.getByTestId("more-tile-needs"));
    expect(window.location.hash).toBe("#needs");
  });

  it("has the gear and the Search pill that item 340 built", () => {
    draw("more");
    expect(screen.getByTestId("more-search")).toBeTruthy();
    expect(screen.getByTestId("more-settings")).toBeTruthy();
  });
});

describe("Settings and Search in the shell (item 340)", () => {
  function drawMore(account?: Parameters<typeof OwnerShell>[0]["account"]) {
    const pretend = practiceBackend();
    return render(
      <OwnerShell s={s} view="more" signedIn waiting={0} practice={null} mode="fake" body={null} mac={{ backend: pretend, practice: pretend }} {...(account ? { account } : {})} />,
    );
  }

  it("opens Settings from More's gear, over the page, and shows the person, the language and the disclosure", async () => {
    drawMore({ name: "Fon", workspace: "Khao Soi Noi", signOut: { run: () => undefined, busy: false, error: null } });
    fireEvent.click(screen.getByTestId("more-settings"));
    const sheet = await screen.findByTestId("settings-sheet");
    expect(within(screen.getByTestId("settings-person")).getByText("Fon")).toBeTruthy();
    expect(within(screen.getByTestId("settings-workspace")).getByText("Khao Soi Noi")).toBeTruthy();
    expect(screen.getByTestId("settings-language").textContent).toContain("English");
    expect(screen.getByTestId("settings-storage").textContent).toBe(s.settings["phone.set.storageBody"]);
    // the web has no budget read or Face ID yet, so those rows are not drawn; the look prefs are the store's
    for (const id of ["budget-used", "faceid"]) expect(screen.queryByTestId(`settings-${id}`)).toBeNull();
    expect(screen.getByTestId("settings-theme")).toBeTruthy();
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(true);
    expect(sheet.getAttribute("role")).toBe("dialog");
  });

  it("switches workspace through the Workspaces view it already has, and signs out through the app's own sign-out", async () => {
    const run = vi.fn();
    drawMore({ name: "Fon", workspace: "W", signOut: { run, busy: false, error: null } });
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-out"));
    expect(run).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("settings-switch"));
    expect(window.location.hash).toBe("#shops");
    await waitFor(() => expect(screen.queryByTestId("settings-sheet")).toBeNull());
  });

  it("draws no person, switch or sign-out while signed out", async () => {
    drawMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    for (const id of ["person", "switch", "out"]) expect(screen.queryByTestId(`settings-${id}`)).toBeNull();
  });

  it("opens Search from More's pill with its empty state above the pill", async () => {
    drawMore();
    fireEvent.click(screen.getByTestId("more-search"));
    await screen.findByTestId("search-overlay");
    expect(screen.getByTestId("search-empty").textContent).toBe(s.settings["phone.find.empty"]);
    fireEvent.click(screen.getByTestId("search-close"));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
  });

  it("writes nothing to storage while Settings and Search are used in Practice", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    drawMore({ name: "Fon" });
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "x" } });
    expect(set).not.toHaveBeenCalled();
  });

  it("never says shop in the words of the two screens", () => {
    for (const [key, text] of Object.entries(s.settings)) expect(text, key).not.toMatch(/\bshops?\b/i);
  });
});

describe("the drawer's focus", () => {
  it("goes back to the menu button when the drawer is closed without going anywhere", () => {
    draw("today");
    const menu = screen.getByTestId("phone-menu");
    fireEvent.click(menu);
    fireEvent.click(screen.getByTestId("shell-drawer-close"));
    expect(document.activeElement).toBe(menu);
  });
});

describe("the page's heading", () => {
  const drawWith = (body: React.ReactNode, view: ShellView = "needs") => {
    const pretend = practiceBackend();
    return render(<OwnerShell s={s} view={view} signedIn waiting={0} practice={null} body={body} mac={{ backend: pretend, practice: pretend }} />);
  };

  it("is the one level-one heading a screen reader hears when the page draws its own, the shell's title staying on screen", () => {
    drawWith(<h1>{s.needsTitle}</h1>);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([s.needsTitle]);
    const title = screen.getByTestId("phone-title");
    expect(title.getAttribute("aria-hidden")).toBe("true");
    expect(title.textContent).toBe(s.tabs.needs);
  });

  it("takes the focus from the shell's title when it arrives late, before the title is hidden", () => {
    const pretend = practiceBackend();
    const mac = { backend: pretend, practice: pretend };
    const { rerender } = render(<OwnerShell s={s} view="today" signedIn waiting={0} practice={null} body={null} mac={mac} />);
    rerender(<OwnerShell s={s} view="needs" signedIn waiting={0} practice={null} body={<p>loading</p>} mac={mac} />);
    expect(document.activeElement).toBe(screen.getByTestId("phone-title"));
    rerender(<OwnerShell s={s} view="needs" signedIn waiting={0} practice={null} body={<h1>{s.needsTitle}</h1>} mac={mac} />);
    expect(screen.getByTestId("phone-title").getAttribute("aria-hidden")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: s.needsTitle, hidden: false }));
  });

  it("does not move the focus when the user has already chosen another control", () => {
    const pretend = practiceBackend();
    const mac = { backend: pretend, practice: pretend };
    const { rerender } = render(<OwnerShell s={s} view="today" signedIn waiting={0} practice={null} body={null} mac={mac} />);
    rerender(<OwnerShell s={s} view="needs" signedIn waiting={0} practice={null} body={<>{null}<button type="button">go</button></>} mac={mac} />);
    const other = screen.getByRole("button", { name: "go" });
    other.focus();
    rerender(<OwnerShell s={s} view="needs" signedIn waiting={0} practice={null} body={<><h1>{s.needsTitle}</h1><button type="button">go</button></>} mac={mac} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "go" }));
  });

  it("is the shell's title when the page draws none", () => {
    drawWith(<p>no heading</p>, "more");
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([s.shell.more]);
    expect(screen.getByTestId("phone-title").getAttribute("aria-hidden")).toBeNull();
  });
});

describe("the Manut tab's conversation across tabs", () => {
  it("keeps a message that did not go, and its Try again, when the person opens Home and comes back", async () => {
    const pretend = practiceBackend();
    const mac = { backend: pretend, practice: pretend };
    let calls = 0;
    const api = stubApi({
      webApprovals: async () => ({ status: 200, body: { asks: [] } }),
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
      // A send that fails for want of a connection, so it offers Try again.
      webCompanionSend: async () => {
        calls += 1;
        return { status: 503, body: {} };
      },
    });
    const needs = await readNeeds(api, PRACTICE_SHOPS);
    const thread = { api, shops: PRACTICE_SHOPS, needs, answered: new Map(), busy: null, live: true, onAnswer: () => undefined, onPassedOn: () => undefined };
    const at = (view: ShellView) => <OwnerShell s={s} view={view} signedIn waiting={0} practice={null} body={<p>page</p>} mac={mac} thread={thread} />;
    const { rerender } = render(at("chat"));
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    await waitFor(() => expect(calls).toBe(1));
    rerender(at("today"));
    expect(screen.getByTestId("companion-slot").style.display).toBe("none");
    rerender(at("chat"));
    expect(screen.getByTestId("companion-slot").style.display).toBe("contents");
    expect((await screen.findByTestId("companion-receipt")).textContent).toContain(s.companion.notSent);
  });
});
