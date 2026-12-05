// The owner's web app in the mobile shell (src/app/OwnerShell.tsx, item 336), drawn on its own: its switch is off in every
// test run (src/app/shellSwitch.ts), so OwnerApp.test.tsx keeps checking `/app/` exactly as it is without the shell. Here the
// app's views sit in the shell's places: Today and Needs you under Home, Chat under Manut, Workspaces and Your machines
// under More, with Back from a view opened from another, and the words name a workspace, never a shop.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { practiceBackend } from "../src/app/mac/practice";
import { shellViewOf, tabOf } from "../src/app/OwnerApp";
import { OwnerShell, tabOfView, type ShellView } from "../src/app/OwnerShell";
import { MOBILE_SHELL } from "../src/app/shellSwitch";
import { en as s } from "../src/app/strings";

function draw(view: ShellView, signedIn = true) {
  const pretend = practiceBackend();
  return render(
    <OwnerShell s={s} view={view} signedIn={signedIn} waiting={3} practice={null} body={<p data-testid="view-body">the view</p>} mac={{ backend: pretend, practice: pretend }} />,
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
});

describe("the shell's places", () => {
  it("puts Today and Needs you under Home, Chat under Manut, and Workspaces and Your machines under More", () => {
    expect((["today", "needs", "chat", "shops", "mac", "more"] as const).map(tabOfView)).toEqual(["home", "home", "manut", "more", "more", "more"]);
  });

  it("draws the view's own content under the shell's title and tab", () => {
    draw("today");
    expect(screen.getByTestId("view-body")).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe(s.shell.home);
    expect(current()).toBe("home");
    expect(screen.queryByTestId("shell-back")).toBeNull();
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

  it("lists Workspaces and Your machines on More, and names no shop", () => {
    draw("more");
    const more = screen.getByTestId("shell-more");
    expect(within(more).getAllByRole("button").map((b) => b.textContent)).toEqual([s.shell.workspaces, s.tabs.mac]);
    fireEvent.click(screen.getByTestId("shell-more-shops"));
    expect(window.location.hash).toBe("#shops");
    expect(document.body.textContent).not.toMatch(/shop/i);
  });

  it("offers Workspaces only once signed in, and Your machines always", () => {
    draw("more", false);
    expect(within(screen.getByTestId("shell-more")).getAllByRole("button").map((b) => b.textContent)).toEqual([s.tabs.mac]);
    expect(screen.queryByTestId("shell-row-shops")).toBeNull();
    expect(screen.getByTestId("shell-row-mac")).toBeTruthy();
  });

  it("keeps the drawer's rows, with what waits counted on Needs you", () => {
    draw("today");
    const rows = [...screen.getByTestId("shell-drawer").querySelectorAll("[data-testid^=shell-row-]")].map((el) => el.getAttribute("data-testid"));
    // Search is the last row since item 340; Settings is on More's top right.
    expect(rows).toEqual(["shell-row-today", "shell-row-needs", "shell-row-chat", "shell-row-shops", "shell-row-mac", "shell-row-search"]);
    expect(within(screen.getByTestId("shell-row-needs")).getByText("3")).toBeTruthy();
  });
});

describe("Settings and Search in the shell (item 340)", () => {
  function drawMore(account?: Parameters<typeof OwnerShell>[0]["account"]) {
    const pretend = practiceBackend();
    return render(
      <OwnerShell
        s={s}
        view="more"
        signedIn
        waiting={0}
        practice={null}
        body={null}
        mac={{ backend: pretend, practice: pretend }}
        {...(account ? { account } : {})}
      />,
    );
  }

  it("opens Settings from More's top right, over the page, and shows the person, the language and the disclosure", async () => {
    drawMore({ name: "Fon", workspace: "Khao Soi Noi", signOut: { run: () => undefined, busy: false, error: null } });
    fireEvent.click(screen.getByTestId("shell-settings"));
    const sheet = await screen.findByTestId("settings-sheet");
    expect(within(screen.getByTestId("settings-person")).getByText("Fon")).toBeTruthy();
    expect(within(screen.getByTestId("settings-workspace")).getByText("Khao Soi Noi")).toBeTruthy();
    expect(screen.getByTestId("settings-language").textContent).toContain("English");
    expect(screen.getByTestId("settings-storage").textContent).toBe(s.settings["phone.set.storageBody"]);
    // the web has no budget read, look prefs store or Face ID yet, so those rows are not drawn
    for (const id of ["budget-used", "theme", "faceid"]) expect(screen.queryByTestId(`settings-${id}`)).toBeNull();
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(true);
    expect(sheet.getAttribute("role")).toBe("dialog");
  });

  it("switches workspace through the Workspaces view it already has, and signs out through the app's own sign-out", async () => {
    const run = vi.fn();
    drawMore({ name: "Fon", workspace: "W", signOut: { run, busy: false, error: null } });
    fireEvent.click(screen.getByTestId("shell-settings"));
    fireEvent.click(await screen.findByTestId("settings-out"));
    expect(run).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("settings-switch"));
    expect(window.location.hash).toBe("#shops");
    await waitFor(() => expect(screen.queryByTestId("settings-sheet")).toBeNull());
  });

  it("draws no person, switch or sign-out while signed out", async () => {
    drawMore();
    fireEvent.click(screen.getByTestId("shell-settings"));
    await screen.findByTestId("settings-sheet");
    for (const id of ["person", "switch", "out"]) expect(screen.queryByTestId(`settings-${id}`)).toBeNull();
  });

  it("opens Search from More's pill and from the drawer, with its empty state above the pill", async () => {
    drawMore();
    fireEvent.click(screen.getByTestId("shell-search-pill"));
    await screen.findByTestId("search-overlay");
    expect(screen.getByTestId("search-empty").textContent).toBe(s.settings["phone.find.empty"]);
    fireEvent.click(screen.getByTestId("search-close"));
    fireEvent.click(screen.getByTestId("shell-row-search"));
    expect(await screen.findByTestId("search-overlay")).toBeTruthy();
  });

  it("writes nothing to storage while Settings and Search are used", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    drawMore({ name: "Fon" });
    fireEvent.click(screen.getByTestId("shell-settings"));
    await screen.findByTestId("settings-sheet");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByTestId("shell-search-pill"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "x" } });
    expect(set).not.toHaveBeenCalled();
  });

  it("never says shop in the words of the two screens", () => {
    for (const [key, text] of Object.entries(s.settings)) expect(text, key).not.toMatch(/\bshops?\b/i);
  });
});
