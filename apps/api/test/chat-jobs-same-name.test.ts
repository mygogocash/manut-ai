import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chatRoute } from "../src/chat";
import { CHAT_JOBS_PATH, MAX_CHOICE_PREVIEW_CHARS, MAX_CUSTOMER_CHOICES, type CustomerChoice } from "../src/chat-jobs";
import { routineWrite } from "../src/routine-setup";
import {
  ANN,
  ask,
  askingShop,
  begin,
  finish,
  inItsChat,
  jobRead,
  kept,
  named,
  PLOY,
  post,
  press,
  scripted,
  TANAKA,
  tasksOf,
  untouched,
  whileReading,
  write,
} from "./chat-jobs-fixtures";
import { admin, asSession, bindings, joinHelper } from "./people-fixtures";

// Item 383l: two customers with the same LINE display name in chat-started replies.
// - When a named reply request matches 2+ customers, `POST /v1/chat/jobs` returns bounded, masked
//   `customers` choices (never sent to any model, never stored in `chat-job-hour`, `Cache-Control: no-store`).
// - When the owner picks one customer (`messageId`), `POST /v1/chat/jobs` starts Nam's reply job for that
//   exact customer without a second classifier call, enforcing owner-only, cross-shop isolation, switches,
//   consent, pauses, powers, and idempotency.

const PLOY_TWO = `U${"9".repeat(32)}`;
const PLOY_THREE = `U${"8".repeat(32)}`;
const PLOY_FOUR = `U${"7".repeat(32)}`;
const PLOY_FIVE = `U${"6".repeat(32)}`;
const PLOY_SIX = `U${"5".repeat(32)}`;

type SameNameBody = {
  unclear?: string;
  found?: number;
  name?: string;
  customers?: CustomerChoice[];
  withBefore?: boolean;
  job?: { kind: string; member: string; customer?: { name: string | null; messageId: string } };
  taskId?: string;
  already?: boolean;
  error?: string;
  costSatang?: number;
};

beforeEach(begin);
afterEach(finish);

describe("two customers with the same LINE name (item 383l)", () => {
  it("returns bounded masked customer choices when 2+ customers share a LINE name, without showing the model or storing them in chat-job-hour", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await named(one.shop, PLOY_TWO, "ploy");
    const syntheticKey = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    const [msgOlder, msgNewer] = await write(one.shop, [
      [PLOY, `Call 081-234-5678 or ploy@shop.example with ${syntheticKey}`],
      [PLOY_TWO, "Are you open on Sunday?"],
    ]);

    const provider = scripted({ job: "reply", to: "Ploy" });
    const answer = await ask(one, "Answer Ploy that we open at nine", provider);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");

    const body = answer.body as SameNameBody;
    expect(body).toMatchObject({
      unclear: "customer",
      found: 2,
      name: "Ploy",
      costSatang: expect.any(Number),
    });
    expect(body.customers).toHaveLength(2);
    // Newest customer first, each carrying its exact messageId and masked preview.
    expect(body.customers![0]).toMatchObject({
      messageId: msgNewer,
      name: "ploy",
      receivedAt: expect.any(String),
      preview: "Are you open on Sunday?",
    });
    expect(body.customers![1]).toMatchObject({
      messageId: msgOlder,
      name: "Ploy",
      receivedAt: expect.any(String),
    });
    // Secrets and PII are stripped from previews, and preview length is strictly bounded.
    expect(body.customers![1]!.preview).not.toContain("081-234-5678");
    expect(body.customers![1]!.preview).not.toContain("ploy@shop.example");
    expect(body.customers![1]!.preview).not.toContain(syntheticKey);
    expect([...body.customers![1]!.preview].length).toBeLessThanOrEqual(MAX_CHOICE_PREVIEW_CHARS);

    // Model never received any customer name or customer message.
    const modelInput = JSON.stringify(provider.asked);
    expect(modelInput).not.toContain("081-234-5678");
    expect(modelInput).not.toContain("Are you open on Sunday?");

    // `chat-job-hour` stores only codes (`unclear`, `found`), never customer previews or messageIds.
    const jobHourRaw = JSON.stringify(await kept(one.shop.tenant, "chat-job-hour:"));
    expect(jobHourRaw).not.toContain(msgNewer!);
    expect(jobHourRaw).not.toContain("Are you open on Sunday?");
  });

  it("caps returned choices at MAX_CUSTOMER_CHOICES newest matches, keeps unnamed multi-waiting without choices, and leaks nothing if owner is unlinked mid-read", async () => {
    const one = await askingShop();
    const ids = [PLOY, PLOY_TWO, PLOY_THREE, PLOY_FOUR, PLOY_FIVE, PLOY_SIX];
    for (const uid of ids) await named(one.shop, uid, "Ploy");
    await write(
      one.shop,
      ids.map((uid, i) => [uid, `Question #${i + 1} ${"x".repeat(120)}`]),
    );

    const capped = (await ask(one, "Answer Ploy", scripted({ job: "reply", to: "Ploy" }))).body as SameNameBody;
    expect(capped.unclear).toBe("customer");
    expect(capped.found).toBe(6);
    expect(capped.customers).toHaveLength(MAX_CUSTOMER_CHOICES);
    for (const c of capped.customers!) {
      expect([...c.preview].length).toBeLessThanOrEqual(MAX_CHOICE_PREVIEW_CHARS);
    }

    // Unnamed multi-waiting ("Answer the customer") preserves existing shape with no `customers` list.
    const unnamed = (await ask(one, "Answer the customer", scripted({ job: "reply" }))).body as SameNameBody;
    expect(unnamed).toEqual({ unclear: "customer", found: 6, costSatang: expect.any(Number) });

    // Owner unlinked while the model is reading receives 401 and zero customer names/previews.
    const unlinked = await askingShop();
    await named(unlinked.shop, PLOY, "Ploy");
    await named(unlinked.shop, PLOY_TWO, "Ploy");
    await write(unlinked.shop, [
      [PLOY, "Secret customer text one"],
      [PLOY_TWO, "Secret customer text two"],
    ]);
    const provider = whileReading({ job: "reply", to: "Ploy" }, async () => {
      expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: unlinked.shop.tenant })).status).toBe(200);
    });
    const res = await ask(unlinked, "Answer Ploy", provider);
    expect(res.status).toBe(401);
    expect(res.raw).not.toContain("Secret customer text");
    expect(res.raw).not.toContain("customers");
  });

  it("starts Nam's reply job for the explicitly chosen messageId with zero extra model calls and is idempotent on redelivery", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await named(one.shop, PLOY_TWO, "Ploy");
    const [msgFirst, msgSecond] = await write(one.shop, [
      [PLOY, "Do you have strawberry cake?"],
      [PLOY_TWO, "What time do you close tonight?"],
    ]);

    const provider = scripted({ job: "reply", to: "Ploy" });
    const req = { ...press(one, "Answer Ploy that we close at 8pm"), messageId: msgSecond };
    const first = await post(one.headers, req, provider);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      job: { kind: "reply", member: "nam", customer: { name: "Ploy", messageId: msgSecond } },
      taskId: expect.any(String),
      ...inItsChat,
    });
    // Zero classifier model calls were spent on the explicit pick.
    expect(provider.asked).toEqual([]);
    expect(msgFirst).not.toBe(msgSecond);

    // Redelivering the exact same press is idempotent (`already: true`) and creates only one task.
    const replay = await post(one.headers, req, provider);
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({
      job: { kind: "reply", member: "nam" },
      taskId: first.body.taskId,
      already: true,
    });
    expect(await tasksOf(one.shop.tenant)).toHaveLength(1);
  });

  it("enforces cross-shop isolation, owner-only, invalid messageId refusal, pauses, and Never power on explicit messageId picks", async () => {
    const shopA = await askingShop(true, "Shop A");
    const shopB = await askingShop(true, "Shop B");
    await named(shopB.shop, ANN, "Ann");
    const [shopBMsg] = await write(shopB.shop, [[ANN, "Shop B private message"]]);
    await named(shopA.shop, TANAKA, "Tanaka");
    const [shopAMsg] = await write(shopA.shop, [[TANAKA, "Shop A message"]]);
    const provider = scripted({ job: "reply" });

    // Cross-shop isolation: Shop A owner cannot start a reply to Shop B's messageId.
    const cross = await post(shopA.headers, { ...press(shopA, "Answer Ann"), messageId: shopBMsg }, provider);
    expect(cross.status).toBe(404);
    expect(cross.body).toEqual({ error: "message_not_found", job: { kind: "reply", member: "nam" } });
    expect(await tasksOf(shopA.shop.tenant)).toEqual([]);

    // Malformed messageId fails closed 400 before admitting/counting.
    for (const bad of ["", null, 42, "not-a-msg-id", `../${shopAMsg}`, "msg-short"]) {
      const res = await post(shopA.headers, { ...press(shopA, "Answer Tanaka"), messageId: bad }, provider);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(res.body).toEqual({ error: "invalid_request" });
    }

    // Helper is refused 403 owner_only.
    const helper = await joinHelper(shopA.shop);
    const asHelper = await post(helper.headers, { ...press(shopA, "Answer Tanaka"), messageId: shopAMsg }, provider);
    expect(asHelper.status).toBe(403);
    expect(asHelper.body).toEqual({ error: "owner_only" });

    // Paused team refuses explicit messageId pick 409 team_paused.
    const paused = await routineWrite(bindings, shopA.shop.tenant, "/routines/team", {
      paused: true,
      nowMs: Date.now(),
      actor: { kind: "owner", id: shopA.accountId },
    });
    expect(paused?.status).toBe(200);
    const whilePaused = await post(shopA.headers, { ...press(shopA, "Answer Tanaka"), messageId: shopAMsg }, provider);
    expect(whilePaused.status).toBe(409);
    expect(whilePaused.body).toEqual({ error: "team_paused", job: { kind: "reply", member: "nam" } });

    // Never power refuses explicit messageId pick 409 never before starting any task.
    const powerShop = await askingShop(true, "Shop Power");
    await named(powerShop.shop, TANAKA, "Tanaka");
    const [powerMsg] = await write(powerShop.shop, [[TANAKA, "Need help"]]);
    expect(
      (await asSession(powerShop.headers, "POST", "/v1/team/powers", { member: "nam", power: "reply_customers", answer: "never" })).status,
    ).toBe(200);
    const whileNever = await post(powerShop.headers, { ...press(powerShop, "Answer Tanaka"), messageId: powerMsg }, provider);
    expect(whileNever.status).toBe(409);
    expect(whileNever.body).toEqual({ error: "never", job: { kind: "reply", member: "nam" } });
    expect(await tasksOf(powerShop.shop.tenant)).toEqual([]);

    // Switches off refuses 403 before starting.
    const offRes = await post(shopA.headers, { ...press(shopA, "Answer Tanaka"), messageId: shopAMsg }, provider, {
      flags: async () => ({ buddyChat: true, chatJobs: false, officeCloud: true }),
    });
    expect(offRes.status).toBe(403);
    expect(offRes.body).toEqual({ error: "feature_disabled", feature: "chatJobs" });

    // `withBefore: true` without `messageId` is refused 400 invalid_request.
    const badWithBefore = await post(shopA.headers, { ...press(shopA, "Answer Tanaka"), withBefore: true }, provider);
    expect(badWithBefore.status).toBe(400);
    expect(badWithBefore.body).toEqual({ error: "invalid_request" });

    await untouched(shopB.shop.tenant, provider);
    expect(CHAT_JOBS_PATH).toBe("/v1/chat/jobs");
  });

  it("preserves follow-up (withBefore) context in task objective and masks displayName on explicit messageId pick", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy 081-234-5678");
    await named(one.shop, PLOY_TWO, "Ploy Studio");
    const [msgWithPhone, msgPlain] = await write(one.shop, [
      [PLOY, "Are you open on Sunday?"],
      [PLOY_TWO, "What time do you close tonight?"],
    ]);

    // Turn 1: unclear reply without naming which customer -> kept in chat with unstarted reason.
    const turn1Press = press(one, "Answer the customer that we close at 8pm");
    const turn1Read = await post(one.headers, turn1Press, scripted({ job: "reply" }));
    expect(turn1Read.body).toMatchObject({ unclear: "customer", found: 2 });
    const msgRes = await chatRoute(
      new Request("https://api.manut.test/v1/chat/messages", {
        method: "POST",
        headers: { ...one.headers, "content-type": "application/json" },
        body: JSON.stringify({ text: "Answer the customer that we close at 8pm", press: turn1Press.requestId }),
      }),
      new URL("https://api.manut.test/v1/chat/messages"),
      bindings,
      async () => ({ buddyChat: true }),
      { provider: scripted("Which customer?") },
    );
    expect(msgRes?.status).toBe(200);
    const { thread } = await msgRes!.json<{ thread: { id: string } }>();

    // Turn 2: follow-up naming "Ploy" matches two Ploys and returns `withBefore: true`.
    const turn2 = await post(
      one.headers,
      press(one, "Ploy", thread.id),
      scripted({ job: "reply", to: "Ploy", with_before: true }),
    );
    const turn2Body = turn2.body as SameNameBody;
    expect(turn2Body).toMatchObject({
      unclear: "customer",
      found: 2,
      name: "Ploy",
      withBefore: true,
    });
    expect(turn2Body.customers).toHaveLength(2);
    expect(msgPlain).not.toBe(msgWithPhone);

    // Explicit pick with `withBefore: true` preserves Turn 1 + Turn 2 in task objective and masks phone in customer.name.
    const provider = scripted({ job: "reply" });
    const picked = await post(
      one.headers,
      { ...press(one, "Ploy", thread.id), messageId: msgWithPhone, withBefore: true },
      provider,
    );
    expect(picked.status).toBe(200);
    expect(provider.asked).toEqual([]);
    const pickedBody = picked.body as SameNameBody;
    expect(pickedBody.job?.customer?.messageId).toBe(msgWithPhone);
    expect(pickedBody.job?.customer?.name).not.toContain("081-234-5678");
    const doc = await jobRead(one.shop.tenant, pickedBody.taskId!);
    expect(doc?.task.objective).toBe("Answer the customer that we close at 8pm\nPloy");
  });
});
