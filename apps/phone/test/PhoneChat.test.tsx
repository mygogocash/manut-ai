// The chat screen inside the phone's frame (item 338), over the pretend Mac and the app's floor (grantFloor.ts): a chat has
// no bar but a floating title over the one blur, a task chat keeps its own title and full-width answers, the top right is
// left for Call (item 346), and a page that is not a chat has neither the blur nor the floating top. PhoneShell.test.tsx and
// PhoneFrame.test.tsx hold the rest, unchanged.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { practiceBackend } from "@manut/mobile-ui";
import { grantFloor } from "../src/grantFloor";
import { PhoneFrame } from "../src/host";
import { phoneStrings, phoneWords } from "../src/strings";
import { quickTimers, withNormalTimers } from "./quickTimers";

const s = phoneStrings();

function show() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-05T03:00:00Z"));
  const pretend = practiceBackend({ paired: true, timers: quickTimers });
  render(<PhoneFrame s={s} words={phoneWords} backend={withNormalTimers(grantFloor(pretend))} practice={pretend} />);
}

async function openOnChat() {
  show();
  await screen.findByTestId("phone-sheet");
  fireEvent.click(screen.getByTestId("phone-sheet-later"));
  await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a chat in the frame", () => {
  it("floats its title over one blur, with no bar, and leaves the top right empty for Call", async () => {
    await openOnChat();
    expect(screen.getByTestId("phone-frame").hasAttribute("data-float")).toBe(true);
    expect(screen.getAllByTestId("shell-blur")).toHaveLength(1);
    expect(screen.getByTestId("phone-title").querySelector(".pc-head")).not.toBeNull();
    expect(screen.queryByTestId("phone-new")).toBeNull();
  });

  it("is a task chat when the app opens on one: its own title, no Manut face, and full-width answers", async () => {
    await openOnChat();
    expect(screen.getByTestId("phone-title").textContent).toBe("December client update");
    expect(screen.queryByTestId("chat-face")).toBeNull();
    await waitFor(() => expect(document.querySelector("article.pf-reply")).not.toBeNull());
    expect(document.querySelector("article.pf-reply")?.getAttribute("data-style")).toBe("flat");
    expect(document.querySelector(".pc-bubble")).toBeNull();
  });

  it("gives Home back its own top, with no blur, once the person leaves the chat", async () => {
    await openOnChat();
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toBe(phoneWords.frame["phone.home"]));
    expect(screen.queryByTestId("shell-blur")).toBeNull();
    expect(screen.getByTestId("phone-frame").hasAttribute("data-float")).toBe(false);
  });
});

/** The frame over a pretend Mac that gives this phone `level`, under the app's floor. */
function showAt(level: "watch" | "answer" | "work") {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-05T03:00:00Z"));
  const pretend = practiceBackend({ paired: true, grant: { level, terminal: level === "work", manage: level === "work" }, timers: quickTimers });
  render(<PhoneFrame s={s} words={phoneWords} backend={withNormalTimers(grantFloor(pretend))} practice={pretend} />);
}

describe("what the frame offers at each grant the Mac gives (item 342)", () => {
  it("offers New chat, the road to the composer, where the Mac gives Work, even one that also gives Terminal and Manage", async () => {
    showAt("work");
    await screen.findByTestId("phone-sheet");
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    fireEvent.click(await screen.findByTestId("phone-menu"));
    expect(await screen.findByTestId("phone-row-new")).toBeTruthy();
  });

  for (const level of ["answer", "watch"] as const) {
    it(`offers no New chat and keeps the locked box where the Mac gives ${level}`, async () => {
      showAt(level);
      await screen.findByTestId("phone-sheet");
      fireEvent.click(screen.getByTestId("phone-sheet-later"));
      await waitFor(() => expect(screen.getByTestId("phone-box-locked")).toBeTruthy());
      fireEvent.click(screen.getByTestId("phone-menu"));
      expect(screen.queryByTestId("phone-row-new")).toBeNull();
      expect(screen.queryByTestId("chat-composer")).toBeNull();
    });
  }
});
