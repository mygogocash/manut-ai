// Buddy's chat on the Connected runtime (item 102l-2; docs/runtime-adapter.md, "Buddy's chat on Connected"), over a stubbed desktop shell
// against an API that answers its chat routes as apps/api does (docs/pilot-api.md, "Chat"). The person owns Northlight Studio. A message in
// Buddy's main chat goes to `POST /v1/chat/messages` with the shop's owner session, exactly `{ text }` (a body with any key beyond
// `thread`, `text`, `note` and `sentOnFrom` is refused, as the API refuses it), and Buddy's answer shows under it;
// the next goes to the conversation the first made; a refused one (60 an hour) is marked "Didn't send" with the reason, and no answer shows.
// One whose answer was lost says that nobody knows, and one that never left this computer that it did not go (item 383c3b).
// Item 383c3c: words typed in any of Manut's boxes are read as a request for the team first (`POST /v1/chat/jobs`, where the API has that on),
// and the line that says who has the work comes under them. A message with anything the box brought in beside them is not.
// Item 383c4a: a chat of Manut's own has what his main chat has: the character he talks as, the team's AI and a picture with a message.
// Item 383c4b: each thing asked of him on Home opens such a chat, made by its first message, and the main chat is not told of it.
// Item 383c4c: Recents and Search's Recent hold the chats alone, so a request that became a job stands there once, as its chat.
// History lists the conversation, and opening it shows both messages, its header saying it is a conversation, not the team's work. It
// runs on the app's own runtime, so the page asks for it (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts): the suite's server is built for the
// mock bridge, which has no Connected.
// Item 102l-6: a conversation's row menu ends with Remove, which asks (naming the conversation and saying it deletes every message in it
// for good): Cancel keeps it and settles no, Remove settles yes and sends `POST /v1/chat/threads/remove` once with exactly `{ id, approval }` and the owner's
// session, a refusal is said in the question and leaves the row. And a conversation of 120 messages opens with the newest 50 and
// Show older, which reads the 50 before the oldest shown, twice, keeping the view where it was.
// Shots: MANUT_SHOTS=<dir> -> connected-chat-{main,answering,given,given-home,home-chat,recents,recents-search,own,own-character,own-narrow,thread,remove-menu,remove,remove-refused,older}.png
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inLanguage, LANGS, type Lang } from "./home-news";
import { homeAsk, openChat, openHistory, ownChatOpen } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS || "";

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

/** The owner session the stubbed API gives Northlight Studio. */
const OWNER_MALI = "mos1.pilot-shop-a";
const CHAT_ID = "cht-000000001-abc-00000001";
/** A conversation the API already holds, of 60 exchanges (120 messages), for Show older. */
const LONG_ID = "cht-000000002-abc-00000002";

type Call = { method?: string; path?: string; search?: string; bearer?: string | null; body?: unknown };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `connected-chat-${name}.png`) });
}

/** The desktop shell stood in the page. Northlight Studio has one task, the team's work, and Buddy's chat on: a message is answered and kept
 *  in a conversation the first message makes, and a message that says "again" is refused as the 61st of the hour, keeping nothing.
 *  `long`: Northlight Studio also holds a conversation of that many exchanges, m1 to m<2n>, "Question k" and "Answer k". A conversation is read a
 *  page at a time as the API reads it (`before`, `limit`, `next`), and removed by `POST /v1/chat/threads/remove` with exactly `{ id, approval }`,
 *  unless the test sets `window.__removal` to the answer to give instead. A message gets no answer while `window.__chatLost` holds the shell's
 *  word for why: "unsent" before the API has it, "offline" once the API has kept it and answered. While `window.__chatJobs` is set, words with
 *  "post" in them are given to Pim, who works on it from then on, and the rest is no request; otherwise the API knows no such route. The
 *  team's AI is the owner's to pick, one of two, and the characters made in the page are kept as the shell keeps them. Every request is kept
 *  on `window.__calls`. */
async function stubShell(page: Page, long = 0, persistThreads = false) {
  await page.addInitScript(
    ({ owner, chatId, longId, long, persistThreads }) => {
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: Call[] };
      w.__calls = [];
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const mali = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
      const task = {
        task: { id: "task-1", title: "Reply to Khun Mali", objective: "Answer her question about delivery", state: "completed", location: "cloud", funding: "cloudBYOK", criteria: [], createdAt: iso(now - 3_600_000), updatedAt: iso(now - 3_000_000), tenantId: mali.id },
        events: [{ seq: 1, kind: "created", at: iso(now - 3_600_000), rev: 1, via: "put" }],
        actions: [],
        attempts: [],
        attemptsTruncated: false,
        drafts: [],
      };
      type Kept = { id: string; from: string; text: string; at: string; stopReason?: string; sentOnFrom?: string; noted?: true; job?: { kind: string; member: string; taskId: string } };
      const persistKey = "__test_stub_threads";
      const storedThreads = persistThreads ? sessionStorage.getItem(persistKey) : null;
      const threads: { id: string; title: string; createdAt: string; updatedAt: string; messages: Kept[] }[] = storedThreads ? JSON.parse(storedThreads) : [];
      const saveThreads = () => {
        if (persistThreads) sessionStorage.setItem(persistKey, JSON.stringify(threads));
      };
      /** The jobs that requests started, each at work since then. */
      const started: unknown[] = [];
      const characters: unknown[] = [];
      const models = [
        { id: "claude-haiku-5-5", inputMicrosUsd: 100_000, outputMicrosUsd: 500_000, inputSatangPerMillion: 350, outputSatangPerMillion: 1750 },
        { id: "claude-sonnet-5-5", inputMicrosUsd: 2_000_000, outputMicrosUsd: 10_000_000, inputSatangPerMillion: 7000, outputSatangPerMillion: 35000 },
      ];
      let model = models[0].id;
      /** The conversation `thread` names, or a new one named by the words. */
      const conversation = (thread: unknown, words: string) => {
        let c = threads.find((x) => x.id === thread);
        if (!c) {
          const at = iso(Date.now());
          const made = threads.filter((x) => x.id !== longId).length;
          c = { id: made ? `${chatId}-${made + 1}` : chatId, title: words.slice(0, 60), createdAt: at, updatedAt: at, messages: [] };
          threads.push(c);
        }
        return c;
      };
      const view = (c: (typeof threads)[number]) => ({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messageCount: c.messages.length });
      if (long) {
        const at = iso(now - 7_200_000);
        const messages = Array.from({ length: long * 2 }, (_, i) => ({ id: `m${i + 1}`, from: i % 2 ? "buddy" : "owner", text: `${i % 2 ? "Answer" : "Question"} ${Math.floor(i / 2) + 1}`, at, ...(i % 2 ? { stopReason: "end_turn" } : {}) }));
        threads.push({ id: longId, title: "Question 1", createdAt: at, updatedAt: at, messages });
      }
      const removals = new Map<string, { request: { id: string; kind: string; revision: number; createdAt: number; expiresAt: number; detail: { action: string; tenant: string; shopName: string; threadId: string; title: string }; options: { id: string; label: string; effect: string }[] }; approve?: boolean; consumed?: boolean }>();
      let n = 0;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++n,
        invoke: async (cmd: string, args: { url?: string; method?: string; bearer?: string | null; body?: string | null; profile?: unknown }) => {
          if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
          if (cmd === "api_session_read") {
            return JSON.stringify({ v: 1, origin: "https://dev.manut.xyz", tenant: "apple:owner-1", deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now });
          }
          if (cmd === "shop_cache_write" || cmd === "shop_cache_read" || cmd === "shop_cache_clear") return null;
          if (cmd === "characters_save") characters.push(args.profile);
          if (cmd === "characters_save" || cmd === "characters_list") return characters;
          if (cmd !== "api_request") return null;
          const url = new URL(String(args.url));
          const body = args.body ? JSON.parse(args.body) : null;
          w.__calls.push({ method: args.method, path: url.pathname, search: url.search, bearer: args.bearer ?? null, body });
          const key = `${args.method} ${url.pathname}`;
          if (key === "GET /v1/shops") return reply(200, { shops: [{ ...mali, role: "owner" }] });
          if (key === "POST /v1/shops/session") {
            if (body?.shop !== mali.id) return reply(404, { error: "not_found" });
            return reply(200, { shop: mali, role: "owner", account: { id: "owner-account-1" }, session: { accessToken: owner, expiresAt: iso(now + 30 * 86_400_000) } });
          }
          if (args.bearer !== owner) return reply(404, { error: "not_found" });
          if (key === "GET /v1/approvals") return reply(200, { state: url.searchParams.get("state"), approvals: [] });
          if (key === "GET /v1/tasks") return reply(200, { tasks: [task, ...started], next: null });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") return reply(200, { tenant: mali.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          // the month's AI budget (item 247b), as apps/api's shop-budget.ts answers it: ฿186 spent of ฿300, and each answer's 3 satang
          if (key === "GET /v1/budget") {
            const spent = 18_600 + 3 * threads.reduce((n, c) => n + c.messages.filter((m) => m.from === "buddy").length, 0);
            return reply(200, { month: "2026-12", capSatang: 30_000, spentSatang: spent, heldSatang: 0, remainingSatang: 30_000 - spent });
          }
          if (key === "POST /v1/chat/messages") {
            // the API takes this long over a message, when a test says so: a model call is seconds, not nothing
            const wait = (window as unknown as { __chatDelay?: number }).__chatDelay;
            if (wait) await new Promise((r) => setTimeout(r, wait));
            // exactly the keys the API takes: `text` always, and the others when there are any
            if (!body || !("text" in body) || !Object.keys(body).every((k) => ["thread", "text", "note", "sentOnFrom", "file", "characterId", "press"].includes(k))) return reply(400, { error: "invalid_request" });
            const lost = (window as unknown as { __chatLost?: "offline" | "unsent" }).__chatLost;
            if (lost === "unsent") throw lost;
            const text = String(body.text ?? "").trim();
            if (/again/i.test(text)) return reply(429, { error: "rate_limited", retryAfter: 1_500, perHour: 60 });
            const c = conversation(body.thread, text);
            const at = iso(Date.now());
            // kept: the words alone, with the title and that a note went with them
            const message = { id: `m${c.messages.length + 1}`, from: "owner", text, at, ...(typeof body.sentOnFrom === "string" ? { sentOnFrom: body.sentOnFrom } : {}), ...(typeof body.note === "string" ? { noted: true as const } : {}) };
            const answer = { id: `m${c.messages.length + 2}`, from: "buddy", text: "Sales were ฿4,250 from 12 orders today.", at, stopReason: "end_turn" };
            c.messages.push(message, answer);
            c.updatedAt = at;
            saveThreads();
            if (lost) throw lost;
            return reply(200, { thread: view(c), message, answer, costSatang: 3 });
          }
          if (key === "POST /v1/chat/jobs") {
            if (!(window as unknown as { __chatJobs?: boolean }).__chatJobs) return reply(404, { error: "not_found" });
            const { thread, ...rest } = body ?? {};
            if (Object.keys(rest).sort().join() !== "expectedShop,requestId,words" || rest.expectedShop !== mali.id) return reply(400, { error: "invalid_request" });
            if (!/\bpost\b/i.test(rest.words)) return reply(200, { unclear: "none", costSatang: 2 });
            const at = iso(Date.now());
            const id = `worker-task-00000000-0000-4000-8000-${String(started.length + 1).padStart(12, "0")}`;
            const job = { kind: "post", member: "pim" };
            const attemptId = `${id}-attempt`;
            started.push({
              task: { id, title: rest.words, objective: "Write a post for the owner to read.", state: "draft", location: "cloud", funding: "cloudBYOK", criteria: [], updatedAt: at, tenantId: mali.id },
              events: [{ seq: 1, kind: "created", at, rev: 1, via: "put" }, { seq: 2, kind: "updated", at, rev: 2, via: `attempt:claim:${attemptId}` }],
              actions: [],
              attempts: [{ id: attemptId, executorId: job.member, fence: "f", leaseUntil: (Date.now() + 300_000) / 1000, inputRevision: "r", maxSteps: 40, deadline: (Date.now() + 1_200_000) / 1000, status: "active", steps: [] }],
              attemptsTruncated: false,
              requests: [],
              drafts: [],
            });
            const c = conversation(thread, rest.words);
            const message = { id: `m${c.messages.length + 1}`, from: "owner", text: rest.words, at };
            const answer = { id: `m${c.messages.length + 2}`, from: "buddy", text: "", at, job: { ...job, taskId: id } };
            c.messages.push(message, answer);
            c.updatedAt = at;
            saveThreads();
            return reply(200, { job, taskId: id, thread: view(c), message, answer, costSatang: 2 });
          }
          if (key === "GET /v1/chat/model") return reply(200, { model, models });
          if (key === "POST /v1/chat/model") {
            if (!body || Object.keys(body).join() !== "model" || !models.some((m) => m.id === body.model)) return reply(400, { error: "unknown_model" });
            model = body.model;
            return reply(200, { model });
          }
          if (key === "GET /v1/chat/threads") return reply(200, { threads: threads.map(view) });
          if (key === "POST /v1/chat/threads/rename") {
            if (!body || Object.keys(body).sort().join() !== "expectedShop,id,title" || body.expectedShop !== mali.id) return reply(400, { error: "invalid_request" });
            const c = threads.find((x) => x.id === body.id);
            if (!c) return reply(404, { error: "thread_not_found" });
            c.title = body.title;
            return reply(200, { thread: { ...view(c), titleCustom: true } });
          }
          if (key === "POST /v1/chat/threads/removal") {
            if (!body || Object.keys(body).sort().join() !== "id,title") return reply(400, { error: "invalid_request" });
            const c = threads.find(x => x.id === body.id);
            if (!c) return reply(404, { error: "thread_not_found" });
            if (c.title !== body.title) return reply(409, { error: "thread_changed" });
            const id = `removal-${removals.size + 1}`;
            const request = { id, kind: "command", revision: 1, createdAt: Date.now(), expiresAt: Date.now() + 600_000,
              detail: { action: "chat.thread.remove", tenant: mali.id, shopName: mali.name, threadId: c.id, title: c.title },
              options: [{ id: "remove", label: "Remove chat", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }] };
            removals.set(id, { request });
            return reply(200, { request });
          }
          if (key === "POST /v1/chat/threads/removal/decision") {
            if (!body || Object.keys(body).sort().join() !== "approval,approve,seenRevision" || typeof body.approve !== "boolean") return reply(400, { error: "invalid_request" });
            const stored = removals.get(body.approval);
            if (!stored) return reply(404, { error: "approval_not_found" });
            if (stored.approve !== undefined) return reply(409, { error: "already_decided" });
            if (body.seenRevision !== stored.request.revision) return reply(409, { error: "changed" });
            if (Date.now() >= stored.request.expiresAt) return reply(410, { error: "approval_expired" });
            stored.approve = body.approve;
            return reply(200, { decision: { requestId: body.approval, seenRevision: body.seenRevision, optionId: body.approve ? "remove" : "keep", role: "owner", decidedBy: "owner-account-1", decidedAt: Date.now() } });
          }
          if (key === "POST /v1/chat/threads/remove") {
            if (!body || Object.keys(body).sort().join() !== "approval,id") return reply(400, { error: "invalid_request" });
            const refusal = (window as unknown as { __removal?: { status: number; json: unknown } }).__removal;
            if (refusal) return reply(refusal.status, refusal.json);
            const stored = removals.get(body.approval);
            if (!stored) return reply(404, { error: "approval_not_found" });
            if (stored.request.detail.threadId !== body.id) return reply(409, { error: "approval_mismatch" });
            if (stored.consumed) return reply(409, { error: "approval_consumed" });
            if (Date.now() >= stored.request.expiresAt) return reply(410, { error: "approval_expired" });
            if (stored.approve !== true) return reply(409, { error: stored.approve === false ? "approval_declined" : "approval_required" });
            const at = threads.findIndex(x => x.id === body.id);
            if (at < 0) return reply(404, { error: "thread_not_found" });
            stored.consumed = true;
            threads.splice(at, 1);
            return reply(200, { id: body.id });
          }
          const one = /^\/v1\/chat\/threads\/([^/]+)$/.exec(url.pathname);
          if (args.method === "GET" && one) {
            const c = threads.find((x) => x.id === decodeURIComponent(one[1]));
            if (!c) return reply(404, { error: "thread_not_found" });
            // a page as the API gives it: the newest `limit` messages, or the `limit` before `before`, oldest first, and `next` is the id of the
            // oldest message in the page when older ones remain
            const before = url.searchParams.get("before");
            const limit = Number(url.searchParams.get("limit") ?? 50);
            const earlier = c.messages.filter((m) => before === null || Number(m.id.slice(1)) < Number(before.slice(1)));
            const shown = earlier.slice(-limit);
            return reply(200, { thread: view(c), messages: shown, next: earlier.length > limit ? shown[0].id : null });
          }
          return reply(404, { error: "not_found" });
        },
      };
    },
    { owner: OWNER_MALI, chatId: CHAT_ID, longId: LONG_ID, long, persistThreads },
  );
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: Call[] }).__calls);

test("a message to Manut goes to the shop's chat with its owner session, Manut answers, and a refused one is marked not sent", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  // The owner's box names the model the API holds (the team's menu, item 238ib; connected-model.spec.ts), and never says a model is missing
  await expect(page.getByTestId("composer")).toBeVisible();
  await expect(page.getByTestId("model-label")).toHaveText("claude-haiku-5-5");
  await expect(page.getByTestId("chat-no-model")).toHaveCount(0);

  await page.getByTestId("composer").fill("How were sales today?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "Sales were ฿4,250 from 12 orders today." })).toBeVisible();
  await expect(page.getByTestId("chat-no-model")).toHaveCount(0);

  await page.getByTestId("composer").fill("And again?");
  await page.getByTestId("send").click();
  const refused = page.getByTestId("bubble-user").filter({ hasText: "And again?" });
  await expect(refused.locator(".msg-err")).toContainText("Didn't send · Manut takes at most 60 messages an hour. Try again at");
  // no second answer came for it
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
  await shot(page, "main");
  // Try again puts the words back in the box for its own Send (item 324): nothing goes again by itself
  await refused.getByTestId("bubble-retry").click();
  await expect(page.getByTestId("composer")).toHaveValue("And again?");
  await expect(page.getByTestId("composer")).toBeFocused();

  const sent = (await calls(page)).filter((c) => c.method === "POST" && c.path === "/v1/chat/messages");
  expect(sent.map((c) => [c.bearer, c.body])).toEqual([
    [OWNER_MALI, { text: "How were sales today?" }],
    [OWNER_MALI, { thread: CHAT_ID, text: "And again?" }],
  ]);
});

test("a message whose answer was lost says that nobody knows, one that never left says it did not go, and neither goes again by itself (item 383c3b)", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  const lose = (how: "offline" | "unsent" | undefined) => page.evaluate((how) => void ((window as unknown as { __chatLost?: string }).__chatLost = how), how);
  const say = async (text: string) => {
    await page.getByTestId("composer").fill(text);
    await page.getByTestId("send").click();
    return page.getByTestId("bubble-user").filter({ hasText: text });
  };
  const posted = async () => (await calls(page)).filter((c) => c.method === "POST" && c.path === "/v1/chat/messages").length;

  // The API has the message and its answer, and the answer never came back.
  await lose("offline");
  const unknown = await say("How were sales today?");
  await expect(unknown.locator(".msg-err > span")).toHaveText("No answer came back, so it is not known whether Manut got this. It was not sent again.");
  await expect(page.getByTestId("typing")).toHaveCount(0);
  await expect(page.getByTestId("bubble-bot")).toHaveCount(0);
  await shot(page, "not-known");
  // Try again is the person's to press, and puts the words back in the box for its own Send
  await unknown.getByTestId("bubble-retry").click();
  await expect(page.getByTestId("composer")).toHaveValue("How were sales today?");
  await expect(page.getByTestId("composer")).toBeFocused();
  expect(await posted()).toBe(1);

  // This one never reached the API.
  await lose("unsent");
  const unsent = await say("And yesterday?");
  await expect(unsent.locator(".msg-err > span")).toHaveText("Didn't send · Offline: the Manut AI API cannot be reached.");
  expect(await posted()).toBe(2);

  await lose(undefined);
  const went = await say("And last week?");
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "Sales were ฿4,250 from 12 orders today." })).toBeVisible();
  await expect(went.locator(".msg-err")).toHaveCount(0);
  expect(await posted()).toBe(3);
});

/** Opens the app over an API that reads requests. */
async function openWithRequests(page: Page) {
  await stubShell(page);
  await page.addInitScript(() => {
    (window as unknown as { __chatJobs: boolean }).__chatJobs = true;
  });
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
}
const posted = async (page: Page, path: string) => (await calls(page)).filter((c) => c.method === "POST" && c.path === path);
/** What the page asked the API to read as a request, and what it sent to Manut as a message, in order. */
const requests = async (page: Page) => (await posted(page, "/v1/chat/jobs")).map((c) => c.body as { requestId: string; expectedShop: string; words: string; thread?: string });
const messages = async (page: Page) => (await posted(page, "/v1/chat/messages")).map((c) => c.body);
/** What the open chat shows, top to bottom: the person's words, who was asked, and Manut's answers. */
const read = (page: Page) =>
  page.locator('[data-testid="bubble-user"], [data-testid="given-to"], [data-testid="bubble-bot"]').evaluateAll((all) => all.map((el) => (el.querySelector(".b") ?? el).textContent?.trim()));

test("a request typed to Manut goes to a member, whose line comes under it; what is no request is answered, and Regenerate asks Manut alone (item 383c3c)", async ({ page }) => {
  await openWithRequests(page);
  await openChat(page, "buddy", "Manut");
  await page.getByTestId("composer").fill("Write a post about our rain jackets");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("given-to")).toHaveText("Manut gave this to Pim");
  // nobody answers in words, so the line is what a person who listens hears of it
  await expect(page.getByTestId("answer-said")).toHaveText("Manut gave this to Pim");
  await expect(page.getByTestId("given-says")).toHaveText("Pim is working on it");
  await expect(page.getByTestId("typing")).toHaveCount(0);
  await expect(page.getByTestId("bubble-bot")).toHaveCount(0);
  await expect(page.getByTestId("composer")).toHaveValue("");
  if (SHOTS) await page.waitForTimeout(500);
  await shot(page, "given");

  await page.getByTestId("composer").fill("How were sales today?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
  expect(await read(page)).toEqual(["Write a post about our rain jackets", "Manut gave this to Pim", "How were sales today?", expect.stringContaining("Sales were ฿4,250 from 12 orders today.")]);
  const [first, second] = await requests(page);
  expect(first).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), expectedShop: "pilot:shop-a", words: "Write a post about our rain jackets" });
  expect(second).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), expectedShop: "pilot:shop-a", words: "How were sales today?", thread: CHAT_ID });
  expect(await messages(page)).toEqual([{ thread: CHAT_ID, text: "How were sales today?", press: second.requestId }]);

  // the same words again are no new request: they were read once, and are asked of Manut again
  await page.getByTestId("bubble-bot").hover();
  await page.getByTestId("bubble-regenerate").click();
  await expect.poll(async () => (await messages(page)).length).toBe(2);
  expect((await messages(page))[1]).toEqual({ thread: CHAT_ID, text: "How were sales today?" });
  expect(await requests(page)).toHaveLength(2);
  expect((await calls(page)).filter((c) => /\/v1\/chat\/(jobs|messages)$/.test(c.path!)).every((c) => c.bearer === OWNER_MALI)).toBe(true);
});

test("a request may be typed in any of Manut's boxes: on Home with either key, after ./chat, and in the chat that opened (item 383c3c)", async ({ page }) => {
  await openWithRequests(page);
  // staying on Home: the words open a chat of their own (item 383c4b), and Open shows it
  await homeAsk(page).fill("Write a post about umbrellas");
  await homeAsk(page).press("ControlOrMeta+Enter");
  await expect(page.getByTestId("home-started")).toContainText("Sent to Manut: Write a post about umbrellas");
  if (SHOTS) await page.waitForTimeout(500);
  await shot(page, "given-home");
  await page.getByTestId("home-started-open").click();
  await expect.poll(() => read(page)).toEqual(["Write a post about umbrellas", "Manut gave this to Pim"]);
  // going to the chat with what was typed
  await page.getByTestId("menu-new").click();
  await homeAsk(page).fill("Write a post about boots");
  await homeAsk(page).press("Enter");
  await expect.poll(() => read(page)).toEqual(["Write a post about boots", "Manut gave this to Pim"]);
  // another chat of its own, from the chat's box
  await page.getByTestId("composer").fill("./chat Write a post about scarves");
  await page.getByTestId("composer").press("Enter");
  await expect.poll(() => read(page)).toEqual(["Write a post about scarves", "Manut gave this to Pim"]);
  // and from the box of the chat that opened
  await page.getByTestId("composer").fill("Write a post about gloves");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("given-to")).toHaveCount(2);
  // there too an answer is asked for again of Manut alone, and ./chat makes another chat
  await page.getByTestId("composer").fill("How were sales today?");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
  await page.getByTestId("bubble-bot").hover();
  await page.getByTestId("bubble-regenerate").click();
  await expect.poll(async () => (await messages(page)).length).toBe(2);
  await page.getByTestId("composer").fill("./chat Write a post about hats");
  await page.getByTestId("composer").press("Enter");
  await expect.poll(() => read(page)).toEqual(["Write a post about hats", "Manut gave this to Pim"]);
  const asked = await requests(page);
  expect(asked.map((r) => [r.words, r.thread])).toEqual([
    ["Write a post about umbrellas", undefined],
    ["Write a post about boots", undefined],
    ["Write a post about scarves", undefined],
    ["Write a post about gloves", `${CHAT_ID}-3`],
    ["How were sales today?", `${CHAT_ID}-3`],
    ["Write a post about hats", undefined],
  ]);
  expect(await messages(page)).toEqual([
    { thread: `${CHAT_ID}-3`, text: "How were sales today?", press: asked[4].requestId },
    { thread: `${CHAT_ID}-3`, text: "How were sales today?" },
  ]);
});

test("what a box brings in beside the typed words is never read as a request, in the main chat, in a chat of its own and on Home (item 383c3c)", async ({ page }) => {
  /** Answers the message of the open chat that has `words` in it, found in the chat: its quote goes in front of what is typed next. */
  const replyTo = async (words: string) => {
    await page.getByTestId("composer").press("ControlOrMeta+f");
    await page.getByTestId("chat-find-input").fill(words);
    await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");
    await page.getByTestId("chat-find-reply").click();
    await expect(page.getByTestId("reply-dest-excerpt")).toContainText(words);
  };
  await openWithRequests(page);
  await openChat(page, "buddy", "Manut");
  await page.getByTestId("composer").fill("Write a post about umbrellas");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("given-to")).toHaveCount(1);
  await replyTo("a post about umbrellas");
  await page.getByTestId("composer").fill("Who did this?");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);

  await page.getByTestId("composer").fill("./chat Write a post about scarves");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("thread-chat").getByTestId("given-to")).toHaveCount(1);
  await replyTo("a post about scarves");
  await page.getByTestId("composer").fill("And this?");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);

  await page.getByTestId("menu-new").click();
  // a note on words selected somewhere, put above Home's box as a selection's own button puts it
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/chat/box/carry.ts" as string)) as { carry(key: string, chip: unknown): void; noteChip(selection: string, note: string, scope: object): unknown };
    mod.carry("home", mod.noteChip("Write a post about boots", "Ton said so", {}));
  });
  await homeAsk(page).fill("Is this right?");
  await homeAsk(page).press("Enter");
  await expect(page.getByTestId("bubble-user")).toContainText("Is this right?");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);

  expect((await requests(page)).map((r) => r.words)).toEqual(["Write a post about umbrellas", "Write a post about scarves"]);
  expect(await messages(page)).toEqual([
    { thread: CHAT_ID, text: "> Write a post about umbrellas\n\nWho did this?" },
    { thread: `${CHAT_ID}-2`, text: "> Write a post about scarves\n\nAnd this?" },
    { text: "> Write a post about boots\nNote: Ton said so\n\nIs this right?" },
  ]);
});

test("each thing asked of Manut on Home is a chat of its own: named in Recents, open with the keyboard in its box, kept by the service from its first message, and none of them in his main chat (item 383c4b)", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  /** How a row is drawn, once a change of its colour is over. */
  const look = (row: Locator) =>
    row.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined)));
      const { backgroundColor, fontWeight } = getComputedStyle(el);
      return { backgroundColor, fontWeight };
    });
  const lit = await look(page.getByTestId("menu-new"));
  const open = page.locator('[data-testid="menu-recent"][aria-current="page"]');
  const asks = ["How were sales today?", "Which of these sold best this week?"];
  for (const words of asks) {
    await homeAsk(page).fill(words);
    await homeAsk(page).press("Enter");
    const chat = await ownChatOpen(page, words);
    await expect(chat.getByTestId("bubble-user")).toContainText(words);
    await expect(chat.getByTestId("bubble-bot")).toHaveCount(1);
    await expect(open).toHaveText(words);
    await expect(page.getByTestId("composer")).toBeFocused();
    if (words === asks[1]) {
      // its row looks as the row of an open page does, and no other row does, with the mouse on none of them
      await page.mouse.move(640, 500);
      expect(await look(open)).toEqual(lit);
      expect(await look(page.getByTestId("menu-recent").filter({ hasText: asks[0] }))).not.toEqual(lit);
      if (SHOTS) await page.waitForTimeout(500);
      await shot(page, "home-chat");
      // what is typed next goes to the chat that is open
      await page.getByTestId("composer").fill("And last week?");
      await page.getByTestId("composer").press("Enter");
      await expect(chat.getByTestId("bubble-bot")).toHaveCount(2);
    }
    await page.getByTestId("menu-new").click();
    await expect(open).toHaveCount(0);
  }
  expect(await messages(page)).toEqual([{ text: asks[0] }, { text: asks[1] }, { thread: `${CHAT_ID}-2`, text: "And last week?" }]);

  // his main chat holds none of it, and is one press away
  await page.getByTestId("menu-manut").click();
  await expect(page.getByTestId("header")).toBeVisible();
  await expect(page.getByTestId("composer")).toBeFocused();
  await expect(page.getByTestId("bubble-user")).toHaveCount(0);
  // a chat is where it was left
  await page.getByTestId("sidebar").getByTestId("menu-recent").filter({ hasText: asks[0] }).click();
  await ownChatOpen(page, asks[0]);
  await expect.poll(() => read(page)).toEqual([asks[0], expect.stringContaining("Sales were ฿4,250 from 12 orders today.")]);
});

test("a request that became a job stands in Recents once, as the chat it was asked in; Search's Recent has it once too, and a typed word still finds the job (item 383c4c)", async ({ page }) => {
  await openWithRequests(page);
  /** The titles of the team's work that the page has been given beside the chats: without them there would be nothing to leave out. */
  const teamWork = () =>
    page.evaluate(async () => {
      const m = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { getState(): { threads: Record<string, { title: string; kind?: string }[]> } } };
      return (m.getStore().getState().threads.buddy ?? []).filter((r) => r.kind === "task").map((r) => r.title).sort();
    });
  const recents = page.getByTestId("sidebar").getByTestId("menu-recent");
  // the workspace has a job and no chat yet
  await expect.poll(teamWork).toEqual(["Reply to Khun Mali"]);
  await expect(page.getByTestId("menu-chats-empty")).toHaveText("No chats yet. New chat starts one.");
  await expect(recents).toHaveCount(0);

  const words = "Write a post about umbrellas";
  await homeAsk(page).fill(words);
  await homeAsk(page).press("Enter");
  const chat = await ownChatOpen(page, words);
  await expect(chat.getByTestId("given-says")).toHaveText("Pim is working on it");
  await expect.poll(teamWork).toEqual(["Reply to Khun Mali", words]);
  await expect(recents).toHaveText([words]);
  await expect(recents).toHaveAttribute("aria-current", "page");
  if (SHOTS) await page.waitForTimeout(500);
  await shot(page, "recents");

  await page.getByTestId("menu-search").click();
  const rows = page.getByTestId("palette").getByTestId("palette-row");
  await expect(page.getByTestId("palette-group-recent").getByTestId("palette-row")).toHaveCount(1);
  await expect(page.getByTestId("palette-group-recent").getByTestId("palette-row")).toContainText(words);
  if (SHOTS) await page.waitForTimeout(500);
  await shot(page, "recents-search");
  // typed, the words find the chat and the job that came of it, and an older job is found by its own
  await page.getByTestId("palette-input").fill("umbrellas");
  await expect(rows.filter({ hasText: words })).toHaveCount(2);
  await page.getByTestId("palette-input").fill("Khun Mali");
  await rows.filter({ hasText: "Reply to Khun Mali" }).click();
  await expect(page.getByTestId("canvas")).toContainText("Reply to Khun Mali");
});

/** Makes a character of the workspace and presses their row in the side menu: Manut's main chat opens, and he talks as them from then on. */
async function talkAs(page: Page, name: string): Promise<{ id: string; role: string }> {
  const made = await page.evaluate(async (name) => {
    const mod = (await import(/* @vite-ignore */ "/src/runtime/characters.ts" as string)) as {
      draftFromPreset(p: string): object;
      saveCharacter(shop: string, d: object): Promise<{ character: { id: string; role: string } }>;
    };
    return (await mod.saveCharacter("pilot:shop-a", { ...mod.draftFromPreset("sales_closer"), name })).character;
  }, name);
  await page.getByTestId(`menu-character-${made.id}`).click();
  return made;
}

test("a chat of Manut's own has what his main chat has: who he talks as, the team's AI and a picture with a message; the team's work has none of them (item 383c4a)", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  const fah = await talkAs(page, "Fah");
  await expect(page.getByTestId("header").getByTestId("head-char-badge")).toHaveText("Fah");
  await expect(page.getByTestId("model-label")).toHaveText("claude-haiku-5-5");
  // `./chat` alone opens a chat of its own with nothing in it yet
  await page.getByTestId("composer").fill("./chat ");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("thread-empty")).toBeVisible();

  const name = page.getByTestId("thread-header").getByTestId("head-char-badge");
  await expect(name).toHaveText("Fah");
  await name.click();
  await expect(page.getByTestId("char-inspector")).toContainText(fah.role);
  if (SHOTS) await page.waitForTimeout(500);
  await shot(page, "own-character");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("char-inspector")).toHaveCount(0);
  await expect(name).toBeFocused();

  await expect(page.getByTestId("model-label")).toHaveText("claude-haiku-5-5");
  await page.getByTestId("model-pill").click();
  await page.getByTestId("model-opt").filter({ hasText: "claude-sonnet-5-5" }).click();
  await expect(page.getByTestId("model-label")).toHaveText("claude-sonnet-5-5");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("model-pop")).toHaveCount(0);

  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const g = canvas.getContext("2d")!;
    for (const [colour, x, y, w, h] of [["#e9e2d6", 0, 0, 320, 240], ["#5a7d8c", 40, 60, 70, 130], ["#c98a4b", 125, 60, 70, 130], ["#7a2a48", 210, 60, 70, 130]] as const) {
      g.fillStyle = colour;
      g.fillRect(x, y, w, h);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.getByTestId("attach-file-input").setInputFiles({ name: "rain-jackets.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") });
  await expect(page.getByTestId("attach-chip")).toHaveAttribute("data-name", "rain-jackets.png");
  await page.getByTestId("composer").fill("Which of these sold best today?");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
  await expect(page.getByTestId("attach-chip")).toHaveCount(0);
  expect(await messages(page)).toEqual([
    { text: "Which of these sold best today?", file: { name: "rain-jackets.png", mediaType: "image/png", data: picture }, characterId: fah.id },
  ]);
  if (SHOTS) await page.waitForTimeout(500);
  await shot(page, "own");

  // the AI was picked for the team, so his main chat names it too
  await page.getByTestId("thread-back").click();
  await expect(page.getByTestId("header")).toBeVisible();
  await expect(page.getByTestId("model-label")).toHaveText("claude-sonnet-5-5");
  expect((await posted(page, "/v1/chat/model")).map((c) => [c.bearer, c.body])).toEqual([[OWNER_MALI, { model: "claude-sonnet-5-5" }]]);

  // The team's work is listed beside the chats only where the person had pinned it (item 383c4c). It opens there as it did, and takes no
  // message: nothing that goes with one is offered.
  const job = page.getByTestId("sidebar").getByTestId("menu-recent").filter({ hasText: "Reply to Khun Mali" });
  await expect(job).toHaveCount(0);
  await page.evaluate(async () => {
    const rows = (await import(/* @vite-ignore */ "/src/sidebar/rows.ts" as string)) as { markRow(key: string, action: { do: "pin" }): void; threadRowKey(bot: string, thread: string): string };
    rows.markRow(rows.threadRowKey("buddy", "task-1"), { do: "pin" });
  });
  await job.click();
  await expect(page.getByTestId("thread-kind")).toHaveText("Team's work");
  for (const id of ["head-char-badge", "model-pill", "attach"]) await expect(page.getByTestId(id), id).toHaveCount(0);
});

test("the longest name a character may have is whole in a header with room, and on one line that gives way with the title in the smallest window, in every language (item 383c4a)", async ({ page }) => {
  await openWithRequests(page);
  const fah = await talkAs(page, "Fah from the front counter upstairs, every other day".slice(0, 48));
  /** What stands out of the header or over the part before it, and how wide the name, its face and the chat's title are drawn. */
  const drawn = (header: string) =>
    page.getByTestId(header).evaluate((el) => {
      const { top, bottom, right } = el.getBoundingClientRect();
      const parts = [...el.children].map((part) => ({ name: part.className, box: part.getBoundingClientRect() }));
      const wide = (selector: string) => Math.round(el.querySelector(selector)?.getBoundingClientRect().width ?? 0);
      const name = el.querySelector(".head-char-n")!;
      return {
        out: parts.filter(({ box }, i) => box.top < top || box.bottom > bottom || box.right > right || (i > 0 && box.left < parts[i - 1].box.right)).map((part) => part.name),
        whole: name.scrollWidth <= name.clientWidth,
        pill: wide(".head-char-pill"),
        face: wide(".head-char-pill > :first-child"),
        title: wide(".th-head-title"),
      };
    });
  const inWindow = async (header: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    const all: Record<string, Awaited<ReturnType<typeof drawn>>> = {};
    for (const lang of Object.keys(LANGS) as Lang[]) {
      await inLanguage(page, lang);
      all[lang] = await drawn(header);
      expect(all[lang], `${header} ${width} ${lang}`).toMatchObject({ out: [], face: 18 });
    }
    return Object.values(all);
  };
  await expect(page.getByTestId("header").getByTestId("head-char-badge")).toBeVisible();
  expect((await inWindow("header", 1280, 880)).every((h) => h.whole)).toBe(true);
  await inWindow("header", 900, 600); // the smallest window the app has (tauri.conf.json)

  await page.getByTestId("composer").fill("./chat Which of these sold best?");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
  expect((await inWindow("thread-header", 1280, 880)).every((h) => h.whole)).toBe(true);

  // Give a post to Pim in a long-titled chat (with Manut as Manut so the request goes to Pim), then put the 48-char
  // character back on so the header draws the long title, badge, 48-char pill, cost, two overlapping faces and "...".
  await page.getByTestId("menu-manut").click();
  await expect(page.getByTestId("header")).toBeVisible();
  await page.getByTestId("composer").fill("./chat Write a post on which of these sold best today, and what should we order before the weekend?");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("thread-title")).toHaveText(/sold best today/);
  await expect(page.getByTestId("given-line")).toHaveCount(1);
  await expect(page.getByTestId("thread-face-pim")).toBeVisible();
  // Put the 48-char character back on without leaving this chat.
  await page.evaluate(async (id) => {
    const chars = (await import(/* @vite-ignore */ "/src/runtime/characters.ts" as string)) as {
      setActiveCharacterId(shop: string, charId: string | null): void;
    };
    chars.setActiveCharacterId("pilot:shop-a", id);
  }, fah.id);
  await expect(page.getByTestId("thread-header").getByTestId("head-char-badge")).toBeVisible();
  // both give way, and neither goes: a dozen letters of each are there to read
  for (const h of await inWindow("thread-header", 900, 600)) {
    expect(h.whole).toBe(false);
    expect(h.pill).toBeGreaterThanOrEqual(120);
    expect(h.title).toBeGreaterThanOrEqual(100);
  }
  if (SHOTS) await page.waitForTimeout(300);
  await shot(page, "own-narrow");
});

test("a chat's header has the title left, overlapping 28px faces and ... menu with in-place rename right (item 383c4d)", async ({ page }) => {
  await openWithRequests(page);

  // Start a chat from Home that gives a post to Pim so two overlapping faces sit in the header.
  await homeAsk(page).fill("Write a post for Friday's bakery specials");
  await homeAsk(page).press("Enter");
  await ownChatOpen(page, /Friday's bakery specials/);
  await expect(page.getByTestId("given-line")).toHaveCount(1);
  await expect(page.getByTestId("thread-kind")).toHaveCount(0);
  await expect(page.getByTestId("thread-header").locator(".th-head-sep")).toHaveCount(0);

  // Two overlapping 28px face buttons (Manut + Pim), overlapping by 4px so 24px of Manut's face is unobstructed.
  const manutFace = await page.getByTestId("thread-back").boundingBox();
  const pimFace = await page.getByTestId("thread-face-pim").boundingBox();
  expect(manutFace).not.toBeNull();
  expect(pimFace).not.toBeNull();
  expect(Math.round(manutFace!.width)).toBe(28);
  expect(Math.round(manutFace!.height)).toBe(28);
  expect(Math.round(pimFace!.width)).toBe(28);
  expect(Math.round(pimFace!.height)).toBe(28);
  expect(Math.round(manutFace!.x + manutFace!.width - pimFace!.x)).toBe(4);
  if (SHOTS) await page.waitForTimeout(300);
  await shot(page, "header-faces");

  // Pressing Pim's face opens Pim's page with a way back to this chat that restores focus onto Pim's face.
  await page.getByTestId("thread-face-pim").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  await page.getByTestId("member-back").click();
  await ownChatOpen(page, /Friday's bakery specials/);
  await expect(page.getByTestId("thread-face-pim")).toBeFocused();

  // "..." opens the row menu inside the window: Pin puts it in Pinned, Rename edits in place with Escape/Enter keyboard support.
  await page.getByTestId("thread-more").click();
  await expect(page.getByTestId("row-menu")).toBeVisible();
  const menuBox = await page.getByTestId("row-menu").boundingBox();
  expect(menuBox).not.toBeNull();
  expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(1280);
  if (SHOTS) await page.waitForTimeout(300);
  await shot(page, "header-menu");
  await page.getByTestId("row-pin").click();
  await expect(page.getByTestId("menu-pinned")).toContainText("Friday's bakery specials");

  await page.getByTestId("thread-more").click();
  await page.getByTestId("row-rename").click();
  const input = page.getByTestId("row-rename-input");
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(page.getByTestId("thread-more")).toBeFocused();

  await page.getByTestId("thread-more").click();
  await page.getByTestId("row-rename").click();
  await input.fill("Friday bread post");
  await input.press("Enter");
  await expect(page.getByTestId("thread-title")).toHaveText("Friday bread post");
  await expect(page.getByTestId("menu-pinned")).toContainText("Friday bread post");
  await expect(page.getByTestId("thread-more")).toBeFocused();

  // Manut's face keeps thread-back and leads to his main chat.
  await page.getByTestId("thread-back").click();
  await expect(page.getByTestId("header")).toBeVisible();
});

test("while the API works on an answer the chat shows Manut writing, the line then says how long it took, and a refused message is no failed turn", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  await expect(page.getByTestId("menu-budget")).toHaveText("฿186 of ฿300");
  await page.evaluate(() => {
    (window as unknown as { __chatDelay: number }).__chatDelay = 1_500;
  });

  await page.getByTestId("composer").fill("How were sales today?");
  await page.getByTestId("send").click();
  // the message is on its way and no turn is said yet: Buddy's typing bubble shows, and no line says anything ran
  await expect(page.getByTestId("typing")).toBeVisible();
  await expect(page.getByTestId("activity")).toHaveCount(0);
  await expect(page.getByTestId("bubble-bot")).toHaveCount(0);
  // the person's own words are above it, in view
  await expect(page.getByTestId("bubble-user").filter({ hasText: "How were sales today?" })).toBeInViewport();
  // for the picture only: the message's own arrival has settled
  if (SHOTS) await page.waitForTimeout(500);
  await shot(page, "answering");
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "Sales were ฿4,250 from 12 orders today." })).toBeVisible();
  await expect(page.getByTestId("typing")).toHaveCount(0);
  // the turn began when the message went, so its line counts the second and a half the API took
  await expect(page.getByTestId("activity")).toContainText(/Worked for [12]s/);
  // what the answer cost, as the API priced it (item 247): at the end of its line, and the chat's tally in the header's cost line
  await expect(page.getByTestId("activity-text")).toHaveText(/ · ฿0\.03$/);
  await expect(page.getByTestId("head-cost")).toHaveText("Since opened: ฿0.03");
  // and the side menu's budget pill, read from the API's month with the owner's session and read again once the turn cost something
  // (item 247b)
  await expect(page.getByTestId("menu-budget")).toHaveText("฿186.03 of ฿300");
  expect((await calls(page)).filter((c) => c.path === "/v1/budget").every((c) => c.method === "GET" && c.bearer === OWNER_MALI)).toBe(true);

  await page.getByTestId("composer").fill("And again?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("typing")).toBeVisible();
  const refused = page.getByTestId("bubble-user").filter({ hasText: "And again?" });
  await expect(refused.locator(".msg-err")).toContainText("Didn't send · Manut takes at most 60 messages an hour.");
  // the bubble goes with the refusal, and nothing says a turn failed: the one line is the first answer's
  await expect(page.getByTestId("typing")).toHaveCount(0);
  await expect(page.getByTestId("activity")).toHaveCount(1);
  await expect(page.locator('[data-testid="activity"][data-state="error"]')).toHaveCount(0);
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
});

test("History lists the conversation, which opens with both messages and says it is a conversation", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  await page.getByTestId("composer").fill("How were sales today?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);

  await openHistory(page);
  const row = page.getByTestId("history-row").filter({ hasText: "How were sales today?" });
  await expect(row).toBeVisible();
  // the team's work is listed once, as its job, apart from the conversation
  await expect(page.getByTestId("history-row").filter({ hasText: "Reply to Khun Mali" })).toBeVisible();
  await row.click();
  await expect(page.getByTestId("thread-chat")).toBeVisible();
  // chats no longer carry a "Chat" pill now that Recents holds chats alone (item 383c4d)
  await expect(page.getByTestId("thread-kind")).toHaveCount(0);
  await expect(page.getByTestId("thread-chat").getByTestId("bubble-user").filter({ hasText: "How were sales today?" })).toBeVisible();
  await expect(page.getByTestId("thread-chat").getByTestId("bubble-bot").filter({ hasText: "Sales were ฿4,250 from 12 orders today." })).toBeVisible();
  await shot(page, "thread");

  const reads = (await calls(page)).filter((c) => c.method === "GET" && c.path === `/v1/chat/threads/${CHAT_ID}`);
  expect(reads.map((c) => c.bearer)).toEqual([OWNER_MALI]);
});

/** Opens the row of `title` in History. */
async function openFromHistory(page: Page, title: string) {
  await openHistory(page);
  await page.getByTestId("history-row").filter({ hasText: title }).click();
  await expect(page.getByTestId("thread-chat")).toBeVisible();
}

const removals = async (page: Page) => (await calls(page)).filter((c) => c.method === "POST" && c.path === "/v1/chat/threads/remove");

test("Remove opens an approval: Cancel settles no and keeps it; the confirmation settles yes and consumes it", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  await page.getByTestId("composer").fill("How were sales today?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
  await openFromHistory(page, "How were sales today?");

  // the row in the sidebar's chats: its menu has its own choices, then Delete… after a divider (item 323)
  const recent = page.getByTestId("sidebar").locator(".rec-li").filter({ hasText: "How were sales today?" });
  await recent.hover();
  await recent.getByTestId("row-more").click();
  const menu = page.getByTestId("row-menu");
  await expect(menu.getByTestId("row-pin")).toBeVisible();
  await expect(menu.getByTestId("row-remove")).toHaveText("Delete…");
  if (SHOTS) await page.waitForTimeout(500);
  await shot(page, "remove-menu");
  await menu.getByTestId("row-remove").click();

  // the question names the conversation and says what a removal does; Cancel holds the focus
  const ask = page.getByTestId("remove-conversation");
  await expect(ask).toBeVisible();
  await expect(menu).toHaveCount(0);
  await expect(ask.getByTestId("remove-title")).toHaveText("Remove this chat?");
  await expect(ask.getByTestId("remove-name")).toHaveText("“How were sales today?”");
  await expect(ask.getByTestId("remove-body")).toHaveText("This deletes every message in it for good. It cannot be taken back.");
  await expect(ask.getByTestId("remove-cancel")).toBeFocused();
  await expect(ask.getByTestId("remove-yes")).toHaveText("Remove chat");
  // for the picture only: the question fades in, and the shot should be of the settled card
  if (SHOTS) await page.waitForTimeout(700);
  await shot(page, "remove");

  // The question opens at once and the request that names it follows about ten milliseconds later, which a fast machine's checks above
  // outrun. So wait for that one request to be recorded, then hold it to exactly the words below, as before.
  await expect.poll(async () => (await calls(page)).filter(c => c.path === "/v1/chat/threads/removal").length).toBe(1);
  expect((await calls(page)).filter(c => c.path === "/v1/chat/threads/removal").map(c => [c.bearer, c.body])).toEqual([[OWNER_MALI, { id: CHAT_ID, title: "How were sales today?" }]]);
  expect((await calls(page)).filter(c => c.path === "/v1/chat/threads/removal/decision")).toEqual([]);
  expect(await removals(page)).toEqual([]);
  // Cancel, Escape and a press outside each settle no, and the conversation stays open.
  await ask.getByTestId("remove-cancel").click();
  await expect(ask).toHaveCount(0);
  await recent.hover();
  await recent.getByTestId("row-more").click();
  await page.getByTestId("row-menu").getByTestId("row-remove").click();
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await recent.hover();
  await recent.getByTestId("row-more").click();
  await page.getByTestId("row-menu").getByTestId("row-remove").click();
  await page.getByTestId("remove-veil").click({ position: { x: 4, y: 4 } });
  await expect(ask).toHaveCount(0);
  expect(await removals(page)).toEqual([]);
  await expect(page.getByTestId("thread-chat")).toBeVisible();
  await expect(recent).toBeVisible();

  const no = (await calls(page)).filter(c => c.path === "/v1/chat/threads/removal/decision");
  expect(no.map(c => c.body)).toEqual([1, 2, 3].map(i => ({ approval: `removal-${i}`, seenRevision: 1, approve: false })));
  // Only the confirmation's press schedules deletion with an 8-second Undo toast, then settles yes and consumes that approval.
  await recent.hover();
  await recent.getByTestId("row-more").click();
  await page.getByTestId("row-menu").getByTestId("row-remove").click();
  await ask.getByTestId("remove-yes").click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId("thread-chat")).toHaveCount(0);
  await expect(page.getByTestId("sidebar").locator(".rec-li").filter({ hasText: "How were sales today?" })).toHaveCount(0);
  await expect(page.getByTestId("toasts")).toContainText("Chat deleted");
  expect(await removals(page)).toEqual([]);
  await expect.poll(async () => (await removals(page)).length, { timeout: 12_000 }).toBe(1);
  expect((await removals(page)).map((c) => [c.bearer, c.body])).toEqual([[OWNER_MALI, { id: CHAT_ID, approval: "removal-4" }]]);
  expect((await calls(page)).filter(c => c.path === "/v1/chat/threads/removal/decision").at(-1)?.body).toEqual({ approval: "removal-4", seenRevision: 1, approve: true });
  await openHistory(page);
  await expect(page.getByTestId("history-row").filter({ hasText: "How were sales today?" })).toHaveCount(0);
  // the team's work is still listed, and nothing else was sent to the chat's removal
  await expect(page.getByTestId("history-row").filter({ hasText: "Reply to Khun Mali" })).toBeVisible();
  expect((await removals(page)).length).toBe(1);
});

test("a refused removal is said in the question and leaves the row; the team's work offers no Remove", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  await page.getByTestId("composer").fill("How were sales today?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
  await openHistory(page);
  const row = page.locator(".hist-li").filter({ has: page.getByTestId("history-row").filter({ hasText: "How were sales today?" }) });
  await expect(row).toBeVisible();

  // the shop says only its owner may remove it, whatever the app thought
  await page.evaluate(() => {
    (window as unknown as { __removal: unknown }).__removal = { status: 403, json: { error: "owner_only" } };
  });
  await row.hover();
  await row.getByTestId("row-more").click();
  await page.getByTestId("row-menu").getByTestId("row-remove").click();
  const ask = page.getByTestId("remove-conversation");
  await ask.getByTestId("remove-yes").click();
  await expect(ask).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId("toasts")).toContainText("Chat deleted");
  await expect.poll(async () => (await removals(page)).length, { timeout: 12_000 }).toBe(1);
  await expect(row).toBeVisible();
  await expect(page.getByTestId("toasts")).toContainText("Only Fon can remove chats at Northlight Studio.");
  if (SHOTS) await page.waitForTimeout(700);
  await shot(page, "remove-refused");

  // the team's work, a job of its own, has no row menu at all, so no Remove
  const work = page.locator(".hist-li").filter({ hasText: "Reply to Khun Mali" });
  await expect(work).toBeVisible();
  await expect(work.getByTestId("row-more")).toHaveCount(0);
});

test("a conversation of 120 messages opens with the newest 50, and Show older reads the 50 before, twice, keeping the view where it was", async ({ page }) => {
  await stubShell(page, 60);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openFromHistory(page, "Question 1");
  const chat = page.getByTestId("thread-chat");
  const bubbles = chat.getByTestId("bubble-user");
  // the newest 50 messages are 25 exchanges: Question 36 to 60
  await expect(bubbles).toHaveCount(25);
  await expect(chat.getByTestId("bubble-bot")).toHaveCount(25);
  await expect(bubbles.first()).toContainText("Question 36");
  const reads = async () => (await calls(page)).filter((c) => c.method === "GET" && c.path === `/v1/chat/threads/${LONG_ID}`);
  expect((await reads()).length).toBe(1);

  // Show older is the first thing in the column, which opens at its bottom
  const column = page.getByTestId("timeline");
  await column.evaluate((el) => (el.scrollTop = 0));
  const older = chat.getByTestId("chat-older");
  await expect(older.getByTestId("chat-older-show")).toHaveText("Show older");
  await expect(older).toBeInViewport();
  await shot(page, "older");
  const y = async () => (await bubbles.filter({ hasText: /^Question 36/ }).first().boundingBox())!.y;
  const before = await y();

  await older.getByTestId("chat-older-show").click();
  await expect(bubbles).toHaveCount(50);
  await expect(chat.getByTestId("bubble-bot")).toHaveCount(50);
  // the 50 before are above, in order, and what was at the top is where it was
  await expect(bubbles.first()).toContainText("Question 11");
  await expect(older).toBeVisible();
  expect(Math.abs((await y()) - before)).toBeLessThan(3);
  // older messages are not new ones: the pill that brings the person back to the bottom counts none
  await expect(page.getByTestId("jump-bottom")).toHaveAttribute("data-new", "0");

  // back at the top, where the button is (the press kept the first message in place, so the button is far above it now)
  await column.evaluate((el) => (el.scrollTop = 0));
  const again = await y();
  await older.getByTestId("chat-older-show").click();
  await expect(bubbles).toHaveCount(60);
  await expect(bubbles.first()).toContainText("Question 1");
  // the first message is shown: nothing is left to ask for, and its line is gone from above, yet the view is where it was
  await expect(older).toHaveCount(0);
  expect(Math.abs((await y()) - again)).toBeLessThan(3);

  // two reads after the open, each the page before the oldest shown, with the owner's session
  expect((await reads()).map((c) => [c.bearer, c.search])).toEqual([
    [OWNER_MALI, ""],
    [OWNER_MALI, "?before=m71&limit=50"],
    [OWNER_MALI, "?before=m21&limit=50"],
  ]);
});

// Item 238j4 (docs/buddy-files.md, "The desktop"): a picture or a PDF goes to Manut on Connected. Under a held one the box says what is
// written in it is not hidden; the message goes with exactly `{ name, mediaType, data }` and the line goes with the chip; a type the API does
// not take (an SVG) is refused in words and nothing is posted.
const PNG = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "media", "chart.png"));
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

async function pick(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  // Manut's box has one row to offer (Files), so the button opens the chooser itself and there is no menu
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("attach").click();
  await (await chooser).setFiles(files);
}

test("a picture or a PDF held in the box says what is written in it is not hidden, and goes as the message's file", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  const note = page.getByTestId("attach-note");
  await expect(note).toHaveCount(0);
  // a text file reads as words and is masked as words: no line for it
  await pick(page, [{ name: "prices.csv", mimeType: "text/csv", buffer: Buffer.from("rice,48\n") }]);
  await expect(page.getByTestId("attach-chips")).toBeVisible();
  await expect(note).toHaveCount(0);
  await page.getByTestId("attach-chips").getByRole("button", { name: /remove/i }).first().click();
  await pick(page, [{ name: "receipt.png", mimeType: "image/png", buffer: PNG }]);
  await expect(note).toHaveText("Manut reads pictures and PDFs as they are: anything written in them is not hidden.");
  await shot(page, "attach-picture");
  await page.getByTestId("composer").fill("What is this?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "Sales were" })).toBeVisible();
  await expect(note).toHaveCount(0);
  await pick(page, [{ name: "quote.pdf", mimeType: "application/pdf", buffer: PDF }]);
  await expect(note).toBeVisible();
  await page.getByTestId("composer").fill("And this?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot")).toHaveCount(2);
  const sent = (await calls(page)).filter((c) => c.method === "POST" && c.path === "/v1/chat/messages").map((c) => c.body as { text: string; thread?: string; file: { name: string; mediaType: string; data: string } });
  expect(sent.map((b) => [b.text, b.file.name, b.file.mediaType, Object.keys(b.file).sort()])).toEqual([
    ["What is this?", "receipt.png", "image/png", ["data", "mediaType", "name"]],
    ["And this?", "quote.pdf", "application/pdf", ["data", "mediaType", "name"]],
  ]);
  expect(sent[0]!.file.data).toBe(PNG.toString("base64"));
  expect(sent[1]!.file.data).toBe(PDF.toString("base64"));
});

test("a picture of a type the API does not take is refused in words and nothing is posted", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  await pick(page, [{ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>') }]);
  await page.getByTestId("composer").fill("Read the logo");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("attach-error").or(page.locator(".msg-err"))).toContainText("Manut can read text files, PNG, JPEG and WebP pictures, and PDFs, not logo.svg, so nothing was sent.");
  await shot(page, "attach-refused");
  expect((await calls(page)).filter((c) => c.path === "/v1/chat/messages")).toEqual([]);
});

test("when a message with a file is refused by the service, Try again brings both the words and the file back (item 383c4a)", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  // `./chat` opens a chat of Manut's own; "again" makes the stub return a confirmed 429 refusal.
  await page.getByTestId("composer").fill("./chat ");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("thread-empty")).toBeVisible();

  await pick(page, [{ name: "prices.csv", mimeType: "text/csv", buffer: Buffer.from("rice,48\n") }]);
  await expect(page.getByTestId("attach-chip")).toHaveAttribute("data-name", "prices.csv");
  await page.getByTestId("composer").fill("Check prices again");
  await page.getByTestId("send").click();

  const refused = page.getByTestId("bubble-user").filter({ hasText: "Check prices again" });
  await expect(refused.locator(".msg-err")).toContainText("Didn't send");
  await expect(page.getByTestId("attach-chip")).toHaveCount(0);

  await refused.getByTestId("bubble-retry").click();
  await expect(page.getByTestId("composer")).toHaveValue("Check prices again");
  await expect(page.getByTestId("attach-chip")).toHaveAttribute("data-name", "prices.csv");
});

test("a restart reopens the chat of its own the person was in (with its draft), and falls back to Home when gone or in another workspace (item 383c4e)", async ({ page }) => {
  // Seed a persistent chat (`LONG_ID`, 2 exchanges) on the stubbed service so it survives a page reload.
  await stubShell(page, 2);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();

  // Open the chat from Recents and type an unsent draft.
  await page.getByTestId("sidebar").getByTestId("menu-recent").filter({ hasText: "Question 1" }).click();
  await ownChatOpen(page, "Question 1");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(2);
  await page.getByTestId("composer").fill("Remember to ask about Friday stock");

  // Wait for the debounced restart snapshot to record the open thread id and draft.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const raw = localStorage.getItem("manut.resume");
        return raw ? JSON.parse(raw) : null;
      }),
    )
    .toMatchObject({ bot: "buddy", view: "chat", thread: LONG_ID, shop: "pilot:shop-a" });

  // Reload: comes straight back to Long conversation with its messages and unsent draft.
  await page.reload();
  await ownChatOpen(page, "Question 1");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(2);
  await expect(page.getByTestId("composer")).toHaveValue("Remember to ask about Friday stock");
  await shot(page, "restart-own-chat");

  // If the saved chat belongs to another workspace or no longer exists, restart opens Home instead.
  // Set via addInitScript so beforeunload from the live page cannot overwrite the simulated restart snapshot.
  await page.addInitScript(() => {
    const mode = sessionStorage.getItem("__test_resume_override");
    if (!mode) return;
    sessionStorage.removeItem("__test_resume_override");
    const raw = localStorage.getItem("manut.resume");
    if (!raw) return;
    const snap = JSON.parse(raw);
    if (mode === "other-shop") snap.shop = "pilot:shop-other";
    if (mode === "gone-thread") {
      snap.shop = "pilot:shop-a";
      snap.view = "chat";
      snap.bot = "buddy";
      snap.thread = "cht-000000009-abc-99999999";
    }
    sessionStorage.setItem("__test_resume_before_at", String(typeof snap.at === "number" ? snap.at : 0));
    localStorage.setItem("manut.resume", JSON.stringify(snap));
  });
  // `resumeBoot` writes a strictly newer `at` only once `init()` finishes the restore decision and calls `markResumed()`.
  const waitRestoreSettled = () =>
    expect
      .poll(() =>
        page.evaluate(() => {
          const before = Number(sessionStorage.getItem("__test_resume_before_at") ?? "0");
          const raw = localStorage.getItem("manut.resume");
          const snap = raw ? (JSON.parse(raw) as { at?: number }) : null;
          return typeof snap?.at === "number" && snap.at > before;
        }),
      )
      .toBe(true);

  await page.evaluate(() => sessionStorage.setItem("__test_resume_override", "other-shop"));
  await page.reload();
  await waitRestoreSettled();
  await expect(page.getByTestId("page-home")).toBeVisible();
  await expect(page.getByTestId("thread-chat")).toHaveCount(0);

  await page.evaluate(() => sessionStorage.setItem("__test_resume_override", "gone-thread"));
  await page.reload();
  await waitRestoreSettled();
  await expect(page.getByTestId("page-home")).toBeVisible();
  await expect(page.getByTestId("thread-chat")).toHaveCount(0);
});

test("a brand-new Home ask canonicalizes its prepared id to the durable server id on restart with its unsent draft intact (item 383c4e)", async ({ page }) => {
  await stubShell(page, 0, true);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();

  await homeAsk(page).fill("How were sales today?");
  await homeAsk(page).press("Enter");
  await ownChatOpen(page, "How were sales today?");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);

  await page.getByTestId("composer").fill("Check afternoon orders");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const raw = localStorage.getItem("manut.resume");
        return raw ? JSON.parse(raw) : null;
      }),
    )
    .toMatchObject({
      bot: "buddy",
      view: "chat",
      shop: "pilot:shop-a",
      thread: CHAT_ID,
      drafts: { [`fold:buddy:${CHAT_ID}`]: "Check afternoon orders" },
    });

  const savedKeys = await page.evaluate(() => {
    const raw = localStorage.getItem("manut.resume");
    const snap = raw ? (JSON.parse(raw) as { drafts?: Record<string, string> }) : null;
    return Object.keys(snap?.drafts ?? {});
  });
  expect(savedKeys.some((k) => k.includes("chat-new-"))).toBe(false);

  await page.reload();
  await ownChatOpen(page, "How were sales today?");
  await expect(page.getByTestId("bubble-bot")).toHaveCount(1);
  await expect(page.getByTestId("composer")).toHaveValue("Check afternoon orders");
});
