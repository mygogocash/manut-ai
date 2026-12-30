// Verifies OwnerApp and sessionSignal draft safety across same-tab deliberate sign-out,
// recoverable session expiry, and cross-tab broadcasts on "manut-web-session".
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appEn as s, clearCompanionDrafts } from "@manut/mobile-ui";
import { type PilotApi, type WebAnswer } from "../src/api";
import { OwnerApp } from "../src/app/OwnerApp";
import { announceSessionEnded, onSessionEnded, type SessionEndSignal } from "../src/app/sessionSignal";
import { listing, OWNED } from "./appKit";
import { renderWithApi, stubApi } from "./helpers";

vi.hoisted(() => {
  window.history.replaceState(null, "", "/app/?shell=0");
});

const DRAFT_KEY = `manut.companion.draft.v1:${encodeURIComponent(OWNED.you ?? "fon")}/${encodeURIComponent(OWNED.id)}`;

function ownerApi(over: Partial<PilotApi> = {}) {
  return stubApi({
    webShops: async () => ({ signedIn: true, shops: [OWNED] }),
    webApprovals: async (_shop, state): Promise<WebAnswer> => listing(state === "recent" ? "recent" : "open"),
    webSignOut: vi.fn(async () => undefined),
    ...over,
  });
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.location.hash = "";
});

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("OwnerApp and sessionSignal companion draft lifecycle", () => {
  it("distinguishes deliberate signed_out from recoverable ended on manut-web-session", async () => {
    const heard: SessionEndSignal[] = [];
    const stop = onSessionEnded((kind) => heard.push(kind));
    try {
      announceSessionEnded();
      announceSessionEnded("ended");
      announceSessionEnded("signed_out");
      await waitFor(() => expect(heard).toEqual(["ended", "ended", "signed_out"]));
    } finally {
      stop();
    }
  });

  it("clears tab-scoped companion drafts synchronously on deliberate sign-out and broadcasts signed_out", async () => {
    const heard: SessionEndSignal[] = [];
    const stop = onSessionEnded((kind) => heard.push(kind));
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text: "Private unsent note" }));
      renderWithApi(<OwnerApp />, ownerApi());
      fireEvent.click(await screen.findByRole("link", { name: "Workspaces" }));
      expect(sessionStorage.getItem(DRAFT_KEY)).not.toBeNull();

      fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
      expect(await screen.findByRole("heading", { name: s.signInTitle })).toBeTruthy();
      expect(sessionStorage.length).toBe(0);
      await waitFor(() => expect(heard).toEqual(["signed_out"]));
    } finally {
      stop();
    }
  });

  it("preserves tab-scoped companion drafts on recoverable session expiry and broadcasts ended (not signed_out)", async () => {
    const heard: SessionEndSignal[] = [];
    const stop = onSessionEnded((kind) => heard.push(kind));
    try {
      let expired = false;
      const api = ownerApi({
        webShops: async () => (expired ? { signedIn: false, emailSignIn: true } : { signedIn: true, shops: [OWNED] }),
        webApprovals: async (_shop, state): Promise<WebAnswer> => {
          if (expired) return { status: 401, body: { error: "signed_out" } };
          return listing(state === "recent" ? "recent" : "open");
        },
      });
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text: "Recoverable draft across expiry" }));
      renderWithApi(<OwnerApp />, api);
      expect(await screen.findByRole("link", { name: "Needs you" })).toBeTruthy();

      // Trigger a recoverable session expiry via a refresh read returning 401 (when the tab returns to view).
      expired = true;
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(await screen.findByRole("heading", { name: s.signInTitle })).toBeTruthy();

      // Draft MUST stay intact in sessionStorage for the same person to recover on re-sign-in.
      expect(sessionStorage.getItem(DRAFT_KEY)).toBe(JSON.stringify({ text: "Recoverable draft across expiry" }));
      await waitFor(() => expect(heard).toEqual(["ended"]));
    } finally {
      stop();
    }
  });

  it("clears tab drafts on cross-tab signed_out even when ManutThread is unmounted, while ended leaves them intact", async () => {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text: "Tab B draft" }));
    renderWithApi(<OwnerApp />, ownerApi());
    expect(await screen.findByRole("link", { name: "Workspaces" })).toBeTruthy();

    act(() => {
      announceSessionEnded("ended");
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(sessionStorage.getItem(DRAFT_KEY)).toBe(JSON.stringify({ text: "Tab B draft" }));

    act(() => {
      announceSessionEnded("signed_out");
    });
    await waitFor(() => expect(sessionStorage.length).toBe(0));

    // Direct exported helper smoke check.
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text: "Smoke" }));
    clearCompanionDrafts();
    expect(sessionStorage.length).toBe(0);
  });
});
