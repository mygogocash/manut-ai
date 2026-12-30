// Web and phone composer & draft safety tests:
// 1. Tab-scoped sessionStorage draft persistence (per person + workspace), sign-out clear,
//    reattach reminder without storing file bytes, and unconfirmed no-double-send invariant.
// 2. Dual IME composition guard on HomeScreen's quick-ask composer.
// 3. Long-paste collapse into numbered chips without silent truncation, plus rich/empty paste race
//    and Enter-while-pasting queue guards.
// 4. Rate-limit reset time display and sanitized model-name-only attribution under answers.
// 5. Five-language parity (en, th, ja, ko, zh) with plain Thai copy rules.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appEn,
  appTh,
  CloudSessionProvider,
  ManutThread,
  MobileHostProvider,
  openCompanion,
  sendToCompanion,
  useCloudSession,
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
  purgeOtherPersonCompanionDrafts,
  readCompanionDraft,
  sanitizeModelName,
  writeCompanionDraft,
} from "../src/cloud/companion";
import { Composer, LONG_PASTE_CHARS, LONG_PASTE_LINES } from "../src/chat/Composer";
import { HomeComposer } from "../src/screens/home/HomeScreen";
import {
  COMPOSER_SAFETY_LOCALES,
  COMPOSER_SAFETY_WORDS,
  composerSafetyLangOf,
  composerSafetyWordsFor,
} from "../src/strings/composerSafety";
import { phoneWords } from "./words";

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
          { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000), model: "claude-haiku-5-5" },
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
          answer: { id: "m4", from: "buddy", text: "Got it.", at: iso(NOW + 1000), model: "claude-sonnet-5-5" },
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
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })).toBeNull();
    expect(api.send).toHaveBeenCalledTimes(1);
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
});

describe("rate-limit reset time and model-name-only attribution", () => {
  it("extracts retryAfter and resetAt from 429 responses and shows the reset time in ManutThread", async () => {
    const { api } = makeThreadApi({
      send: vi.fn(async () => ({
        status: 429,
        body: { error: "rate_limited", retryAfter: 900, perHour: 60 },
      })),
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

  it("shows model name only under assistant replies and rejects keys, accounts, secrets, or prices", async () => {
    expect(sanitizeModelName("claude-haiku-5-5")).toBe("claude-haiku-5-5");
    expect(sanitizeModelName("anthropic/claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(sanitizeModelName("Claude Sonnet 4.5")).toBe("Claude Sonnet 4.5");
    const syntheticKey = ["sk", "ant", "example", "000000000000"].join("-");
    expect(sanitizeModelName(syntheticKey)).toBeNull();
    expect(sanitizeModelName(["Bearer", "eyJhbGciOiJIUzI1NiJ9"].join(" "))).toBeNull();
    expect(sanitizeModelName("fon@northlight.example")).toBeNull();
    expect(sanitizeModelName("claude-haiku $0.05")).toBeNull();
    expect(sanitizeModelName("claude-haiku ฿1.20")).toBeNull();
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
    expect(models[0]!.textContent).toBe("claude-haiku-5-5");

    // Send a new message: new answer shows its model name only, never costSatang (42).
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Check model" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    await waitFor(() => expect(screen.getAllByTestId("companion-model")).toHaveLength(2));
    const afterModels = screen.getAllByTestId("companion-model").map((el) => el.textContent);
    expect(afterModels).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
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

    // Plain Thai rule: zero polite particles (ค่ะ/คะ/ครับ)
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
