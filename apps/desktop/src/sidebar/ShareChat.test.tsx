// Share… on a chat (gap-share-chat): the menu's entry, pressable only for a conversation with Manut while sharing chats is on and the
// API can be reached; the dialog, which says what will be shared, who can open it and when it stops, with "Include details" unticked;
// and the steps behind it, which open the one ask for exactly what the dialog shows, make the link only after its yes, copy it and say
// so, and take the ask back on Cancel or when the tick changes.
import { OpError } from "../runtime/opError";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { setArtifactSettings } from "../lib/artifactLinks";
import { artifactAskRecord, resetArtifactAsks, takeSettled } from "../runtime/artifactAsks";
import type { ChatShareTarget } from "../runtime/chatLinks";
import type { ConversationRef } from "../threads/removeAsk";
import { RowMenu } from "./RowMenu";
import { isBehindShortcut, shareLine, ShareChatView } from "./ShareChat";
import { ShareChatFlow, type ShareState } from "./shareFlow";

/// A way to hold one `askToShareChat` answer back, so a test can make an older ask finish after a newer one.
const hold: { next: Promise<void> | null; withdrawing: Promise<void> | null } = { next: null, withdrawing: null };
vi.mock("../runtime/artifactAsks", async (importOriginal) => {
  const real = await importOriginal<typeof import("../runtime/artifactAsks")>();
  return {
    ...real,
    // the same for a withdrawal, so a test can make the take-back of the previous ask the slow step
    withdrawArtifactAsk: async (id: string) => {
      const wait = hold.withdrawing;
      hold.withdrawing = null;
      if (wait) await wait;
      return real.withdrawArtifactAsk(id);
    },
    askToShareChat: async (plan: Parameters<typeof real.askToShareChat>[0]) => {
      // taken when the ask is requested, so the request a test means to hold back is the one that waits
      const wait = hold.next;
      hold.next = null;
      const id = await real.askToShareChat(plan);
      if (wait) await wait;
      return id;
    },
  };
});

const REF: ConversationRef ={ bot: "buddy", thread: "conv-1", title: "Christmas post" };
const TARGET: ChatShareTarget = { shop: "pilot:northlight", title: "Christmas post", messages: 6 };
const URL_MADE = `https://web.manut.test/shared/${"S".repeat(43)}.${"k".repeat(32)}`;

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}

const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

function flow(over: Partial<{ copy: boolean; create: (ask: string) => Promise<{ url: string }> }> = {}) {
  const made: string[] = [];
  const toasts: string[] = [];
  const f = new ShareChatFlow({
    target: async () => TARGET,
    create: over.create ?? (async (ask) => {
      // the runtime's own check: only an ask settled with a yes, once
      const plan = await takeSettled(ask, "chat");
      if (!plan) throw new Error("not_settled");
      made.push(JSON.stringify(plan));
      return { url: URL_MADE };
    }),
    copy: async () => over.copy ?? true,
    toast: (text) => toasts.push(text),
  });
  return { f, made, toasts };
}

/** The id of the ask the flow holds, read the only way the dialog would: through approval-core's records. */
const heldAsk = (f: ShareChatFlow) => (f as unknown as { ask: string | null }).ask;

beforeEach(() => {
  setLang("en");
  resetArtifactAsks();
  vi.stubGlobal("localStorage", fakeStorage());
});
afterEach(() => vi.unstubAllGlobals());

describe("Share… in a chat's menu", () => {
  const draw = (share: ReturnType<typeof shareLine>) =>
    renderToString(createElement(RowMenu, { rowKey: "t:buddy:conv-1", kind: "chat", mark: undefined, name: "Christmas post", at: { x: 0, y: 0 }, onDismiss: () => undefined, share }));

  it("is unavailable with why while sharing chats is off, offline, or for a chat that is not a conversation with Manut", () => {
    expect(shareLine(REF, false)).toEqual({ why: "Turn on sharing chats in Settings › Artifacts" });
    setArtifactSettings({ chats: true });
    expect(shareLine(REF, true)).toEqual({ why: "Needs a connection" });
    expect(shareLine(undefined, false)).toEqual({ why: "Not available yet" });
    const html = draw(shareLine(REF, true));
    expect(html).toMatch(/<button[^>]*class="row-mi soon"[^>]*aria-disabled="true"[^>]*title="Needs a connection"[^>]*data-testid="row-share"/);
  });

  it("opens the dialog when it can, said to open one", () => {
    setArtifactSettings({ chats: true });
    const line = shareLine(REF, false);
    expect(typeof line.open).toBe("function");
    expect(draw(line)).toMatch(/<button[^>]*class="row-mi"[^>]*aria-haspopup="dialog"[^>]*data-testid="row-share"[^>]*>.*Share…<\/button>/);
  });
});

describe("the dialog", () => {
  const state = (over: Partial<ShareState> = {}): ShareState => ({ ref: REF, phase: "ready", target: TARGET, details: false, error: null, url: null, ...over });
  const draw = (s: ShareState) => renderToString(createElement(ShareChatView, { state: s, onDetails: () => undefined, onCreate: () => undefined, onClose: () => undefined, onCopy: () => undefined }));

  it("says what will be shared, who can open it and when it stops, with Include details unticked", () => {
    const html = draw(state());
    expect(html).toContain('role="dialog"');
    const text = words(html);
    expect(text).toContain("Share “Christmas post”");
    expect(text).toContain("What will be shared A copy of this chat is taken when you create the link. It has 6 messages now. Messages sent later are not shared.");
    expect(text).toContain("Who can open it Anyone with the link");
    expect(text).toContain("When it stops In 7 days, or when you stop sharing it");
    expect(html).toMatch(/<input type="checkbox"(?![^>]*checked)[^>]*data-testid="share-details"/);
    expect(text).toContain("Amounts of money and who things go to (phone numbers, emails, handles). Left out unless you tick this. A name written in plain words can still show.");
    expect(html).toMatch(/data-testid="share-create"[^>]*>Create link</);
  });

  it("holds back command shortcuts for what is behind the dialog, and keeps the editing keys", () => {
    expect(isBehindShortcut({ key: "k", metaKey: true, ctrlKey: false })).toBe(true);
    expect(isBehindShortcut({ key: "K", metaKey: false, ctrlKey: true })).toBe(true);
    expect(isBehindShortcut({ key: "v", metaKey: true, ctrlKey: false })).toBe(false);
    expect(isBehindShortcut({ key: "Tab", metaKey: false, ctrlKey: false })).toBe(false);
  });

  it("says that only the newest 200 messages are shared when the chat holds more", () => {
    const text = words(draw(state({ target: { ...TARGET, messages: 202 } })));
    expect(text).toContain("It has 202 messages now, so only the newest 200 are shared.");
    expect(text).not.toContain("It has 202 messages now. Messages sent later");
  });

  it("says Creating… on the button while the link is made, and the error when it was not", () => {
    expect(draw(state({ phase: "creating" }))).toMatch(/aria-busy="true"[^>]*data-testid="share-create"[^>]*>Creating…</);
    expect(words(draw(state({ error: "Couldn't create the link." })))).toContain("Couldn't create the link.");
    // Create link cannot be pressed until the dialog can show what will be shared
    expect(draw(state({ phase: "loading", target: null }))).toMatch(/aria-disabled="true"[^>]*data-testid="share-create"/);
  });

  it("shows the link to copy by hand when it could not be copied", () => {
    const html = draw(state({ phase: "made", url: URL_MADE }));
    expect(html).toContain(`value="${URL_MADE}"`);
    expect(html).toContain('data-testid="share-copy"');
  });

  it("has its words in all four languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const key of ["shr.title", "shr.what", "shr.who", "shr.anyone", "shr.when", "shr.days", "shr.details", "shr.create", "shr.creating", "shr.copied", "shr.err.create"] as const) {
        expect(t(key, { title: "x", n: 2 }), `${lang} ${key}`).not.toBe(key);
      }
    }
  });
});

describe("the steps behind it", () => {
  it("opens the ask for exactly what the dialog shows, makes the link only after its yes, copies it and says so", async () => {
    const { f, made, toasts } = flow();
    await f.open(REF);
    expect(f.get()).toMatchObject({ phase: "ready", target: TARGET, details: false });
    const ask = heldAsk(f)!;
    expect((await artifactAskRecord(ask))).toMatchObject({ status: "pending", request: { kind: "public_post",
      detail: { what: "chat", plan: { ...TARGET, bot: "buddy", thread: "conv-1", includeDetails: false } } } });
    await f.confirm();
    expect(made).toEqual([JSON.stringify({ ...TARGET, bot: "buddy", thread: "conv-1", includeDetails: false })]);
    expect(toasts).toEqual(["Link copied"]);
    expect(f.get().ref).toBeNull();
    expect((await artifactAskRecord(ask))?.status).toBe("decided");
  });

  it("asks again for the new plan when Include details is ticked, and the old ask can no longer be said yes to", async () => {
    const { f, made } = flow();
    await f.open(REF);
    const first = heldAsk(f)!;
    await f.setDetails(true);
    const second = heldAsk(f)!;
    expect(second).not.toBe(first);
    expect((await artifactAskRecord(first))?.status).toBe("withdrawn");
    expect((await artifactAskRecord(second))?.request.detail).toMatchObject({ plan: { includeDetails: true } });
    await f.confirm();
    expect(JSON.parse(made[0]!)).toMatchObject({ includeDetails: true });
  });

  it("makes nothing on Cancel, and takes the ask back", async () => {
    const { f, made } = flow();
    await f.open(REF);
    const ask = heldAsk(f)!;
    f.close();
    await Promise.resolve();
    expect((await artifactAskRecord(ask))?.status).toBe("withdrawn");
    expect(await takeSettled(ask, "chat")).toBeNull();
    expect(made).toEqual([]);
  });

  it("keeps the dialog with the error when the link was not made, and shows the link when it could not be copied", async () => {
    const failing = flow({ create: async () => { throw new Error("Couldn't create the link."); } });
    await failing.f.open(REF);
    await failing.f.confirm();
    expect(failing.f.get()).toMatchObject({ phase: "ready", error: "Couldn't create the link." });
    // a fresh ask for the same plan, so a second press asks again
    expect(heldAsk(failing.f)).not.toBeNull();

    const uncopied = flow({ copy: false });
    await uncopied.f.open(REF);
    await uncopied.f.confirm();
    expect(uncopied.f.get()).toMatchObject({ phase: "made", url: URL_MADE });
    expect(uncopied.toasts).toEqual([]);
  });

  it("says it could not confirm when the yes was sent and its answer lost, opens no fresh ask, and points to the open links", async () => {
    const lost = flow({ create: async () => { throw new OpError("unconfirmed", t("shr.err.unconfirmed")); } });
    await lost.f.open(REF);
    await lost.f.confirm();
    expect(lost.f.get()).toMatchObject({ phase: "error", error: t("shr.err.unconfirmed") });
    expect(lost.f.get().error).toContain("Settings › Sharing");
    expect(lost.f.get().error).not.toContain("Couldn't create the link");
    // pressing again could make a second link, so no ask is held
    expect(heldAsk(lost.f)).toBeNull();
    expect(lost.made).toEqual([]);
  });

  it("withdraws an older ask that finishes after a newer one, so the link is made for the tick the dialog shows", async () => {
    const { f, made } = flow();
    await f.open(REF);
    let release!: () => void;
    hold.next = new Promise<void>((resolve) => (release = resolve));
    const ticked = f.setDetails(true);
    // the first ask for "with details" is still on its way when the tick is taken off again
    await vi.waitFor(() => expect(hold.next).toBeNull());
    await f.setDetails(false);
    const current = heldAsk(f)!;
    release();
    await ticked;
    expect(heldAsk(f)).toBe(current);
    expect(f.get().details).toBe(false);
    await f.confirm();
    expect(JSON.parse(made[0]!)).toMatchObject({ includeDetails: false });
  });

  it("does not let a tick whose withdrawal was slow overtake a newer tick and install an ask for details the person unticked", async () => {
    const { f, made } = flow();
    await f.open(REF);
    let release!: () => void;
    hold.withdrawing = new Promise<void>((resolve) => (release = resolve));
    const first = f.setDetails(true);
    // the second tick finds no ask left to take back, so it runs ahead of the first one's slow withdrawal
    await f.setDetails(false);
    const current = heldAsk(f)!;
    release();
    await first;
    expect(heldAsk(f)).toBe(current);
    expect(f.get().details).toBe(false);
    await f.confirm();
    expect(JSON.parse(made[0]!)).toMatchObject({ includeDetails: false });
  });

  it("leaves another chat's dialog alone when a copy finishes after its own was closed", async () => {
    let finish!: (ok: boolean) => void;
    const toasts: string[] = [];
    const f = new ShareChatFlow({ target: async () => TARGET, create: async (ask) => {
      await takeSettled(ask, "chat");
      return { url: URL_MADE };
    }, copy: () => new Promise<boolean>((resolve) => (finish = resolve)), toast: (text) => toasts.push(text) });
    await f.open(REF);
    const pressing = f.confirm();
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    f.close();
    await f.open({ bot: "buddy", thread: "conv-2", title: "Other" });
    finish(false);
    await pressing;
    expect(f.get()).toMatchObject({ ref: { thread: "conv-2" }, phase: "ready", url: null });
    expect(toasts).toEqual([]);
  });

  it("says why a chat cannot be shared, in the runtime's words, and opens no ask", async () => {
    const f = new ShareChatFlow({ target: async () => { throw { code: "not_yours", message: "Helpers can share only what they made." }; },
      create: async () => ({ url: URL_MADE }), copy: async () => true, toast: () => undefined });
    await f.open(REF);
    expect(f.get()).toMatchObject({ phase: "error", error: "Helpers can share only what they made." });
    expect(heldAsk(f)).toBeNull();
  });
});
