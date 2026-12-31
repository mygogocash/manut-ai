// Web and phone composer & draft safety tests:
// 1. Tab-scoped sessionStorage draft persistence (per person + workspace), sign-out clear,
//    reattach reminder without storing file bytes, and unconfirmed no-double-send invariant.
// 2. Dual IME composition guard on HomeScreen's quick-ask composer.
// 3. Long-paste collapse into numbered chips without silent truncation, plus rich/empty paste race
//    and Enter-while-pasting queue guards.
// 4. Rate-limit reset time display and sanitized model-name-only attribution under answers.
// 5. Five-language parity (en, th, ja, ko, zh) with plain Thai copy rules.
import { useState } from "react";
import { memoryVault, systemTimers, type MacBackend } from "@manut/machine-client";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appEn,
  appTh,
  cloudClient,
  CloudSessionProvider,
  ManutThread,
  MobileHostProvider,
  openCompanion,
  sendToCompanion,
  useCloudSession,
  webTransport,
  type AppStrings,
  type CloudReply,
  type CloudRequest,
  type CloudWorkspace,
  type CompanionApi,
  type Pager,
  type WebAnswer,
} from "../src";
import {
  clearCompanionDrafts,
  COMPANION_DRAFT_PREFIX,
  COMPANION_SIGN_OUT_EVENT,
  MAX_DATE_MS,
  MAX_RETRY_AFTER_SECONDS,
  purgeOtherPersonCompanionDrafts,
  readCompanionDraft,
  resetAtOf,
  sanitizeModelName,
  writeCompanionDraft,
} from "../src/cloud/companion";
import { companionApi } from "../src/cloud/reads";
import { Composer, LONG_PASTE_CHARS, LONG_PASTE_LINES, PASTE_ASYNC_TIMEOUT_MS } from "../src/chat/Composer";
import { PhoneFrame } from "../src/frame";
import { HomeComposer } from "../src/screens/home/HomeScreen";
import {
  COMPOSER_SAFETY_LOCALES,
  COMPOSER_SAFETY_WORDS,
  composerSafetyLangOf,
  composerSafetyWordsFor,
} from "../src/strings/composerSafety";
import { phoneStrings, phoneWords } from "./words";

const NOW = Date.parse("2026-12-30T03:00:00Z"); // 10:00 Asia/Bangkok
const iso = (ms: number) => new Date(ms).toISOString();

const WS_A: CloudWorkspace = { id: "ws_a", name: "Studio North", ownerName: "Fon", role: "owner", you: "person-fon", ready: true };
const WS_B: CloudWorkspace = { id: "ws_b", name: "Studio South", ownerName: "Fon", role: "owner", you: "person-fon", ready: true };
const WS_OTHER_PERSON: CloudWorkspace = { id: "ws_a", name: "Studio North", ownerName: "Lek", role: "owner", you: "person-lek", ready: true };

const EMPTY_NEEDS = {
  ok: true as const,
  asks: [],
  recent: [],
  settledIds: [],
  recentRead: [],
  problems: [],
  unreadable: 0,
  shops: null,
};

function makeThreadApi(over: Partial<CompanionApi> = {}) {
  const sent: unknown[] = [];
  const api = {
    companion: vi.fn(async (): Promise<WebAnswer> => ({
      status: 200,
      body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true },
    })),
    thread: vi.fn(async (): Promise<WebAnswer> => ({
      status: 200,
      body: {
        thread: { id: "cht-1", segment: 1 },
        messages: [
          { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
          { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000), model: "alpha-model-4" },
        ],
        next: null,
      },
    })),
    send: vi.fn(async (input): Promise<WebAnswer> => {
      sent.push(input);
      return {
        status: 200,
        body: {
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m3", from: "owner", text: input.text, at: iso(NOW), ...(input.file ? { file: { name: input.file.name, chars: [...input.file.text].length } } : {}) },
          answer: { id: "m4", from: "buddy", text: "Got it.", at: iso(NOW + 1000), model: "beta-model-5" },
          costSatang: 42,
        },
      };
    }),
    passOn: vi.fn(async (): Promise<WebAnswer> => ({ status: 200, body: {} })),
    ...over,
  };
  return { api, sent };
}

function stringsForLocale(locale: string): AppStrings {
  if (locale === "th") return appTh;
  return { ...appEn, locale };
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("tab-scoped draft safety on web and phone", () => {
  it("writes nothing to storage when idle, saves typed drafts to sessionStorage per person and workspace, and restores on reload", async () => {
    const { api } = makeThreadApi();
    const first = render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);

    fireEvent.change(box, { target: { value: "Prepare monthly summary" } });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.key(0)?.startsWith(COMPANION_DRAFT_PREFIX)).toBe(true);
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Prepare monthly summary" });

    // Simulate page reload in the same tab: unmount and mount again with the same person & workspace.
    first.unmount();
    render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const restored = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(restored.value).toBe("Prepare monthly summary");
  });

  it("isolates drafts across workspaces and purges another person's drafts on account change", async () => {
    writeCompanionDraft({ person: WS_A.you!, workspace: WS_A.id }, { text: "Draft for North" });
    writeCompanionDraft({ person: WS_B.you!, workspace: WS_B.id }, { text: "Draft for South" });
    const { api } = makeThreadApi();

    const view = render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_B]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel })).value).toBe("Draft for South");

    // Different person opens the same workspace ID in this tab: sees nothing of person-fon and purges person-fon's drafts.
    view.rerender(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_OTHER_PERSON]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel })).value).toBe("");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toBeNull();
    expect(readCompanionDraft({ person: WS_B.you!, workspace: WS_B.id })).toBeNull();

    // Even when a different person is only a helper (owns no workspace), signing in as them purges prior person's drafts.
    writeCompanionDraft({ person: WS_A.you!, workspace: WS_A.id }, { text: "Leftover owner draft" });
    view.rerender(
      <ManutThread
        s={appEn}
        api={api}
        shops={[{ ...WS_OTHER_PERSON, you: "person-helper-only", role: "helper" }]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    await waitFor(() => expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toBeNull());
  });

  it("restores draft text on send failure and sign-in expiry, and clears it immediately on deliberate sign-out", async () => {
    let mode: "rate_limited" | "signed_out" | "ok" = "rate_limited";
    const { api } = makeThreadApi({
      send: vi.fn(async () => {
        if (mode === "rate_limited") {
          return { status: 429, body: { error: "rate_limited", retryAfter: 300 } };
        }
        if (mode === "signed_out") {
          return { status: 401, body: { error: "signed_out" } };
        }
        return {
          status: 200,
          body: {
            thread: { id: "cht-1", segment: 1 },
            message: { id: "m3", from: "owner", text: "Keep this safe", at: iso(NOW) },
            answer: { id: "m4", from: "buddy", text: "Done.", at: iso(NOW + 1000) },
          },
        };
      }),
    });

    const onSessionEnded = vi.fn();
    const view = render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        onSessionEnded={onSessionEnded}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Keep this safe" } });

    // Definite failure (429 rate_limited): restores draft text to composer and keeps it in sessionStorage.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(box.value).toBe("Keep this safe");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.text).toBe("Keep this safe");

    // Sign-in expiry (401 signed_out): still preserves draft in sessionStorage for the same person to recover.
    mode = "signed_out";
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(onSessionEnded).toHaveBeenCalledWith("signed_out");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.text).toBe("Keep this safe");

    // Deliberate sign-out event clears all companion drafts from sessionStorage immediately.
    act(() => {
      window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
    });
    expect(sessionStorage.length).toBe(0);
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toBeNull();
    view.unmount();

    // Direct helper and CloudSessionProvider sign-out also clear immediately.
    writeCompanionDraft({ person: WS_A.you!, workspace: WS_A.id }, { text: "Sensitive draft" });
    clearCompanionDrafts();
    expect(sessionStorage.length).toBe(0);

    // Purge helper leaves only the active person's drafts.
    writeCompanionDraft({ person: "person-a", workspace: "ws_1" }, { text: "A" });
    writeCompanionDraft({ person: "person-b", workspace: "ws_2" }, { text: "B" });
    purgeOtherPersonCompanionDrafts("person-b");
    expect(readCompanionDraft({ person: "person-a", workspace: "ws_1" })).toBeNull();
    expect(readCompanionDraft({ person: "person-b", workspace: "ws_2" })).toEqual({ text: "B" });
  });

  it("clears tab drafts immediately when a phone CloudSessionProvider signs out", async () => {
    let signedIn = true;
    const { api } = makeThreadApi();

    function PhoneShellHarness() {
      const session = useCloudSession();
      const workspaces = session?.account.phase.name === "in" ? session.account.phase.workspaces : [];
      return (
        <>
          <button
            type="button"
            data-testid="trigger-sign-out"
            onClick={() => void session?.account.signOut()}
          >
            Sign out
          </button>
          <ManutThread
            s={appEn}
            api={api}
            shops={workspaces}
            needs={EMPTY_NEEDS}
            answered={new Map()}
            busy={null}
            live
            onAnswer={vi.fn()}
            onPassedOn={vi.fn()}
            now={NOW}
          />
        </>
      );
    }

    const host = {
      YourMac: () => null,
      cloud: {
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/shops") {
            return signedIn
              ? { status: 200, body: { shops: [WS_A] } }
              : { status: 401, body: { error: "signed_out", emailSignIn: true } };
          }
          if (r.path === "/v1/web/sign-out") {
            signedIn = false;
            return { status: 200, body: { ok: true } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
      },
    };

    render(
      <MobileHostProvider host={host}>
        <CloudSessionProvider>
          <PhoneShellHarness />
        </CloudSessionProvider>
      </MobileHostProvider>,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Phone draft" } });
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.text).toBe("Phone draft");

    // Deliberate sign-out via CloudSessionProvider wipes drafts immediately.
    await act(async () => {
      fireEvent.click(screen.getByTestId("trigger-sign-out"));
    });
    await waitFor(() => expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toBeNull());
    expect(sessionStorage.length).toBe(0);
  });

  it("preserves draft when an offline phone sign-out fails, never resurrects a wiped draft when cross-tab sign-out arrives mid-send, and keeps recoverable drafts on PhoneFrame 401 signed_out expiry", async () => {
    // 1. Offline phone sign-out failure (person remains signed in) MUST NOT eagerly wipe the draft.
    const { api } = makeThreadApi();
    function OfflineSignOutHarness() {
      const session = useCloudSession();
      const workspaces = session?.account.phase.name === "in" ? session.account.phase.workspaces : [];
      return (
        <>
          <button type="button" data-testid="offline-sign-out" onClick={() => void session?.account.signOut()}>
            Sign out
          </button>
          <span data-testid="offline-phase">{session?.account.phase.name ?? "none"}</span>
          <span data-testid="offline-err">{session?.account.signOutError ?? ""}</span>
          <ManutThread
            s={appEn}
            api={api}
            shops={workspaces}
            needs={EMPTY_NEEDS}
            answered={new Map()}
            busy={null}
            live
            onAnswer={vi.fn()}
            onPassedOn={vi.fn()}
            now={NOW}
          />
        </>
      );
    }
    const offlineHost = {
      YourMac: () => null,
      cloud: {
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS_A] } };
          if (r.path === "/v1/web/sign-out") return { error: "offline" };
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    const offlineView = render(
      <MobileHostProvider host={offlineHost}>
        <CloudSessionProvider>
          <OfflineSignOutHarness />
        </CloudSessionProvider>
      </MobileHostProvider>,
    );
    const offlineBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(offlineBox, { target: { value: "Keep me while offline" } });
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Keep me while offline" });

    await act(async () => {
      fireEvent.click(screen.getByTestId("offline-sign-out"));
    });
    await waitFor(() => expect(screen.getByTestId("offline-err").textContent).not.toBe(""));
    expect(screen.getByTestId("offline-phase").textContent).toBe("in");
    expect(offlineBox.value).toBe("Keep me while offline");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Keep me while offline" });
    offlineView.unmount();

    // 2. Cross-tab deliberate "signed_out" arriving mid-send MUST NOT resurrect the wiped draft when the POST settles 401.
    sessionStorage.clear();
    let resolveMidSend!: (ans: WebAnswer) => void;
    const midSignOutApi = makeThreadApi({
      send: vi.fn(
        () =>
          new Promise<WebAnswer>((resolve) => {
            resolveMidSend = resolve;
          }),
      ),
    }).api;
    const midView = render(
      <ManutThread
        s={appEn}
        api={midSignOutApi}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const midBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(midBox, { target: { value: "Must not resurrect" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    // Already-sent message must NOT sit in unsent composer `text`, only in `unconfirmed` until settled or wiped by sign-out.
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toMatchObject({
      text: "",
      unconfirmed: { text: "Must not resurrect", knownIds: ["cht-1/m1", "cht-1/m2"] },
    });
    // A newly typed mid-turn draft DOES sync to sessionStorage alongside `unconfirmed` until sign-out clears both.
    fireEvent.change(midBox, { target: { value: "Mid-turn follow-up" } });
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toMatchObject({
      text: "Mid-turn follow-up",
      unconfirmed: { text: "Must not resurrect" },
    });

    const sender = new BroadcastChannel("manut-web-session");
    try {
      act(() => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        sender.postMessage("signed_out");
      });
      await waitFor(() => expect(sessionStorage.length).toBe(0));

      // Now the in-flight POST returns 401 signed_out: wiped draft MUST stay deleted in storage and composer.
      await act(async () => {
        resolveMidSend({ status: 401, body: { error: "signed_out" } });
      });
      expect(sessionStorage.length).toBe(0);
      expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toBeNull();
      expect(midBox.value).toBe("");
    } finally {
      sender.close();
      midView.unmount();
    }

    // 3. PhoneFrame recoverable 401 signed_out expiry calls sessionExpired() (NOT accountDeleted()), preserving draft.
    sessionStorage.clear();
    const nobodyBackend: MacBackend = {
      vault: memoryVault(),
      timers: systemTimers,
      now: () => NOW,
      passkeys: { available: false, create: () => Promise.reject(new Error("none")), get: () => Promise.reject(new Error("none")) },
      relay: async () => "on",
      pair: async () => ({ ok: false, why: "bad_link" }),
      connect: async () => ({ ok: false, end: { why: "refused" } }),
    };
    const phoneFrameHost = {
      YourMac: () => null,
      cloud: {
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS_A] } };
          if (r.path === "/v1/web/approvals") return { status: 200, body: { state: r.query?.state ?? "open", approvals: [] } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { entries: [] } };
          if (r.path === "/v1/web/chat/companion") {
            return { status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } };
          }
          if (r.path === "/v1/web/chat/threads/cht-1") {
            return {
              status: 200,
              body: {
                thread: { id: "cht-1", segment: 1 },
                messages: [{ id: "m1", from: "buddy", text: "Ready.", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          if (r.path === "/v1/web/chat/messages") {
            return { status: 401, body: { error: "signed_out" } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    const frameView = render(
      <MobileHostProvider host={phoneFrameHost}>
        <PhoneFrame s={phoneStrings()} words={phoneWords} backend={nobodyBackend} practice={false} clock={() => NOW} />
      </MobileHostProvider>,
    );
    const frameBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(frameBox, { target: { value: "Survive PhoneFrame 401 expiry" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    // PhoneFrame's ended("signed_out") leaves the signed-in session via sessionExpired() while preserving the recoverable draft.
    await waitFor(() => expect(screen.queryByRole("textbox", { name: appEn.companion.messageLabel })).toBeNull());
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Survive PhoneFrame 401 expiry" });
    frameView.unmount();
  });

  it("clears drafts and pasted chips on cross-tab signed_out via manut-web-session, preserves them on expiry ended, and handles phone accountDeleted and whitespace clearCompanionDrafts", async () => {
    // Regression: clearCompanionDrafts trims whitespace scopes instead of silently no-oping.
    writeCompanionDraft({ person: "person-a", workspace: "ws_1" }, { text: "Draft A1" });
    writeCompanionDraft({ person: "person-b", workspace: "ws_1" }, { text: "Draft B1" });
    writeCompanionDraft({ person: "person-a", workspace: "ws_2" }, { text: "Draft A2" });
    clearCompanionDrafts({ person: "   ", workspace: "ws_1" });
    expect(readCompanionDraft({ person: "person-a", workspace: "ws_1" })).toBeNull();
    expect(readCompanionDraft({ person: "person-b", workspace: "ws_1" })).toBeNull();
    expect(readCompanionDraft({ person: "person-a", workspace: "ws_2" })).toEqual({ text: "Draft A2" });
    clearCompanionDrafts({ person: "person-a", workspace: "   " });
    expect(readCompanionDraft({ person: "person-a", workspace: "ws_2" })).toBeNull();

    // Cross-tab BroadcastChannel("manut-web-session"): "ended" preserves draft + chips; "signed_out" clears both.
    const { api } = makeThreadApi();
    const view = render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Keep across expiry" } });
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? "P".repeat(LONG_PASTE_CHARS + 20) : ""),
        items: [],
      },
    });
    expect(screen.getAllByTestId("composer-paste-chip")).toHaveLength(1);
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Keep across expiry", hadFile: true });

    const sender = new BroadcastChannel("manut-web-session");
    try {
      // Session expiry broadcast ("ended") from another tab must NOT wipe this tab's recoverable draft or chips.
      act(() => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        sender.postMessage("ended");
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(box.value).toBe("Keep across expiry");
      expect(screen.getAllByTestId("composer-paste-chip")).toHaveLength(1);
      expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Keep across expiry", hadFile: true });

      // Deliberate sign-out broadcast ("signed_out") wipes sessionStorage, composer text, pasted chips, and paste numbering.
      act(() => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        sender.postMessage("signed_out");
      });
      await waitFor(() => expect(sessionStorage.length).toBe(0));
      await waitFor(() => expect(box.value).toBe(""));
      expect(screen.queryByTestId("composer-paste-chip")).toBeNull();
      expect(screen.queryByTestId("composer-paste-notice")).toBeNull();

      // Next paste after sign-out clear starts numbering fresh at "pasted text" (not "(2)").
      fireEvent.paste(box, {
        clipboardData: {
          getData: (type: string) => (type === "text/plain" ? "Q".repeat(LONG_PASTE_CHARS + 20) : ""),
          items: [],
        },
      });
      const freshChip = screen.getByTestId("composer-paste-chip");
      expect(freshChip.textContent).toContain("pasted text");
      expect(freshChip.textContent).not.toContain("(2)");
    } finally {
      sender.close();
      view.unmount();
    }

    // Phone CloudSessionProvider: accountDeleted() wipes drafts synchronously even when ManutThread is unmounted,
    // while a 401 session check expiry preserves recoverable drafts for the same person.
    sessionStorage.clear();
    let checkReturns401 = false;
    function PhoneDeleteHarness() {
      const session = useCloudSession();
      const [showThread, setShowThread] = useState(false);
      return (
        <>
          <button type="button" data-testid="toggle-thread" onClick={() => setShowThread((v) => !v)}>Toggle</button>
          <button type="button" data-testid="trigger-delete" onClick={() => void session?.account.accountDeleted()}>Delete</button>
          <button type="button" data-testid="trigger-check" onClick={() => void session?.account.check()}>Check</button>
          <span data-testid="phase-name">{session?.account.phase.name ?? "none"}</span>
          {showThread && session?.account.phase.name === "in" ? (
            <ManutThread
              s={appEn}
              api={api}
              shops={session.account.phase.workspaces}
              needs={EMPTY_NEEDS}
              answered={new Map()}
              busy={null}
              live
              onAnswer={vi.fn()}
              onPassedOn={vi.fn()}
              now={NOW}
            />
          ) : null}
        </>
      );
    }
    const phoneHost = {
      YourMac: () => null,
      cloud: {
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/shops") {
            return checkReturns401
              ? { status: 401, body: { error: "signed_out", emailSignIn: true } }
              : { status: 200, body: { shops: [WS_A] } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
      },
    };
    const phoneView = render(
      <MobileHostProvider host={phoneHost}>
        <CloudSessionProvider>
          <PhoneDeleteHarness />
        </CloudSessionProvider>
      </MobileHostProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("phase-name").textContent).toBe("in"));
    writeCompanionDraft({ person: WS_A.you!, workspace: WS_A.id }, { text: "Draft before delete" });
    await act(async () => {
      fireEvent.click(screen.getByTestId("trigger-delete"));
    });
    expect(sessionStorage.length).toBe(0);
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toBeNull();
    phoneView.unmount();

    // Phone 401 session check expiry preserves the active person's draft even while ManutThread stays mounted.
    checkReturns401 = false;
    function PhoneExpiryHarness() {
      const session = useCloudSession();
      const workspaces = session?.account.phase.name === "in" ? session.account.phase.workspaces : [];
      return (
        <>
          <button type="button" data-testid="trigger-expiry-check" onClick={() => void session?.account.check()}>Check</button>
          <span data-testid="expiry-phase">{session?.account.phase.name ?? "none"}</span>
          <ManutThread
            s={appEn}
            api={api}
            shops={workspaces}
            needs={EMPTY_NEEDS}
            answered={new Map()}
            busy={null}
            live
            onAnswer={vi.fn()}
            onPassedOn={vi.fn()}
            now={NOW}
          />
        </>
      );
    }
    const expiryView = render(
      <MobileHostProvider host={phoneHost}>
        <CloudSessionProvider>
          <PhoneExpiryHarness />
        </CloudSessionProvider>
      </MobileHostProvider>,
    );
    const expiryBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(expiryBox, { target: { value: "Keep on phone expiry" } });
    checkReturns401 = true;
    await act(async () => {
      fireEvent.click(screen.getByTestId("trigger-expiry-check"));
    });
    await waitFor(() => expect(screen.getByTestId("expiry-phase").textContent).toBe("out"));
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Keep on phone expiry" });
    expiryView.unmount();
  });

  it("never stores attached file bytes or names in sessionStorage and shows a clear reattach note on reload", async () => {
    const { api } = makeThreadApi();
    const first = render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Please review this sheet" } });

    // Attach a text file with confidential content and filename.
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "SECRET_PAYROLL_BYTES_9911" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "payroll-secret.csv" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(screen.getByTestId("chat-attached").textContent).toContain("payroll-secret.csv");

    // Verify ZERO file bytes, text, or filename were serialized to sessionStorage or localStorage.
    expect(localStorage.length).toBe(0);
    const storedValues = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.getItem(sessionStorage.key(i)!) ?? "").join("\n");
    expect(storedValues).toContain("Please review this sheet");
    expect(storedValues).not.toContain("SECRET_PAYROLL_BYTES_9911");
    expect(storedValues).not.toContain("payroll-secret.csv");

    // Reload: draft text returns, file chip is gone, and a plain-language reattach note is displayed.
    first.unmount();
    render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const restoredBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(restoredBox.value).toBe("Please review this sheet");
    expect(screen.queryByTestId("chat-attached")).toBeNull();
    const note = screen.getByTestId("companion-reattach-note");
    expect(note.textContent).toContain(COMPOSER_SAFETY_WORDS.en.reattachNote);

    // Dismissing the note hides it and returns focus to the composer.
    fireEvent.click(screen.getByTestId("companion-reattach-dismiss"));
    expect(screen.queryByTestId("companion-reattach-note")).toBeNull();
    expect(document.activeElement).toBe(restoredBox);
  });

  it("never double-sends an unconfirmed send (network drop, unreadable 200, or post-call 503 with callId)", async () => {
    const emptyPager: Pager = { messages: [], queue: [], cursor: null, done: true, live: null, canSend: true };
    const cases: Array<{ name: string; send: CompanionApi["send"] }> = [
      { name: "network drop", send: vi.fn(async () => Promise.reject(new Error("offline"))) },
      { name: "unreadable 200", send: vi.fn(async () => ({ status: 200, body: null })) },
      { name: "503 chat_unavailable with callId", send: vi.fn(async () => ({ status: 503, body: { error: "chat_unavailable", callId: "call-123" } })) },
    ];
    for (const c of cases) {
      const api: CompanionApi = {
        companion: async () => ({ status: 200, body: { current: null, earlier: [] } }),
        thread: async () => ({ status: 200, body: { messages: [], next: null } }),
        send: c.send,
      };
      const result = await sendToCompanion(api, WS_A.id, "Transfer notice", emptyPager);
      expect(result, c.name).toEqual({ ok: false, why: "offline" });
      expect(c.send, c.name).toHaveBeenCalledTimes(1);
    }

    // In ManutThread, an unconfirmed send shows Not confirmed with NO Try again button and does NOT refill the box for accidental re-send.
    const { api } = makeThreadApi({
      send: vi.fn(async () => ({ status: 503, body: { error: "chat_unavailable", callId: "call-999" } })),
    });
    render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Do not double send" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(screen.getByTestId("companion-receipt").textContent).toContain(appEn.companion.notConfirmed);
    expect(screen.queryByTestId("companion-again")).toBeNull();
    expect(box.value).toBe("");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toMatchObject({
      text: "",
      unconfirmed: { text: "Do not double send" },
    });
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it("clears draft and composer when a retried send fails unconfirmed, preserves hadFile mid-send with pasted chips, and preserves hadFile on non-composer refusals", async () => {
    // 1. Retried ("Try again") send failing unconfirmed clears the restored composer draft and sessionStorage.
    let attempt = 0;
    const retryApi = makeThreadApi({
      send: vi.fn(async () => {
        attempt += 1;
        if (attempt === 1) return { status: 503, body: { error: "unavailable" } };
        return { status: 503, body: { error: "chat_unavailable", callId: "call-retry-1" } };
      }),
    }).api;
    const retryView = render(
      <ManutThread
        s={appEn}
        api={retryApi}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const retryBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(retryBox, { target: { value: "Retry safely" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(retryBox.value).toBe("Retry safely");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Retry safely" });

    // Click Try again: second attempt returns unconfirmed (503 with callId) -> clears restored box & keeps unconfirmed only until reconciled.
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-again"));
    });
    expect(screen.getByTestId("companion-receipt").textContent).toContain(appEn.companion.notConfirmed);
    expect(screen.queryByTestId("companion-again")).toBeNull();
    expect(retryBox.value).toBe("");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toMatchObject({
      text: "",
      unconfirmed: { text: "Retry safely" },
    });
    retryView.unmount();

    // 2. Mid-send paste clear must NOT keep already-sent text/file in sessionStorage while in flight,
    //    AND definite refusal must still restore BOTH text and hadFile: true to sessionStorage!
    sessionStorage.clear();
    let resolveInFlight!: (ans: WebAnswer) => void;
    const inFlightApi = makeThreadApi({
      send: vi.fn(
        () =>
          new Promise<WebAnswer>((resolve) => {
            resolveInFlight = resolve;
          }),
      ),
    }).api;
    const midView = render(
      <ManutThread
        s={appEn}
        api={inFlightApi}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const midBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(midBox, { target: { value: "Check this log" } });
    fireEvent.paste(midBox, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? "L".repeat(LONG_PASTE_CHARS + 50) : ""),
        items: [],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    // While in-flight, unsent composer text is empty while `unconfirmed` records text + hadFile (zero file bytes or name).
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toMatchObject({
      text: "",
      unconfirmed: { text: "Check this log", hadFile: true },
    });
    // Definite refusal (503 unavailable) clears `unconfirmed` and restores BOTH text and hadFile: true as unsent draft.
    await act(async () => {
      resolveInFlight({ status: 503, body: { error: "unavailable" } });
    });
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toEqual({ text: "Check this log", hadFile: true });
    // Clicking Try again moves the message into `unconfirmed` (empty unsent text) and clears it cleanly on commit.
    fireEvent.click(screen.getByTestId("companion-again"));
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toMatchObject({
      text: "",
      unconfirmed: { text: "Check this log", hadFile: true },
    });
    await act(async () => {
      resolveInFlight({
        status: 200,
        body: {
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m5", from: "owner", text: "Check this log", at: iso(NOW) },
          answer: { id: "m6", from: "buddy", text: "Done.", at: iso(NOW + 1000) },
        },
      });
    });
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toBeNull();
    midView.unmount();

    // 3. Non-composer definite refusal (Try again on a text-only failed send) preserves hadFile when a file is staged.
    sessionStorage.clear();
    const stagedApi = makeThreadApi({
      send: vi.fn(async () => ({ status: 503, body: { error: "unavailable" } })),
    }).api;
    const stagedView = render(
      <ManutThread
        s={appEn}
        api={stagedApi}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const stagedBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(stagedBox, { target: { value: "First attempt" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    // Person clears the text box and stages a file in the composer before clicking Try again on the earlier failed message.
    fireEvent.change(stagedBox, { target: { value: "" } });
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "staged file body" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "notes.txt" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(screen.getByTestId("chat-attached")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-again"));
    });
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.hadFile).toBe(true);
    stagedView.unmount();
  });

  it("drops an unconfirmed send on reload when the server holds it, restores it after 30s with reattach note when absent, and wipes it on sign-out", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      let serverHasQuestion = false;
      const messages = () =>
        serverHasQuestion
          ? [
              { id: "m1", from: "owner" as const, text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy" as const, text: "Hi there.", at: iso(NOW - 60_000) },
              { id: "m3", from: "owner" as const, text: "Never lose this question", at: iso(NOW) },
              { id: "m4", from: "buddy" as const, text: "Saved on server.", at: iso(NOW + 1000) },
            ]
          : [
              { id: "m1", from: "owner" as const, text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy" as const, text: "Hi there.", at: iso(NOW - 60_000) },
            ];
      const sendSpy = vi.fn(() => new Promise<WebAnswer>(() => {}));
      const { api } = makeThreadApi({
        thread: vi.fn(async () => ({ status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: messages(), next: null } })),
        send: sendSpy,
      });

      // 1. Send with a pasted file and reload mid-flight while server does NOT hold it -> empty initially, restored after 30s with reattach note, ZERO auto-send!
      const v1 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      const box1 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.change(box1, { target: { value: "Never lose this question" } });
      fireEvent.paste(box1, {
        clipboardData: {
          getData: (type: string) => (type === "text/plain" ? "P".repeat(LONG_PASTE_CHARS + 50) : ""),
          items: [],
        },
      });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      expect(sendSpy).toHaveBeenCalledTimes(1);
      v1.unmount();

      const v2 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      const box2 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      // Before 30s: box stays empty and reattach note is NOT shown prematurely.
      expect(box2.value).toBe("");
      expect(screen.queryByTestId("companion-reattach-note")).toBeNull();
      expect(readCompanionDraft(scope)?.unconfirmed?.text).toBe("Never lose this question");

      // After 30s: second read STILL does not hold it -> restored cleanly into composer with reattach note, ZERO auto-send!
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(box2.value).toBe("Never lose this question");
      expect(screen.getByTestId("companion-reattach-note")).toBeTruthy();
      expect(readCompanionDraft(scope)).toEqual({ text: "Never lose this question", hadFile: true });
      expect(sendSpy).toHaveBeenCalledTimes(1);
      v2.unmount();

      // 2. When server DOES hold it on reload -> silently dropped, box stays empty even past 30s!
      sessionStorage.clear();
      writeCompanionDraft(scope, {
        text: "",
        unconfirmed: { text: "Never lose this question", hadFile: true, knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      serverHasQuestion = true;
      const v3 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        vi.advanceTimersByTime(30_000);
        await Promise.resolve();
        await Promise.resolve();
      });
      const box3 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      expect(box3.value).toBe("");
      expect(screen.queryByTestId("companion-reattach-note")).toBeNull();
      expect(readCompanionDraft(scope)).toBeNull();
      v3.unmount();

      // 3. Sign-out while waiting for 30s check wipes `unconfirmed` immediately and cancels restoration!
      serverHasQuestion = false;
      sessionStorage.clear();
      writeCompanionDraft(scope, {
        text: "",
        unconfirmed: { text: "Wipe me on sign-out", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      const v4 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      act(() => {
        window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
      });
      expect(sessionStorage.length).toBe(0);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      expect(readCompanionDraft(scope)).toBeNull();
      v4.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("IME composition guard on HomeScreen quick-ask form", () => {
  const words = {
    "phone.askAnything": phoneWords.frame["phone.askAnything"],
    "phone.cannotStart": phoneWords.frame["phone.cannotStart"],
  };

  it("blocks Enter submission when nativeEvent.isComposing is true or keyCode is 229, and submits after composition ends", () => {
    const onSend = vi.fn();
    const onStart = vi.fn();
    render(<HomeComposer words={words} state="start" onStart={onStart} onSend={onSend} />);
    const input = screen.getByTestId<HTMLInputElement>("home-composer");
    fireEvent.change(input, { target: { value: "にほんご" } });

    // Case 1: nativeEvent.isComposing = true
    const composingEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(composingEnter, "isComposing", { value: true });
    const cancelled1 = !input.dispatchEvent(composingEnter);
    expect(cancelled1).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    expect(input.value).toBe("にほんご");

    // Case 2: legacy Safari / WebKit keyCode === 229
    const key229 = new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true });
    const cancelled2 = !input.dispatchEvent(key229);
    expect(cancelled2).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    expect(input.value).toBe("にほんご");

    // Case 3: active compositionStart -> form submit attempt blocked until compositionEnd
    fireEvent.compositionStart(input);
    fireEvent.submit(input.form!);
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);

    // Non-composing Enter/submit succeeds cleanly
    fireEvent.change(input, { target: { value: "日本語" } });
    const plainEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    const cancelledPlain = !input.dispatchEvent(plainEnter);
    expect(cancelledPlain).toBe(false);
    fireEvent.submit(input.form!);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith("日本語");

    // Blurring mid-composition (without compositionEnd) resets composingRef so a later submit works.
    fireEvent.change(input, { target: { value: "한국어" } });
    fireEvent.compositionStart(input);
    fireEvent.blur(input);
    fireEvent.submit(input.form!);
    expect(onSend).toHaveBeenCalledTimes(2);
    expect(onSend).toHaveBeenLastCalledWith("한국어");
  });
});

describe("long paste collapse and empty-paste race guards on web and phone", () => {
  it("collapses long pasted text into numbered chips without truncating, and refuses pastes past the hard cap", () => {
    const sent: Array<{ text: string; pasted: readonly { label: string; text: string }[] }> = [];
    render(
      <Composer
        label="Message Manut"
        sendLabel="Send"
        locked={false}
        max={8000}
        pasteLimit={20_000}
        send={vi.fn()}
        sendWithPasted={(text, pasted) => {
          sent.push({ text, pasted });
        }}
      />,
    );
    const box = screen.getByRole<HTMLTextAreaElement>("textbox");
    const block1 = "A".repeat(LONG_PASTE_CHARS + 500);
    const block2 = Array.from({ length: LONG_PASTE_LINES + 5 }, (_, i) => `line ${i + 1}`).join("\n");

    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? block1 : ""),
        items: [],
      },
    });
    let chips = screen.getAllByTestId("composer-paste-chip");
    expect(chips).toHaveLength(1);
    expect(chips[0]!.textContent).toContain("pasted text");
    expect(chips[0]!.textContent).not.toContain("(2)");
    expect(box.value).toBe("");

    // Second long paste gets numbered "(2)"
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? block2 : ""),
        items: [],
      },
    });
    chips = screen.getAllByTestId("composer-paste-chip");
    expect(chips).toHaveLength(2);
    expect(chips[0]!.textContent).toContain("pasted text");
    expect(chips[1]!.textContent).toContain("pasted text (2)");

    // Pasting beyond 20,000 chars NEVER silently truncates: shows an alert and keeps existing chips intact.
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? "Z".repeat(20_001) : ""),
        items: [],
      },
    });
    expect(screen.getByTestId("composer-paste-notice").textContent).toContain("20,000");
    expect(screen.getAllByTestId("composer-paste-chip")).toHaveLength(2);

    // Whitespace-only long paste does not create a blank attachment chip.
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? " ".repeat(LONG_PASTE_CHARS + 50) : ""),
        items: [],
      },
    });
    expect(screen.getAllByTestId("composer-paste-chip")).toHaveLength(2);

    // Adding a question and sending delivers every single character intact.
    fireEvent.change(box, { target: { value: "Explain both" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toBe("Explain both");
    expect(sent[0]!.pasted).toHaveLength(2);
    expect(sent[0]!.pasted[0]!.text).toBe(block1);
    expect(sent[0]!.pasted[1]!.text).toBe(block2);
    expect(screen.queryByTestId("composer-paste-chip")).toBeNull();
  });

  it("handles Shift+Cmd/Ctrl+V plain paste, strips rich HTML fallback safely, and queues Enter while async paste conversion runs", () => {
    const send = vi.fn();
    render(
      <Composer
        label="Message"
        sendLabel="Send"
        locked={false}
        enterToSend
        send={send}
      />,
    );
    const box = screen.getByRole<HTMLTextAreaElement>("textbox");

    // Shift+Cmd+V keydown must not be swallowed or submit.
    const shiftCmdV = new KeyboardEvent("keydown", { key: "v", metaKey: true, shiftKey: true, bubbles: true, cancelable: true });
    expect(box.dispatchEvent(shiftCmdV)).toBe(true);
    expect(send).not.toHaveBeenCalled();

    // Rich HTML-only paste (empty text/plain) strips tags safely to plain text.
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/html" ? "<p>Hello <b>world</b><script>alert(1)</script></p>" : ""),
        items: [],
      },
    });
    expect(box.value).toBe("Hello world");
    expect(box.value).not.toContain("<b>");
    expect(box.value).not.toContain("<script>");

    // Clear box, then trigger an async clipboard item conversion and press Enter before it resolves.
    fireEvent.change(box, { target: { value: "" } });
    let resolveAsyncPaste: ((s: string) => void) | null = null;
    fireEvent.paste(box, {
      clipboardData: {
        getData: () => "",
        items: [
          {
            kind: "string",
            type: "text/plain",
            getAsString: (cb: (value: string) => void) => {
              resolveAsyncPaste = cb;
            },
          },
        ],
      },
    });

    // Pressing Enter while async paste is in flight must NOT send an empty message.
    fireEvent.keyDown(box, { key: "Enter" });
    expect(send).not.toHaveBeenCalled();

    // Once async paste finishes, the queued Enter delivers the pasted text cleanly.
    act(() => {
      resolveAsyncPaste?.("Arrived from async paste");
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("Arrived from async paste");

    // An async paste that resolves empty never sends an empty message even if Enter was pressed.
    let resolveEmptyPaste: ((s: string) => void) | null = null;
    fireEvent.paste(box, {
      clipboardData: {
        getData: () => "",
        items: [
          {
            kind: "string",
            type: "text/plain",
            getAsString: (cb: (value: string) => void) => {
              resolveEmptyPaste = cb;
            },
          },
        ],
      },
    });
    fireEvent.keyDown(box, { key: "Enter" });
    act(() => {
      resolveEmptyPaste?.("   ");
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends a 10,000-character pasted block through ManutThread without truncation", async () => {
    const { api, sent } = makeThreadApi();
    render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    const hugeLog = "L".repeat(10_000);

    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? hugeLog : ""),
        items: [],
      },
    });
    expect(screen.getByTestId("composer-paste-chip").textContent).toContain("pasted text");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      shop: WS_A.id,
      file: { name: "pasted text", text: hugeLog },
    });
  });

  it("prevents attaching a file after pasting long text so pasted chips are never silently dropped on send", async () => {
    const { api, sent } = makeThreadApi();
    render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    const attachBtn = screen.getByTestId<HTMLButtonElement>("chat-attach");
    expect(attachBtn.disabled).toBe(false);

    // Open the attach sheet first, then paste a long block into the composer:
    // pasting must disable `+` and hide the attach sheet so a file cannot silently replace pasted chips.
    fireEvent.click(attachBtn);
    expect(screen.getByTestId("chat-attach-sheet")).toBeTruthy();

    const longBlock = "B".repeat(LONG_PASTE_CHARS + 100);
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? longBlock : ""),
        items: [],
      },
    });
    expect(screen.getByTestId("composer-paste-chip")).toBeTruthy();
    expect(attachBtn.disabled).toBe(true);
    expect(attachBtn.getAttribute("aria-expanded")).toBe("false");
    expect(attachBtn.getAttribute("aria-controls")).toBeNull();
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();

    // Removing the pasted chip re-enables `+` WITHOUT spontaneously reopening AttachSheet or stealing focus from the composer.
    fireEvent.click(screen.getByTestId("composer-paste-remove"));
    expect(attachBtn.disabled).toBe(false);
    expect(attachBtn.getAttribute("aria-expanded")).toBe("false");
    expect(attachBtn.getAttribute("aria-controls")).toBeNull();
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    expect(document.activeElement).toBe(box);

    // Pasting again and sending delivers the full pasted text intact.
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? longBlock : ""),
        items: [],
      },
    });
    expect(attachBtn.disabled).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ file: { name: "pasted text", text: longBlock } });
  });

  it("cancels queued Enter on refused async paste, recovers from throwing or stalled getAsString, blocks empty HTML paste, and collapses astral-plane UTF-16 overflow", () => {
    const send = vi.fn();
    render(
      <Composer
        label="Message"
        sendLabel="Send"
        locked={false}
        max={100}
        pasteLimit={200}
        enterToSend
        send={send}
      />,
    );
    const box = screen.getByRole<HTMLTextAreaElement>("textbox");

    // 1. HTML-only paste that strips to empty must still prevent default (no raw HTML fallback).
    const emptyHtmlEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(emptyHtmlEvent, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/html" ? "<script>alert(1)</script><div>   </div>" : ""),
        items: [],
      },
    });
    box.dispatchEvent(emptyHtmlEvent);
    expect(emptyHtmlEvent.defaultPrevented).toBe(true);
    expect(box.value).toBe("");

    // 2. Refused async paste with queued Enter must NOT submit pre-existing typed text and keeps refusal alert visible.
    fireEvent.change(box, { target: { value: "Keep existing text" } });
    let resolveRefused!: (s: string) => void;
    fireEvent.paste(box, {
      clipboardData: {
        getData: () => "",
        items: [
          {
            kind: "string",
            type: "text/plain",
            getAsString: (cb: (v: string) => void) => {
              resolveRefused = cb;
            },
          },
        ],
      },
    });
    fireEvent.keyDown(box, { key: "Enter" });
    act(() => {
      resolveRefused("X".repeat(250));
    });
    expect(send).not.toHaveBeenCalled();
    expect(box.value).toBe("Keep existing text");
    expect(screen.getByTestId("composer-paste-notice").textContent).toContain("200");

    // 3. Synchronous throw inside getAsString must not wedge pasteInFlightRef.
    fireEvent.paste(box, {
      clipboardData: {
        getData: () => "",
        items: [
          {
            kind: "string",
            type: "text/plain",
            getAsString: () => {
              throw new Error("clipboard read failed");
            },
          },
        ],
      },
    });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith("Keep existing text");

    // 4. Never-invoked getAsString callback releases after PASTE_ASYNC_TIMEOUT_MS without wedging Enter.
    vi.useFakeTimers();
    try {
      fireEvent.change(box, { target: { value: "After timeout" } });
      fireEvent.paste(box, {
        clipboardData: {
          getData: () => "",
          items: [
            {
              kind: "string",
              type: "text/plain",
              getAsString: () => {
                // Intentionally never invokes callback.
              },
            },
          ],
        },
      });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(send).toHaveBeenCalledTimes(1);
      act(() => {
        vi.advanceTimersByTime(PASTE_ASYNC_TIMEOUT_MS + 50);
      });
      // Queued Enter from the timed-out paste was cancelled; pressing Enter now works immediately.
      expect(send).toHaveBeenCalledTimes(1);
      fireEvent.keyDown(box, { key: "Enter" });
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith("After timeout");
    } finally {
      vi.useRealTimers();
    }

    // 5. Astral-plane paste overflowing UTF-16 maxLength (60 emoji = 60 code points <= 100, but 120 UTF-16 units > 100)
    // collapses into a chip cleanly instead of native maxLength truncation.
    const emojiBlock = "😀".repeat(60);
    expect([...emojiBlock].length).toBe(60);
    expect(emojiBlock.length).toBe(120);
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? emojiBlock : ""),
        items: [],
      },
    });
    expect(screen.getByTestId("composer-paste-chip").textContent).toContain("pasted text");
  });
});

describe("rate-limit reset time and model-name-only attribution", () => {
  it("extracts retryAfter and resetAt from 429 responses, preserves header-only Retry-After (seconds and HTTP-date), and guards against invalid/past/overflow resetAt", async () => {
    // Strict resetAtOf validation: rejects loose Date.parse, past timestamps, and out-of-range numbers.
    expect(resetAtOf({ status: 429, body: { resetAt: "123" } }, NOW)).toBeUndefined();
    expect(resetAtOf({ status: 429, body: { resetAt: "2026" } }, NOW)).toBeUndefined();
    expect(resetAtOf({ status: 429, body: { resetAt: "2026-12-30" } }, NOW)).toBeUndefined();
    expect(resetAtOf({ status: 429, body: { resetAt: Number.MAX_SAFE_INTEGER } }, NOW)).toBeUndefined();
    expect(resetAtOf({ status: 429, body: { resetAt: MAX_DATE_MS + 1 } }, NOW)).toBeUndefined();
    expect(resetAtOf({ status: 429, body: { resetAt: NOW - 60_000 } }, NOW)).toBeUndefined();
    expect(resetAtOf({ status: 429, body: { resetAt: NOW } }, NOW)).toBeUndefined();
    expect(resetAtOf({ status: 429, body: { resetAt: NOW + MAX_RETRY_AFTER_SECONDS * 1000 + 1000 } }, NOW)).toBeUndefined();
    expect(resetAtOf({ status: 429, body: { resetAt: iso(NOW + 900_000) } }, NOW)).toBe(NOW + 900_000);
    expect(resetAtOf({ status: 429, body: { resetAt: "2026-12-30T10:15:00+07:00" } }, NOW)).toBe(NOW + 900_000);
    expect(resetAtOf({ status: 429, body: { resetAt: NOW + 900_000 } }, NOW)).toBe(NOW + 900_000);

    // Header-only 429 Retry-After (integer seconds and RFC 9110 HTTP-date) flows through webTransport -> cloudClient -> companionApi -> sendToCompanion.
    const emptyPager: Pager = { messages: [], queue: [], cursor: null, done: true, live: null, canSend: true };
    const headerSecondsTransport = webTransport({
      origin: "https://app.manut.example",
      now: () => NOW,
      fetch: vi.fn(async () =>
        new Response(JSON.stringify({ error: "rate_limited" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "600" },
        }),
      ),
    });
    const secResult = await sendToCompanion(companionApi(cloudClient(headerSecondsTransport)), WS_A.id, "Hi", emptyPager);
    expect(secResult).toEqual({ ok: false, why: "rate_limited", retryAfter: 600 });

    const headerDateTransport = webTransport({
      origin: "https://app.manut.example",
      now: () => NOW,
      fetch: vi.fn(async () =>
        new Response(JSON.stringify({ error: "rate_limited" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "Wed, 30 Dec 2026 03:15:00 GMT" },
        }),
      ),
    });
    const dateResult = await sendToCompanion(companionApi(cloudClient(headerDateTransport)), WS_A.id, "Hi", emptyPager);
    expect(dateResult).toEqual({ ok: false, why: "rate_limited", retryAfter: 900 });

    const pastDateTransport = webTransport({
      origin: "https://app.manut.example",
      now: () => NOW,
      fetch: vi.fn(async () =>
        new Response(JSON.stringify({ error: "rate_limited" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "Wed, 30 Dec 2026 02:55:00 GMT" },
        }),
      ),
    });
    const pastResult = await sendToCompanion(companionApi(cloudClient(pastDateTransport)), WS_A.id, "Hi", emptyPager);
    expect(pastResult).toEqual({ ok: false, why: "rate_limited" });

    // ManutThread safely handles overflow resetAt (Number.MAX_SAFE_INTEGER), loose "123", and past timestamps without RangeError.
    let mode: "retry" | "overflow_with_fallback" | "overflow_no_fallback" | "past" | "loose" = "retry";
    const { api } = makeThreadApi({
      send: vi.fn(async () => {
        if (mode === "retry") return { status: 429, body: { error: "rate_limited", retryAfter: 900, perHour: 60 } };
        if (mode === "overflow_with_fallback") return { status: 429, body: { error: "rate_limited", resetAt: Number.MAX_SAFE_INTEGER, retryAfter: 900 } };
        if (mode === "overflow_no_fallback") return { status: 429, body: { error: "rate_limited", resetAt: Number.MAX_SAFE_INTEGER } };
        if (mode === "past") return { status: 429, body: { error: "rate_limited", resetAt: NOW - 60_000 } };
        return { status: 429, body: { error: "rate_limited", resetAt: "123" } };
      }),
    });
    render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Too fast" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    // NOW is 10:00 Bangkok, +900s = 10:15 today.
    const receipt = screen.getByTestId("companion-receipt").textContent ?? "";
    expect(receipt).toContain("10:15");
    expect(receipt).toContain("today");

    // Overflow resetAt with retryAfter falls back to retryAfter cleanly without throwing RangeError.
    mode = "overflow_with_fallback";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-again"));
    });
    expect(screen.getByTestId("companion-receipt").textContent).toContain("10:15");

    // Overflow resetAt without retryAfter falls back to generic rate-limit copy without throwing RangeError.
    mode = "overflow_no_fallback";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-again"));
    });
    expect(screen.getByTestId("companion-receipt").textContent).toContain(appEn.companion.why.rate_limited);

    // Past resetAt and loose "123" fall back to generic rate-limit copy.
    mode = "past";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-again"));
    });
    expect(screen.getByTestId("companion-receipt").textContent).toContain(appEn.companion.why.rate_limited);

    mode = "loose";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-again"));
    });
    expect(screen.getByTestId("companion-receipt").textContent).toContain(appEn.companion.why.rate_limited);

    // Also verify valid future ISO resetAt renders exact reset time end-to-end with wall-clock now.
    const liveNow = Date.now();
    const liveResetAt = liveNow + 900_000;
    const liveApi = makeThreadApi({
      send: vi.fn(async () => ({ status: 429, body: { error: "rate_limited", resetAt: iso(liveResetAt) } })),
    }).api;
    const liveView = render(
      <ManutThread
        s={appEn}
        api={liveApi}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={liveNow}
      />,
    );
    const liveBox = await screen.findAllByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(liveBox.at(-1)!, { target: { value: "Check ISO reset" } });
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: appEn.companion.send }).at(-1)!);
    });
    expect(screen.getAllByTestId("companion-receipt").at(-1)?.textContent).toContain("Try again at ");
    liveView.unmount();

    // Also verify openCompanion forwards retryAfter on 429.
    const openRes = await openCompanion(
      {
        companion: async () => ({ status: 429, body: { error: "rate_limited", retryAfter: 600 } }),
        thread: async () => ({ status: 200, body: { messages: [], next: null } }),
        send: async () => ({ status: 200, body: {} }),
      },
      WS_A.id,
    );
    expect(openRes).toMatchObject({ ok: false, why: "rate_limited", retryAfter: 600 });
  });

  it("shows model name only with valid ARIA 1.2 markup, accepts valid model names, and rejects keys, hostnames, accounts, secrets, or prices", async () => {
    expect(sanitizeModelName("alpha-model-4")).toBe("alpha-model-4");
    expect(sanitizeModelName("Alpha Model 4.5")).toBe("Alpha Model 4.5");
    expect(sanitizeModelName("neuralforge-7b")).toBe("neuralforge-7b");
    expect(sanitizeModelName("euro-llm")).toBe("euro-llm");
    expect(sanitizeModelName("recent-model")).toBe("recent-model");
    expect(sanitizeModelName("skynet-7b")).toBe("skynet-7b");
    expect(sanitizeModelName("pathfinder-2")).toBe("pathfinder-2");
    expect(sanitizeModelName("qwen/qwen3:32b")).toBe("qwen3:32b");
    expect(sanitizeModelName("meta-llama/llama-3.3-70b")).toBe("llama-3.3-70b");
    expect(sanitizeModelName("local-model:8b-q4_K_M")).toBe("local-model:8b-q4_K_M");
    expect(sanitizeModelName("model-20260514")).toBe("model-20260514");

    const syntheticKey = ["sk", "example", "000000000000"].join("-");
    const midStringKey = `model-4 ${["sk", "12345678"].join("-")}`;
    const colonKey = `model:${["pat", "abcdef12"].join("_")}`;
    expect(sanitizeModelName(syntheticKey)).toBeNull();
    expect(sanitizeModelName(midStringKey)).toBeNull();
    expect(sanitizeModelName(colonKey)).toBeNull();
    expect(sanitizeModelName(["Bearer", "eyJhbGciOiJIUzI1NiJ9"].join(" "))).toBeNull();
    expect(sanitizeModelName("fon@northlight.example")).toBeNull();
    expect(sanitizeModelName("api.example.com")).toBeNull();
    expect(sanitizeModelName("api.internal.example.com")).toBeNull();
    expect(sanitizeModelName("gateway.provider.io")).toBeNull();
    expect(sanitizeModelName("123-4-56789-0")).toBeNull();
    expect(sanitizeModelName("4111 1111 1111 1111")).toBeNull();
    expect(sanitizeModelName("0.0042")).toBeNull();
    expect(sanitizeModelName("model 4111 1111 1111 1111")).toBeNull();
    expect(sanitizeModelName("model 123-4-56789-0")).toBeNull();
    expect(sanitizeModelName("api_key_123")).toBeNull();
    expect(sanitizeModelName("10USD")).toBeNull();
    expect(sanitizeModelName("alpha-model $0.05")).toBeNull();
    expect(sanitizeModelName("alpha-model ฿1.20")).toBeNull();
    expect(sanitizeModelName("42 satang")).toBeNull();
    expect(sanitizeModelName("https://api.example.com/v1")).toBeNull();
    expect(sanitizeModelName("line1\nline2")).toBeNull();

    const { api } = makeThreadApi();
    render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const models = await screen.findAllByTestId("companion-model");
    expect(models).toHaveLength(1);
    expect(models[0]!.textContent).toBe("alpha-model-4");
    // Valid ARIA 1.2: NO aria-label on generic <span>; visually hidden sr-only text + aria-hidden visible label.
    expect(models[0]!.getAttribute("aria-label")).toBeNull();
    expect(models[0]!.getAttribute("aria-hidden")).toBe("true");
    const wrapper = models[0]!.parentElement!;
    expect(wrapper.getAttribute("aria-label")).toBeNull();
    expect(wrapper.querySelector(".k-vh")?.textContent).toBe("Answered by alpha-model-4");

    // Send a new message: new answer shows its model name only, never costSatang (42).
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Check model" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    await waitFor(() => expect(screen.getAllByTestId("companion-model")).toHaveLength(2));
    const afterModels = screen.getAllByTestId("companion-model").map((el) => el.textContent);
    expect(afterModels).toEqual(["alpha-model-4", "beta-model-5"]);
    expect(screen.getByTestId("companion-thread").textContent).not.toContain("42");
    expect(screen.getByTestId("companion-thread").textContent).not.toContain("satang");
  });
});

describe("five-language copy parity and plain Thai rules", () => {
  it("provides exact key and placeholder parity across en, th, ja, ko, and zh", () => {
    expect(COMPOSER_SAFETY_LOCALES).toEqual(["en", "th", "ja", "ko", "zh"]);
    expect(composerSafetyLangOf("th-TH")).toBe("th");
    expect(composerSafetyLangOf("ja-JP")).toBe("ja");
    expect(composerSafetyLangOf("ko-KR")).toBe("ko");
    expect(composerSafetyLangOf("zh-Hans")).toBe("zh");
    expect(composerSafetyLangOf("en-GB")).toBe("en");
    expect(composerSafetyLangOf("fr-FR")).toBe("en");

    const enKeys = Object.keys(COMPOSER_SAFETY_WORDS.en).sort();
    for (const lang of COMPOSER_SAFETY_LOCALES) {
      const table = composerSafetyWordsFor(lang);
      expect(Object.keys(table).sort(), lang).toEqual(enKeys);
      for (const [key, value] of Object.entries(table)) {
        if (key === "lang") continue;
        expect(typeof value === "string" && value.trim().length > 0, `${lang}.${key}`).toBe(true);
        expect(value, `${lang}.${key}`).not.toContain("\u2014");
        expect(value, `${lang}.${key}`).not.toMatch(/\p{Extended_Pictographic}/u);
        expect(value, `${lang}.${key}`).not.toMatch(/buddy/i);
        expect(value, `${lang}.${key}`).not.toMatch(/shop|ร้าน/i);
        expect(value, `${lang}.${key}`).not.toMatch(/sessionStorage|localStorage|MIME|HTTP 429|payload|serialize/i);
      }
      // Placeholder checks
      expect(table.rateLimitedAt, lang).toContain("{when}");
      expect(table.pastedTextNumbered, lang).toContain("{n}");
      expect(table.chars, lang).toContain("{count}");
      expect(table.removePasted, lang).toContain("{name}");
      expect(table.pasteTooLong, lang).toContain("{max}");
      expect(table.answeredByModel, lang).toContain("{model}");
    }

    // Plain Thai rule: zero polite particles (ค่ะ/คะ/ครับ) and natural wording without repeated "ไว้"
    expect(COMPOSER_SAFETY_WORDS.th.reattachNote).toBe("ไฟล์ที่แนบไม่ได้ถูกเก็บไว้ แนบใหม่อีกครั้งก่อนส่ง");
    expect(appTh.companion.reattachNote).toBe("ไฟล์ที่แนบไม่ได้ถูกเก็บไว้ แนบใหม่อีกครั้งก่อนส่ง");
    expect(COMPOSER_SAFETY_WORDS.th.pasteWithFile).toBe("แนบไฟล์อยู่แล้ว เอาไฟล์ออกหรือส่งไฟล์ก่อนวางข้อความยาว");
    for (const value of Object.values(COMPOSER_SAFETY_WORDS.th)) {
      expect(value, value).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
    }
  });

  it("renders localized copy across all five locales in ManutThread and Composer", async () => {
    for (const lang of COMPOSER_SAFETY_LOCALES) {
      sessionStorage.clear();
      writeCompanionDraft({ person: WS_A.you!, workspace: WS_A.id }, { text: "Draft", hadFile: true });
      const { api } = makeThreadApi();
      const view = render(
        <ManutThread
          s={stringsForLocale(lang)}
          api={api}
          shops={[WS_A]}
          needs={EMPTY_NEEDS}
          answered={new Map()}
          busy={null}
          live
          onAnswer={vi.fn()}
          onPassedOn={vi.fn()}
          now={NOW}
        />,
      );
      const expected = composerSafetyWordsFor(lang);
      const note = await screen.findByTestId("companion-reattach-note");
      expect(note.textContent, lang).toContain(expected.reattachNote);

      const box = screen.getByRole<HTMLTextAreaElement>("textbox");
      fireEvent.paste(box, {
        clipboardData: {
          getData: (type: string) => (type === "text/plain" ? "X".repeat(LONG_PASTE_CHARS + 10) : ""),
          items: [],
        },
      });
      expect(screen.getByTestId("composer-paste-chip").textContent, lang).toContain(expected.pastedText);
      view.unmount();
    }
  });
});
