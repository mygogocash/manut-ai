// The phone's share sheet for a cloud chat's read-only link (items 331d and 331k): the adapter over the server-held share ask
// (`cloudChatShare`: one decision per ask, a lost answer is unknown, the session's end), the sheet's states (asking, shown,
// link made, already decided, chat changed, refusal, lost answer), the double press, the late answer after close or a
// workspace switch, the keyboard, and Share in the drawer's row menu and an open chat's top bar, for the owner only.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MobileHostProvider,
  SHARE_ASKS_HELD,
  cloudChatShare,
  cloudClient,
  practiceBackend,
  shareChatEn,
  type ChatShareApi,
  type CloudReply,
  type CloudRequest,
  type CloudShareAsk,
  type CloudTransport,
  type MobileHost,
  type ShareDone,
} from "../src";
import { PhoneFrame, ShareChatSheet } from "../src/frame";
import { Drawer, type CloudChats, type Page } from "../src/frame/Drawer";
import { createMemoryPrefsStore } from "../src/prefsSchema";
import { phoneStrings, phoneWords } from "./words";

const w = shareChatEn;
const f = phoneWords.frame;
const m = phoneStrings().mac;
const T0 = Date.parse("2026-12-06T03:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();
const NoMac = () => null;
const URL1 = "https://app.example.test/shared/abc";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => value });
}

function stubMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width") ? matches : false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  setNavigatorOnline(true);
});

const askOf = (over: Partial<CloudShareAsk> = {}): CloudShareAsk => ({
  id: "ask-1",
  revision: 1,
  expiresAt: T0 + 600_000,
  thread: "cht-1",
  title: "Restock jasmine rice",
  messages: 12,
  copiesNewest: 200,
  includeDetails: false,
  linkLastsMs: 7 * DAY,
  ...over,
});

const linkBody = (id = "lnk-1") => ({
  id, thread: "cht-1", title: "Restock jasmine rice", includeDetails: false, createdAt: T0, expiresAt: T0 + 7 * DAY, opens: 0, messages: 12,
});

/** A fake share api the test drives: each call answers what the test queues, or waits on a deferred. */
function fakeApi(opts: {
  ask?: () => Promise<ShareDone<CloudShareAsk>>;
  decide?: (ask: CloudShareAsk, approve: boolean) => Promise<ShareDone<{ shared: true; link: ReturnType<typeof linkBody>; url: string } | { shared: false }>>;
  links?: () => Promise<ShareDone<readonly string[]>>;
} = {}) {
  const calls = { ask: 0, decide: [] as { ask: CloudShareAsk; approve: boolean }[], links: 0 };
  const api: ChatShareApi = {
    ask: async () => {
      calls.ask += 1;
      return opts.ask ? opts.ask() : { ok: true, value: askOf() };
    },
    decide: async (ask, approve) => {
      calls.decide.push({ ask, approve });
      return opts.decide ? opts.decide(ask, approve) : { ok: true, value: approve ? { shared: true, link: linkBody(), url: URL1 } : { shared: false } };
    },
    linksOn: async () => {
      calls.links += 1;
      return opts.links ? opts.links() : { ok: true, value: [] };
    },
  };
  return { api, calls };
}

function sheet(api: ChatShareApi, extra: { online?: boolean; workspace?: string; close?: () => void; onSessionEnded?: (r: "signed_out" | "session_ended") => void } = {}) {
  const close = extra.close ?? vi.fn();
  const view = render(
    <ShareChatSheet
      chat={{ id: "cht-1", title: "Restock jasmine rice" }}
      workspace={extra.workspace ?? "t_1"}
      api={api}
      online={extra.online ?? true}
      close={close}
      {...(extra.onSessionEnded ? { onSessionEnded: extra.onSessionEnded } : {})}
    />,
  );
  return { close, ...view };
}

const status = () => screen.getByTestId("phone-share-status").textContent ?? "";
const phase = () => screen.getByTestId("phone-share-sheet").getAttribute("data-phase");

describe("cloudChatShare, the adapter", () => {
  function transport(handler: (req: CloudRequest) => Promise<CloudReply> | CloudReply) {
    const sent: CloudRequest[] = [];
    const t: CloudTransport = {
      send: async (req) => {
        sent.push(req);
        return handler(req);
      },
      forget: async () => true,
      mayHaveSession: async () => true,
    };
    return { client: cloudClient(t), sent };
  }
  const askReply = (id = "ask-1"): CloudReply => ({
    status: 200,
    body: { request: { id, revision: 1, expiresAt: T0 + 600_000, kind: "public_post", detail: { action: "chat.link.create", threadId: "cht-1", title: "Restock jasmine rice", includeDetails: false, messages: 12, copiesNewest: 200, linkLastsMs: 7 * DAY } } },
  });
  const decisionReply: CloudReply = { status: 200, body: { decision: { requestId: "ask-1" }, link: { ...linkBody(), url: URL1 } } };

  it("asks with exactly the workspace, the chat and details hidden", async () => {
    const { client, sent } = transport(() => askReply());
    const done = await cloudChatShare(client, "t_1").ask("cht-1", false);
    expect(done).toEqual({ ok: true, value: askOf() });
    expect(sent).toEqual([{ method: "POST", path: "/v1/web/chat-links/ask", body: { shop: "t_1", thread: "cht-1", includeDetails: false } }]);
  });

  it("sends one decision for two presses on the same ask, and answers a third from what it holds", async () => {
    const gate = deferred<CloudReply>();
    const { client, sent } = transport((req) => (req.path.endsWith("/decision") ? gate.promise : askReply()));
    const share = cloudChatShare(client, "t_1");
    const first = share.decide(askOf(), true);
    const second = share.decide(askOf(), true);
    gate.resolve(decisionReply);
    expect(await first).toEqual(await second);
    expect(await share.decide(askOf(), true)).toEqual(await first);
    expect(sent.filter((r) => r.path.endsWith("/decision"))).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ shop: "t_1", approval: "ask-1", seenRevision: 1, approve: true });
  });

  it("holds at most SHARE_ASKS_HELD answers, forgetting the oldest (limit plus one goes to the server again)", async () => {
    const { client, sent } = transport(() => decisionReply);
    const share = cloudChatShare(client, "t_1");
    for (let i = 0; i <= SHARE_ASKS_HELD; i += 1) await share.decide(askOf({ id: `ask-${i}` }), true);
    expect(sent).toHaveLength(SHARE_ASKS_HELD + 1);
    await share.decide(askOf({ id: `ask-${SHARE_ASKS_HELD}` }), true);
    expect(sent).toHaveLength(SHARE_ASKS_HELD + 1);
    await share.decide(askOf({ id: "ask-0" }), true);
    expect(sent).toHaveLength(SHARE_ASKS_HELD + 2);
  });

  it("calls a lost or failed decision unknown, but a lost ask only offline", async () => {
    const { client } = transport((req) => (req.path.endsWith("/decision") ? { error: "offline" } : { error: "offline" }));
    const share = cloudChatShare(client, "t_1");
    expect(await share.decide(askOf(), true)).toEqual({ ok: false, kind: "unknown" });
    expect(await share.ask("cht-1", false)).toEqual({ ok: false, kind: "offline" });
    const broken = cloudChatShare(transport(() => ({ status: 200, body: { decision: {} } })).client, "t_1");
    expect(await broken.decide(askOf(), true)).toEqual({ ok: false, kind: "unknown" });
    const fivexx = cloudChatShare(transport(() => ({ status: 503, body: { error: "chat_links_unavailable" } })).client, "t_1");
    expect(await fivexx.decide(askOf(), true)).toEqual({ ok: false, kind: "unknown" });
  });

  it("names a refusal, keeps an earlier link's id, and reads a 401 or an unknown 403 as the session's end", async () => {
    const answers: CloudReply[] = [
      { status: 409, body: { error: "already_decided", linkId: "lnk-9" } },
      { status: 403, body: { error: "not_yours" } },
      { status: 401, body: { error: "signed_out" } },
      { status: 403, body: { error: "csrf_required" } },
    ];
    const { client } = transport(() => answers.shift()!);
    const share = cloudChatShare(client, "t_1");
    expect(await share.decide(askOf({ id: "a" }), true)).toEqual({ ok: false, kind: "refused", code: "already_decided", linkId: "lnk-9" });
    expect(await share.ask("cht-1", false)).toEqual({ ok: false, kind: "refused", code: "not_yours" });
    expect(await share.ask("cht-1", false)).toEqual({ ok: false, kind: "ended", reason: "signed_out" });
    expect(await share.ask("cht-1", false)).toEqual({ ok: false, kind: "ended", reason: "session_ended" });
  });

  it("lists only the open links on the chat it is asked about", async () => {
    const { client } = transport(() => ({ status: 200, body: { publishing: "on", links: [linkBody("l1"), { ...linkBody("l2"), thread: "cht-2" }] } }));
    expect(await cloudChatShare(client, "t_1").linksOn("cht-1")).toEqual({ ok: true, value: ["l1"] });
  });
});

describe("ShareChatSheet", () => {
  it("asks, then shows exactly what would be shared before anything is decided", async () => {
    const gate = deferred<ShareDone<CloudShareAsk>>();
    const { api, calls } = fakeApi({ ask: () => gate.promise });
    sheet(api);
    expect(phase()).toBe("asking");
    expect(status()).toContain(w.asking);
    await act(async () => gate.resolve({ ok: true, value: askOf({ messages: 250, copiesNewest: 200 }) }));
    expect(phase()).toBe("shown");
    expect(screen.getByTestId("phone-share-title").textContent).toBe("“Restock jasmine rice”");
    expect(screen.getByTestId("phone-share-messages").textContent).toBe("Messages in the link: the newest 200 of 250");
    expect(screen.getByTestId("phone-share-details").textContent).toBe(w.detailsHidden);
    expect(screen.getByText(/It works for 7 days\./)).toBeTruthy();
    expect(calls.decide).toHaveLength(0);
  });

  it("says Link made only once the decision answers with the link, and copies it", async () => {
    const gate = deferred<ShareDone<{ shared: true; link: ReturnType<typeof linkBody>; url: string }>>();
    const { api } = fakeApi({ decide: () => gate.promise });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }));
    sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    expect(screen.queryByText(w.made)).toBeNull();
    expect(screen.queryByTestId("phone-share-url")).toBeNull();
    await act(async () => gate.resolve({ ok: true, value: { shared: true, link: linkBody(), url: URL1 } }));
    expect(phase()).toBe("made");
    expect(screen.getByRole("heading").textContent).toBe(w.made);
    expect(screen.getByTestId<HTMLInputElement>("phone-share-url").value).toBe(URL1);
    fireEvent.click(screen.getByTestId("phone-share-copy"));
    await waitFor(() => expect(status()).toBe(w.copied));
    expect(writeText).toHaveBeenCalledWith(URL1);
  });

  it("decides once for a double press", async () => {
    const gate = deferred<ShareDone<{ shared: true; link: ReturnType<typeof linkBody>; url: string }>>();
    const { api, calls } = fakeApi({ decide: () => gate.promise });
    sheet(api);
    const yes = await screen.findByTestId("phone-share-confirm");
    // Both presses land in one React batch, before the button can show itself busy, so only the sheet's own guard stops the second.
    act(() => {
      yes.click();
      yes.click();
    });
    fireEvent.click(screen.getByTestId("phone-share-decline"));
    await act(async () => gate.resolve({ ok: true, value: { shared: true, link: linkBody(), url: URL1 } }));
    expect(calls.decide).toHaveLength(1);
  });

  it("settles a no and says nothing was shared", async () => {
    const { api, calls } = fakeApi();
    sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-decline"));
    await waitFor(() => expect(phase()).toBe("declined"));
    expect(calls.decide).toEqual([{ ask: askOf(), approve: false }]);
    expect(screen.getByRole("heading").textContent).toBe(w.declined);
  });

  it("shows the earlier answer for already_decided, with and without a link", async () => {
    const { api } = fakeApi({ decide: async () => ({ ok: false, kind: "refused", code: "already_decided", linkId: "lnk-1" }) });
    const first = sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.earlierLink));
    first.unmount();
    const { api: noLink } = fakeApi({ decide: async () => ({ ok: false, kind: "refused", code: "already_decided" }) });
    sheet(noLink);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.earlierNo));
  });

  it("says the chat changed for thread_changed and asks again on the press", async () => {
    const { api, calls } = fakeApi({ decide: async () => ({ ok: false, kind: "refused", code: "thread_changed" }) });
    sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.changed));
    expect(screen.queryByTestId("phone-share-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("phone-share-ask-again"));
    await screen.findByTestId("phone-share-confirm");
    expect(calls.ask).toBe(2);
  });

  it("says a refusal in plain words: one that ends the ask closes the way to it, one that leaves it waiting keeps it", async () => {
    const { api } = fakeApi({ decide: async () => ({ ok: false, kind: "refused", code: "too_many" }) });
    const first = sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.refusal.too_many));
    expect(screen.getByTestId("phone-share-confirm")).toBeTruthy();
    first.unmount();
    const { api: gone } = fakeApi({ ask: async () => ({ ok: false, kind: "refused", code: "thread_not_found" }) });
    sheet(gone);
    await waitFor(() => expect(status()).toBe(w.refusal.thread_not_found));
    expect(screen.queryByTestId("phone-share-ask-again")).toBeNull();
    expect(screen.queryByTestId("phone-share-confirm")).toBeNull();
  });

  it("calls a lost answer unknown, re-reads the open links, and shows a link made by it without saying Link made", async () => {
    const reads: ShareDone<readonly string[]>[] = [{ ok: true, value: ["old"] }, { ok: true, value: ["old", "new"] }];
    const { api, calls } = fakeApi({ decide: async () => ({ ok: false, kind: "unknown" }), links: async () => reads.shift()! });
    sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.earlierLink));
    expect(calls.links).toBe(2);
    expect(screen.queryByText(w.made)).toBeNull();
  });

  it("after a lost answer with no new link, offers the same ask again, which the server settles once", async () => {
    const answers: ShareDone<{ shared: true; link: ReturnType<typeof linkBody>; url: string }>[] = [
      { ok: false, kind: "unknown" },
      { ok: false, kind: "refused", code: "already_decided", linkId: "lnk-1" },
    ];
    const { api, calls } = fakeApi({ decide: async () => answers.shift()! });
    sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.notFound));
    fireEvent.click(screen.getByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.earlierLink));
    expect(calls.decide.map((c) => c.ask.id)).toEqual(["ask-1", "ask-1"]);
  });

  it("stays unknown when the re-read fails, and Check again reads once more", async () => {
    const reads: ShareDone<readonly string[]>[] = [{ ok: true, value: [] }, { ok: false, kind: "failed" }, { ok: true, value: ["new"] }];
    const { api } = fakeApi({ decide: async () => ({ ok: false, kind: "unknown" }), links: async () => reads.shift()! });
    sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.unknown + " "));
    expect(screen.queryByTestId("phone-share-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("phone-share-check"));
    await waitFor(() => expect(status()).toBe(w.earlierLink));
  });

  it("drops a late answer after the sheet closed", async () => {
    const gate = deferred<ShareDone<CloudShareAsk>>();
    const { api } = fakeApi({ ask: () => gate.promise });
    const view = sheet(api);
    fireEvent.click(screen.getByTestId("phone-share-later"));
    view.unmount();
    const spy = vi.spyOn(console, "error");
    await act(async () => gate.resolve({ ok: true, value: askOf() }));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("drops a late decision once the workspace switched, and asks again in the new one", async () => {
    const gate = deferred<ShareDone<{ shared: true; link: ReturnType<typeof linkBody>; url: string }>>();
    const { api, calls } = fakeApi({ decide: () => gate.promise });
    const view = sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(calls.decide).toHaveLength(1));
    view.rerender(<ShareChatSheet chat={{ id: "cht-1", title: "Restock jasmine rice" }} workspace="t_2" api={api} online close={vi.fn()} />);
    await screen.findByTestId("phone-share-confirm");
    await act(async () => gate.resolve({ ok: true, value: { shared: true, link: linkBody(), url: URL1 } }));
    expect(phase()).toBe("shown");
    expect(screen.queryByTestId("phone-share-url")).toBeNull();
    expect(calls.ask).toBe(2);
  });

  it("drops a late ask from the workspace before a switch: the new workspace's ask is the one shown", async () => {
    const first = deferred<ShareDone<CloudShareAsk>>();
    const second = deferred<ShareDone<CloudShareAsk>>();
    const gates = [first, second];
    const { api } = fakeApi({ ask: () => gates.shift()!.promise });
    const view = sheet(api);
    view.rerender(<ShareChatSheet chat={{ id: "cht-1", title: "Restock jasmine rice" }} workspace="t_2" api={api} online close={vi.fn()} />);
    await act(async () => second.resolve({ ok: true, value: askOf({ id: "ask-2", title: "Second workspace" }) }));
    await act(async () => first.resolve({ ok: true, value: askOf({ id: "ask-1", title: "First workspace" }) }));
    expect(screen.getByTestId("phone-share-title").textContent).toBe("“Second workspace”");
  });

  it("hands the session's end to the host and closes", async () => {
    const onSessionEnded = vi.fn();
    const { api } = fakeApi({ ask: async () => ({ ok: false, kind: "ended", reason: "signed_out" }) });
    const { close } = sheet(api, { onSessionEnded });
    await waitFor(() => expect(onSessionEnded).toHaveBeenCalledWith("signed_out"));
    expect(close).toHaveBeenCalled();
  });

  it("asks nothing offline, and says so", async () => {
    const { api, calls } = fakeApi();
    sheet(api, { online: false });
    expect(status()).toBe(w.offline);
    expect(calls.ask).toBe(0);
  });

  it("works by keyboard: focus starts on the sheet, Tab stays inside, Escape closes, and focus goes back to the opener", async () => {
    const { api } = fakeApi();
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const close = vi.fn();
    const view = sheet(api, { close });
    const box = screen.getByTestId("phone-share-sheet");
    expect(document.activeElement).toBe(box);
    const later = screen.getByTestId("phone-share-later");
    const yes = await screen.findByTestId("phone-share-confirm");
    later.focus();
    fireEvent.keyDown(later, { key: "Tab" });
    expect(document.activeElement).toBe(yes);
    fireEvent.keyDown(yes, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(later);
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.getAttribute("data-motion")).toBe("close");
    expect(document.activeElement).toBe(opener);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("blocks Make link and Don't share clicks or Enter during the 250 ms exit slide", async () => {
    const { api, calls } = fakeApi();
    const close = vi.fn();
    const view = sheet(api, { close });
    const confirmBtn = await screen.findByTestId<HTMLButtonElement>("phone-share-confirm");
    const declineBtn = screen.getByTestId<HTMLButtonElement>("phone-share-decline");

    // Start exit slide via Answer later, then dispatch queued clicks and Enter during the 250 ms slide.
    fireEvent.click(screen.getByTestId("phone-share-later"));
    expect(screen.getByTestId("phone-share-sheet").getAttribute("data-motion")).toBe("close");
    expect(confirmBtn.disabled).toBe(true);
    expect(declineBtn.disabled).toBe(true);
    fireEvent.click(confirmBtn);
    fireEvent.keyDown(confirmBtn, { key: "Enter" });
    fireEvent.click(declineBtn);
    fireEvent.keyDown(declineBtn, { key: "Enter" });
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(calls.decide).toHaveLength(0);
    view.unmount();

    // Controlled leaving={true} slide also disables actions and blocks decide().
    const chat = { id: "cht-1", title: "Restock jasmine rice" };
    const controlled = render(<ShareChatSheet chat={chat} workspace="t_1" api={api} online leaving={false} close={vi.fn()} />);
    const confirm2 = await screen.findByTestId<HTMLButtonElement>("phone-share-confirm");
    controlled.rerender(<ShareChatSheet chat={chat} workspace="t_1" api={api} online leaving close={vi.fn()} />);
    expect(confirm2.disabled).toBe(true);
    fireEvent.click(confirm2);
    fireEvent.keyDown(confirm2, { key: "Enter" });
    expect(calls.decide).toHaveLength(0);
    controlled.unmount();
  });
});

describe("CodeRabbit's findings on merged #884", () => {
  it("reads the open links again before a yes when the first read failed, and sends the yes only with that baseline", async () => {
    const reads: ShareDone<readonly string[]>[] = [{ ok: false, kind: "failed" }, { ok: true, value: ["old"] }, { ok: true, value: ["old", "new"] }];
    const { api, calls } = fakeApi({ decide: async () => ({ ok: false, kind: "unknown" }), links: async () => reads.shift()! });
    sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    // The retried baseline ("old") is what the lost answer's re-read compares with, so the new link is found.
    await waitFor(() => expect(status()).toBe(w.earlierLink));
    expect(calls.links).toBe(3);
    expect(calls.decide).toHaveLength(1);
  });

  it("sends no yes when the open links cannot be read before it, says so, and keeps the ask to try again", async () => {
    const reads: ShareDone<readonly string[]>[] = [{ ok: false, kind: "failed" }, { ok: false, kind: "failed" }, { ok: true, value: [] }];
    const { api, calls } = fakeApi({ links: async () => reads.shift()! });
    sheet(api);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(status()).toBe(w.noBaseline));
    expect(calls.decide).toHaveLength(0);
    expect(phase()).toBe("shown");
    fireEvent.click(screen.getByTestId("phone-share-confirm"));
    await waitFor(() => expect(phase()).toBe("made"));
    expect(calls.decide).toHaveLength(1);
  });

  it("ends the session when the baseline retry before a yes answers signed out, and sends no yes", async () => {
    const reads: ShareDone<readonly string[]>[] = [{ ok: false, kind: "failed" }, { ok: false, kind: "ended", reason: "signed_out" }];
    const onSessionEnded = vi.fn();
    const { api, calls } = fakeApi({ links: async () => reads.shift()! });
    const { close } = sheet(api, { onSessionEnded });
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    await waitFor(() => expect(onSessionEnded).toHaveBeenCalledWith("signed_out"));
    expect(close).toHaveBeenCalled();
    expect(calls.decide).toHaveLength(0);
  });

  it("hands focus to the sheet when going offline disables the focused Make link, and the same for Ask again", async () => {
    const { api } = fakeApi();
    const view = sheet(api);
    const yes = await screen.findByTestId("phone-share-confirm");
    yes.focus();
    view.rerender(<ShareChatSheet chat={{ id: "cht-1", title: "Restock jasmine rice" }} workspace="t_1" api={api} online={false} close={vi.fn()} />);
    expect(screen.getByTestId<HTMLButtonElement>("phone-share-confirm").disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByTestId("phone-share-sheet"));
    view.unmount();

    const { api: changed } = fakeApi({ decide: async () => ({ ok: false, kind: "refused", code: "thread_changed" }) });
    const again = sheet(changed);
    fireEvent.click(await screen.findByTestId("phone-share-confirm"));
    const askAgain = await screen.findByTestId("phone-share-ask-again");
    askAgain.focus();
    again.rerender(<ShareChatSheet chat={{ id: "cht-1", title: "Restock jasmine rice" }} workspace="t_1" api={changed} online={false} close={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByTestId("phone-share-sheet"));
  });

  it("says before the yes that a name written on its own may still show with details hidden", async () => {
    const { api } = fakeApi();
    sheet(api);
    await screen.findByTestId("phone-share-confirm");
    expect(screen.getByTestId("phone-share-details").textContent).toBe(
      "Amounts, email addresses, phone numbers and account numbers it recognises are hidden. Other details, such as a number written with spaces, or a name written on its own, may still show.",
    );
  });
});

describe("Share in the drawer's row menu and an open chat (item 331k)", () => {
  function drawDrawer(cloud: CloudChats) {
    const host: MobileHost = { YourMac: NoMac, prefs: createMemoryPrefsStore() };
    render(
      <MobileHostProvider host={host}>
        <Drawer m={m} words={f} chats={[]} cloud={cloud} page={null} now={T0} canStart={false} multi={false} go={vi.fn<(page: Page) => void>()} modal={false} open close={vi.fn()} id="drawer" />
      </MobileHostProvider>,
    );
  }

  it("offers Share on an owner's cloud chat row, naming the chat, and never when share is not given (a helper)", () => {
    const share = vi.fn();
    drawDrawer({ where: "In the cloud", chats: [{ id: "cht-1", title: "Restock jasmine rice" }], share });
    const row = screen.getByTestId("phone-cloud-chat");
    fireEvent.click(within(row).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row).getByRole("button", { name: "Share Restock jasmine rice" }));
    expect(share).toHaveBeenCalledWith({ id: "cht-1", title: "Restock jasmine rice" });
  });

  it("draws no Share for a row with no share callback", () => {
    drawDrawer({ where: "In the cloud", chats: [{ id: "cht-1", title: "Restock jasmine rice" }] });
    expect(screen.queryByTestId("phone-chat-share")).toBeNull();
  });

  function cloudTransport(role: "owner" | "helper") {
    const sent: CloudRequest[] = [];
    const transport: CloudTransport = {
      send: async (r) => {
        sent.push(r);
        const shop = String((r.query?.shop ?? (r.body as { shop?: string } | undefined)?.shop) ?? "t_1");
        switch (`${r.method} ${r.path}`) {
          case "POST /v1/web/shops":
            return { status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role, you: "o-1", ready: true }] } };
          case "GET /v1/web/chat/threads":
            return role === "helper"
              ? { status: 403, body: { error: "owner_only" } }
              : {
                  status: 200,
                  body: {
                    threads: [
                      { id: "cht-1", title: "Restock jasmine rice", createdAt: iso(T0 - 120_000), updatedAt: iso(T0 - 60_000), messageCount: 1 },
                      { id: `cmp-${shop}`, title: "Live", createdAt: iso(T0), updatedAt: iso(T0), messageCount: 1, companion: true, segment: 1 },
                    ],
                  },
                };
          case "GET /v1/web/chat/companion":
            return { status: 200, body: { current: { id: `cmp-${shop}`, segment: 1, companion: true }, earlier: [] } };
          case "GET /v1/web/chat/threads/cmp-t_1":
            return { status: 200, body: { thread: { id: "cmp-t_1" }, messages: [{ id: "m1", from: "buddy", text: "Hello", at: iso(T0) }], next: null } };
          case "GET /v1/web/chat/threads/cht-1":
            return { status: 200, body: { thread: { id: "cht-1" }, messages: [{ id: "m-1", from: "buddy", text: "Rice", at: iso(T0) }], next: null } };
          case "GET /v1/web/feed":
            return { status: 200, body: { posts: [], next: null } };
          case "GET /v1/web/approvals":
            return { status: 200, body: { state: "open", approvals: [] } };
          case "GET /v1/web/chat-links":
            return { status: 200, body: { publishing: "on", links: [] } };
          case "POST /v1/web/chat-links/ask":
            return {
              status: 200,
              body: { request: { id: "ask-1", revision: 1, expiresAt: T0 + 600_000, kind: "public_post", detail: { action: "chat.link.create", threadId: "cht-1", title: "Restock jasmine rice", includeDetails: false, messages: 1, copiesNewest: 200, linkLastsMs: 7 * DAY } } },
            };
          default:
            return { status: 404, body: { error: "not_found" } };
        }
      },
      forget: async () => true,
      mayHaveSession: async () => true,
    };
    return { transport, sent };
  }

  function renderFrame(transport: CloudTransport) {
    const host: MobileHost = { YourMac: NoMac, prefs: createMemoryPrefsStore(), cloud: transport };
    return render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={phoneWords} backend={practiceBackend({ paired: false })} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
  }

  it("opens the same share sheet from the row menu and from the open chat's Share", async () => {
    stubMedia(true);
    const { transport, sent } = cloudTransport("owner");
    renderFrame(transport);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const row = await within(side).findByTestId("phone-cloud-chat");
    fireEvent.click(within(row).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row).getByTestId("phone-chat-share"));
    expect(await screen.findByTestId("phone-share-confirm")).toBeTruthy();
    expect(screen.getByTestId("phone-share-sheet").getAttribute("data-chat")).toBe("cht-1");
    fireEvent.click(screen.getByTestId("phone-share-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-share-sheet")).toBeNull());

    fireEvent.click(within(row).getByRole("button", { name: /^Restock jasmine rice/ }));
    fireEvent.click(await screen.findByTestId("chat-share"));
    expect(await screen.findByTestId("phone-share-confirm")).toBeTruthy();
    expect(screen.getByTestId("phone-share-sheet").getAttribute("data-chat")).toBe("cht-1");
    const asks = sent.filter((r) => r.path === "/v1/web/chat-links/ask");
    expect(asks).toHaveLength(2);
    expect(asks.every((r) => JSON.stringify(r.body) === JSON.stringify({ shop: "t_1", thread: "cht-1", includeDetails: false }))).toBe(true);
  });

  it("never shows Share to a helper", async () => {
    stubMedia(true);
    const { transport, sent } = cloudTransport("helper");
    renderFrame(transport);
    await screen.findByRole("navigation", { name: f["phone.menu"] });
    await waitFor(() => expect(sent.some((r) => r.path === "/v1/web/feed" || r.path === "/v1/web/approvals")).toBe(true));
    expect(screen.queryByTestId("phone-chat-share")).toBeNull();
    expect(screen.queryByTestId("chat-share")).toBeNull();
    expect(sent.some((r) => r.path.startsWith("/v1/web/chat-links"))).toBe(false);
  });
});

