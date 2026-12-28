import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type SharedChatView } from "../src/api";
import { createFakeApi, DEMO_SHARED_TOKENS } from "../src/api/fake";
import { matchRoute } from "../src/router";
import { SharedChatPage } from "../src/shared/SharedChatPage";
import { sharedStrings } from "../src/shared/strings";
import { LINK_LOCALES } from "../src/ui/locale";
import { renderWithApi, stubApi } from "./helpers";

// A chat shared by link (gap-share-chat): the read-only copy with nothing that can act, "This link was switched off" after a
// stop, expired after seven days, one "Can't open this" for every other key, and Try again, which only reads again, when the
// read got no answer.

const KEY = `${"S".repeat(43)}.${"k".repeat(32)}`;
const CHAT: SharedChatView = {
  title: "Christmas post",
  createdAt: Date.UTC(2026, 11, 1),
  // Noon in the host's own zone: the page names the date in that zone, so the same day shows wherever the test runs.
  expiresAt: new Date(2026, 11, 8, 12).getTime(),
  cut: true,
  messages: [
    { from: "owner", text: "Write a post. <img src=x onerror=alert(1)> https://evil.example", at: Date.UTC(2026, 11, 1) },
    { from: "buddy", text: "Here is a draft.\nSecond line.", at: Date.UTC(2026, 11, 1), file: "menu.pdf" },
  ],
};

describe("a shared chat's page", () => {
  it("is the /shared/{key} route", () => {
    expect(matchRoute(`/shared/${KEY}`)).toEqual({ name: "shared", token: KEY });
    expect(matchRoute("/shared/a/b")).toEqual({ name: "notFound" });
  });

  it("shows the chat read only, as text, with nothing that can act", async () => {
    const getSharedChat = vi.fn(() => Promise.resolve(CHAT));
    const { container } = renderWithApi(<SharedChatPage token={KEY} />, stubApi({ getSharedChat }));
    expect(await screen.findByRole("heading", { name: "Christmas post" })).toBeTruthy();
    expect(getSharedChat).toHaveBeenCalledWith(KEY);
    expect(screen.getByText("A copy of this chat, shared to read. Nothing here can be changed or answered.")).toBeTruthy();
    expect(screen.getByText("Shared until 8 Dec 2026")).toBeTruthy();
    expect(screen.getByText("Only the newest messages are shown.")).toBeTruthy();
    expect(screen.getByText("File: menu.pdf")).toBeTruthy();
    expect(screen.getByText("Workspace owner")).toBeTruthy();
    expect(screen.getByText("Manut")).toBeTruthy();
    // what a message says is text: no element made from it, no link and nothing to press or type in
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelectorAll("a, button, input, textarea, form, [contenteditable]")).toHaveLength(0);
    expect(screen.getByText(/onerror=alert/)).toBeTruthy();
    // The title is set in a passive effect, which can run just after the content is in the page.
    await waitFor(() => expect(document.title).toBe("Christmas post · Shared chat"));
  });

  it("says the link was switched off, or that it expired", async () => {
    renderWithApi(<SharedChatPage token={KEY} />, stubApi({ getSharedChat: () => Promise.reject(new ApiError(410, "switched_off")) }));
    expect(await screen.findByRole("heading", { name: "This link was switched off" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says the link expired", async () => {
    renderWithApi(<SharedChatPage token={KEY} />, stubApi({ getSharedChat: () => Promise.reject(new ApiError(410, "expired")) }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    expect(screen.getByText("A shared chat can be opened for 7 days.")).toBeTruthy();
  });

  it("gives every other key one Can't open this", async () => {
    renderWithApi(<SharedChatPage token="nope" />, stubApi({ getSharedChat: () => Promise.reject(new ApiError(404, "not_found")) }));
    expect(await screen.findByRole("heading", { name: "Can't open this" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers Try again when the read got no answer, which reads again", async () => {
    const getSharedChat = vi.fn<(key: string) => Promise<SharedChatView>>()
      .mockRejectedValueOnce(new ApiError(0, "network"))
      .mockResolvedValueOnce(CHAT);
    renderWithApi(<SharedChatPage token={KEY} />, stubApi({ getSharedChat }));
    expect(await screen.findByRole("heading", { name: "Couldn't load this chat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Christmas post" })).toBeTruthy();
    expect(getSharedChat).toHaveBeenCalledTimes(2);
  });

  it("has the practice links' states in the fake API", async () => {
    const api = createFakeApi();
    expect((await api.getSharedChat(DEMO_SHARED_TOKENS.live)).title).toBe("Christmas post");
    await expect(api.getSharedChat(DEMO_SHARED_TOKENS.stopped)).rejects.toMatchObject({ status: 410, code: "switched_off" });
    await expect(api.getSharedChat(DEMO_SHARED_TOKENS.expired)).rejects.toMatchObject({ status: 410, code: "expired" });
    await expect(api.getSharedChat("made-up")).rejects.toMatchObject({ status: 404 });
    renderWithApi(<SharedChatPage token={DEMO_SHARED_TOKENS.live} />, api, "fake");
    await waitFor(() => expect(screen.getByText("Practice mode. This page uses sample data.")).toBeTruthy());
  });

  it("has every word in all five languages", () => {
    const en = sharedStrings("en");
    for (const locale of LINK_LOCALES) {
      const s = sharedStrings(locale);
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        const value = s[key];
        expect(typeof value === "function" ? (value as (x: string) => string)("x") : value, `${locale} ${key}`).toBeTruthy();
      }
      if (locale !== "en") expect(s.offTitle, locale).not.toBe(en.offTitle);
    }
  });

  it("draws a given-work line as plain text without exposing any task id, and ignores owner or malformed jobs (item 383c5)", async () => {
    const withGiven: SharedChatView = {
      ...CHAT,
      messages: [
        { from: "owner", text: "Post about mangoes", at: Date.UTC(2026, 11, 1), job: { kind: "social_post", member: "pim" } } as never,
        { from: "owner", text: "", at: Date.UTC(2026, 11, 1), job: { kind: "social_post", member: "nam" } } as never,
        { from: "buddy", text: "", at: Date.UTC(2026, 11, 1), job: { kind: "social_post", member: "pim", taskId: "tsk-hidden" } } as never,
        { from: "buddy", text: "", at: Date.UTC(2026, 11, 1), job: { kind: "other", member: "constructor" } } as never,
        { from: "buddy", text: "Real answer.", at: Date.UTC(2026, 11, 1), job: { kind: "social_post", member: "nam" } } as never,
      ],
    };
    const { container } = renderWithApi(<SharedChatPage token={KEY} />, stubApi({ getSharedChat: async () => withGiven }));
    const givenRows = await screen.findAllByTestId("shared-given");
    expect(givenRows).toHaveLength(2);
    expect(givenRows[0]!.textContent).toContain("Manut gave this to Pim");
    expect(givenRows[1]!.textContent).toContain("Manut gave this to constructor");
    expect(screen.getByText("Real answer.")).toBeTruthy();
    expect(container.textContent).not.toContain("tsk-hidden");
    expect(container.querySelectorAll("a, button, input, textarea, form, img, [contenteditable]")).toHaveLength(0);

    // Every locale formats the given-work line in its own language and keeps the member's name.
    for (const locale of LINK_LOCALES) {
      const line = sharedStrings(locale).gaveTo("Pim");
      expect(line, locale).toContain("Pim");
      if (locale !== "en") expect(line, locale).not.toBe(sharedStrings("en").gaveTo("Pim"));
    }
  });
});
