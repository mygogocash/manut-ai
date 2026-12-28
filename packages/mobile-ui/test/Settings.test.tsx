// The Settings sheet (src/settings/SettingsSheet.tsx, item 340): what it shows in each state, how it closes, and that nothing
// in it can reach a Mac action that stays on the machine or answer an ask. The Macs are a stand-in whose every other
// method throws, so a row that called one would fail here.
import type { Machines } from "@manut/machine-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SHEET_CLOSE_MS } from "../src/frame/model";
import type { HostSettings, SettingsPrefs } from "../src/settings/model";
import { SettingsSheet } from "../src/settings/SettingsSheet";
import { SETTINGS_WORD_KEYS } from "../src/settings/words";
import { macEn } from "../src/strings/mac";
import { phoneWords } from "./words";

const w = phoneWords.settings;

type NotifyOffered = "yes" | "no" | "install";
function macs(over: { offered?: NotifyOffered; on?: boolean; note?: "denied" | null; links?: ("live" | "down")[] } = {}) {
  const notifyOn = vi.fn(async () => undefined);
  const notifyOff = vi.fn(async () => undefined);
  const entries = (over.links ?? ["live"]).map((link, i) => ({
    id: `mac-${i}`,
    remote: { view: { phase: "paired", link, machine: { status: { name: i === 0 ? "Noi's Mac" : "Studio" } } } },
  }));
  const target = { entries, notify: { offered: over.offered ?? "yes", on: over.on ?? false, busy: false, note: over.note ?? null }, notifyOn, notifyOff };
  const machines = new Proxy(target, {
    get(t, key) {
      if (key in t) return t[key as keyof typeof t];
      throw new Error(`Settings reached for machines.${String(key)}`);
    },
  }) as unknown as Machines;
  return { machines, notifyOn, notifyOff };
}

function prefs(over: Partial<SettingsPrefs> = {}) {
  const set = vi.fn();
  const value: SettingsPrefs = { theme: "light", oledDark: false, textSize: "medium", set, ...over };
  return { value, set };
}

function draw(host: Partial<HostSettings> = {}, machines: Machines | null = null, practice?: { exit?: () => void } | null) {
  const close = vi.fn();
  const view = render(<SettingsSheet words={w} m={macEn} host={{ version: "0.1.0", ...host }} machines={machines} practice={practice ?? null} close={close} />);
  return { close, ...view };
}

const sheet = () => screen.getByTestId("settings-sheet");
const buttons = () => within(sheet()).queryAllByRole("button");

describe("the sheet", () => {
  it("is a modal page sheet named Settings, with the close button focused and no page behind it reachable by touch", () => {
    draw();
    expect(sheet().getAttribute("role")).toBe("dialog");
    expect(sheet().getAttribute("aria-modal")).toBe("true");
    expect(sheet().classList.contains("pf-modal-sheet")).toBe(true);
    expect(screen.getByRole("dialog", { name: "Settings" })).toBe(sheet());
    expect(document.activeElement).toBe(screen.getByTestId("settings-close"));
  });

  it("keeps Shift+Tab inside the dialog: from the close button to the last control", () => {
    draw();
    const close = screen.getByTestId("settings-close");
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(sheet().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(close);
  });

  it("slides up on the next frame, and is simply there under reduced motion's stylesheet", async () => {
    vi.useFakeTimers();
    draw();
    expect(sheet().hasAttribute("data-open")).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(40);
    });
    expect(sheet().hasAttribute("data-open")).toBe(true);
  });

  it("closes from its close button, Escape, a tap on the scrim and a swipe down on its top, and only closes", () => {
    vi.useFakeTimers();
    const { machines, notifyOn, notifyOff } = macs();
    for (const how of ["button", "escape", "scrim", "swipe"] as const) {
      const { close, unmount } = draw({}, machines);
      if (how === "button") fireEvent.click(screen.getByTestId("settings-close"));
      if (how === "escape") fireEvent.keyDown(document, { key: "Escape" });
      if (how === "scrim") fireEvent.click(screen.getByTestId("settings-scrim"));
      if (how === "swipe") {
        fireEvent.pointerDown(screen.getByText("Settings"), { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
        fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 104, clientY: 220 });
      }
      expect(sheet().getAttribute("data-motion"), how).toBe("close");
      // A second close trigger while sliding out answers once.
      fireEvent.keyDown(document, { key: "Escape" });
      act(() => {
        vi.advanceTimersByTime(SHEET_CLOSE_MS);
      });
      expect(close, how).toHaveBeenCalledTimes(1);
      unmount();
    }
    expect(notifyOn).not.toHaveBeenCalled();
    expect(notifyOff).not.toHaveBeenCalled();
  });

  it("handles Escape as soon as the sheet commits after an async open, before passive effects flush", async () => {
    const close = vi.fn();
    let reveal: () => void = () => {};
    function AsyncHost() {
      const [shown, setShown] = useState(false);
      reveal = () => {
        void Promise.resolve().then(() => setShown(true));
      };
      return shown ? <SettingsSheet words={w} m={macEn} host={{ version: "0.1.0" }} machines={null} practice={null} close={close} /> : null;
    }
    const view = render(<AsyncHost />);
    let sawSheet = false;
    let done: () => void = () => {};
    const dispatched = new Promise<void>((resolve) => {
      done = resolve;
    });
    // MutationObserver runs on the microtask right after React commits the DOM, before React's scheduled
    // passive useEffect macrotask flushes; a listener attached in useEffect misses this Escape.
    const observer = new MutationObserver(() => {
      if (screen.queryByTestId("settings-sheet")) {
        sawSheet = true;
        observer.disconnect();
        fireEvent.keyDown(document, { key: "Escape" });
        done();
      }
    });
    try {
      observer.observe(view.container, { childList: true, subtree: true });
      reveal();
      await dispatched;
    } finally {
      observer.disconnect();
    }
    expect(sawSheet).toBe(true);
    expect(sheet().getAttribute("data-motion")).toBe("close");
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it("closes from a swipe down on the fixed header even when the list is scrolled, but not from one inside the scrolled list", () => {
    vi.useFakeTimers();
    const { close } = draw();
    const list = sheet().querySelector<HTMLElement>(".pm-scroll")!;
    list.scrollTop = 80;
    // jsdom lays nothing out: the header is given the first 60px of the sheet, as it has on a phone.
    vi.spyOn(sheet().querySelector("header")!, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 60, left: 0, right: 400, width: 400, height: 60, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(list, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 300, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 104, clientY: 430 });
    expect(sheet().getAttribute("data-motion")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(SHEET_CLOSE_MS);
    });
    expect(close).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByText("Settings"), { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 30, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 104, clientY: 160 });
    expect(sheet().getAttribute("data-motion")).toBe("close");
    act(() => {
      vi.advanceTimersByTime(SHEET_CLOSE_MS);
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not close for a swipe sideways or a short one", () => {
    const { close } = draw();
    fireEvent.pointerDown(screen.getByText("Settings"), { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 300, clientY: 110 });
    fireEvent.pointerDown(screen.getByText("Settings"), { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 112 });
    expect(close).not.toHaveBeenCalled();
  });

  it("gives the focus back to where it was when it closes", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { unmount } = draw();
    expect(document.activeElement).not.toBe(opener);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("keeps the version under the info button, shown on press and hidden on another", () => {
    draw({ version: "0.1.0" });
    const info = screen.getByRole("button", { name: "About this app" });
    expect(info.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Version 0.1.0")).toBeNull();
    fireEvent.click(info);
    expect(screen.getByText("Version 0.1.0")).toBeTruthy();
    expect(info.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(info);
    expect(screen.queryByText("Version 0.1.0")).toBeNull();
  });
});

describe("rows, each only where it works now", () => {
  it("with nothing given, holds only the storage disclosure and no control at all", () => {
    draw();
    expect(screen.getByTestId("settings-storage").textContent).toBe("Chats are kept in memory only. They go when you close the app.");
    expect(buttons().map((b) => b.getAttribute("aria-label"))).toEqual(["Close settings", "About this app"]);
    for (const id of ["person", "workspace", "switch", "language", "budget-used", "faceid", "out", "theme", "notify"]) expect(screen.queryByTestId(`settings-${id}`)).toBeNull();
  });

  it("shows the person and their workspace, and the existing way to switch it", () => {
    const switchWorkspace = vi.fn();
    draw({ person: { name: "Fon", workspace: "Khao Soi Noi" }, switchWorkspace });
    expect(within(screen.getByTestId("settings-person")).getByText("Fon")).toBeTruthy();
    expect(within(screen.getByTestId("settings-workspace")).getByText("Khao Soi Noi")).toBeTruthy();
    fireEvent.click(screen.getByTestId("settings-switch"));
    expect(switchWorkspace).toHaveBeenCalledTimes(1);
  });

  it("draws Theme and Text size as choices, and each choice reaches the prefs", () => {
    const { value, set } = prefs();
    draw({ prefs: value });
    const theme = screen.getByRole("radiogroup", { name: "Theme" });
    expect([...theme.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Light", "Dark", "System"]);
    fireEvent.click(within(theme).getByText("Dark"));
    expect(set).toHaveBeenLastCalledWith({ theme: "dark" });
    const textSize = screen.getByRole("radiogroup", { name: "Text size" });
    expect([...textSize.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Small", "Medium", "Large", "Largest"]);
    fireEvent.click(within(textSize).getByText("Large"));
    expect(set).toHaveBeenLastCalledWith({ textSize: "large" });
    fireEvent.click(within(textSize).getByText("Largest"));
    expect(set).toHaveBeenLastCalledWith({ textSize: "largest" });
    const sizeButtons = within(textSize).getAllByRole("radio");
    sizeButtons[1]!.focus();
    set.mockClear();
    fireEvent.keyDown(sizeButtons[1]!, { key: "End" });
    expect(document.activeElement).toBe(sizeButtons[3]);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenLastCalledWith({ textSize: "largest" });
  });

  it("offers pure black only while the screen is dark", () => {
    const light = prefs({ theme: "light" });
    const { unmount } = draw({ prefs: light.value });
    expect(screen.queryByTestId("settings-oled")).toBeNull();
    unmount();
    const dark = prefs({ theme: "dark" });
    draw({ prefs: dark.value });
    const oled = screen.getByRole("switch", { name: "Pure black in dark" });
    expect(oled.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(oled);
    expect(dark.set).toHaveBeenCalledWith({ oledDark: true });
  });

  it("follows the system for pure black under System", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("dark"), addEventListener() {}, removeEventListener() {} }));
    draw({ prefs: prefs({ theme: "system" }).value });
    expect(screen.getByRole("switch", { name: "Pure black in dark" })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("shows the language as read-only text, never a control", () => {
    draw({ language: "English" });
    const row = screen.getByTestId("settings-language");
    expect(row.textContent).toContain("English");
    expect(row.closest("button")).toBeNull();
  });

  it("shows the budget in integer satang through the one money formatter, and never a float", () => {
    draw({ budget: { spentSatang: 40, capSatang: 129000 } });
    expect(screen.getByTestId("settings-budget-used").textContent).toBe("Used this month฿0.40");
    expect(screen.getByTestId("settings-budget-limit").textContent).toBe("Monthly limit฿1,290");
    expect(within(screen.getByTestId("settings-budget-limit")).queryByRole("button")).toBeNull();
  });

  it("names the limit as the free allowance when the API says the workspace spends within it (item 305c)", () => {
    draw({ budget: { spentSatang: 1_275, capSatang: 2_000, freeCap: true } });
    expect(screen.getByTestId("settings-budget-limit").textContent).toBe("Free allowance this month฿20");
    expect(screen.getByTestId("settings-budget-used").textContent).toBe("Used this month฿12.75");
  });

  it("refuses a budget that is not whole satang, as the money formatter does", () => {
    expect(() => draw({ budget: { spentSatang: 1.5, capSatang: 100 } })).toThrow();
  });
});

describe("notifications, as the host has them now", () => {
  it("is a switch where the host can be told, and turns on and off through the Macs' own remote", () => {
    const { machines, notifyOn } = macs({ on: false });
    const { unmount } = draw({}, machines);
    const toggle = screen.getByRole("switch", { name: "Notifications" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(notifyOn).toHaveBeenCalledTimes(1);
    unmount();
    const on = macs({ on: true });
    draw({}, on.machines);
    fireEvent.click(screen.getByRole("switch", { name: "Notifications" }));
    expect(on.notifyOff).toHaveBeenCalledTimes(1);
  });

  it("says why it did not turn on", () => {
    draw({}, macs({ note: "denied" }).machines);
    expect(screen.getByText(macEn.notifyNotes.denied)).toBeTruthy();
  });

  it("is left out where the host cannot be told at all, or only the Home Screen app can be", () => {
    const { unmount } = draw({}, macs({ offered: "no" }).machines);
    expect(screen.queryByTestId("settings-notify")).toBeNull();
    unmount();
    draw({}, macs({ offered: "install" }).machines);
    expect(screen.queryByTestId("settings-notify")).toBeNull();
  });
});

describe("security, code and machines, read-only", () => {
  it("lists the paired Macs by name and what Face ID guards, with nothing to press", () => {
    draw({ faceId: true }, macs({ links: ["live", "down"] }).machines);
    const names = screen.getAllByTestId("settings-mac").map((r) => r.textContent);
    expect(names).toEqual(["Paired MacsNoi's Mac", "Studio"]);
    expect(screen.getByTestId("settings-faceid").textContent).toContain("Face ID guards the keys this phone holds for your paired Macs.");
    expect(screen.getAllByTestId("settings-code").map((r) => r.textContent)).toEqual(["Noi's MacConnected", "StudioAway"]);
    for (const id of ["settings-mac", "settings-faceid", "settings-code"]) for (const row of screen.getAllByTestId(id)) expect(within(row).queryByRole("button")).toBeNull();
  });

  it("says no Mac is paired, and draws no Code row, where none is", () => {
    draw({}, macs({ links: [] }).machines);
    expect(screen.getByTestId("settings-macs").textContent).toContain("No Mac is paired");
    expect(screen.queryByTestId("settings-code")).toBeNull();
    expect(screen.queryByTestId("settings-faceid")).toBeNull();
  });

  it("draws no Face ID row where the host has no Face ID", () => {
    draw({}, macs().machines);
    expect(screen.queryByTestId("settings-faceid")).toBeNull();
  });
});

describe("the one row that ends something", () => {
  it("is Sign out, in red, where there is a sign-in", () => {
    const run = vi.fn();
    draw({ signOut: { run } });
    const out = screen.getByRole("button", { name: "Sign out" });
    expect(out.classList.contains("pm-danger")).toBe(true);
    fireEvent.click(out);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("holds while it signs out, and says what failed", () => {
    draw({ signOut: { run: vi.fn(), busy: true, error: "It did not work." } });
    const out = screen.getByRole("button", { name: "Signing out" });
    expect((out as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("It did not work.")).toBeTruthy();
  });

  it("is Exit Practice in Practice mode, in place of Sign out, and only where there is a way out", () => {
    const exit = vi.fn();
    const { unmount } = draw({ signOut: { run: vi.fn() } }, null, { exit });
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exit Practice" }));
    expect(exit).toHaveBeenCalledTimes(1);
    unmount();
    draw({ signOut: { run: vi.fn() } }, null, {});
    expect(screen.queryByTestId("settings-out")).toBeNull();
  });
});

describe("the rules that do not bend", () => {
  it("reaches no Mac method but the notifications switch, whatever is pressed", () => {
    const { machines, notifyOn, notifyOff } = macs({ links: ["live", "down"] });
    draw({ person: { name: "Fon", workspace: "W" }, switchWorkspace: vi.fn(), prefs: prefs({ theme: "dark" }).value, faceId: true, budget: { spentSatang: 1, capSatang: 2 }, signOut: { run: vi.fn() } }, machines);
    for (const button of buttons()) if (!/Close settings|Sign out/.test(button.getAttribute("aria-label") ?? button.textContent ?? "")) fireEvent.click(button);
    expect(notifyOn.mock.calls.length + notifyOff.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("has no control for what item 344 builds: routines, Customize, budget changes, export or deletion", () => {
    draw({ budget: { spentSatang: 1, capSatang: 2 }, person: { name: "Fon" } }, macs().machines);
    expect(sheet().textContent).not.toMatch(/routine|customi[sz]e|export|delete|erase|change .*limit/i);
  });

  it("never says shop in a word a person reads, in any word of the two screens", () => {
    for (const key of SETTINGS_WORD_KEYS) expect(w[key], key).not.toMatch(/\bshops?\b/i);
    draw({ person: { name: "Fon", workspace: "W" }, switchWorkspace: vi.fn(), faceId: true, language: "English", budget: { spentSatang: 1, capSatang: 2 }, prefs: prefs({ theme: "dark" }).value, signOut: { run: vi.fn() } }, macs().machines);
    expect(sheet().textContent).not.toMatch(/\bshops?\b/i);
  });

  it("writes nothing to storage, whatever is pressed", () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    draw({ prefs: prefs({ theme: "dark" }).value, signOut: { run: vi.fn() } }, macs().machines);
    for (const button of buttons()) if (!/Sign out/.test(button.textContent ?? "")) fireEvent.click(button);
    expect(set).not.toHaveBeenCalled();
  });
});

describe("the workspace switcher and the budget (item 344a)", () => {
  const options = [
    { id: "shop_a", name: "Northlight Studio" },
    { id: "shop_b", name: "Khao Soi Nimman" },
  ];

  it("lists the person's workspaces with the current one checked, and choosing another changes only that", () => {
    const choose = vi.fn();
    draw({ person: { name: "Fon", workspace: "Northlight Studio" }, switchWorkspace: vi.fn(), workspaces: { current: "shop_a", options, choose } });
    const group = screen.getByTestId("settings-workspaces");
    expect(group.getAttribute("role")).toBe("radiogroup");
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([["Northlight Studio", "true"], ["Khao Soi Nimman", "false"]]);
    fireEvent.click(radios[0]!);
    expect(choose).not.toHaveBeenCalled();
    fireEvent.click(radios[1]!);
    expect(choose).toHaveBeenCalledOnce();
    expect(choose).toHaveBeenCalledWith("shop_b");
    // The list replaces the one row that only went to the Workspaces page.
    expect(screen.queryByTestId("settings-switch")).toBeNull();
  });

  it("answers the arrow keys like a radio group: the next workspace is chosen and focused, the checked one alone takes Tab", () => {
    const choose = vi.fn();
    draw({ person: { name: "Fon", workspace: "Northlight Studio" }, switchWorkspace: vi.fn(), workspaces: { current: "shop_a", options, choose } });
    const radios = within(screen.getByTestId("settings-workspaces")).getAllByRole("radio");
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1]);
    radios[0]!.focus();
    fireEvent.keyDown(radios[0]!, { key: "ArrowDown" });
    expect(choose).toHaveBeenCalledWith("shop_b");
    expect(document.activeElement).toBe(radios[1]);
    fireEvent.keyDown(radios[0]!, { key: "ArrowUp" });
    expect(choose).toHaveBeenLastCalledWith("shop_b");
  });

  it("does not count a radio with a negative tab stop as the last control: Tab from the last one Tab can reach wraps to the first", () => {
    draw({ workspaces: { current: "shop_a", options, choose: vi.fn() } });
    const radios = within(screen.getByTestId("settings-workspaces")).getAllByRole("radio");
    // The checked radio is the last control Tab reaches; the other has tabIndex -1 though it is a button, later in the document.
    const reachable = [...sheet().querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex='-1'])")].filter((el) => el.tabIndex >= 0);
    const last = reachable[reachable.length - 1]!;
    expect(last).not.toBe(radios[1]);
    last.focus();
    const proceeded = fireEvent.keyDown(last, { key: "Tab" });
    // preventDefault was called (the event was not left to the browser) and the focus moved to the first control, inside the dialog.
    expect(proceeded).toBe(false);
    expect(document.activeElement).toBe(reachable[0]);
  });

  it("draws no list for one workspace, where there is nothing to switch to", () => {
    draw({ workspaces: { current: "shop_a", options: [options[0]!], choose: vi.fn() } });
    expect(screen.queryByTestId("settings-workspaces")).toBeNull();
  });

  it("shows the budget in whole satang through the money format, never a float", () => {
    draw({ budget: { spentSatang: 18_725, capSatang: 50_000 } });
    expect(screen.getByTestId("settings-budget-used").textContent).toContain("฿187.25");
    expect(screen.getByTestId("settings-budget-limit").textContent).toContain("฿500");
  });

  it("draws no budget where the host gave none, as for a helper the owner has not let see it", () => {
    draw({});
    expect(screen.queryByTestId("settings-budget-used")).toBeNull();
    expect(screen.queryByTestId("settings-budget-limit")).toBeNull();
  });

  it("blocks Sign out, workspace switches, notifications, and preference actions during the 250 ms exit slide", () => {
    vi.useFakeTimers();
    const signOutRun = vi.fn();
    const choose = vi.fn();
    const openData = vi.fn();
    const { value: prefValue, set: setPrefs } = prefs();
    const { machines, notifyOn, notifyOff } = macs();
    const { close } = draw(
      {
        prefs: prefValue,
        workspaces: { current: "shop_a", options, choose },
        data: { label: "Data controls", open: openData },
        signOut: { run: signOutRun },
      },
      machines,
    );

    const outBtn = screen.getByTestId<HTMLButtonElement>("settings-out");
    const dataBtn = screen.getByTestId<HTMLButtonElement>("settings-data");
    const notifyBtn = screen.getByTestId<HTMLButtonElement>("settings-notify");
    const wsRadio = within(screen.getByTestId("settings-workspaces")).getAllByRole<HTMLButtonElement>("radio")[1]!;
    const darkRadio = within(screen.getByTestId("settings-theme")).getByRole("radio", { name: "Dark" });

    // Initiate the 250 ms exit slide via Close, then dispatch queued clicks/Enter during the slide.
    fireEvent.click(screen.getByTestId("settings-close"));
    expect(sheet().getAttribute("data-motion")).toBe("close");
    expect(outBtn.disabled).toBe(true);
    expect(dataBtn.disabled).toBe(true);
    expect(wsRadio.disabled).toBe(true);
    expect(darkRadio.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(outBtn);
    fireEvent.keyDown(outBtn, { key: "Enter" });
    fireEvent.click(dataBtn);
    fireEvent.click(notifyBtn);
    fireEvent.click(wsRadio);
    fireEvent.keyDown(wsRadio, { key: "ArrowDown" });
    fireEvent.click(darkRadio);

    act(() => {
      vi.advanceTimersByTime(SHEET_CLOSE_MS);
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(signOutRun).not.toHaveBeenCalled();
    expect(openData).not.toHaveBeenCalled();
    expect(notifyOn).not.toHaveBeenCalled();
    expect(notifyOff).not.toHaveBeenCalled();
    expect(choose).not.toHaveBeenCalled();
    expect(setPrefs).not.toHaveBeenCalled();
  });
});
