import { act, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appPath, appRefOf, desktopLink, isChatRef, openPath, openRefOf } from "../src/open/chatLink";
import { BROWSER_AFTER_MS, isSafeDesktopChatLink, OpenChatPage } from "../src/open/OpenPage";
import { openStrings } from "../src/open/strings";
import { matchRoute } from "../src/router";
import { renderWithApi, stubApi } from "./helpers";

// A chat link (item 331b, docs/decisions/331b-chat-link.md): its shape, which grants nothing and names nothing of the chat,
// and the live hand-off page it opens, which tries the desktop app once and offers the browser after two seconds.

const CHAT = { workspace: "pilot:2b0c6f1e-7d3a-4c55-9e0f-1a2b3c4d5e6f", chat: "cht-mq3k9x2ab-7fd-1a2b3c4d" };
const s = openStrings("en");

afterEach(() => {
  vi.useRealTimers();
});

describe("a chat link's shape", () => {
  it("is the workspace's id and the chat's id, in three addresses made from the same two", () => {
    expect(openPath(CHAT)).toBe(`/open/chat/${CHAT.workspace}/${CHAT.chat}`);
    expect(desktopLink(CHAT)).toBe(`manut://chat/${CHAT.workspace}/${CHAT.chat}`);
    expect(appPath(CHAT)).toBe(`/app/chat/${CHAT.workspace}/${CHAT.chat}`);
    expect(openRefOf(openPath(CHAT))).toEqual(CHAT);
    expect(openRefOf(`${openPath(CHAT)}/`)).toEqual(CHAT);
    expect(appRefOf(appPath(CHAT))).toEqual(CHAT);
    expect(matchRoute(openPath(CHAT))).toEqual({ name: "openChat", ref: CHAT });
  });

  it("refuses every other form: a path of another length, an escape, an id of another shape, a query's worth of characters", () => {
    for (const path of [
      "/open/chat/",
      `/open/chat/${CHAT.workspace}`,
      `/open/chat/${CHAT.workspace}/${CHAT.chat}/x`,
      `/open/chat/${CHAT.workspace}//${CHAT.chat}`,
      `/open/chat//${CHAT.chat}`,
      `/open/chat/${encodeURIComponent(CHAT.workspace)}/${CHAT.chat}`,
      `/open/chat/../${CHAT.chat}`,
      `/open/chat/.hidden/${CHAT.chat}`,
      `/open/chat/${CHAT.workspace}/cht-MQ3K9X2AB-7fd-1a2b3c4d`,
      `/open/chat/${CHAT.workspace}/cht-mq3k9x2ab-7fd-1a2b3c4`,
      `/open/chat/${CHAT.workspace}/chat-new-abc-1`,
      `/open/chat/${"a".repeat(129)}/${CHAT.chat}`,
      `/open/chat/a%2Fb/${CHAT.chat}`,
      `/open/chat/a b/${CHAT.chat}`,
    ]) {
      expect(openRefOf(path), path).toBeNull();
    }
    // A path under `/open/chat/` that names no chat is still the hand-off page, which shows the one "can't open" card.
    expect(matchRoute(`/open/chat/${CHAT.workspace}`)).toEqual({ name: "openChat", ref: null });
    expect(isChatRef("shop_northlight", CHAT.chat)).toBe(true);
    expect(isChatRef("shop?x=1", CHAT.chat)).toBe(false);
  });
});

describe("the live hand-off page", () => {
  it("tries the desktop app's link once, offers the browser only after two seconds, and names no chat in its title", () => {
    vi.useFakeTimers();
    const tryApp = vi.fn();
    const { container } = renderWithApi(<OpenChatPage chat={CHAT} tryApp={tryApp} />, stubApi({}), "live");
    expect(tryApp.mock.calls).toEqual([[`manut://chat/${CHAT.workspace}/${CHAT.chat}`]]);
    const card = screen.getByRole("article", { name: "Opening Manut AI…" });
    expect(card.querySelector(".lc-ring")).toBeTruthy();
    expect(screen.queryByRole("link", { name: s.useBrowser })).toBeNull();
    expect(document.title).toBe("Opening a chat in Manut AI");
    // No practice note in a live environment, and nothing of the chat anywhere on the page.
    expect(screen.queryByRole("note")).toBeNull();

    act(() => vi.advanceTimersByTime(BROWSER_AFTER_MS - 1));
    expect(screen.queryByRole("link", { name: s.useBrowser })).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(within(card).getByText(s.ifNothing)).toBeTruthy();
    expect(screen.getByRole("link", { name: s.useBrowser }).getAttribute("href")).toBe(appPath(CHAT));
    expect(tryApp).toHaveBeenCalledTimes(1);
    // No download is offered: there is no download page to link to.
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([s.useBrowser]);
    expect(container.querySelector("iframe, script, meta[http-equiv=refresh]")).toBeNull();
  });

  it("tries nothing in practice mode, and still offers the browser after two seconds", () => {
    vi.useFakeTimers();
    const tryApp = vi.fn();
    renderWithApi(<OpenChatPage chat={CHAT} tryApp={tryApp} />, stubApi({}), "fake");
    expect(screen.getByRole("note").textContent).toBe(s.practiceMode);
    act(() => vi.advanceTimersByTime(BROWSER_AFTER_MS));
    expect(screen.getByRole("link", { name: s.useBrowser }).getAttribute("href")).toBe(appPath(CHAT));
    expect(tryApp).not.toHaveBeenCalled();
  });

  it("shows the one can't-open card, and tries nothing, for a link that names no chat", () => {
    vi.useFakeTimers();
    const tryApp = vi.fn();
    renderWithApi(<OpenChatPage chat={null} tryApp={tryApp} />, stubApi({}), "live");
    const card = screen.getByRole("article", { name: s.missingTitle });
    expect(within(card).getByText("This chat doesn't exist or you can't see it.")).toBeTruthy();
    expect(screen.getByRole("link", { name: s.goToChats }).getAttribute("href")).toBe("/app/");
    expect(document.title).toBe(s.tabMissing);
    act(() => vi.advanceTimersByTime(BROWSER_AFTER_MS));
    expect(tryApp).not.toHaveBeenCalled();
  });

  it("speaks the visitor's language, with a title that names no chat in any of them", () => {
    for (const locale of ["th", "ja", "ko", "zh"] as const) {
      const words = openStrings(locale);
      expect(words.tabOpeningChat).toContain("Manut AI");
      expect(words.tabOpeningChat).not.toBe(s.tabOpeningChat);
    }
  });

  it("rejects malformed or injected ChatRefs and non-chat desktop URLs at the OpenChatPage boundary", () => {
    expect(isSafeDesktopChatLink(`manut://chat/${CHAT.workspace}/${CHAT.chat}`)).toBe(true);
    for (const bad of [
      "javascript:alert(1)",
      "https://evil.example/open",
      "manut://chat/../../evil/cht-mq3k9x2ab-7fd-1a2b3c4d",
      `manut://chat/${CHAT.workspace}/${CHAT.chat}?next=evil`,
      `manut://chat/${CHAT.workspace}/${CHAT.chat}\n`,
    ]) {
      expect(isSafeDesktopChatLink(bad), bad).toBe(false);
    }

    vi.useFakeTimers();
    const tryApp = vi.fn();
    renderWithApi(<OpenChatPage chat={{ workspace: "../evil", chat: "javascript:alert(1)" }} tryApp={tryApp} />, stubApi({}), "live");
    expect(screen.getByRole("article", { name: s.missingTitle })).toBeTruthy();
    act(() => vi.advanceTimersByTime(BROWSER_AFTER_MS));
    expect(tryApp).not.toHaveBeenCalled();
  });
});
