// The phone's workspace reads (item 341e) over a stand-in cloud, through the same host and frame the app runs: a signed-in
// phone with no Mac opens on the Manut tab's lifelong conversation (paged across its segments, with the owner's composer and
// the requests that wait, answered once), the drawer lists the cloud's task chats beside a paired Mac's with where each
// lives, Home shows Manut's updates in the desktop's words, every read that succeeds is kept offline with only the fields
// the offline page draws, a failed read says so with Try again and is never read again by itself, and a 401 ends the session
// the way the account card does, deleting the offline copy.
import { InMemoryApprovalStore, decodeRecord, encodeDecision, encodeRecord, encodeRequest, encodeStanding } from "@manut/approval-core";
import {
  type CloudReply,
  type CloudRequest,
  type CloudTransport,
  type OfflineEntry,
  type OfflineScope,
  type OfflineStore,
  cloudReadsEn as w,
  cloudEn,
  OfflineCopyView,
  offlineEn,
  practiceBackend,
  removeChatEn,
  viewOf,
} from "@manut/mobile-ui";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grantFloor } from "../src/grantFloor";
import { PhoneFrame } from "../src/host";
import { phoneStrings, phoneWords } from "../src/strings";

const s = phoneStrings();
const f = phoneWords.frame;
const T0 = Date.parse("2026-12-05T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

/** A conversation's messages, `m1` to `m<n>`, alternating the owner and Manut, a minute apart from `start`. */
function messages(n: number, start: number, word: string) {
  return Array.from({ length: n }, (_, i) => ({ id: `m${i + 1}`, from: i % 2 === 0 ? "owner" : "buddy", text: `${word} ${i + 1}`, at: iso(start + i * 60_000) }));
}

/** A page of `list` as the API answers one: the newest `limit` before `before`, oldest first, and the id to ask before. */
function pageOf(list: ReturnType<typeof messages>, query: Record<string, string>) {
  const limit = Number(query.limit ?? 50);
  const end = query.before ? list.findIndex((m) => m.id === query.before) : list.length;
  const from = Math.max(0, end - limit);
  const page = list.slice(from, end);
  return { messages: page, next: from > 0 ? page[0]!.id : null };
}

function approval(
  id = "action-1",
  over: { kind?: string; createdAt?: number; text?: string; standing?: Record<string, unknown>; passedOn?: Record<string, unknown> | null } = {},
) {
  const request = {
    id,
    kind: over.kind ?? "reply",
    options: [
      { id: "approve", label: "Approve", effect: "approve" },
      { id: "decline", label: "Decline", effect: "decline" },
    ],
    revision: 2,
    createdAt: over.createdAt ?? T0 - 60_000,
    expiresAt: T0 + 24 * 3600_000,
    detail: {
      actionId: id,
      operationType: over.kind === "money" ? "payment.transfer" : "line.message.push",
      targetResourceId: "bot",
      recipient: "U-1",
      text: over.text ?? "Your order ships tomorrow.",
      payloadHash: "h",
    },
  };
  return {
    taskId: "task-1",
    record: encodeRecord(decodeRecord({ status: over.standing?.state === "decided" ? "decided" : "pending", request })),
    standing: encodeStanding((over.standing ?? { state: "open", reason: "waiting" }) as never),
    ...(over.passedOn ? { passedOn: over.passedOn } : {}),
  };
}

/** The API's side for one workspace, every request written down. */
function cloud(role: "owner" | "helper" = "owner") {
  const sent: CloudRequest[] = [];
  const removalStore = new InMemoryApprovalStore({ now: () => Date.now() });
  const removalThreads = new Map<string, { threadId: string; spent: boolean }>();
  let removalSeq = 0;
  const state = {
    signedIn: true,
    live: messages(4, T0 - 10 * 60_000, "Live"),
    earlier: messages(40, T0 - 100 * 60_000, "Earlier"),
    threads: [
      { id: "cht-1", title: "Restock jasmine rice", createdAt: iso(T0 - 3600_000), updatedAt: iso(T0 - 1800_000), messageCount: 2 },
      { id: "cmp-2", title: "Live 1", createdAt: iso(T0), updatedAt: iso(T0), messageCount: 4, companion: true, segment: 2 },
    ] as Record<string, unknown>[],
    feedStatus: 200,
    threadsStatus: 200,
    // Posts put above the three every feed read has: the morning brief's tests' daily summaries (item 350a).
    feedExtra: [] as Record<string, unknown>[],
    // When set, the feed's answer waits for it, so a test can have the conversation read first.
    feedGate: null as Promise<void> | null,
    // Optional overrides for 342c tests: extra open/recent approvals, custom send handler, and pass-on tracking.
    extraOpen: [] as ReturnType<typeof approval>[],
    recentApprovals: [] as ReturnType<typeof approval>[],
    passedNotes: new Map<string, { by: string; name: string; note: string; at: string }>(),
    sendReply: null as ((r: CloudRequest) => Promise<CloudReply> | CloudReply) | null,
    chatStatus: 200,
    decided: 0,
  };
  const route = async (r: CloudRequest): Promise<CloudReply> => {
    const q = r.query ?? {};
    switch (`${r.method} ${r.path}`) {
      case "POST /v1/web/shops":
        return state.signedIn
          ? { status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role, you: role === "owner" ? "o-1" : "h-1", ready: true }] } }
          : { status: 401, body: { error: "signed_out", emailSignIn: true } };
      case "GET /v1/web/chat/threads":
        if (state.threadsStatus !== 200) return { status: state.threadsStatus, body: { error: "unavailable" } };
        return {
          status: 200,
          body: { threads: state.threads },
        };
      case "GET /v1/web/chat/companion":
        return { status: 200, body: { current: { id: "cmp-2", segment: 2, companion: true }, earlier: [{ id: "cmp-1", segment: 1, companion: true }] } };
      case "GET /v1/web/chat/threads/cmp-2":
        return { status: 200, body: { thread: { id: "cmp-2" }, ...pageOf(state.live, q) } };
      case "GET /v1/web/chat/threads/cmp-1":
        return { status: 200, body: { thread: { id: "cmp-1" }, ...pageOf(state.earlier, q) } };
      case "GET /v1/web/chat/threads/cht-1":
        // A 401 here is the API having ended the person's sign-in, as the feed's below.
        if (state.chatStatus === 401) {
          state.signedIn = false;
          return { status: 401, body: { error: "session_ended" } };
        }
        return { status: 200, body: { thread: { id: "cht-1" }, ...pageOf(messages(2, T0 - 1900_000, "Rice"), q) } };
      case "POST /v1/web/chat/messages": {
        if (state.sendReply) return await state.sendReply(r);
        const body = r.body as { text: string; file?: { name: string; text: string } };
        const n = state.live.length;
        const mine = {
          id: `m${n + 1}`,
          from: "owner",
          text: body.text,
          at: iso(T0 + 60_000),
          seenAt: iso(T0 + 60_500),
          ...(body.file ? { file: { name: body.file.name, chars: [...body.file.text].length } } : {}),
        };
        const answer = { id: `m${n + 2}`, from: "buddy", text: "Done, the order is drafted.", at: iso(T0 + 61_000) };
        state.live = [...state.live, mine, answer];
        return { status: 200, body: { thread: { id: "cmp-2", segment: 2 }, message: mine, answer, costSatang: 12 } };
      }
      case "GET /v1/web/feed":
        // A 401 here is the API having ended the person's sign-in: the next check of the session says signed out.
        if (state.feedStatus === 401) state.signedIn = false;
        if (state.feedStatus !== 200) return { status: state.feedStatus, body: { error: "unauthorized" } };
        return {
          status: 200,
          body: {
            posts: [
              ...state.feedExtra,
              { id: "u3", kind: "night.replied", member: "pim", at: iso(T0 - 5 * 60_000), opens: { routine: "r1" }, params: { count: 3, routineId: "r1" } },
              { id: "u2", kind: "a.kind.from.later", member: "nam", at: iso(T0 - 6 * 60_000), opens: { task: "t" }, params: {} },
              { id: "u1", kind: "job.done", member: "nam", at: iso(T0 - 7 * 60_000), opens: { task: "t" }, params: { taskId: "t" } },
            ],
            next: null,
          },
        };
      case "GET /v1/web/approvals": {
        if (q.state === "recent") return { status: 200, body: { state: "recent", approvals: state.recentApprovals } };
        const open = (state.decided ? [] : [approval()]).concat(state.extraOpen).map((one) => {
          const reqId = (one.record as { request: { id: string } }).request.id;
          const note = state.passedNotes.get(reqId);
          return note ? { ...one, passedOn: note } : one;
        });
        return { status: 200, body: { state: "open", approvals: open } };
      }
      case "POST /v1/web/approvals/action-1/decision":
        state.decided += 1;
        return { status: 200, body: { result: { ok: true }, action: "approved" } };
      case "POST /v1/web/chat/threads/removal": {
        if (role !== "owner") return { status: 403, body: { error: "owner_only" } };
        const body = r.body as { shop: string; id: string; title: string };
        const target = state.threads.find((t) => t.id === body.id && !t.companion);
        if (!target) return { status: 404, body: { error: "thread_not_found" } };
        if (target.title !== body.title) return { status: 409, body: { error: "thread_changed" } };
        const id = `rem-${++removalSeq}`;
        const opened = await removalStore.open({
          id,
          kind: "command",
          options: [
            { id: "remove", label: "Remove conversation", effect: "approve" },
            { id: "keep", label: "Cancel", effect: "decline" },
          ],
          expiresAt: Date.now() + 10 * 60_000,
          detail: { action: "chat.thread.remove", tenant: body.shop, shopName: "Northlight Studio", threadId: body.id, title: body.title },
        });
        if (!opened.ok) return { status: 409, body: { error: "approval_mismatch" } };
        removalThreads.set(id, { threadId: body.id, spent: false });
        return { status: 200, body: { request: encodeRequest(opened.request) } };
      }
      case "POST /v1/web/chat/threads/removal/decision": {
        if (role !== "owner") return { status: 403, body: { error: "owner_only" } };
        const body = r.body as { approval: string; seenRevision: number; approve: boolean };
        const decided = await removalStore.decide(
          { requestId: body.approval, optionId: body.approve ? "remove" : "keep", seenRevision: body.seenRevision, decidedBy: "o-1", role: "owner" },
          { running: {} },
        );
        if (!decided.ok) return { status: 409, body: { error: decided.refused === "expired" ? "approval_expired" : decided.refused } };
        return { status: 200, body: { decision: encodeDecision(decided.decision) } };
      }
      case "POST /v1/web/chat/threads/remove": {
        if (role !== "owner") return { status: 403, body: { error: "owner_only" } };
        const body = r.body as { id: string; approval: string };
        const entry = removalThreads.get(body.approval);
        const rec = await removalStore.get(body.approval);
        if (!entry || entry.threadId !== body.id || !rec || rec.status !== "decided" || rec.decision.optionId !== "remove") {
          return { status: 409, body: { error: "approval_required" } };
        }
        if (entry.spent) return { status: 409, body: { error: "approval_consumed" } };
        entry.spent = true;
        state.threads = state.threads.filter((t) => t.id !== body.id);
        return { status: 200, body: { id: body.id } };
      }
      case "GET /v1/web/chat-links":
        return { status: 200, body: { publishing: "on", links: [] } };
      case "POST /v1/web/chat-links/ask":
        return {
          status: 200,
          body: { request: { id: "share-1", revision: 1, expiresAt: T0 + 600_000, kind: "public_post", detail: { action: "chat.link.create", threadId: "cht-1", title: "Restock jasmine rice", includeDetails: false, messages: 2, copiesNewest: 200, linkLastsMs: 7 * 24 * 3_600_000 } } },
        };
      case "POST /v1/web/sign-out":
        state.signedIn = false;
        return { status: 200, body: { signedOut: true } };
      default: {
        const pass = /^\/v1\/web\/approvals\/([^/]+)\/pass-on$/.exec(r.path);
        if (r.method === "POST" && pass?.[1]) {
          const note = String((r.body as { note?: unknown }).note ?? "");
          state.passedNotes.set(decodeURIComponent(pass[1]), { by: "h-1", name: "Noi", note, at: iso(T0 + 30_000) });
          return { status: 200, body: { passedOn: true } };
        }
        return { status: 404, body: { error: "not_found" } };
      }
    }
  };
  const transport: CloudTransport = {
    send: async (r) => {
      sent.push(r);
      if (r.path === "/v1/web/feed") {
        await Promise.resolve();
        if (state.feedGate) await state.feedGate;
      }
      return route(r);
    },
    forget: async () => ((state.signedIn = false), true),
    mayHaveSession: async () => state.signedIn,
  };
  const paths = () => sent.map((r) => `${r.method} ${r.path}`);
  return { transport, sent, state, paths };
}

/** The offline plugin's rules in memory, switched on, writing down every entry it is handed. */
function copy() {
  const state = { on: true, puts: [] as OfflineEntry[][], scope: null as OfflineScope | null, cleared: 0 };
  const status = async () => ({ ok: true as const, value: { on: state.on, bytes: 0 } });
  const store: OfflineStore = {
    status,
    turnOn: status,
    turnOff: status,
    clear: async () => ((state.cleared += 1), status()),
    clearScope: async (scope) => {
      if (state.scope && state.scope.workspace === scope.workspace && (scope.person === null || state.scope.person === scope.person)) {
        state.cleared += 1;
      }
      return status();
    },
    put: async (scope, entries) => ((state.scope = scope), state.puts.push([...entries]), status()),
    read: async () => ({ ok: true, value: null }),
  };
  return { store, state };
}

function show({ role = "owner", paired = false, feedStatus = 200, threadsStatus = 200 }: { role?: "owner" | "helper"; paired?: boolean; feedStatus?: number; threadsStatus?: number } = {}) {
  const api = cloud(role);
  api.state.feedStatus = feedStatus;
  api.state.threadsStatus = threadsStatus;
  const kept = copy();
  const pretend = practiceBackend({ paired });
  render(<PhoneFrame s={s} words={phoneWords} backend={grantFloor(pretend)} practice={null} cloud={api.transport} offline={kept.store} />);
  return { api, kept };
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Manut tab on a signed-in phone", () => {
  it("opens with no Mac on the lifelong conversation, read across its segments, with Show earlier messages", async () => {
    const { api } = show();
    const thread = await screen.findByTestId("companion-thread");
    // The newest page reaches past the live segment's first message into the one before, with nothing between them.
    expect(await within(thread).findByText("Live 4")).toBeTruthy();
    expect(within(thread).getByText("Earlier 40")).toBeTruthy();
    expect(within(thread).queryByText("Earlier 1")).toBeNull();
    fireEvent.click(within(thread).getByTestId("companion-earlier"));
    expect(await within(thread).findByText("Earlier 1")).toBeTruthy();
    expect(within(thread).queryByTestId("companion-earlier")).toBeNull();
    // Manut's answers are bubbles on the left; the owner's words are on the right.
    expect(within(thread).getByText("Live 2").closest(".pc-bubble")).toBeTruthy();
    expect(within(thread).getByText("Live 1").closest(".pf-you")).toBeTruthy();
    // Every read went through the web routes, none outside them.
    expect(api.sent.every((r) => r.path.startsWith("/v1/web/"))).toBe(true);
  });

  it("sends the owner's words to the conversation, shows Manut's answer inline and shows Seen from seenAt", async () => {
    const { api } = show();
    const thread = await screen.findByTestId("companion-thread");
    await within(thread).findByText("Live 4");
    expect(within(thread).queryByTestId("companion-seen")).toBeNull();
    fireEvent.change(screen.getByLabelText(s.companion.messageLabel), { target: { value: "Order more rice" } });
    fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    expect(await within(thread).findByText("Done, the order is drafted.")).toBeTruthy();
    expect(within(thread).getByText("Order more rice")).toBeTruthy();
    expect(within(thread).getByTestId("companion-seen").textContent).toBe(s.companion.seen);
    const post = api.sent.find((r) => r.path === "/v1/web/chat/messages");
    expect(post?.body).toEqual({ shop: "t_1", thread: "companion", text: "Order more rice" });
  });

  it("shows a waiting request as an ask that settles once through the decision route", async () => {
    const { api } = show();
    const ask = await screen.findByTestId("companion-ask");
    expect(within(ask).getByText("Your order ships tomorrow.")).toBeTruthy();
    fireEvent.click(within(ask).getByRole("button", { name: s.approve }));
    expect(await within(ask).findByText(s.sending)).toBeTruthy();
    // The buttons are gone: the request was answered once, naming the revision the person saw.
    expect(within(ask).queryByRole("button", { name: s.approve })).toBeNull();
    expect(api.state.decided).toBe(1);
    const decision = api.sent.find((r) => r.path.endsWith("/decision"));
    expect(decision?.body).toEqual({ shop: "t_1", optionId: "approve", seenRevision: 2 });
  });

  it("gives a helper the requests and no composer, and asks none of the owner's routes", async () => {
    const { api } = show({ role: "helper" });
    expect(await screen.findByText(s.companion.noOwned)).toBeTruthy();
    // A reply is a kind a helper may decide (approval-core's mayDecide), so its answers are offered.
    expect(within(await screen.findByTestId("companion-ask")).getByRole("button", { name: s.approve })).toBeTruthy();
    expect(screen.queryByLabelText(s.companion.messageLabel)).toBeNull();
    expect(api.paths().some((p) => p.includes("/chat/"))).toBe(false);
  });
});

describe("the chat list", () => {
  it("lists the cloud's task chats beside a paired Mac's, each saying where it lives, and opens one", async () => {
    show({ paired: true });
    // The pretend Mac's chats arrive first; open the drawer once the cloud's have been read.
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const cloudRow = await within(drawer).findByTestId("phone-cloud-chat");
    expect(within(cloudRow).getByText("Restock jasmine rice")).toBeTruthy();
    expect(within(cloudRow).getByText(w.inCloud)).toBeTruthy();
    // The companion's segment is the Manut tab's and not a chat of the list.
    expect(within(drawer).queryByText("Live 1")).toBeNull();
    // With cloud chats beside it, a Mac's chat says which Mac it is on, though there is only one.
    const macRows = await within(drawer).findAllByTestId("phone-chat-item", {}, { timeout: 3000 });
    expect(macRows.length).toBeGreaterThan(0);
    expect(within(macRows[0]!).getByText(/^On /)).toBeTruthy();
    fireEvent.click(within(cloudRow).getByRole("button", { name: /^Restock jasmine rice/ }));
    expect(await within(await screen.findByTestId("cloud-chat")).findByText("Rice 2")).toBeTruthy();
  });

  it("says a failed read of the chats is a failure, not an empty list, and reads again only when pressed", async () => {
    show({ paired: true, threadsStatus: 503 });
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const error = await within(drawer).findByTestId("phone-cloud-chats-error");
    expect(within(error).getByText(w.failed)).toBeTruthy();
    expect(within(drawer).queryByTestId("phone-cloud-chat")).toBeNull();
    fireEvent.click(within(error).getByTestId("phone-cloud-chats-retry"));
    // Still failing: the line stays, which is the same read asked again by hand and answered the same.
    expect(await within(drawer).findByTestId("phone-cloud-chats-error")).toBeTruthy();
  });
});

describe("Home's feed card", () => {
  it("shows Manut's updates in the desktop's words, newest first, leaving out a kind this build cannot say", async () => {
    show();
    await screen.findByTestId("companion-thread");
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    const card = await screen.findByTestId("home-feed");
    const posts = await within(card).findAllByRole("listitem");
    expect(posts.map((p) => p.querySelector(".pf-feed-text > span")?.textContent)).toEqual([
      "Pim answered 3 order questions overnight, under your allowance.",
      "Nam finished a job.",
    ]);
  });
});

describe("Home's Needs you card", () => {
  it("counts a request that waits in the workspace, never says nothing needs the person, and opens the Manut tab", async () => {
    show();
    await screen.findByTestId("companion-ask");
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    const needs = await screen.findByTestId("phone-home-needs");
    expect(needs.getAttribute("data-count")).toBe("1");
    expect(within(needs).getByText("Your order ships tomorrow.")).toBeTruthy();
    expect(screen.queryByTestId("home-clear")).toBeNull();
    // A phone with no Mac has nothing to start a Mac chat with, so Home has no composer pill or line about one.
    expect(screen.queryByTestId("home-composer")).toBeNull();
    expect(screen.queryByTestId("home-composer-reason")).toBeNull();
    fireEvent.click(needs);
    expect(screen.getByTestId("companion-slot").style.display).toBe("contents");
    expect(await screen.findByTestId("companion-thread")).toBeTruthy();
  });
});

describe("the offline copy", () => {
  it("is handed every read that succeeds, with only the fields the offline page draws", async () => {
    const { kept } = show();
    await screen.findByTestId("companion-ask");
    await waitFor(() => expect(kept.state.puts.flat().some((e) => e.kind === "feed")).toBe(true));
    await waitFor(() => expect(kept.state.puts.flat().some((e) => e.kind === "thread" && e.id === "cht-1")).toBe(true));
    const all = kept.state.puts.flat();
    expect(kept.state.scope).toEqual({ person: "o-1", workspace: "t_1" });
    expect(all.some((e) => e.kind === "message" && e.id.startsWith("companion/"))).toBe(true);
    // The ask is kept as its words and a flag; no option id, revision, recipient or link is in anything kept.
    const ask = all.find((e) => e.id === "ask/action-1");
    expect(JSON.parse(ask!.body)).toEqual({ text: "Your order ships tomorrow.", ask: true });
    const text = JSON.stringify(all);
    for (const never of ["optionId", "seenRevision", "approve", "U-1", "routineId", "payloadHash", "opens"]) expect(text).not.toContain(never);
    for (const e of all) expect(Object.keys(JSON.parse(e.body)).every((k) => ["title", "thread", "from", "text", "ask"].includes(k))).toBe(true);
  });
});

describe("a read that fails", () => {
  it("says so in one line with Try again, and is read again only when pressed", async () => {
    const { api } = show();
    api.state.feedStatus = 503;
    await screen.findByTestId("companion-thread");
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    const error = await screen.findByTestId("feed-error");
    expect(within(error).getByText(w.failed)).toBeTruthy();
    const reads = () => api.paths().filter((p) => p === "GET /v1/web/feed").length;
    const before = reads();
    await new Promise((done) => setTimeout(done, 50));
    expect(reads()).toBe(before);
    api.state.feedStatus = 200;
    fireEvent.click(within(error).getByTestId("cloud-read-retry"));
    expect(await screen.findByTestId("feed-list")).toBeTruthy();
    expect(reads()).toBe(before + 1);
  });

  it("ends the session on a 401 the way the account card does, deleting the offline copy", async () => {
    const { api, kept } = show({ feedStatus: 401 });
    // The feed's 401 asks the account to check the session, once; the API says signed out, so the copy goes and, with no
    // Mac, the pairing screen is back with the card offering to sign in.
    await waitFor(() => expect(kept.state.cleared).toBeGreaterThan(0));
    // The jar now says no session, so the check needs no second request to the API (item 341c's `mayHaveSession`).
    expect(api.paths().filter((p) => p === "POST /v1/web/shops")).toHaveLength(1);
    expect(kept.state.cleared).toBe(1);
    expect(await within(await screen.findByTestId("cloud-account")).findByRole("button", { name: cloudEn.start })).toBeTruthy();
    expect(screen.queryByTestId("companion-thread")).toBeNull();
  });
});

/** A daily summary as the feed answers one (item 333b): Manut's words, masked and capped by the API. */
const summary = (id: string, at: number, text: string) => ({ id, kind: "summary", member: "manut", at: iso(at), opens: { page: "team" }, params: { day: "2026-12-04" }, text });
const skipped = (id: string, at: number) => ({ id, kind: "summary.skipped", member: "manut", at: iso(at), opens: { page: "budget" }, params: { reason: "budget_used", month: "2026-12" } });
const BRIEF = "Yesterday Nam answered 12 questions and Pim posted twice. Nothing waits on you.";

describe("the morning brief on Home (item 350a)", () => {
  beforeEach(() => localStorage.clear());

  async function home(extra: Record<string, unknown>[], role: "owner" | "helper" = "owner") {
    const { api, kept } = show({ role });
    api.state.feedExtra = extra;
    // The feed is read once the session is known; open Home once the Manut tab has drawn.
    await screen.findByTestId("companion-thread");
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    await screen.findByTestId("feed-list");
    return { api, kept };
  }

  it("is the deck's first card with its words and time, and opens Manut's updates, where it is the newest line", async () => {
    await home([summary("s-today", Date.now() - 60 * 60_000, BRIEF)]);
    const deck = await screen.findByTestId("home-deck");
    const first = deck.querySelector("li > [data-card]")!;
    expect(first.getAttribute("data-card")).toBe("brief:s-today");
    expect(within(first as HTMLElement).getByText(f["phone.brief"])).toBeTruthy();
    expect(within(first as HTMLElement).getByText(BRIEF)).toBeTruthy();
    expect(first.querySelector(".pf-card-when")?.textContent).toMatch(/today|ago|\d/);
    fireEvent.click(within(first as HTMLElement).getByText(BRIEF));
    expect(document.activeElement?.id).toBe("pf-feed-title");
    const lines = within(screen.getByTestId("feed-list")).getAllByRole("listitem");
    expect(lines[0]!.getAttribute("data-kind")).toBe("summary");
    expect(lines[0]!.textContent).toContain(BRIEF);
  });

  it("is not there with no summary, and the deck is as it was, with no empty card", async () => {
    await home([]);
    expect(screen.queryByTestId("home-deck")).toBeNull();
    expect(document.querySelector("[data-card^='brief']")).toBeNull();
  });

  it("is not a card when the summary was skipped: the budget's line is a plain line of the feed", async () => {
    await home([skipped("k-1", Date.now() - 30 * 60_000), summary("s-old", Date.now() - 20 * 3600_000, BRIEF)]);
    expect(screen.queryByTestId("home-deck")).toBeNull();
    const lines = within(screen.getByTestId("feed-list")).getAllByRole("listitem");
    expect(lines[0]!.getAttribute("data-kind")).toBe("summary.skipped");
    expect(lines[0]!.textContent).toContain("Skipped today's summary: the AI budget is used up.");
  });

  it("leaves a summary older than a day off the deck", async () => {
    await home([summary("s-stale", Date.now() - 26 * 3600_000, BRIEF)]);
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });

  it("is dismissed on this device only, asking nothing of the API, and stays dismissed when Home opens again", async () => {
    const { api } = await home([summary("s-today", Date.now() - 60 * 60_000, BRIEF)]);
    const before = api.sent.length;
    fireEvent.click(await screen.findByTestId("home-card-dismiss-brief:s-today"));
    expect(screen.queryByTestId("home-deck")).toBeNull();
    expect(JSON.parse(localStorage.getItem("manut.brief.dismissed")!)).toEqual(["s-today"]);
    expect(api.sent.length).toBe(before);
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    fireEvent.click(await screen.findByTestId("shell-tab-home"));
    await screen.findByTestId("feed-list");
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });

  it("is never a helper's, even should a feed hand one a summary", async () => {
    await home([summary("s-today", Date.now() - 60 * 60_000, BRIEF)], "helper");
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });

  it("is kept offline as the feed's other posts are, its words only", async () => {
    const { kept } = await home([summary("s-today", Date.now() - 60 * 60_000, BRIEF)]);
    await waitFor(() => expect(kept.state.puts.flat().some((e) => e.id === "s-today")).toBe(true));
    const entry = kept.state.puts.flat().find((e) => e.id === "s-today")!;
    expect(entry.kind).toBe("feed");
    expect(JSON.parse(entry.body)).toEqual({ text: BRIEF, ask: false });
    expect(JSON.stringify(kept.state.puts.flat())).not.toContain("2026-12-04");
  });
});

describe("the morning brief in the Manut thread (item 350a)", () => {
  it("shows once at its time as Manut's message, marked as the daily summary, with nothing to answer", async () => {
    const { api } = show();
    // Between Live 2 (T0 - 9 min) and Live 3 (T0 - 8 min); a repeated post is still drawn once.
    api.state.feedExtra = [summary("s-1", T0 - 8.5 * 60_000, BRIEF), summary("s-1", T0 - 8.5 * 60_000, BRIEF)];
    const thread = await screen.findByTestId("companion-thread");
    const brief = await within(thread).findByTestId("companion-brief");
    expect(within(thread).getAllByTestId("companion-brief")).toHaveLength(1);
    expect(within(brief).getByText(f["phone.briefMark"])).toBeTruthy();
    expect(within(brief).getByText(BRIEF)).toBeTruthy();
    expect(within(brief).queryByRole("button")).toBeNull();
    const order = [...thread.querySelectorAll("[data-message], [data-brief]")].map((el) => el.getAttribute("data-brief") ?? el.textContent);
    const at = order.indexOf("s-1");
    expect(order[at - 1]).toBe("Live 2");
    expect(order[at + 1]).toBe("Live 3");
  });

  it("waits until the person reads back to a summary older than the messages read", async () => {
    const { api } = show();
    api.state.feedExtra = [summary("s-old", T0 - 99.5 * 60_000, BRIEF)];
    const thread = await screen.findByTestId("companion-thread");
    await within(thread).findByText("Live 4");
    expect(within(thread).queryByTestId("companion-brief")).toBeNull();
    fireEvent.click(within(thread).getByTestId("companion-earlier"));
    expect(await within(thread).findByTestId("companion-brief")).toBeTruthy();
  });

  it("scrolls to a summary that arrives after the last message, once the conversation has been read (CodeRabbit, #575)", async () => {
    const scrolls: boolean[] = [];
    const original = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = function (this: HTMLElement) {
      scrolls.push(this.querySelector("[data-brief]") !== null);
    } as typeof HTMLElement.prototype.scrollTo;
    try {
      let release = () => {};
      const { api } = (() => {
        const shown = show();
        shown.api.state.feedGate = new Promise<void>((go) => (release = go));
        return shown;
      })();
      const thread = await screen.findByTestId("companion-thread");
      await within(thread).findByText("Live 4");
      api.state.feedExtra = [summary("s-new", T0 - 1 * 60_000, BRIEF)];
      release();
      await within(thread).findByTestId("companion-brief");
      expect(scrolls.at(-1)).toBe(true);
    } finally {
      HTMLElement.prototype.scrollTo = original;
    }
  });

  it("is not drawn for a helper, whose page has no conversation", async () => {
    const { api } = show({ role: "helper" });
    api.state.feedExtra = [summary("s-1", T0 - 8.5 * 60_000, BRIEF)];
    await screen.findByText(s.companion.noOwned);
    await screen.findByTestId("companion-ask");
    expect(screen.queryByTestId("companion-brief")).toBeNull();
  });
});

describe("item 342c: shared Manut thread and inline approvals on the phone", () => {
  afterEach(() => {
    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
  });

  it("interleaves waiting and recently settled approvals in time order among companion messages", async () => {
    const { api } = show();
    api.state.extraOpen = [approval("action-mid", { createdAt: T0 - 8.5 * 60_000, text: "Approve supplier quote." })];
    api.state.recentApprovals = [
      approval("action-done", {
        createdAt: T0 - 7.5 * 60_000,
        text: "Refunded order #42.",
        standing: {
          state: "decided",
          reason: "decided",
          decision: { requestId: "action-done", optionId: "approve", revision: 2, decidedBy: "o-1", role: "owner", decidedAt: T0 - 7 * 60_000 },
        },
      }),
    ];
    const thread = await screen.findByTestId("companion-thread");
    await within(thread).findByText("Live 4");
    const settled = await within(thread).findByTestId("companion-settled");
    expect(settled.textContent).toContain("Refunded order #42.");
    expect(within(settled).queryByRole("button")).toBeNull();
    const order = [...thread.querySelectorAll("[data-message], [data-ask]")].map(
      (el) => el.getAttribute("data-message") ?? `ask:${el.getAttribute("data-ask")}`,
    );
    expect(order.indexOf("cmp-2/m2")).toBeLessThan(order.indexOf("ask:action-mid"));
    expect(order.indexOf("ask:action-mid")).toBeLessThan(order.indexOf("cmp-2/m3"));
    expect(order.indexOf("cmp-2/m3")).toBeLessThan(order.indexOf("ask:action-done"));
    expect(order.indexOf("ask:action-done")).toBeLessThan(order.indexOf("cmp-2/m4"));
  });

  it("attaches a text file from the + sheet, sends it through the cloud client and displays its file line", async () => {
    const { api } = show();
    const thread = await screen.findByTestId("companion-thread");
    await within(thread).findByText("Live 4");
    fireEvent.click(screen.getByRole("button", { name: s.companion.attach.attach }));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "rice,48\neggs,5" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "prices.csv" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(screen.getByTestId("chat-attached").textContent).toContain("prices.csv");
    fireEvent.change(screen.getByLabelText(s.companion.messageLabel), { target: { value: "Check prices" } });
    fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    const fileLine = await within(thread).findByTestId("companion-file");
    expect(fileLine.textContent).toBe(`prices.csv, ${s.companion.attach.chars(14)}`);
    const post = api.sent.find((r) => r.path === "/v1/web/chat/messages");
    expect(post?.body).toEqual({
      shop: "t_1",
      thread: "companion",
      text: "Check prices",
      file: { name: "prices.csv", text: "rice,48\neggs,5" },
    });
  });

  it("shows honest Sending, Not confirmed and Didn't send receipts and keeps an in-flight send across tab switches", async () => {
    let finish: (reply: CloudReply) => void = () => undefined;
    const { api } = show();
    api.state.sendReply = () => new Promise<CloudReply>((resolve) => (finish = resolve));
    const thread = await screen.findByTestId("companion-thread");
    await within(thread).findByText("Live 4");
    fireEvent.change(screen.getByLabelText(s.companion.messageLabel), { target: { value: "Send while switching" } });
    fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    expect(screen.getByTestId("companion-receipt").textContent).toBe(s.companion.sending);
    // Switch to Home and back while the send is still in flight; the thread stays mounted and keeps the outgoing bubble.
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    expect(screen.getByTestId("companion-slot").style.display).toBe("none");
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    expect(screen.getByTestId("companion-slot").style.display).toBe("contents");
    expect(screen.getByTestId("companion-receipt").textContent).toBe(s.companion.sending);
    await act(async () => finish({ error: "offline" }));
    expect(screen.getByTestId("companion-receipt").textContent).toContain(s.companion.notConfirmed);
    // An unconfirmed (offline) send may already have reached the server, so Try again is not offered.
    expect(screen.queryByTestId("companion-again")).toBeNull();
    // A transient refusal shows Didn't send with Try again; a final refusal after retrying shows Didn't send with no Try again.
    api.state.sendReply = () => ({ status: 503, body: { error: "unavailable" } });
    fireEvent.change(screen.getByLabelText(s.companion.messageLabel), { target: { value: "Retry this one" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    const receipts = screen.getAllByTestId("companion-receipt");
    expect(receipts.at(-1)?.textContent).toContain(s.companion.notSent);
    expect(screen.getByTestId("companion-again")).toBeTruthy();
    api.state.sendReply = () => ({ status: 403, body: { error: "feature_disabled", feature: "buddyChat" } });
    fireEvent.click(screen.getByTestId("companion-again"));
    await waitFor(() => expect(screen.getAllByTestId("companion-receipt").at(-1)?.textContent).toBe(`${s.companion.notSent}. ${s.companion.why.switched_off}`));
    expect(screen.queryByTestId("companion-again")).toBeNull();
  });

  it("lets a helper pass on an owner-only approval with a note, deciding nothing", async () => {
    const { api } = show({ role: "helper" });
    api.state.extraOpen = [approval("action-money", { kind: "money", text: "Pay supplier 12,000 baht." })];
    const form = await screen.findByTestId("companion-pass-on");
    fireEvent.change(within(form).getByLabelText(s.companion.passOnNote("Fon")), { target: { value: "  Please verify invoice.  " } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: s.companion.passOn("Fon") }));
    });
    const passCall = api.sent.find((r) => r.path === "/v1/web/approvals/action-money/pass-on");
    expect(passCall).toEqual({
      method: "POST",
      path: "/v1/web/approvals/action-money/pass-on",
      body: { shop: "t_1", note: "Please verify invoice." },
    });
    expect(api.sent.some((r) => r.path.endsWith("/decision"))).toBe(false);
    expect(await screen.findByText(s.passedOn("Noi", "Please verify invoice."))).toBeTruthy();
  });

  it("renders inline approvals read-only when offline and never allows answering cached asks", async () => {
    const { api, kept } = show();
    const ask = await screen.findByTestId("companion-ask");
    const approveBtn = within(ask).getByRole("button", { name: s.approve });
    expect(approveBtn).toBeTruthy();
    await waitFor(() => expect(kept.state.puts.flat().some((e) => e.id === "ask/action-1")).toBe(true));
    // Going offline while Approve has keyboard focus moves focus to the card before removing the action buttons.
    approveBtn.focus();
    expect(document.activeElement).toBe(approveBtn);
    act(() => {
      Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByTestId("phone-cloud-offline")).toBeTruthy();
    expect(within(ask).queryByRole("button", { name: s.approve })).toBeNull();
    expect(within(ask).queryByRole("button", { name: s.decline })).toBeNull();
    expect(document.activeElement).toBe(ask.querySelector("[data-ask]"));
    expect(api.state.decided).toBe(0);
    // And what the offline copy kept renders read-only with zero answer buttons.
    const view = viewOf({ savedAt: T0, entries: kept.state.puts.flat() });
    const offlineUi = render(<OfflineCopyView view={view} w={offlineEn} now={T0} close={() => undefined} />);
    const cachedFeed = within(offlineUi.container).getByTestId("offline-feed");
    expect(cachedFeed.textContent).toContain("Your order ships tomorrow.");
    expect(cachedFeed.textContent).toContain(offlineEn.askOffline);
    expect(within(cachedFeed).queryByRole("button")).toBeNull();
  });
});

describe("CodeRabbit's findings on #571 (item crfb)", () => {
  it("says the person is signed out where a cloud chat was, when its read ended the session on a phone with a Mac", async () => {
    const { api } = show({ paired: true });
    api.state.chatStatus = 401;
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const cloudRow = await within(drawer).findByTestId("phone-cloud-chat");
    fireEvent.click(within(cloudRow).getByRole("button", { name: /^Restock jasmine rice/ }));
    // The chat's read answered 401 and the account check found the phone signed out: the page says so and is not blank.
    expect(await screen.findByTestId("cloud-signed-out")).toBeTruthy();
    expect(screen.getByText(w.signedOutChat)).toBeTruthy();
  });
});

describe("CodeRabbit's findings on merged #884", () => {
  it("holds a paired Mac's approval back while the share sheet is open, and shows it once sharing closes", async () => {
    const api = cloud("owner");
    // The Mac's link opens only when the test says, so its approval arrives while the share sheet is already open.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const floor = grantFloor(practiceBackend({ paired: true }));
    const backend = { ...floor, connect: async (...args: Parameters<typeof floor.connect>) => { await gate; return floor.connect(...args); } };
    render(<PhoneFrame s={s} words={phoneWords} backend={backend} practice={null} cloud={api.transport} offline={copy().store} />);
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const row = await within(drawer).findByTestId("phone-cloud-chat");
    fireEvent.click(within(row).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row).getByTestId("phone-chat-share"));
    await screen.findByTestId("phone-share-confirm");
    await act(async () => release());
    // The Mac's chat, with its open approval, is on the page behind the share sheet: the approval is the sheet's candidate.
    const thread = await screen.findByTestId("phone-thread", undefined, { timeout: 3000 });
    await waitFor(() => expect(thread.querySelector("[data-ask]")).not.toBeNull(), { timeout: 3000 });
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
    expect(screen.getByTestId("phone-share-sheet")).toBeTruthy();
    fireEvent.click(screen.getByTestId("phone-share-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-share-sheet")).toBeNull());
    expect(await screen.findByTestId("phone-sheet")).toBeTruthy();
  });
});

describe("removing a cloud chat from the drawer (item 339b)", () => {
  it("walks an owner through the 3-step approval sheet, clears the offline copy, and returns from the removed chat", async () => {
    const { api, kept } = show({ paired: true });
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const cloudRow = await within(drawer).findByTestId("phone-cloud-chat");
    fireEvent.click(within(cloudRow).getByRole("button", { name: /^Restock jasmine rice/ }));
    expect(await within(await screen.findByTestId("cloud-chat")).findByText("Rice 2")).toBeTruthy();

    fireEvent.click(await screen.findByTestId("phone-menu"));
    const openDrawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const row = await within(openDrawer).findByTestId("phone-cloud-chat");
    fireEvent.click(within(row).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row).getByTestId("phone-chat-remove"));

    const sheet = await screen.findByTestId("phone-remove-sheet");
    expect(sheet.className).toContain("pf-sheet");
    expect(sheet.className).toContain("mo-fade");
    expect(within(sheet).getByTestId("phone-remove-title").textContent).toContain("Restock jasmine rice");
    const confirm = await within(sheet).findByTestId("phone-remove-confirm");
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(screen.queryByTestId("phone-remove-sheet")).toBeNull();
      expect(screen.queryByTestId("cloud-chat")).toBeNull();
      expect(screen.getByTestId("companion-slot").style.display).toBe("contents");
    });
    expect(await screen.findByTestId("companion-thread")).toBeTruthy();
    expect(kept.state.cleared).toBeGreaterThanOrEqual(1);
    const removalPaths = api.paths().filter((p) => p.includes("/chat/threads/remov"));
    expect(removalPaths).toEqual([
      "POST /v1/web/chat/threads/removal",
      "POST /v1/web/chat/threads/removal/decision",
      "POST /v1/web/chat/threads/remove",
    ]);
    // Re-opening the drawer no longer lists the removed cloud chat.
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const afterDrawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    expect(within(afterDrawer).queryByTestId("phone-cloud-chat")).toBeNull();
    expect(screen.getAllByText(removeChatEn.removed).length).toBeGreaterThan(0);
  });

  it("never renders Remove in the drawer for a helper and hits no removal routes", async () => {
    const { api } = show({ role: "helper" });
    await screen.findByText(s.companion.noOwned);
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    expect(within(drawer).queryByTestId("phone-chat-remove")).toBeNull();
    expect(api.paths().some((p) => p.includes("/removal") || p.endsWith("/remove"))).toBe(false);
  });
});

describe("removing a cloud chat from More (item 339c)", () => {
  it("walks an owner through the 3-step approval sheet from More, clears the offline copy, and removes the row from More and the drawer", async () => {
    const { api, kept } = show({ paired: true });
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    const moreChats = await screen.findByTestId("more-cloud-chats");
    const row = within(moreChats).getByTestId("more-cloud-chat");
    fireEvent.click(within(row).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row).getByTestId("more-chat-remove"));

    const sheet = await screen.findByTestId("phone-remove-sheet");
    expect(sheet.className).toContain("pf-sheet");
    expect(sheet.className).toContain("mo-fade");
    expect(within(sheet).getByTestId("phone-remove-title").textContent).toContain("Restock jasmine rice");
    fireEvent.click(await within(sheet).findByTestId("phone-remove-confirm"));

    await waitFor(() => {
      expect(screen.queryByTestId("phone-remove-sheet")).toBeNull();
      expect(screen.queryByTestId("more-cloud-chats")).toBeNull();
    });
    expect(kept.state.cleared).toBeGreaterThanOrEqual(1);
    expect(api.paths().filter((p) => p.includes("/chat/threads/remov"))).toEqual([
      "POST /v1/web/chat/threads/removal",
      "POST /v1/web/chat/threads/removal/decision",
      "POST /v1/web/chat/threads/remove",
    ]);
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const afterDrawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    expect(within(afterDrawer).queryByTestId("phone-cloud-chat")).toBeNull();
    expect(screen.getAllByText(removeChatEn.removed).length).toBeGreaterThan(0);
  });

  it("never renders cloud chat Remove in More for a helper and hits no removal routes", async () => {
    const { api } = show({ role: "helper" });
    await screen.findByText(s.companion.noOwned);
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    await screen.findByTestId("more-grid");
    expect(screen.queryByTestId("more-cloud-chats")).toBeNull();
    expect(screen.queryByTestId("more-chat-remove")).toBeNull();
    expect(api.paths().some((p) => p.includes("/removal") || p.endsWith("/remove"))).toBe(false);
  });
});

describe("UX H01 (#1150): Thai-first Home chat surface on phone", () => {
  it("renders visible current shop, แชต / งาน / ผลงาน + Code destinations, and returning review route on Home", async () => {
    const { api } = show();
    api.state.extraOpen = [approval("req-home-1", { kind: "message", text: "Reply to Khun Ploy" })];
    fireEvent.click(await screen.findByTestId("shell-tab-home"));

    const surface = await screen.findByTestId("mobile-home-surface");
    expect(surface.getAttribute("data-shop-id")).toBe("t_1");
    expect(screen.getByTestId("mobile-current-shop").textContent).toContain("Northlight Studio");
    expect(screen.getByTestId("mobile-dest-chat").textContent).toBe("แชต");
    expect(screen.getByTestId("mobile-dest-jobs").textContent).toContain("งาน");
    expect(screen.getByTestId("mobile-dest-results").textContent).toContain("ผลงาน");
    expect(screen.getByTestId("mobile-dest-code").textContent).toBe("Code");
    await waitFor(() => expect(screen.getByTestId("mobile-home-surface").getAttribute("data-surface-kind")).toBe("returning"));
    expect(screen.getByTestId("mobile-review-route")).toBeTruthy();
  });
});
