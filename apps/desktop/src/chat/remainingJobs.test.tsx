// @vitest-environment jsdom
// Tests for item 383k (one message asking for several jobs):
// - 5-locale copy parity and wording hygiene (`remainingJobsCopy.ts`)
// - `readPress` / `ChatPresses` decoding `remaining` on `given` and `several_blocked`, old-server fallback to `talk`,
//   and isolated retry-safe `requestId` per explicit `onlyJob`
// - `RemainingJobsCard` rendering started summary, waiting parts with explicit Start, blocked parts with plain reasons,
//   same-tick double-click guard, UNCONFIRMED pinning, non-OpError masking, dismiss, shop isolation, and CSS hygiene
// - `BuddyChat` + `createStore` end-to-end flow: start job 1 -> show remaining card -> start job 2 -> attach job 2's
//   given row without dropping it -> clear card cleanly on completion, shop switch, newer message, or reload.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, type Lang } from "../i18n";
import type { OpMap, RemainingJobItem, ShopRow } from "../lib/protocol";
import { BuddyChat, CHAT_MESSAGES_PATH, type ChatLink } from "../runtime/http/chat";
import { CHAT_JOBS_PATH, ChatPresses, readPress } from "../runtime/http/chatAsk";
import type { ShopAnswer } from "../runtime/http/shops";
import { OpError, UNCONFIRMED } from "../runtime/opError";
import { createStore, initialState, reduce, type BridgeLike } from "../state/store";
import { RemainingJobsCard } from "./RemainingJobsCard";
import { REMAINING_JOBS_COPY, remainingJobsText, type RemainingJobsKey } from "./remainingJobsCopy";
import {
  clearPendingRemainingJobs,
  getPendingRemainingJobs,
  setPendingRemainingJobs,
} from "./remainingJobs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOCALES: readonly Lang[] = ["en", "th", "ja", "ko", "zh"];
const POLITE_PARTICLES = /ครับ|ค่ะ|คะ|นะครับ|นะคะ/;
const PLACEHOLDER_RE = /\{(\w+)\}/g;
const placeholdersOf = (text: string): string[] => [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).sort();

const TASK_1 = "worker-task-00000000-0000-4000-8000-000000000011";
const TASK_2 = "worker-task-00000000-0000-4000-8000-000000000022";
const ok = (json: unknown): ShopAnswer => ({ kind: "ok", status: 200, json });

describe("383k five-locale copy parity and wording hygiene", () => {
  afterEach(() => setLang("en"));

  it("keeps key and placeholder parity across en, th, ja, ko, zh with localized My team and zero polite particles", () => {
    const enKeys = Object.keys(REMAINING_JOBS_COPY.en).sort() as RemainingJobsKey[];
    expect(enKeys.length).toBeGreaterThan(0);

    for (const loc of LOCALES) {
      const table = REMAINING_JOBS_COPY[loc];
      expect(Object.keys(table).sort(), loc).toEqual(enKeys);
      for (const key of enKeys) {
        const val = table[key];
        expect(val.trim().length, `${loc}.${key}`).toBeGreaterThan(0);
        expect(placeholdersOf(val), `${loc}.${key}`).toEqual(placeholdersOf(REMAINING_JOBS_COPY.en[key]));
        expect(val, `${loc}.${key} no Buddy`).not.toMatch(/\bBuddy\b/i);
        expect(val, `${loc}.${key} no em-dash`).not.toContain("\u2014");
        if (loc === "en") expect(val, `${loc}.${key} no shop`).not.toMatch(/\bshop\b/i);
        if (loc === "th") {
          expect(val, `${loc}.${key} no polite particle`).not.toMatch(POLITE_PARTICLES);
          expect(val, `${loc}.${key} uses แชต`).not.toContain("แชท");
          expect(val, `${loc}.${key} no English My team`).not.toContain("My team");
        }
        if (loc !== "en") {
          expect(val, `${loc}.${key} no English My team`).not.toContain("My team");
        }
      }
    }

    setLang("th");
    expect(remainingJobsText("rj.titleStarted", { n: 2 })).toContain("2");
    setLang("en");
    expect(remainingJobsText("rj.titleStarted", { n: 1 })).toContain("1");
  });
});

describe("383k chatAsk remaining jobs decoding and explicit onlyJob press", () => {
  it("decodes remaining jobs on given and several_blocked, and falls back to talk on old server", () => {
    const remaining: RemainingJobItem[] = [
      { kind: "post", member: "pim", status: "waiting" },
      { kind: "daily_summary", member: "ton", status: "member_paused" },
    ];
    expect(
      readPress(
        ok({
          job: { kind: "reply", member: "nam" },
          taskId: TASK_1,
          remaining,
          withBefore: true,
          costSatang: 2,
        }),
        false,
      ),
    ).toMatchObject({
      kind: "given",
      job: { kind: "reply", member: "nam" },
      taskId: TASK_1,
      remaining,
      withBefore: true,
      costSatang: 2,
    });

    // Zero-started with per-part reasons decodes to several_blocked.
    expect(
      readPress(
        ok({
          unclear: "several",
          remaining: [
            { kind: "reply", member: "nam", to: "Somchai", status: "customer_not_found" },
            { kind: "post", member: "pim", status: "member_paused" },
          ],
          costSatang: 2,
        }),
        false,
      ),
    ).toEqual({
      kind: "several_blocked",
      remaining: [
        { kind: "reply", member: "nam", to: "Somchai", status: "customer_not_found" },
        { kind: "post", member: "pim", status: "member_paused" },
      ],
      costSatang: 2,
    });

    // Old server without `remaining` falls back cleanly to `talk`.
    expect(readPress(ok({ unclear: "several", costSatang: 2 }), false)).toEqual({
      kind: "talk",
      read: true,
      costSatang: 2,
    });
  });

  it("sends onlyJob with an isolated retry-safe requestId per chosen part", async () => {
    let at = 1_800_000_000_000;
    const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
    const presses = new ChatPresses({
      write: async (_shop, path, body) => {
        sent.push({ path, body: body as Record<string, unknown> });
        return ok({ job: { kind: "post", member: "pim" }, taskId: TASK_2 });
      },
      wait: async (ms) => {
        at += ms;
      },
      now: () => at,
    });

    const end = await presses.ask({
      shop: "pilot:shop-a",
      words: "Answer Ploy and write a post about rain",
      thread: "cht-1",
      onlyJob: { kind: "post" },
      withBefore: true,
      look: () => true,
    });
    expect(end).toMatchObject({ kind: "given", job: { kind: "post", member: "pim" }, taskId: TASK_2 });
    expect(sent).toEqual([
      {
        path: CHAT_JOBS_PATH,
        body: {
          requestId: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/),
          expectedShop: "pilot:shop-a",
          words: "Answer Ploy and write a post about rain",
          thread: "cht-1",
          onlyJob: { kind: "post" },
          withBefore: true,
        },
      },
    ]);
  });
});

describe("383k RemainingJobsCard UI and workspace isolation", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const qa = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];

  beforeEach(() => {
    setLang("en");
    clearPendingRemainingJobs();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearPendingRemainingJobs();
    vi.restoreAllMocks();
    setLang("en");
  });

  it("renders waiting parts with Start and blocked parts with plain reasons, prevents same-tick double-click, and isolates by shop", async () => {
    setPendingRemainingJobs("pilot:shop-a", "buddy", {
      localMsgId: "local-1",
      bot: "buddy",
      started: { kind: "reply", member: "nam" },
      words: "Answer Ploy, post about rain, and sum up sales",
      items: [
        { kind: "post", member: "pim", status: "waiting" },
        { kind: "daily_summary", member: "ton", status: "member_paused" },
      ],
    });

    // Cross-shop isolation: Shop B never sees Shop A's remaining jobs card.
    expect(getPendingRemainingJobs("pilot:shop-b", "buddy")).toBeNull();
    expect(getPendingRemainingJobs("pilot:shop-a", "buddy")).not.toBeNull();

    let resolveStart!: () => void;
    const onStart = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
    );
    const onDismiss = vi.fn();

    act(() =>
      root.render(
        <RemainingJobsCard
          shop="pilot:shop-a"
          chatKey="buddy"
          onStart={onStart}
          onDismiss={onDismiss}
        />,
      ),
    );

    expect(q("remaining-jobs-card")).not.toBeNull();
    expect(qa("remaining-job-row")).toHaveLength(2);
    // Only the `waiting` item renders a Start button; paused item shows plain reason only.
    const startButtons = qa("remaining-job-start");
    expect(startButtons).toHaveLength(1);
    expect(qa("remaining-job-row")[1].textContent).toContain("paused");
    expect(q("remaining-jobs-boundary")?.textContent).toContain("one job at a time");

    // Same-tick double-click on Start + Dismiss only invokes onStart once and blocks Dismiss.
    act(() => {
      startButtons[0].click();
      startButtons[0].click();
      q("remaining-jobs-dismiss")!.click();
    });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith({ kind: "post", member: "pim", status: "waiting" });
    expect(onDismiss).toHaveBeenCalledTimes(0);

    await act(async () => {
      resolveStart();
      await Promise.resolve();
    });

    act(() => q("remaining-jobs-dismiss")!.click());
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("masks non-OpError exceptions, shows OpError messages, and keeps CSS compliant", async () => {
    setPendingRemainingJobs("pilot:shop-a", "buddy", {
      localMsgId: "local-2",
      bot: "buddy",
      started: { kind: "reply", member: "nam" },
      words: "Answer Ploy and post about rain",
      items: [{ kind: "post", member: "pim", status: "waiting" }],
    });
    const onStart = vi
      .fn()
      .mockRejectedValueOnce(new OpError("member_paused", "Pim is paused right now."))
      .mockRejectedValueOnce(new TypeError("raw internal error detail"));

    act(() => root.render(<RemainingJobsCard shop="pilot:shop-a" chatKey="buddy" onStart={onStart} />));

    await act(async () => {
      qa("remaining-job-start")[0].click();
      await Promise.resolve();
    });
    expect(q("remaining-jobs-error")?.textContent).toBe("Pim is paused right now.");

    await act(async () => {
      qa("remaining-job-start")[0].click();
      await Promise.resolve();
    });
    expect(q("remaining-jobs-error")?.textContent).toBe(remainingJobsText("rj.startError"));
    expect(q("remaining-jobs-error")?.textContent).not.toContain("raw internal error detail");

    const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
    const css = readRel("./remainingJobs.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/var\(--rad[^,)]*,\s*(?:[4-9]|\d{2,})px\)/);
    expect(css).not.toMatch(/--aui-(?:on-)?yes\b/);
    expect(css).not.toMatch(/var\(--fs-12\b/);
    const withoutHoverMedia = css.replace(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\n\}/g, "");
    expect(withoutHoverMedia).not.toMatch(/:hover\b/);

    // Every var(--...) token referenced in remainingJobs.css must be declared in tokens.css or ui-kit type-scale.css.
    const tokenSources = `${readRel("../theme/tokens.css")}\n${readRel("../../../../packages/ui-kit/type-scale.css")}`;
    const declared = new Set([...tokenSources.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
    const referenced = [...css.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1]);
    expect(referenced.length).toBeGreaterThan(0);
    for (const name of referenced) {
      expect(declared.has(name), `missing token declaration for ${name}`).toBe(true);
    }
    expect(css).toContain("--lh-thai-wrap");
    expect(css).toContain("--lh-cut");
  });

  it("shows distinct aria-labels and rj.lockedOther on locked sibling buttons after UNCONFIRMED", () => {
    setPendingRemainingJobs("pilot:shop-a", "buddy", {
      localMsgId: "local-lock",
      bot: "buddy",
      started: { kind: "reply", member: "nam" },
      words: "Answer Ploy, post about rain, and sum up sales",
      items: [
        { kind: "post", member: "pim", status: "waiting" },
        { kind: "daily_summary", member: "ton", status: "waiting" },
      ],
      unconfirmedKey: "post\0",
    });

    act(() => root.render(<RemainingJobsCard shop="pilot:shop-a" chatKey="buddy" onStart={vi.fn()} />));

    const buttons = qa("remaining-job-start");
    expect(buttons).toHaveLength(2);
    const label0 = buttons[0].getAttribute("aria-label") ?? "";
    const label1 = buttons[1].getAttribute("aria-label") ?? "";
    expect(label0).not.toBe("");
    expect(label1).not.toBe("");
    expect(label0).not.toBe(label1);
    expect(buttons[0].getAttribute("aria-disabled")).toBeNull();
    expect(buttons[1].getAttribute("aria-disabled")).toBe("true");
    expect(buttons[1].getAttribute("title")).toBe(remainingJobsText("rj.lockedOther"));
  });
});

describe("383k BuddyChat + store end-to-end several-jobs flow", () => {
  const SHOP_A: ShopRow = { id: "pilot:shop-a", name: "Shop A", owner: "Fronk", role: "owner" };
  const REMAINING: RemainingJobItem[] = [
    { kind: "post", member: "pim", status: "waiting" },
    { kind: "daily_summary", member: "ton", status: "waiting" },
  ];

  afterEach(() => {
    clearPendingRemainingJobs();
    setLang("en");
  });

  it("returns given + remaining_jobs without posting to Manut chat, and fails closed if explicit only_job hits old server", async () => {
    const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
    const answers: ShopAnswer[] = [
      ok({
        job: { kind: "reply", member: "nam" },
        taskId: TASK_1,
        remaining: REMAINING,
        costSatang: 2,
        thread: { id: "cht-1", title: "Answer Ploy", createdAt: "2027-01-02T10:00:00.000Z", updatedAt: "2027-01-02T10:00:00.000Z", messageCount: 2 },
        message: { id: "m1", from: "owner", text: "Answer Ploy, post about rain, and sum up sales", at: "2027-01-02T10:00:00.000Z" },
        answer: { id: "m2", from: "buddy", text: "", at: "2027-01-02T10:00:00.000Z", job: { kind: "reply", member: "nam", taskId: TASK_1 } },
      }),
      // Old server rejecting unknown field `onlyJob` must fail closed without falling back to /v1/chat/messages.
      { kind: "refused", status: 400, code: "invalid_request", json: { error: "invalid_request" } },
    ];
    const link: ChatLink = {
      live: () => undefined,
      inShops: () => true,
      viewing: () => SHOP_A.id,
      shopRow: (id) => (id === SHOP_A.id ? SHOP_A : undefined),
      roleAt: (id) => (id === SHOP_A.id ? "owner" : undefined),
      read: async () => ok({}),
      write: async (_shop, path, body) => {
        writes.push({ path, body: body as Record<string, unknown> });
        return answers.shift()!;
      },
      departed: () => new OpError("left", "left"),
      emit: () => undefined,
      now: () => Date.parse("2027-01-02T10:00:00.000Z"),
      wait: async () => undefined,
      readAgain: () => undefined,
      called: (_shop, member) => member,
    };
    const chat = new BuddyChat(link);
    chat.opened();

    const first = await chat.send({ text: "Answer Ploy, post about rain, and sum up sales", may_give: true });
    expect(first.given?.line.job).toEqual({ id: TASK_1, draft: false });
    expect(first.remaining_jobs).toMatchObject({
      shop: SHOP_A.id,
      started: { kind: "reply", member: "nam" },
      items: REMAINING,
    });

    await expect(
      chat.send({ text: "Answer Ploy, post about rain, and sum up sales", may_give: true, only_job: { kind: "post" } }),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(writes.some((w) => w.path === CHAT_MESSAGES_PATH)).toBe(false);
  });

  it("wires store send -> job 1 given + remaining card -> startRemainingJob -> job 2 given row attached, pins UNCONFIRMED, and clears on shop switch", async () => {
    let pickAttempt = 0;
    const sentParams: Array<OpMap["chat.send"]["params"]> = [];
    const bridge: BridgeLike = {
      capabilities: { chatJobs: true },
      connect: async () => undefined,
      onAny: () => () => undefined,
      onStatus: () => () => undefined,
      request: async (op: string, params: unknown) => {
        if (op === "chat.send") {
          const p = params as OpMap["chat.send"]["params"];
          sentParams.push(p);
          if (!p.only_job) {
            return {
              input_id: "cht-1/m1",
              given: {
                line: {
                  id: "cht-1/m2",
                  role: "assistant",
                  text: "",
                  ts: 1_800_000_000,
                  job: { id: TASK_1, draft: false },
                  given: { kind: "reply", member: "nam" },
                },
                cost_satang: 2,
              },
              remaining_jobs: {
                shop: "pilot:shop-a",
                started: { kind: "reply", member: "nam" },
                words: p.text,
                items: REMAINING,
              },
            } satisfies OpMap["chat.send"]["result"];
          }
          pickAttempt += 1;
          if (pickAttempt === 1) throw new OpError(UNCONFIRMED, "Could not confirm.");
          return {
            input_id: "cht-1/m3",
            given: {
              line: {
                id: "cht-1/m4",
                role: "assistant",
                text: "",
                ts: 1_800_000_005,
                job: { id: TASK_2, draft: false },
                given: { kind: "post", member: "pim" },
              },
            },
          } satisfies OpMap["chat.send"]["result"];
        }
        return {};
      },
    };

    const store = createStore(bridge, { now: () => 1_800_000_000_000 });
    store.dispatch({
      type: "shops",
      list: [
        { id: "pilot:shop-a", name: "Shop A", owner: "Fronk", role: "owner" },
        { id: "pilot:shop-b", name: "Shop B", owner: "Fronk", role: "owner" },
      ],
      current: "pilot:shop-a",
      left: [],
    });
    store.dispatch({ type: "bots", bots: [{ name: "buddy", display_name: "Manut", status: "online", model: "", is_default: true }] as never });
    store.dispatch({ type: "select", bot: "buddy" });

    // Reducer clears pendingTurn when zero-started remainingOnly settles.
    let r = reduce(initialState(), { type: "local.user", bot: "buddy", id: "local-q", text: "Two jobs", now: 1_800_000_000_000, held: true });
    r = reduce(r, { type: "queue.take", bot: "buddy", id: "local-q", now: 1_800_000_000_001 });
    r = reduce(r, { type: "send.ok", bot: "buddy", id: "local-q", now: 1_800_000_000_002, remainingOnly: true });
    expect(r.chats.buddy?.pendingTurn).toBeNull();

    await store.actions.send("Answer Ploy, post about rain, and sum up sales", undefined, true);
    expect(getPendingRemainingJobs("pilot:shop-a", "buddy")?.items).toHaveLength(2);
    expect(store.getState().chats.buddy?.items.map((i) => i.kind)).toEqual(["user", "given"]);

    // First attempt on post hits UNCONFIRMED -> pins retries to post, refusing switching to daily_summary.
    await expect(store.actions.startRemainingJob("buddy", { kind: "post" })).rejects.toMatchObject({ code: UNCONFIRMED });
    await expect(store.actions.startRemainingJob("buddy", { kind: "daily_summary" })).rejects.toMatchObject({ code: UNCONFIRMED });

    // Retrying post succeeds -> attaches Pim's given row right after Nam's AND leaves daily_summary still waiting!
    await store.actions.startRemainingJob("buddy", { kind: "post" });
    expect(sentParams.at(-1)).toMatchObject({ only_job: { kind: "post" } });
    const itemsAfter = store.getState().chats.buddy?.items ?? [];
    expect(itemsAfter.map((i) => i.kind)).toEqual(["user", "given", "given"]);
    expect(getPendingRemainingJobs("pilot:shop-a", "buddy")?.items).toEqual([
      { kind: "daily_summary", member: "ton", status: "waiting" },
    ]);

    // Switching shop clears remaining jobs immediately.
    store.dispatch({ type: "shop.switched" });
    expect(getPendingRemainingJobs("pilot:shop-a", "buddy")).toBeNull();

    // Reducer followUp dedup: dispatching the same job.id twice only adds one given row and counts spent once.
    let d = reduce(initialState(), { type: "local.user", bot: "buddy", id: "local-d", text: "Two jobs", now: 1_800_000_000_000 });
    const line2 = {
      id: "cht-1/m4",
      role: "assistant" as const,
      text: "",
      ts: 1_800_000_005,
      job: { id: TASK_2, draft: false },
      given: { kind: "post", member: "pim" },
    };
    d = reduce(d, { type: "send.ok", bot: "buddy", id: "local-d", now: 1_800_000_005_000, given: { line: line2, cost_satang: 3 }, followUp: true });
    d = reduce(d, { type: "send.ok", bot: "buddy", id: "local-d", now: 1_800_000_006_000, given: { line: line2, cost_satang: 3 }, followUp: true });
    expect(d.chats.buddy?.items.filter((i) => i.kind === "given")).toHaveLength(1);
    expect(d.chats.buddy?.spent).toEqual({ turns: 1, costSatang: 3 });
  });

  it("maps explicit only_job customer unclear outcomes to specific errors and forwards before_task_id with with_before", async () => {
    const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
    const answers: ShopAnswer[] = [
      ok({
        job: { kind: "post", member: "pim" },
        taskId: TASK_1,
        remaining: [{ kind: "reply", member: "nam", to: "Ploy", status: "waiting" }],
        withBefore: true,
        costSatang: 2,
        thread: { id: "cht-2", title: "Post and answer", createdAt: "2027-01-02T10:00:00.000Z", updatedAt: "2027-01-02T10:00:00.000Z", messageCount: 2 },
        message: { id: "m1", from: "owner", text: "Post and answer her", at: "2027-01-02T10:00:00.000Z" },
        answer: { id: "m2", from: "buddy", text: "", at: "2027-01-02T10:00:00.000Z", job: { kind: "post", member: "pim", taskId: TASK_1 } },
      }),
      ok({ unclear: "customer", found: 0 }),
      ok({ unclear: "customer", found: 2 }),
    ];
    const link: ChatLink = {
      live: () => undefined,
      inShops: () => true,
      viewing: () => SHOP_A.id,
      shopRow: (id) => (id === SHOP_A.id ? SHOP_A : undefined),
      roleAt: (id) => (id === SHOP_A.id ? "owner" : undefined),
      read: async () => ok({}),
      write: async (_shop, path, body) => {
        writes.push({ path, body: body as Record<string, unknown> });
        return answers.shift()!;
      },
      departed: () => new OpError("left", "left"),
      emit: () => undefined,
      now: () => Date.parse("2027-01-02T10:00:00.000Z"),
      wait: async () => undefined,
      readAgain: () => undefined,
      called: (_shop, member) => member,
    };
    const chat = new BuddyChat(link);
    chat.opened();

    const first = await chat.send({ text: "Post and answer her", may_give: true });
    expect(first.remaining_jobs).toMatchObject({
      with_before: true,
      before_task_id: TASK_1,
    });

    await expect(
      chat.send({
        text: "Post and answer her",
        may_give: true,
        only_job: { kind: "reply", to: "Ploy" },
        with_before: true,
        before_task_id: TASK_1,
      }),
    ).rejects.toMatchObject({ code: "customer_not_found" });
    expect(writes[1]?.body).toMatchObject({
      onlyJob: { kind: "reply", to: "Ploy" },
      withBefore: true,
      beforeTaskId: TASK_1,
    });

    await expect(
      chat.send({
        text: "Post and answer her",
        may_give: true,
        only_job: { kind: "reply", to: "Ann" },
        with_before: true,
        before_task_id: TASK_1,
      }),
    ).rejects.toMatchObject({ code: "customer_ambiguous" });
    expect(writes.some((w) => w.path === CHAT_MESSAGES_PATH)).toBe(false);
  });
});
