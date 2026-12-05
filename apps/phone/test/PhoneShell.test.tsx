// The phone's frame in the mobile shell (item 336: packages/mobile-ui/src/shell/, mounted by src/frame/PhoneFrame.tsx inside
// this app's host), over the pretend Mac and the app's Watch and Answer floor: the three tabs and where each goes, Home with
// what waits on top, a chat opened from a card with Back, a pinned Needs you tab, the deep link that opens a chat with its
// sheet, and that no tab, Back or edge swipe answers an ask. Every request the page sends is recorded, so "answers nothing"
// is read from what left the phone. PhoneFrame.test.tsx holds everything the frame did before, unchanged.
import type { MacBackend, MacLink, Message } from "@manut/machine-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { practiceBackend } from "../../web/src/app/mac/practice";
import { grantFloor } from "../src/grantFloor";
import { PhoneFrame, type PhoneFrameProps } from "../src/host";
import { phoneStrings, phoneWords } from "../src/strings";

const s = phoneStrings();
const m = s.mac;
const f = phoneWords.frame;
/** The first pretend Mac's id in the app's list of Macs (web/src/app/mac/practice.ts `practiceMac`). */
const MAC = "P".repeat(43);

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

function show(extra: Partial<Pick<PhoneFrameProps, "start" | "pinnedTabs">> = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-05T03:00:00Z"));
  const pretend = practiceBackend({ paired: true });
  const sent: Message[] = [];
  render(<PhoneFrame s={s} words={phoneWords} backend={recording(grantFloor(pretend), sent)} practice={pretend} {...extra} />);
  return { sent };
}

const sheetOf = () => screen.findByTestId("phone-sheet");
const title = () => screen.getByTestId("phone-title").textContent;
const current = () => screen.getByTestId("shell-tabs").querySelector("[aria-current=page]")?.getAttribute("data-tab");

async function dismissSheet() {
  await sheetOf();
  fireEvent.click(screen.getByTestId("phone-sheet-later"));
  await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the shell around the frame", () => {
  it("opens on the chat that needs the person, under the Manut tab, with the tab bar and no opaque top bar", async () => {
    show();
    await sheetOf();
    expect(title()).toBe("October launch plan");
    expect(current()).toBe("manut");
    expect(document.querySelector(".pf-bar")).toBeNull();
    expect(screen.getByRole("navigation", { name: f["phone.tabs"] })).toBeTruthy();
    // a root has the drawer's button, not Back
    expect(screen.getByTestId("phone-menu")).toBeTruthy();
    expect(screen.queryByTestId("shell-back")).toBeNull();
  });

  it("goes to Home, with what waits on top, and to More, with the Macs", async () => {
    show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    expect(title()).toBe(f["phone.home"]);
    expect(current()).toBe("home");
    const waits = screen.getByTestId("phone-home-needs");
    // Home's first card is one stationary button: the count and the oldest ask's line
    expect(waits.tagName).toBe("BUTTON");
    expect(waits.getAttribute("data-count")).toBe("1");
    expect(waits.textContent).toContain("October launch plan");
    // what waits comes before the greeting
    expect(waits.compareDocumentPosition(screen.getByTestId("home-greeting")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByTestId("shell-tab-more"));
    expect(title()).toBe(f["phone.more"]);
    expect(current()).toBe("more");
    expect(document.querySelector(".pf-more .machines-layout")).toBeTruthy();
    // and back to the chat under Manut
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    await waitFor(() => expect(title()).toBe("October launch plan"));
  });

  it("opens a chat from Home's card on top of Home, puts its approval up again, and Back returns to Home", async () => {
    const { sent } = show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    fireEvent.click(screen.getByTestId("phone-home-needs"));
    await sheetOf();
    expect(title()).toBe("October launch plan");
    expect(current()).toBe("home");
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    expect(screen.queryByTestId("phone-menu")).toBeNull();
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(title()).toBe(f["phone.home"]);
    expect(screen.queryByTestId("shell-back")).toBeNull();
    expect(answers(sent)).toEqual([]);
  });

  it("takes a pinned Needs you as a tab of its own", async () => {
    show({ pinnedTabs: [{ id: "needs", label: f["phone.needsYou"] }, { id: "nowhere", label: "Nowhere" }] });
    await dismissSheet();
    // a pinned tab the frame cannot open is left out
    expect(screen.queryByTestId("shell-tab-pin:nowhere")).toBeNull();
    fireEvent.click(screen.getByTestId("shell-tab-pin:needs"));
    expect(title()).toBe(f["phone.needsYou"]);
    expect(current()).toBe("pin:needs");
    expect(screen.getByTestId("phone-needs-list")).toBeTruthy();
  });
});

describe("a deep link", () => {
  it("opens straight on the chat it names, over Home, with its approval up as a sheet", async () => {
    show({ start: { host: MAC, chat: "launch" } });
    const sheet = await sheetOf();
    expect(within(sheet).getByRole("heading", { name: "Send a LINE broadcast" })).toBeTruthy();
    expect(title()).toBe("October launch plan");
    expect(current()).toBe("home");
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(title()).toBe(f["phone.home"]);
  });

  it("is let go of for a Mac the phone does not hold, and the app opens as it would have", async () => {
    show({ start: { host: "nobody", chat: "launch" } });
    await sheetOf();
    expect(current()).toBe("manut");
    expect(screen.queryByTestId("shell-back")).toBeNull();
  });
});

describe("an ask's sheet", () => {
  it("is answered by no tab, no Back and no swipe from the edge: they move the person and close it, and nothing is sent", async () => {
    const { sent } = show({ start: { host: MAC, chat: "launch" } });
    await sheetOf();
    // a swipe in from the edge over the sheet does nothing
    const frame = screen.getByTestId("phone-frame");
    fireEvent.pointerDown(frame, { pointerId: 7, pointerType: "touch", clientX: 5, clientY: 300, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 7, pointerType: "touch", clientX: 140, clientY: 304 });
    expect(screen.getByTestId("phone-sheet")).toBeTruthy();
    // the tabs and Back are inert behind it; were they pressed anyway, they only move the person
    expect(screen.getByTestId("shell-tabs").closest("[inert]")).not.toBeNull();
    fireEvent.click(screen.getByTestId("shell-back"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    expect(title()).toBe(f["phone.home"]);
    // the chat's card still waits with its own buttons, once the Mac has listed its chats again after the chat was left
    await waitFor(() => expect(document.querySelectorAll(".pf-chat").length).toBeGreaterThan(0));
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    await waitFor(() => expect(within(screen.getByTestId("phone-thread")).getAllByRole("button", { name: m.allowOnce })).toHaveLength(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(answers(sent)).toEqual([]);
  });
});

describe("reselecting the Manut tab", () => {
  it("leaves the chat that is open as the root", async () => {
    show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    await waitFor(() => expect(title()).toBe("October launch plan"));
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    expect(title()).toBe("October launch plan");
    expect(current()).toBe("manut");
  });
});
