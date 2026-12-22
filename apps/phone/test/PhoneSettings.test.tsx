// Settings and Search in the phone's frame (item 340: packages/mobile-ui/src/settings/, opened from More and the drawer by
// src/frame/PhoneFrame.tsx), over the pretend Mac and the app's grant floor. Every request the page sends is
// recorded, so "answers nothing" and "reaches no Mac action that stays on the machine" are read from what left the phone.
import type { MacBackend, MacLink, Message } from "@manut/machine-client";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { practiceBackend } from "@manut/mobile-ui";
import { grantFloor } from "../src/grantFloor";
import { createMemoryPrefsStore } from "@manut/mobile-ui/prefs";
import { PhoneFrame, type PhoneFrameProps } from "../src/host";
import { phoneStrings, phoneWords } from "../src/strings";

const s = phoneStrings();
const f = phoneWords.frame;

function recording(backend: MacBackend, sent: Message[]): MacBackend {
  return {
    ...backend,
    connect: async (mac) => {
      const opened = await backend.connect(mac);
      if (!opened.ok) return opened;
      const link = opened.link;
      const spy: MacLink = {
        get road() {
          return link.road ?? null;
        },
        request: async (message, ms) => {
          sent.push(message);
          return link.request(message, ms);
        },
        close: () => link.close(),
        onEvent: null,
        onEnd: null,
        onRoad: null,
      };
      link.onEvent = (message) => spy.onEvent?.(message);
      link.onEnd = (end) => spy.onEnd?.(end);
      link.onRoad = (road) => spy.onRoad?.(road);
      return { ok: true, link: spy };
    },
  };
}

const ANSWERING = new Set(["allow", "reply", "stop", "start", "send"]);
const answers = (sent: readonly Message[]) => sent.filter((message) => ANSWERING.has(String(message.t)));

function show(extra: Partial<Pick<PhoneFrameProps, "practiceNote" | "prefs">> = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-05T03:00:00Z"));
  const pretend = practiceBackend({ paired: true });
  const sent: Message[] = [];
  render(<PhoneFrame s={s} words={phoneWords} backend={recording(grantFloor(pretend), sent)} practice={pretend} {...extra} />);
  return { sent };
}

const sheetOf = () => screen.findByTestId("phone-sheet");
const title = () => screen.getByTestId("phone-title").textContent;

async function toMore() {
  await sheetOf();
  fireEvent.click(screen.getByTestId("phone-sheet-later"));
  await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
  fireEvent.click(screen.getByTestId("shell-tab-more"));
  await waitFor(() => expect(title()).toBe(f["phone.more"]));
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Settings", () => {
  it("opens from More's top right as a modal page sheet, and the page behind it is out of reach", async () => {
    show();
    await toMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    const sheet = await screen.findByTestId("settings-sheet");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(true);
    fireEvent.click(screen.getByTestId("settings-close"));
    await waitFor(() => expect(screen.queryByTestId("settings-sheet")).toBeNull());
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(false);
  });

  it("is on More only: the other pages keep their New chat or nothing at the top right", async () => {
    show();
    await sheetOf();
    expect(screen.queryByTestId("more-settings")).toBeNull();
  });

  it("shows this app's version under the info button, its language, Face ID's guard is Practice-free, and what the Macs say", async () => {
    show();
    await toMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    fireEvent.click(screen.getByTestId("settings-about"));
    expect(screen.getByTestId("settings-version").textContent).toBe("Version 0.1.0");
    expect(screen.getByTestId("settings-language").textContent).toContain("English");
    // Practice has no vault, so Face ID guards nothing here and the row is not drawn
    expect(screen.queryByTestId("settings-faceid")).toBeNull();
    expect(screen.getAllByTestId("settings-mac").length).toBeGreaterThan(0);
    expect(screen.getByTestId("settings-storage").textContent).toBe(phoneWords.settings["phone.set.storageBody"]);
  });

  it("offers Exit Practice, in red, where Practice has a way out, and that is all it does", async () => {
    const exit = vi.fn();
    const { sent } = show({ practiceNote: { note: f["phone.practiceNote"], exit } });
    await toMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    const out = screen.getByRole("button", { name: "Exit Practice" });
    expect(out.classList.contains("pm-danger")).toBe(true);
    fireEvent.click(out);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(answers(sent)).toEqual([]);
  });

  it("closing it by Escape answers nothing", async () => {
    const { sent } = show();
    await toMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("settings-sheet")).toBeNull());
    expect(answers(sent)).toEqual([]);
  });

  it("writes nothing to localStorage or sessionStorage in Practice", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    show();
    await toMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    fireEvent.click(screen.getByTestId("settings-about"));
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("settings-sheet")).toBeNull());
    expect(set).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
});

afterEach(() => document.documentElement.removeAttribute("data-text"));

describe("the look prefs, from the store", () => {
  it("draws Theme and Text size from the store, changes them there, and puts them on the page", async () => {
    const prefs = createMemoryPrefsStore();
    show({ prefs });
    await toMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Theme" })).getByText("Dark"));
    await waitFor(() => expect(prefs.get().theme).toBe("dark"));
    // pure black is offered now that the screen is dark, and Text size reaches the page's own scale
    fireEvent.click(await screen.findByRole("switch", { name: "Pure black in dark" }));
    await waitFor(() => expect(prefs.get().oledDark).toBe(true));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Text size" })).getByText("Large"));
    await waitFor(() => expect(document.documentElement.getAttribute("data-text")).toBe("large"));
    expect(prefs.get()).toMatchObject({ theme: "dark", oledDark: true, textSize: "large" });
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Text size" })).getByText("Largest"));
    await waitFor(() => expect(document.documentElement.getAttribute("data-text")).toBe("largest"));
    expect(prefs.get()).toMatchObject({ theme: "dark", oledDark: true, textSize: "largest" });
  });
});

describe("Search", () => {
  it("opens from More's pill with the keyboard up at once, the tab bar under it out of reach", async () => {
    show();
    await toMore();
    fireEvent.click(screen.getByTestId("more-search"));
    const overlay = await screen.findByTestId("search-overlay");
    expect(document.activeElement).toBe(screen.getByTestId("search-input"));
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(true);
    expect(overlay.getAttribute("aria-modal")).toBe("true");
    fireEvent.click(screen.getByTestId("search-close"));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
  });

  it("opens from the drawer's Search row, closing the drawer", async () => {
    show();
    await sheetOf();
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(screen.getByTestId("phone-drawer-search"));
    await screen.findByTestId("search-overlay");
    expect(screen.getByTestId("phone-drawer").hasAttribute("inert")).toBe(true);
  });

  it("hands the focus to the menu button when Search, opened from the drawer, closes", async () => {
    show();
    await sheetOf();
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(screen.getByTestId("phone-drawer-search"));
    await screen.findByTestId("search-overlay");
    fireEvent.click(screen.getByTestId("search-close"));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("phone-menu")));
  });

  it("finds what waits first and opens its chat with the request up again, answering nothing itself", async () => {
    const { sent } = show();
    await toMore();
    const before = answers(sent).length;
    fireEvent.click(screen.getByTestId("more-search"));
    await screen.findByTestId("search-overlay");
    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "client" } });
    const waiting = screen.getByTestId("search-waiting");
    const hit = within(waiting).getByRole("button", { name: /December client update/ });
    fireEvent.click(hit);
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    // the chat opened on top of More, with Back, and its own sheet is up for the person to answer there
    await sheetOf();
    expect(title()).toBe("December client update");
    expect(screen.getByTestId("shell-back")).toBeTruthy();
    expect(answers(sent).length).toBe(before);
  });

  it("keeps the query nowhere: not in storage, and gone on the next opening", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    show();
    await toMore();
    fireEvent.click(screen.getByTestId("more-search"));
    await screen.findByTestId("search-overlay");
    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "launch" } });
    fireEvent.click(screen.getByTestId("search-close"));
    fireEvent.click(await screen.findByTestId("more-search"));
    expect((await screen.findByTestId("search-input") as HTMLInputElement).value).toBe("");
    expect(set).not.toHaveBeenCalled();
  });
});
