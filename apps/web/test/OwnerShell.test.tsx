// The owner's web app in the mobile shell (src/app/OwnerShell.tsx, item 336), drawn on its own: its switch is off in every
// test run (src/app/shellSwitch.ts), so OwnerApp.test.tsx keeps checking `/app/` exactly as it is without the shell. Here the
// app's views sit in the shell's places: Today and Needs you under Home, Chat under Manut, Workspaces and Your machines
// under More, with Back from a view opened from another, and the words name a workspace, never a shop.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createFakeApi, PRACTICE_SIGN_IN_CODE } from "../src/api/fake";
import { PRACTICE_SHOPS } from "../src/api/practiceOwner";
import { readNeeds } from "../src/app/needs";
import { stubApi } from "./helpers";
import { practiceBackend, appEn as s } from "@manut/mobile-ui";
import { shellViewOf, tabOf } from "../src/app/OwnerApp";
import { go, OwnerShell, tabOfView, type ShellView } from "../src/app/OwnerShell";
import { MOBILE_SHELL } from "../src/app/shellSwitch";
import { forgetHeldDeletion, dataApi } from "../src/app/sites";

function draw(view: ShellView, signedIn = true, mode: "fake" | "live" = "live") {
  const pretend = practiceBackend();
  return render(
    <OwnerShell s={s} view={view} signedIn={signedIn} waiting={3} practice={null} mode={mode} body={<p data-testid="view-body">the view</p>} mac={{ backend: pretend, practice: pretend }} />,
  );
}

const current = () => screen.getByTestId("shell-tabs").querySelector("[aria-current=page]")?.getAttribute("data-tab");

describe("the switch", () => {
  it("is on by default unless opted out", () => {
    expect(MOBILE_SHELL).toBe(true);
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

  it("draws Scheduled and Customize as Home when signed out, and keeps them signed in", () => {
    expect(shellViewOf("#scheduled", false)).toBe("today");
    expect(shellViewOf("#customize", false)).toBe("today");
    expect(shellViewOf("#scheduled", true)).toBe("scheduled");
    expect(shellViewOf("#customize", true)).toBe("customize");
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

  it("leaves a chat's own path when a tab is chosen there, and tells both the path and the hash readers", () => {
    window.history.pushState(null, "", "/app/chat/a-chat");
    const heard: string[] = [];
    const onPop = () => heard.push("popstate");
    const onHash = () => heard.push("hashchange");
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onHash);
    try {
      go("more");
      expect(window.location.pathname).toBe("/app/");
      expect(window.location.hash).toBe("#more");
      expect(heard).toEqual(["popstate", "hashchange"]);
    } finally {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onHash);
      window.history.pushState(null, "", "/");
    }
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

describe("QA lows of 7 Dec: icons and names", () => {
  it("gives Workspaces, Your machines and More each their own icon in the drawer", () => {
    draw("today");
    const icon = (id: string) => screen.getByTestId(`shell-row-${id}`).querySelector("svg")?.innerHTML ?? "";
    const three = [icon("shops"), icon("mac"), icon("more")];
    expect(three.every((one) => one !== "")).toBe(true);
    expect(new Set(three).size).toBe(3);
  });

  it("names the Needs you tile once, with the count and no repeated verb", () => {
    draw("more");
    const tile = screen.getByTestId("more-tile-needs");
    const named = [tile, ...tile.querySelectorAll("[aria-label]")].map((el) => el.getAttribute("aria-label")).filter(Boolean);
    expect(named).toContain("Needs you, 3 waiting");
    expect(named.join("|")).not.toMatch(/need you,? \d+ need you|\d+ need you/i);
    // The tab bar and the drawer name it the same way.
    expect(screen.getByTestId("shell-row-needs").textContent).not.toMatch(/need you.*need you/i);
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

  it("forgets that Needs you was opened from More once it is left, so Home's own card goes Back to Home (item crfd)", () => {
    const pretend = practiceBackend();
    const shell = (view: ShellView) => (
      <OwnerShell s={s} view={view} signedIn waiting={3} practice={null} mode="fake" body={<p data-testid="view-body">the view</p>} mac={{ backend: pretend, practice: pretend }} />
    );
    const { rerender } = render(shell("more"));
    fireEvent.click(screen.getByTestId("more-tile-needs"));
    rerender(shell("needs"));
    // A direct More to Needs keeps More as the parent.
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(window.location.hash).toBe("#more");
    rerender(shell("more"));
    rerender(shell("today"));
    // Home's Needs card then opens Needs you: its parent is Home, not More.
    rerender(shell("needs"));
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(window.location.hash).toBe("#today");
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

// The live More and Settings controls (item 344a), in the shell, on the practice world's two workspaces: Fon owns Northlight Studio and
// Noi helps at Noi Photography. The owner's workspace has Scheduled and Customize tiles and a Budget; the helper's has none of them,
// and they are left out, never greyed.
describe("the live controls (item 344a)", () => {
  async function drawIn(view: ShellView, who: "owner" | "helper" = "owner") {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    await api.requestEmailCode("fon@northlight.example");
    await api.webSignIn({ email: "fon@northlight.example", code: PRACTICE_SIGN_IN_CODE });
    const shops = who === "owner" ? [...PRACTICE_SHOPS] : [PRACTICE_SHOPS[1]!];
    const pretend = practiceBackend();
    const view$ = render(
      <OwnerShell s={s} view={view} signedIn waiting={0} practice={null} mode="live" body={<p data-testid="view-body">the view</p>} mac={{ backend: pretend, practice: pretend }}
        account={{ name: "Fon", workspace: shops[0]!.name }} workspaces={{ shops, api }} />,
    );
    return { api, ...view$ };
  }
  const titles = () => [...screen.getByTestId("more-grid").querySelectorAll(".mh-tile .mh-title")].map((t) => t.textContent);

  it("names the new views under More, with Back to More", () => {
    expect((["scheduled", "customize"] as const).map((v) => tabOfView(v))).toEqual(["more", "more"]);
    expect(shellViewOf("#scheduled")).toBe("scheduled");
    expect(shellViewOf("#customize")).toBe("customize");
  });

  it("gives the owner's workspace Scheduled and Customize tiles, and a helper's workspace neither", async () => {
    const owner = await drawIn("more");
    expect(titles()).toEqual([s.tabs.needs, s.shell.workspaces, s.controls.scheduled, s.controls.customize, s.sites.sites, s.tabs.mac]);
    owner.unmount();
    await drawIn("more", "helper");
    expect(titles()).toEqual([s.tabs.needs, s.shell.workspaces, s.tabs.mac]);
    expect(screen.queryByTestId("more-tile-scheduled")).toBeNull();
    expect(screen.queryByTestId("more-tile-customize")).toBeNull();
  });

  it("draws the routines of the owner's workspace on Scheduled, under its own title, and pauses one", async () => {
    await drawIn("scheduled");
    expect(screen.getByTestId("phone-title").textContent).toBe(s.controls.scheduled);
    await screen.findAllByTestId("routine");
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-routine="practice-rt-brief"]')!).getByTestId("routine-pause"));
    await waitFor(() => expect(document.querySelector('[data-routine="practice-rt-brief"] [data-testid=routine-state]')!.textContent).toBe(s.controls.paused));
  });

  it("draws what Manut remembers on Customize", async () => {
    await drawIn("customize");
    expect(screen.getByTestId("phone-title").textContent).toBe(s.controls.customize);
    await screen.findAllByTestId("fact");
    expect(document.querySelectorAll("[data-fact]")).toHaveLength(3);
  });

  it("sends a helper's address for an owner's page back to More instead of drawing the other page's body", async () => {
    await drawIn("scheduled", "helper");
    await waitFor(() => expect(window.location.hash).toBe("#more"));
    expect(screen.queryByTestId("scheduled")).toBeNull();
  });

  it("shows the owner's budget in Settings in satang, and the workspace list switches what the controls work on", async () => {
    await drawIn("more");
    fireEvent.click(screen.getByTestId("more-settings"));
    expect((await screen.findByTestId("settings-budget-used")).textContent).toContain("฿187.25");
    expect(screen.getByTestId("settings-budget-limit").textContent).toContain("฿500");
    expect(within(screen.getByTestId("settings-workspaces")).getAllByRole("radio")).toHaveLength(2);
    // Choosing the helper's workspace: its budget is not the person's to see, so the group goes, and so do the owner's tiles.
    fireEvent.click(within(screen.getByTestId("settings-workspaces")).getByText("Noi Photography"));
    await waitFor(() => expect(screen.queryByTestId("settings-budget-used")).toBeNull());
    expect(within(screen.getByTestId("settings-workspace")).getByText("Noi Photography")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("settings-sheet")).toBeNull());
    expect(titles()).toEqual([s.tabs.needs, s.shell.workspaces, s.tabs.mac]);
  });

  it("sends nothing to a workspace when Settings is only opened and closed, but the one budget read", async () => {
    const { api } = await drawIn("more");
    const call = vi.spyOn(api, "webShop");
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-budget-used");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(call.mock.calls.map(([c]) => c.route)).toEqual(["GET /v1/web/budget"]);
  });

  it("never says shop in the words of the two pages", () => {
    for (const [key, text] of Object.entries(s.controls)) expect(text, key).not.toMatch(/\bshops?\b/i);
  });
});

// Sites and Data controls (item 344b), in the shell, on the practice world: the owner's workspace has a Sites tile and a Data
// controls row in Settings; the helper's workspace has neither, and they are left out, never greyed.
describe("Sites and Data controls (item 344b)", () => {
  async function drawIn(view: ShellView, who: "owner" | "helper" = "owner", onAccountDeleted = () => {}) {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    await api.requestEmailCode("fon@northlight.example");
    await api.webSignIn({ email: "fon@northlight.example", code: PRACTICE_SIGN_IN_CODE });
    const shops = who === "owner" ? [...PRACTICE_SHOPS] : [PRACTICE_SHOPS[1]!];
    const pretend = practiceBackend();
    const view$ = render(
      <OwnerShell s={s} view={view} signedIn waiting={0} practice={null} mode="live" body={<p data-testid="view-body">the view</p>} mac={{ backend: pretend, practice: pretend }}
        account={{ name: "Fon", workspace: shops[0]!.name }} workspaces={{ shops, api }} onAccountDeleted={onAccountDeleted} />,
    );
    return { api, ...view$ };
  }

  it("names Sites and Data controls as views under More", () => {
    expect(shellViewOf("#sites")).toBe("sites");
    expect(shellViewOf("#data")).toBe("data");
    expect((["sites", "data"] as const).map((v) => tabOfView(v))).toEqual(["more", "more"]);
  });

  it("gives the owner a Sites tile that has no pin menu, and a helper none", async () => {
    const owner = await drawIn("more");
    expect(screen.getByTestId("more-tile-sites")).toBeTruthy();
    expect(screen.queryByTestId("more-options-sites")).toBeNull();
    owner.unmount();
    await drawIn("more", "helper");
    expect(screen.queryByTestId("more-tile-sites")).toBeNull();
  });

  it("gives the owner a Data controls row in Settings that opens the page and sends nothing on the way", async () => {
    const { api } = await drawIn("more");
    const call = vi.spyOn(api, "webShop");
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    expect(window.location.hash).toBe("#data");
    expect(call.mock.calls.map(([c]) => c.route).filter((r) => r !== "GET /v1/web/budget")).toEqual([]);
  });

  it("gives a helper no Data controls row, and sends an address for either page back to More", async () => {
    const helper = await drawIn("more", "helper");
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    expect(screen.queryByTestId("settings-data")).toBeNull();
    helper.unmount();
    await drawIn("sites", "helper");
    await waitFor(() => expect(window.location.hash).toBe("#more"));
    expect(screen.queryByTestId("sites")).toBeNull();
  });

  it("draws the owner's saved sign-ins, machines and Google on Sites, and no password anywhere", async () => {
    await drawIn("sites");
    expect(screen.getByTestId("phone-title").textContent).toBe(s.sites.sites);
    await screen.findAllByTestId("sign-in");
    await screen.findAllByTestId("outpost");
    await screen.findByTestId("google-state");
    expect(screen.getAllByTestId("sign-in-password")[0]!.textContent).toMatch(/^Password set /);
  });

  it("draws Data controls and signs the app out once the account is deleted", async () => {
    const onDeleted = vi.fn();
    await drawIn("data", "owner", onDeleted);
    expect(screen.getByTestId("phone-title").textContent).toBe(s.data.data);
    await screen.findAllByTestId("chat");
    const field = screen.getByLabelText(`Type ${PRACTICE_SHOPS[0]!.name}`);
    fireEvent.change(field, { target: { value: PRACTICE_SHOPS[0]!.name } });
    fireEvent.click(screen.getByTestId("account-delete"));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
  });

  it("keeps an open chat-removal question answerable through an unrelated redraw that hands over a new workspaces object", async () => {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    await api.requestEmailCode("fon@northlight.example");
    await api.webSignIn({ email: "fon@northlight.example", code: PRACTICE_SIGN_IN_CODE });
    const shops = [...PRACTICE_SHOPS];
    const pretend = practiceBackend();
    const element = () => (
      <OwnerShell s={s} view="data" signedIn waiting={0} practice={null} mode="live" body={<p>the view</p>} mac={{ backend: pretend, practice: pretend }}
        account={{ name: "Fon", workspace: shops[0]!.name }} workspaces={{ shops, api }} onAccountDeleted={() => {}} />
    );
    const { rerender } = render(element());
    const removes = await screen.findAllByTestId("chat-delete");
    const before = screen.getAllByTestId("chat").length;
    fireEvent.click(removes[0]!);
    const confirm = await screen.findByTestId("chat-delete-yes");
    // A new `workspaces` object, as OwnerApp builds at every drawing, with the same workspaces and client.
    rerender(element());
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getAllByTestId("chat").length).toBe(before - 1));
  });

  it("keeps a stopped account deletion reachable for a person who now owns no workspace, with only the account section", async () => {
    // The stopped deletion already removed the workspaces; the retry still needs the confirmation held, so the page stays open.
    const confirmation = [{ shop: PRACTICE_SHOPS[0]!.id, name: PRACTICE_SHOPS[0]!.name }];
    const stopped = stubApi({ webAccountDeletion: async () => ({ status: 500, body: { error: "deletion_incomplete" } }) });
    try {
      await dataApi(stopped, PRACTICE_SHOPS[0]!.id, [], { onDeleted: () => {} }).deleteAccount(confirmation);
      await drawIn("data", "helper");
      expect(await screen.findByTestId("data-account")).toBeTruthy();
      expect(screen.getByTestId("account-finish")).toBeTruthy();
      expect(screen.queryByTestId("data-export")).toBeNull();
      expect(screen.queryByTestId("data-chats")).toBeNull();
      expect(window.location.hash).not.toBe("#more");
      // Sites stays with an owned workspace.
      expect(screen.queryByTestId("more-tile-sites")).toBeNull();
    } finally {
      forgetHeldDeletion();
    }
  });

  it("never says shop in the words of the two pages", () => {
    const flat = (o: unknown): string[] => (typeof o === "string" ? [o] : Object.values(o as object).flatMap(flat));
    for (const text of [...flat(s.sites), ...flat(s.data)]) expect(text).not.toMatch(/\bshops?\b/i);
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

  it("goes back to the menu button when the row of the page already on screen is chosen, with no view change to take it (CodeRabbit on #505)", () => {
    draw("today");
    const menu = screen.getByTestId("phone-menu");
    fireEvent.click(menu);
    const row = screen.getByTestId("shell-row-today");
    row.focus();
    fireEvent.click(row);
    expect(screen.getByTestId("shell-drawer").hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(menu);
  });

  it("gives the new view's title the focus once the drawer has closed, when the view changes under an open drawer (CodeRabbit on #505)", () => {
    const pretend = practiceBackend();
    const mac = { backend: pretend, practice: pretend };
    const at = (view: ShellView) => <OwnerShell s={s} view={view} signedIn waiting={0} practice={null} body={<p>page</p>} mac={mac} />;
    const { rerender } = render(at("today"));
    fireEvent.click(screen.getByTestId("phone-menu"));
    // jsdom does not keep focus out of an inert page, so what the test reads is the drawer at the moment the title is focused
    const title = screen.getByTestId("phone-title");
    const seen: boolean[] = [];
    const real = title.focus.bind(title);
    title.focus = () => {
      seen.push(screen.getByTestId("shell-drawer").hasAttribute("inert"));
      real();
    };
    // browser Back: the view changes while the drawer is open and the page is inert
    rerender(at("more"));
    expect(screen.getByTestId("shell-drawer").hasAttribute("inert")).toBe(true);
    expect(seen).toEqual([true]);
    expect(document.activeElement).toBe(title);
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

  it("leaves one level-one heading in the document where the page draws its own: Needs you, Workspaces, Your machines", () => {
    for (const [view, title] of [["needs", s.needsTitle], ["shops", s.shopsTitle], ["mac", "Your machines"]] as const) {
      const { unmount } = drawWith(<h1>{title}</h1>, view);
      expect(document.querySelectorAll("h1")).toHaveLength(1);
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
      expect(screen.getByTestId("phone-title").tagName).not.toBe("H1");
      unmount();
    }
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

describe("the morning brief on /app/'s mobile shell (item 350a)", () => {
  const BRIEF = "Yesterday Nam answered 12 questions and Pim posted twice.";
  const summary = (id: string, at: number) => ({ id, kind: "summary", at, text: BRIEF });
  const memory = () => {
    const data = new Map<string, string>();
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };
  const home = { name: null, waiting: 0, oldest: null, read: true };

  function drawHome(feed: { id: string; kind: string; at: number; text?: string }[], storage = memory()) {
    const pretend = practiceBackend();
    const view = render(
      <OwnerShell s={s} view="today" signedIn waiting={0} practice={null} body={null} home={home} mac={{ backend: pretend, practice: pretend }} feed={feed} briefStorage={storage} />,
    );
    return { storage, view };
  }

  it("is Home's first card with its words and time, and opens the Manut tab, where it sits in the conversation", () => {
    window.location.hash = "";
    drawHome([summary("s-1", Date.now() - 2 * 3600_000)]);
    const cards = within(screen.getByTestId("home-deck")).getAllByRole("listitem");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain(s.shell.brief);
    expect(cards[0]!.textContent).toContain(BRIEF);
    expect(cards[0]!.querySelector(".pf-card-when")?.textContent).toBeTruthy();
    fireEvent.click(within(cards[0]!).getByText(BRIEF));
    expect(window.location.hash).toBe("#chat");
  });

  it("has no deck, and no card saying the brief is not on, when there is no summary or the day was skipped", () => {
    drawHome([]);
    expect(screen.queryByTestId("home-deck")).toBeNull();
    expect(screen.queryByText(s.briefWaits)).toBeNull();
    cleanup();
    drawHome([{ id: "k-1", kind: "summary.skipped", at: Date.now() - 3600_000 }]);
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });

  it("is dismissed on this device, kept in its storage, and stays dismissed when Home is drawn again", () => {
    const { storage } = drawHome([summary("s-1", Date.now() - 2 * 3600_000)]);
    fireEvent.click(screen.getByRole("button", { name: s.shell.briefDismiss }));
    expect(screen.queryByTestId("home-deck")).toBeNull();
    expect(JSON.parse(storage.data.get("manut.brief.dismissed")!)).toEqual(["s-1"]);
    cleanup();
    drawHome([summary("s-1", Date.now() - 2 * 3600_000)], storage);
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });

  it("shows in the Manut tab once at its time, marked as the daily summary, with nothing to answer", async () => {
    const pretend = practiceBackend();
    const T = Date.parse("2026-12-06T01:00:00Z");
    const iso = (ms: number) => new Date(ms).toISOString();
    const api = stubApi({
      webApprovals: async () => ({ status: 200, body: { asks: [] } }),
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({
        status: 200,
        body: { messages: [{ id: "m1", from: "owner", text: "Morning", at: iso(T) }, { id: "m2", from: "buddy", text: "Hello", at: iso(T + 120_000) }], next: null },
      }),
    });
    const needs = await readNeeds(api, PRACTICE_SHOPS);
    const thread = { api, shops: PRACTICE_SHOPS, needs, answered: new Map(), busy: null, live: true, onAnswer: () => undefined, onPassedOn: () => undefined };
    render(
      <OwnerShell s={s} view="chat" signedIn waiting={0} practice={null} body={null} mac={{ backend: pretend, practice: pretend }} thread={thread} feed={[summary("s-1", T + 60_000), summary("s-1", T + 60_000)]} briefStorage={memory()} />,
    );
    const brief = await screen.findByTestId("companion-brief");
    expect(screen.getAllByTestId("companion-brief")).toHaveLength(1);
    expect(within(brief).getByText(s.shell.briefMark)).toBeTruthy();
    expect(within(brief).getByText(BRIEF)).toBeTruthy();
    expect(within(brief).queryByRole("button")).toBeNull();
    const order = [...screen.getByTestId("companion-thread").querySelectorAll("[data-message], [data-brief]")].map((el) => el.getAttribute("data-brief") ?? el.textContent);
    expect(order).toEqual(["Morning", "s-1", "Hello"]);
  });
});

describe("a chat's own address in the shell", () => {
  it("draws the linked chat's body and hides the retained companion, which a plain Chat view keeps", async () => {
    const pretend = practiceBackend();
    const mac = { backend: pretend, practice: pretend };
    const api = stubApi({
      webApprovals: async () => ({ status: 200, body: { asks: [] } }),
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
    });
    const needs = await readNeeds(api, PRACTICE_SHOPS);
    const thread = { api, shops: PRACTICE_SHOPS, needs, answered: new Map(), busy: null, live: true, onAnswer: () => undefined, onPassedOn: () => undefined };
    const at = (linkedChat: boolean) => (
      <OwnerShell s={s} view="chat" signedIn waiting={0} practice={null} body={<p data-testid="linked-body">the linked chat</p>} mac={mac} thread={thread} linkedChat={linkedChat} />
    );
    const { rerender } = render(at(false));
    expect(screen.queryByTestId("linked-body")).toBeNull();
    expect(screen.getByTestId("companion-slot").style.display).toBe("contents");
    rerender(at(true));
    expect(screen.getByTestId("linked-body")).toBeTruthy();
    expect(screen.getByTestId("companion-slot").style.display).toBe("none");
  });
});

describe("UX H01 (#1150): Thai-first Home chat surface on /app/", () => {
  it("renders visible shop with identical-name disambiguator, แชต / งาน / ผลงาน + Code, returning context, and offline retained notice", () => {
    const pretend = practiceBackend();
    const api = stubApi({});
    const shops = [
      { ...PRACTICE_SHOPS[0]!, id: "shop-a", name: "ร้านบ้านมะลิ", role: "owner" as const, ready: true },
      { ...PRACTICE_SHOPS[0]!, id: "shop-b", name: "ร้านบ้านมะลิ", role: "helper" as const, ready: true },
    ];
    const { rerender } = render(
      <OwnerShell
        s={s}
        view="today"
        signedIn
        waiting={2}
        practice={null}
        body={null}
        home={{ name: "มะลิ", waiting: 2, oldest: "ตอบลูกค้า LINE", read: true }}
        workspaces={{ shops, api }}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );

    const surface = screen.getByTestId("mobile-home-surface");
    expect(surface.getAttribute("data-shop-id")).toBe("shop-a");
    expect(surface.getAttribute("data-surface-kind")).toBe("returning");
    expect(screen.getByTestId("mobile-current-shop").textContent).toContain("ร้านบ้านมะลิ");
    expect(screen.getByTestId("mobile-shop-disambiguator").textContent).toBe("#1");
    expect(screen.getByTestId("mobile-dest-chat").textContent).toBe("Chat");
    expect(screen.getByTestId("mobile-dest-jobs").textContent).toContain("Jobs");
    expect(screen.getByTestId("mobile-dest-jobs-count").textContent).toBe("2");
    expect(screen.getByTestId("mobile-dest-results").textContent).toContain("Results");
    expect(screen.getByTestId("mobile-dest-code").textContent).toBe("Code");
    expect(screen.getByTestId("mobile-destinations").textContent).not.toMatch(/แชต|งาน|ผลงาน/);
    // The oldest approval consequence appears once in phone-home-needs without duplicating inside mobile-current-thread,
    // and the returning action row pairs distinct Manut + Needs you actions rather than two identical Needs you buttons.
    expect(screen.getAllByText("ตอบลูกค้า LINE")).toHaveLength(1);
    expect(screen.getByTestId("phone-home-needs").textContent).toContain("ตอบลูกค้า LINE");
    expect(screen.queryByTestId("mobile-current-thread")).toBeNull();
    expect(screen.getByTestId("mobile-next-action").textContent).toBe(s.shell.manut);
    expect(screen.getByTestId("mobile-review-route").textContent).toContain(s.tabs.needs);
    expect(screen.getByTestId("mobile-review-count").textContent).toBe("2");

    fireEvent.click(screen.getByTestId("mobile-dest-code"));
    expect(window.location.hash).toBe("#mac");

    // Going offline keeps last known context with its retained notice.
    rerender(
      <OwnerShell
        s={s}
        view="today"
        signedIn
        waiting={0}
        practice={null}
        notes={<p data-testid="offline-note">Offline</p>}
        body={null}
        home={{ name: "มะลิ", waiting: 0, oldest: null, read: false }}
        workspaces={{ shops, api }}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );
    expect(screen.getByTestId("mobile-home-surface").getAttribute("data-freshness")).toBe("stale");
    expect(screen.getByTestId("mobile-retained-age")).toBeTruthy();

    // Switching language while offline updates destination labels without discarding retained workspace data.
    rerender(
      <OwnerShell
        s={{ ...s, locale: "th" }}
        view="today"
        signedIn
        waiting={0}
        practice={null}
        notes={<p data-testid="offline-note">Offline</p>}
        body={null}
        home={{ name: "มะลิ", waiting: 0, oldest: null, read: false }}
        workspaces={{ shops, api }}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );
    expect(screen.getByTestId("mobile-home-surface").getAttribute("data-freshness")).toBe("stale");
    expect(screen.getByTestId("mobile-dest-chat").textContent).toBe("แชต");
    expect(screen.getByTestId("mobile-dest-jobs").textContent).toContain("งาน");
    expect(screen.getByTestId("mobile-dest-results").textContent).toContain("ผลงาน");
  });

  it("isolates helper workspace Home from another workspace's waiting count, LINE ask, and owner-only Morning Brief, and deduplicates owner Home cards", async () => {
    const pretend = practiceBackend();
    const fake = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    await fake.requestEmailCode("fon@northlight.example");
    await fake.webSignIn({ email: "fon@northlight.example", code: PRACTICE_SIGN_IN_CODE });
    const needs = await readNeeds(fake, PRACTICE_SHOPS);
    expect(needs.ok).toBe(true);
    if (!needs.ok) return;

    const ownerShop = PRACTICE_SHOPS[0]!;
    const helperShop = PRACTICE_SHOPS[1]!;
    const ownerOnlyAsks = needs.asks.filter((a) => a.shop.id === ownerShop.id);
    expect(ownerOnlyAsks.length).toBe(3);

    const OWNER_BRIEF = "Practice summary: yesterday Nam answered 6 customer questions and Pim drafted one post.";
    const feed = [{ id: "brief-owner", kind: "summary", at: Date.now() - 3600_000, text: OWNER_BRIEF }];
    const briefStorage = {
      getItem: () => null,
      setItem: () => undefined,
    };
    let chosen: string | null = null;
    const workspaceStore = {
      get: () => chosen,
      set: (id: string | null) => {
        chosen = id;
      },
    };

    render(
      <OwnerShell
        s={s}
        view="today"
        signedIn
        waiting={ownerOnlyAsks.length}
        practice={null}
        body={null}
        home={{ name: "Fon", waiting: ownerOnlyAsks.length, oldest: "Sends a reply to a customer on LINE. It can't be unsent.", read: true }}
        asks={ownerOnlyAsks}
        feed={feed}
        briefStorage={briefStorage}
        workspaceStore={workspaceStore}
        workspaces={{ shops: PRACTICE_SHOPS, api: fake }}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );

    // Owner workspace sees its scoped waiting count (3) and renders the LINE ask and Morning Brief once each, with distinct CTAs.
    expect(screen.getByTestId("mobile-home-surface").getAttribute("data-shop-id")).toBe(ownerShop.id);
    expect(screen.getByTestId("mobile-dest-jobs-count").textContent).toBe("3");
    expect(screen.getByTestId("mobile-dest-results-count").textContent).toBe("1");
    expect(screen.getAllByText("Sends a reply to a customer on LINE. It can't be unsent.")).toHaveLength(1);
    expect(screen.getAllByText(OWNER_BRIEF)).toHaveLength(1);
    expect(screen.queryByTestId("mobile-signed-reply")).toBeNull();
    expect(screen.getByTestId("mobile-next-action").textContent).toBe(s.shell.manut);
    expect(screen.getByTestId("mobile-review-route").textContent).toContain(s.tabs.needs);
    expect(screen.getByTestId("mobile-review-count").textContent).toBe("3");

    // Switching workspace to helper Noi Photography (0 asks of its own here) must not bleed Northlight Studio's count,
    // LINE ask, or owner-only Morning Brief anywhere on Home.
    cleanup();
    chosen = helperShop.id;
    render(
      <OwnerShell
        s={s}
        view="today"
        signedIn
        waiting={ownerOnlyAsks.length}
        practice={null}
        body={null}
        home={{ name: "Fon", waiting: ownerOnlyAsks.length, oldest: "Sends a reply to a customer on LINE. It can't be unsent.", read: true }}
        asks={ownerOnlyAsks}
        feed={feed}
        briefStorage={briefStorage}
        workspaceStore={workspaceStore}
        workspaces={{ shops: PRACTICE_SHOPS, api: fake }}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );

    const helperSurface = screen.getByTestId("mobile-home-surface");
    expect(helperSurface.getAttribute("data-shop-id")).toBe(helperShop.id);
    expect(helperSurface.getAttribute("data-surface-kind")).toBe("empty");
    expect(screen.getByTestId("mobile-current-shop").textContent).toContain(helperShop.name);
    expect(screen.queryByTestId("phone-home-needs")).toBeNull();
    expect(screen.queryByTestId("mobile-dest-jobs-count")).toBeNull();
    expect(screen.queryByTestId("mobile-dest-results-count")).toBeNull();
    expect(screen.queryByTestId("mobile-returning")).toBeNull();
    expect(screen.queryByTestId("home-deck")).toBeNull();
    expect(document.body.textContent).not.toContain(OWNER_BRIEF);
    expect(document.body.textContent).not.toContain("Sends a reply to a customer on LINE. It can't be unsent.");

    // When the helper workspace does have its own asks (all 6 Practice asks loaded), Home shows only Noi Photography's
    // 3 asks and still hides Northlight Studio's owner-only Morning Brief.
    cleanup();
    render(
      <OwnerShell
        s={s}
        view="today"
        signedIn
        waiting={needs.asks.length}
        practice={null}
        body={null}
        home={{ name: "Fon", waiting: needs.asks.length, oldest: "Sends a reply to a customer on LINE. It can't be unsent.", read: true }}
        asks={needs.asks}
        feed={feed}
        briefStorage={briefStorage}
        workspaceStore={workspaceStore}
        workspaces={{ shops: PRACTICE_SHOPS, api: fake }}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );

    expect(screen.getByTestId("mobile-home-surface").getAttribute("data-shop-id")).toBe(helperShop.id);
    expect(screen.getByTestId("mobile-dest-jobs-count").textContent).toBe("3");
    expect(screen.getByTestId("phone-home-needs").getAttribute("data-count")).toBe("3");
    expect(screen.queryByTestId("mobile-dest-results-count")).toBeNull();
    expect(screen.queryByTestId("home-deck")).toBeNull();
    expect(document.body.textContent).not.toContain(OWNER_BRIEF);
  });

  it("hides companion chat actions on Home when a non-companion owned workspace is selected", () => {
    const pretend = practiceBackend();
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    const shopA = { ...PRACTICE_SHOPS[0]!, id: "shop_alpha", name: "Alpha Shop", role: "owner" as const, ready: true };
    const shopB = { ...PRACTICE_SHOPS[0]!, id: "shop_beta", name: "Beta Shop", role: "owner" as const, ready: true };
    const shops = [shopA, shopB];
    const workspaceStore = {
      get: () => shopB.id,
      set: () => undefined,
    };

    render(
      <OwnerShell
        s={s}
        view="today"
        signedIn
        waiting={1}
        practice={null}
        body={null}
        home={{ name: "Fon", waiting: 1, oldest: null, read: true }}
        asks={[]}
        workspaceStore={workspaceStore}
        workspaces={{ shops, api }}
        thread={{
          api,
          shops,
          needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null },
          answered: new Map(),
          busy: null,
          live: true,
          onAnswer: () => undefined,
          onPassedOn: () => undefined,
          onSessionEnded: () => undefined,
        }}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );

    expect(screen.getByTestId("mobile-home-surface").getAttribute("data-shop-id")).toBe(shopB.id);
    expect(screen.queryByTestId("mobile-next-action")).toBeNull();
    expect(screen.queryByTestId("mobile-current-thread")).toBeNull();
  });
});
