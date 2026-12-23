// Shared cloud controls adapter tests (item 344d): allowlist and shop scoping on CloudClient, POST never retries on 401,
// approval-core local checks for night allowance and 3-step routine/memory/chat removals (including double-spend and
// MAX_HELD_ASKS + 1 cap), integer satang budget parsing, vault password secrecy and Google OAuth host guard, export
// tenant check, account deletion held-confirmation rules and Keychain forget on 200, and offline mutation blocking.
import { encodeDecision, encodeRequest } from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudClient, type CloudReply, type CloudRequest, type CloudTransport, type CloudWorkspace } from "../src/cloud/client";
import {
  MAX_HELD_ASKS,
  cloudAccountOnlyDataApi,
  cloudConsentUrl,
  cloudCustomizeApi,
  cloudDataApi,
  cloudExportName,
  cloudScheduledApi,
  cloudSitesApi,
  createCloudControlsFactory,
  forgetHeldCloudDeletion,
  forgetPreparedExport,
  hasHeldCloudDeletion,
  readCloudBudget,
  subscribeHeldCloudDeletion,
} from "../src/controls/cloudControls";
import { pickActiveWorkspace } from "../src/frame/usePhoneControls";
import { en } from "../src/strings/app";

const NOW = Date.parse("2026-12-07T03:00:00Z");
const SHOP = "shop_a";
const SECRET = "vault-secret-344d";
const WORDS = { sourceOwner: en.controls.sourceOwner, sourceLearned: en.controls.sourceLearned };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeTransport(handler: (request: CloudRequest, index: number) => CloudReply | Promise<CloudReply>) {
  const sent: CloudRequest[] = [];
  let forgotten = 0;
  const transport: CloudTransport = {
    send: async (request) => {
      const idx = sent.length;
      sent.push(request);
      return handler(request, idx);
    },
    forget: async () => {
      forgotten += 1;
      return true;
    },
    mayHaveSession: async () => forgotten === 0,
  };
  return { client: cloudClient(transport), sent, forgotten: () => forgotten };
}

function makeCommandRequest(
  id: string,
  detail: Record<string, unknown>,
  options: { revision?: number; expiresAt?: number; omitRemove?: boolean } = {},
) {
  return encodeRequest({
    id,
    kind: "command",
    revision: options.revision ?? 1,
    createdAt: NOW - 10_000,
    expiresAt: options.expiresAt ?? NOW + 600_000,
    options: options.omitRemove
      ? [{ id: "keep", label: "Keep", effect: "decline" }]
      : [
          { id: "remove", label: "Remove", effect: "approve" },
          { id: "keep", label: "Keep", effect: "decline" },
        ],
    detail,
  });
}

function makeOwnerDecision(requestId: string, optionId: "remove" | "keep", seenRevision = 1, role: "owner" | "helper" = "owner") {
  return encodeDecision({
    requestId,
    optionId,
    seenRevision,
    role,
    decidedBy: "owner-1",
    decidedAt: NOW,
  });
}

beforeEach(() => {
  forgetHeldCloudDeletion();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CloudClient.webShop and accountDeletion transport rules", () => {
  it("puts shop in query on GET, in body on POST (never overwritten by fields.shop), and refuses non-allowlisted routes", async () => {
    const { client, sent } = makeTransport(() => ({ status: 200, body: { ok: true } }));
    const getRes = await client.webShop({ workspace: SHOP, route: "GET /v1/web/budget" });
    expect(getRes.ok).toBe(true);
    const postRes = await client.webShop({
      workspace: SHOP,
      route: "POST /v1/web/memory/remember",
      fields: { text: "Open daily", shop: "evil_shop" },
    });
    expect(postRes.ok).toBe(true);
    const refused = await client.webShop({ workspace: SHOP, route: "POST /v1/web/team/pause" as never });
    expect(refused).toEqual({ ok: false, refusal: { kind: "failed" } });

    expect(sent).toEqual([
      { method: "GET", path: "/v1/web/budget", query: { shop: SHOP } },
      { method: "POST", path: "/v1/web/memory/remember", body: { text: "Open daily", shop: SHOP } },
    ]);
  });

  it("retries GET once on 401 signed_out through the refresh gate, and NEVER retries POST writes on 401", async () => {
    const { client, sent } = makeTransport((req, idx) => {
      if (req.method === "GET" && idx === 0) return { status: 401, body: { error: "signed_out" } };
      if (req.method === "GET") return { status: 200, body: { spentSatang: 100, capSatang: 500 } };
      return { status: 401, body: { error: "signed_out" } };
    });
    const budget = await client.webShop({ workspace: SHOP, route: "GET /v1/web/budget" });
    expect(budget).toEqual({ ok: true, value: { status: 200, body: { spentSatang: 100, capSatang: 500 } } });
    expect(sent.filter((r) => r.method === "GET")).toHaveLength(2);

    const write = await client.webShop({ workspace: SHOP, route: "POST /v1/web/routines/pause", fields: { routineId: "r1" } });
    expect(write).toEqual({ ok: true, value: { status: 401, body: { error: "signed_out" } } });
    expect(sent.filter((r) => r.path === "/v1/web/routines/pause")).toHaveLength(1);

    const del = await client.accountDeletion([{ shop: SHOP, name: "Northlight Studio" }]);
    expect(del).toEqual({ ok: true, value: { status: 401, body: { error: "signed_out" } } });
    expect(sent.filter((r) => r.path === "/v1/web/account/deletion")).toHaveLength(1);
  });

  it("sends exact { owned: [{ shop, name }] } on accountDeletion and forgets Keychain jar on 200 { deleted: true }", async () => {
    const { client, sent, forgotten } = makeTransport(() => ({ status: 200, body: { deleted: true } }));
    const extra = [{ shop: SHOP, name: "Northlight Studio", extra: "drop-me" } as { shop: string; name: string }];
    const res = await client.accountDeletion(extra);
    expect(res).toEqual({ ok: true, value: { status: 200, body: { deleted: true } } });
    expect(sent).toEqual([
      { method: "POST", path: "/v1/web/account/deletion", body: { owned: [{ shop: SHOP, name: "Northlight Studio" }] } },
    ]);
    expect(forgotten()).toBe(1);
  });

  it("leaves the signed-in screens before the jar clear is awaited, and never clears a jar a newer sign-in owns (CodeRabbit on #766)", async () => {
    const order: string[] = [];
    let releaseForget!: () => void;
    let forgets = 0;
    const transport: CloudTransport = {
      send: async (request) => (request.path === "/v1/web/account/deletion" ? { status: 200, body: { deleted: true } } : { status: 200, body: { signedIn: true } }),
      forget: () => {
        forgets += 1;
        order.push("forget");
        return new Promise<boolean>((resolve) => {
          releaseForget = () => resolve(true);
        });
      },
    };
    const client = cloudClient(transport);
    const pending = client.accountDeletion([{ shop: SHOP, name: "Northlight Studio" }], () => order.push("confirmed"));
    await vi.waitFor(() => expect(forgets).toBe(1));
    expect(order).toEqual(["confirmed", "forget"]);
    releaseForget();
    await pending;

    // A sign-in that starts while a deletion is still on its way waits for that answer, so the answer's cookie clears
    // cannot land on the new session; its own POST is sent only after the deletion has settled.
    const gate = deferred<CloudReply>();
    const sentPaths: string[] = [];
    const transport2: CloudTransport = {
      send: async (request) => {
        sentPaths.push(request.path);
        return request.path === "/v1/web/account/deletion" ? gate.promise : { status: 200, body: { signedIn: true } };
      },
      forget: async () => (forgets += 1, true),
    };
    const client2 = cloudClient(transport2);
    const late = client2.accountDeletion([{ shop: SHOP, name: "Northlight Studio" }]);
    const signing = client2.signIn("b@b.co", "123456");
    await vi.waitFor(() => expect(sentPaths).toEqual(["/v1/web/account/deletion"]));
    expect(sentPaths).not.toContain("/v1/web/sign-in");
    gate.resolve({ status: 200, body: { deleted: true } });
    expect((await late).ok).toBe(true);
    expect((await signing).ok).toBe(true);
    expect(sentPaths).toEqual(["/v1/web/account/deletion", "/v1/web/sign-in"]);
  });

  it("keeps a prepared export for a second tap when the share seam needs one, and hands it over from finishExport (CodeRabbit on #766)", async () => {
    const { client } = makeTransport(() => ({ status: 200, body: { tenant: SHOP, chats: [] } }));
    const delivered: Array<[string, string]> = [];
    let needTap = true;
    const data = cloudDataApi(client, SHOP, [], {
      now: () => NOW,
      onDeleted: () => {},
      save: (name, body) => {
        if (needTap) throw new Error("share_needs_tap");
        delivered.push([name, body]);
      },
    });
    expect(await data.finishExport!()).toEqual({ ok: false, code: "save_failed" });
    expect(await data.exportData()).toEqual({ ok: false, code: "export_ready" });
    expect(delivered).toEqual([]);
    // Still no tap: it stays prepared and says so again.
    expect(await data.finishExport!()).toEqual({ ok: false, code: "export_ready" });
    needTap = false;
    const done = await data.finishExport!();
    expect(done.ok).toBe(true);
    expect(delivered).toHaveLength(1);
    expect(JSON.parse(delivered[0]![1])).toEqual({ tenant: SHOP, chats: [] });
    // Delivered once: a third tap has nothing left to hand over.
    expect(await data.finishExport!()).toEqual({ ok: false, code: "save_failed" });
    expect(delivered).toHaveLength(1);
  });

  it("holds a sign-in until the deletion's own cookie clear has settled, so the clear cannot undo it (CodeRabbit on #766)", async () => {
    const clear = deferred<boolean>();
    const order: string[] = [];
    const transport: CloudTransport = {
      send: async (request) => {
        order.push(request.path);
        return request.path === "/v1/web/account/deletion" ? { status: 200, body: { deleted: true } } : { status: 200, body: { signedIn: true } };
      },
      forget: () => {
        order.push("forget");
        return clear.promise;
      },
    };
    const client = cloudClient(transport);
    const deleting = client.accountDeletion([{ shop: SHOP, name: "Northlight Studio" }], () => order.push("signed-out"));
    await vi.waitFor(() => expect(order).toContain("forget"));
    const signing = client.signIn("a@b.co", "123456");
    await Promise.resolve();
    await Promise.resolve();
    expect(order).not.toContain("/v1/web/sign-in");
    clear.resolve(true);
    await deleting;
    expect((await signing).ok).toBe(true);
    expect(order).toEqual(["/v1/web/account/deletion", "signed-out", "forget", "/v1/web/sign-in"]);
  });

  it("keeps a sign-in waiting for the first deletion when a second one is refused at once (CodeRabbit on #766)", async () => {
    const first = deferred<CloudReply>();
    const order: string[] = [];
    let deletions = 0;
    const transport: CloudTransport = {
      send: (request) => {
        order.push(request.path);
        if (request.path !== "/v1/web/account/deletion") return Promise.resolve({ status: 200, body: { signedIn: true } });
        deletions += 1;
        return deletions === 1 ? first.promise : Promise.resolve({ status: 409, body: { error: "deletion_running" } });
      },
      forget: async () => true,
    };
    const client = cloudClient(transport);
    // A read first, so the client is warm and the second deletion is not queued behind the first by the cold-start gate.
    await client.approvals(SHOP, "open");
    const one = client.accountDeletion([{ shop: SHOP, name: "Northlight Studio" }]);
    await vi.waitFor(() => expect(deletions).toBe(1));
    // The second call is answered and finished first; it must not release the barrier the first still holds.
    await client.accountDeletion([{ shop: SHOP, name: "Northlight Studio" }]);
    const signing = client.signIn("a@b.co", "123456");
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(order).not.toContain("/v1/web/sign-in");
    first.resolve({ status: 200, body: { deleted: true } });
    await one;
    expect((await signing).ok).toBe(true);
    expect(order.indexOf("/v1/web/sign-in")).toBeGreaterThan(order.lastIndexOf("/v1/web/account/deletion"));
  });

  it("does not spend a sign-in code while a pending jar clear still fails, and signs in once it clears (CodeRabbit on #766)", async () => {
    const sent: CloudRequest[] = [];
    let jarWorks = false;
    const transport: CloudTransport = {
      send: async (request) => {
        sent.push(request);
        return request.path === "/v1/web/account/deletion" ? { status: 200, body: { deleted: true } } : { status: 200, body: { signedIn: true } };
      },
      forget: async () => jarWorks,
    };
    const client = cloudClient(transport);
    const deleted = await client.accountDeletion([{ shop: SHOP, name: "Northlight Studio" }]);
    expect(deleted).toEqual({ ok: true, value: { status: 200, body: { deleted: true }, jarCleanupFailed: true } });
    const blocked = await client.signIn("a@b.co", "123456");
    expect(blocked.ok).toBe(false);
    expect(sent.filter((r) => r.path === "/v1/web/sign-in")).toHaveLength(0);
    jarWorks = true;
    expect((await client.signIn("a@b.co", "123456")).ok).toBe(true);
    expect(sent.filter((r) => r.path === "/v1/web/sign-in")).toHaveLength(1);
  });
});

describe("cloudScheduledApi approval-core rules", () => {
  const night = {
    id: "rt-night",
    name: "Night replies",
    when: "Every night 21:00 to 08:00",
    action: "reply",
    timeZone: "Asia/Bangkok",
    paused: false,
    next: "2026-12-07T14:00:00Z",
    trigger: { kind: "window", from: "21:00", to: "08:00" },
    allowable: true,
    allowance: null,
  };
  const brief = { ...night, id: "rt-brief", name: "Morning brief", action: "brief", allowable: false };
  const daytime = { ...night, id: "rt-day", name: "Day replies", trigger: { kind: "window", from: "09:00", to: "17:00" }, allowable: false };

  it("refuses ineligible routines locally via approval-core grantAllowance and sends order_status_reply for eligible night reply", async () => {
    const { client, sent } = makeTransport((req) => {
      if (req.path === "/v1/web/routines") return { status: 200, body: { routines: [night, brief, daytime] } };
      return { status: 200, body: { routine: { ...night, allowance: { from: "21:00", to: "08:00" } } } };
    });
    const api = cloudScheduledApi(client, SHOP, { now: () => NOW });
    const list = await api.list();
    expect(list.ok).toBe(true);
    expect(await api.allow("rt-brief")).toEqual({ ok: false, code: "not_a_reply_routine" });
    expect(await api.allow("rt-day")).toEqual({ ok: false, code: "not_a_night_window" });
    expect(await api.allow("missing")).toEqual({ ok: false, code: "not_found" });
    expect(sent).toHaveLength(1);

    const granted = await api.allow("rt-night");
    expect(granted.ok && granted.value.night).toEqual({ from: "21:00", to: "08:00" });
    expect(sent[1]).toEqual({
      method: "POST",
      path: "/v1/web/routines/allowance",
      // The window the owner was shown travels with the grant, so a changed window is refused by the server.
      body: { routineId: "rt-night", scope: "order_status_reply", from: "21:00", to: "08:00", shop: SHOP },
    });
  });

  it("enforces 3-step routine removal, single-use concurrent guard, and MAX_HELD_ASKS + 1 eviction", async () => {
    let askCounter = 0;
    const step2Gate = deferred<CloudReply>();
    const step3Gate = deferred<CloudReply>();
    const { client, sent } = makeTransport((req) => {
      if (req.path === "/v1/web/routines/removal") {
        askCounter += 1;
        const body = req.body as { routineId: string; name: string };
        return {
          status: 200,
          body: {
            request: makeCommandRequest(`ask-${askCounter}`, {
              action: "routine.remove",
              routineId: body.routineId,
              name: body.name,
              tenant: SHOP,
            }),
          },
        };
      }
      if (req.path === "/v1/web/routines/removal/decision") return step2Gate.promise;
      if (req.path === "/v1/web/routines/remove") return step3Gate.promise;
      return { status: 404, body: { error: "not_found" } };
    });

    const api = cloudScheduledApi(client, SHOP, { now: () => NOW });
    const item = { id: "rt-1", name: "Daily check", when: "08:00", paused: false, next: null, night: null, window: null };

    // Limit + 1: opening MAX_HELD_ASKS + 1 asks evicts the oldest ask (`ask-1`) while keeping the latest.
    const firstAsk = await api.openRemoval(item);
    expect(firstAsk).toEqual({ ok: true, value: { id: "ask-1", revision: 1 } });
    let lastAsk = firstAsk;
    for (let i = 0; i < MAX_HELD_ASKS; i += 1) {
      lastAsk = await api.openRemoval(item);
    }
    expect(await api.decideRemoval({ id: "ask-1", revision: 1 }, true)).toEqual({ ok: false, code: "approval_required" });
    expect(lastAsk.ok).toBe(true);
    if (!lastAsk.ok) return;

    // Step 3 without step 2 is refused locally.
    expect(await api.remove("rt-1", lastAsk.value)).toEqual({ ok: false, code: "approval_required" });

    // Concurrent second delivery of step 2 is refused locally without sending a second decision POST.
    const firstDecide = api.decideRemoval(lastAsk.value, true);
    const secondDecide = await api.decideRemoval(lastAsk.value, true);
    expect(secondDecide).toEqual({ ok: false, code: "approval_consumed" });
    step2Gate.resolve({ status: 200, body: { decision: makeOwnerDecision(lastAsk.value.id, "remove", lastAsk.value.revision) } });
    expect(await firstDecide).toEqual({ ok: true, value: null });
    expect(sent.filter((r) => r.path === "/v1/web/routines/removal/decision")).toHaveLength(1);
    // Re-deciding an already approved ask is also refused locally.
    expect(await api.decideRemoval(lastAsk.value, true)).toEqual({ ok: false, code: "approval_required" });

    // Concurrent second delivery of step 3 is refused locally without sending a second POST.
    const firstRemove = api.remove("rt-1", lastAsk.value);
    const secondRemove = await api.remove("rt-1", lastAsk.value);
    expect(secondRemove).toEqual({ ok: false, code: "approval_consumed" });
    step3Gate.resolve({ status: 200, body: { removed: "rt-1" } });
    expect(await firstRemove).toEqual({ ok: true, value: "rt-1" });
    expect(sent.filter((r) => r.path === "/v1/web/routines/remove")).toHaveLength(1);
  });
});

describe("cloudCustomizeApi and readCloudBudget", () => {
  it("refuses 3-step Forget if tenant mismatches, decision declines, or ask expired", async () => {
    let time = NOW;
    const { client, sent } = makeTransport((req) => {
      if (req.path === "/v1/web/memory/removal") {
        const body = req.body as { id: string; text: string };
        return {
          status: 200,
          body: {
            request: makeCommandRequest(`f-${body.id}`, {
              action: "memory.forget",
              factId: body.id,
              text: body.text,
              tenant: body.id === "wrong-shop" ? "other_shop" : SHOP,
            }),
          },
        };
      }
      if (req.path === "/v1/web/memory/removal/decision") {
        const body = req.body as { approval: string; approve: boolean; seenRevision: number };
        return {
          status: 200,
          body: { decision: makeOwnerDecision(body.approval, body.approve ? "remove" : "keep", body.seenRevision) },
        };
      }
      return { status: 200, body: { id: "f1" } };
    });

    const api = cloudCustomizeApi(client, SHOP, WORDS, { now: () => time });
    const badTenant = await api.openForget({ id: "wrong-shop", text: "X", status: "confirmed", source: "", corrected: false, notUsed: null });
    expect(badTenant).toEqual({ ok: false, code: "bad_response" });

    const fact = { id: "f1", text: "Closed Mondays", status: "confirmed" as const, source: "", corrected: false, notUsed: null };
    const opened = await api.openForget(fact);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(await api.decideForget(opened.value, false)).toEqual({ ok: true, value: null });
    expect(await api.forget(fact, opened.value)).toEqual({ ok: false, code: "approval_required" });

    const opened2 = await api.openForget(fact);
    expect(opened2.ok).toBe(true);
    if (!opened2.ok) return;
    expect(await api.decideForget(opened2.value, true)).toEqual({ ok: true, value: null });
    time = NOW + 700_000;
    expect(await api.forget(fact, opened2.value)).toEqual({ ok: false, code: "approval_expired" });
    expect(sent.filter((r) => r.path === "/v1/web/memory/forget")).toHaveLength(0);
  });

  it("reads budget strictly as non-negative integer satang and rejects floats, negatives, and owner_only", async () => {
    const cases: Array<[CloudReply, { spentSatang: number; capSatang: number; freeCap?: true } | null]> = [
      // The free allowance flag is kept only when it is exactly `true`, as the web parser does.
      [{ status: 200, body: { spentSatang: 5, capSatang: 100, freeCap: true } }, { spentSatang: 5, capSatang: 100, freeCap: true }],
      [{ status: 200, body: { spentSatang: 5, capSatang: 100, freeCap: "true" } }, { spentSatang: 5, capSatang: 100 }],
      [{ status: 200, body: { spentSatang: 0, capSatang: 50_000 } }, { spentSatang: 0, capSatang: 50_000 }],
      [{ status: 200, body: { spentSatang: 18_725, capSatang: 50_000 } }, { spentSatang: 18_725, capSatang: 50_000 }],
      [{ status: 200, body: { spentSatang: 18.75, capSatang: 50_000 } }, null],
      [{ status: 200, body: { spentSatang: -1, capSatang: 50_000 } }, null],
      [{ status: 403, body: { error: "owner_only" } }, null],
    ];
    for (const [reply, expected] of cases) {
      const { client } = makeTransport(() => reply);
      expect(await readCloudBudget(client, SHOP)).toEqual(expected);
    }
  });
});

describe("cloudCustomizeApi and a fact Manut keeps but does not use (item 378)", () => {
  const fact = (id: string, status: unknown, notUsed?: unknown) =>
    ({ id, text: `Fact ${id}`, status, source: { kind: "owner" }, updatedAt: 1, ...(notUsed === undefined ? {} : { notUsed }) });

  it("reads the API's notUsed in any state, shows every state the API holds back as waiting, and keeps the list whole", async () => {
    const { client } = makeTransport(() => ({ status: 200, body: { facts: [
      fact("f1", "confirmed"), fact("f2", "confirmed", "looks_like_password"), fact("f3", "stale", "looks_like_card_number"),
      fact("f4", "disputed", "looks_like_id_number"), fact("f5", "overruled", "looks_like_bank_account"), fact("f6", "waiting"),
      fact("f7", "stale"), fact("f8", "trusted", null),
    ] } }));
    const list = await cloudCustomizeApi(client, SHOP, WORDS, { now: () => NOW }).list();
    expect(list.ok && list.value.map((f) => [f.id, f.status, f.notUsed])).toEqual([
      ["f1", "confirmed", null], ["f2", "confirmed", "looks_like_password"], ["f3", "waiting", "looks_like_card_number"],
      ["f4", "waiting", "looks_like_id_number"], ["f5", "waiting", "other"], ["f6", "waiting", null], ["f7", "waiting", null],
      ["f8", "waiting", null],
    ]);
  });

  it("still refuses the whole list for a fact it cannot read: a status that is not text, no words, or no source", async () => {
    for (const bad of [fact("f2", 7), fact("f2", null), { ...fact("f2", "confirmed"), text: 3 }, { ...fact("f2", "confirmed"), source: null }]) {
      const { client } = makeTransport(() => ({ status: 200, body: { facts: [fact("f1", "confirmed"), bad] } }));
      expect(await cloudCustomizeApi(client, SHOP, WORDS, { now: () => NOW }).list(), JSON.stringify(bad)).toEqual({ ok: false, code: "bad_response" });
    }
  });

  it("reads it on a change's answer too", async () => {
    const { client } = makeTransport(() => ({ status: 200, body: fact("f2", "confirmed", "looks_like_password") }));
    expect(await cloudCustomizeApi(client, SHOP, WORDS, { now: () => NOW }).confirm("f2")).toMatchObject({ ok: true, value: { id: "f2", notUsed: "looks_like_password" } });
  });
});

describe("cloudSitesApi and cloudDataApi security and offline rules", () => {
  it("validates Google OAuth URL strictly to https://accounts.google.com and never logs passwords", async () => {
    expect(cloudConsentUrl({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=1" })).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth?state=1",
    );
    for (const bad of [
      "http://accounts.google.com/o/oauth2/v2/auth",
      "https://evil.example/accounts.google.com",
      "https://accounts.google.com.evil.example/auth",
      "javascript:alert(1)",
    ]) {
      expect(cloudConsentUrl({ url: bad })).toBeNull();
    }

    const opened: string[] = [];
    const logs: unknown[][] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args));
    }
    const { client } = makeTransport((req) => {
      if (req.path === "/v1/web/vault/sign-ins") {
        return {
          status: 200,
          body: {
            signIn: {
              id: "si-1",
              site: "Lazada",
              origins: ["https://sellercenter.lazada.co.th"],
              username: "fon",
              members: ["nam"],
              state: "working",
              passwordSetAt: "2026-12-07T00:00:00Z",
            },
          },
        };
      }
      return { status: 200, body: { url: "https://accounts.google.com/o/oauth2/v2/auth?s=1" } };
    });
    const sites = cloudSitesApi(client, SHOP, { openExternal: (u) => opened.push(u) });
    const added = await sites.add(
      { site: "Lazada", origins: ["https://sellercenter.lazada.co.th"], username: "fon", members: ["nam"] },
      SECRET,
    );
    expect(added.ok).toBe(true);
    expect(JSON.stringify(added)).not.toContain(SECRET);
    expect(JSON.stringify(logs)).not.toContain(SECRET);

    sites.openExternal?.("https://evil.example/phish");
    sites.openExternal?.("https://evil@accounts.google.com/o/oauth2/v2/auth?s=1");
    sites.openExternal?.("https://accounts.google.com:8443/o/oauth2/v2/auth?s=1");
    sites.openExternal?.("https://accounts.google.com/o/oauth2/v2/auth?s=1");
    expect(opened).toEqual(["https://accounts.google.com/o/oauth2/v2/auth?s=1"]);
  });

  it("blocks all mutations cleanly when offline without calling transport or mutating held deletion state", async () => {
    let online = false;
    const { client, sent } = makeTransport(() => ({ status: 200, body: {} }));
    const ws: CloudWorkspace = { id: SHOP, name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
    const factory = createCloudControlsFactory({ isOnline: () => online, save: () => {} });
    const bundle = factory({
      client,
      workspace: ws,
      workspaces: [ws],
      words: WORDS,
      now: () => NOW,
      onEnded: () => {},
      onDeleted: () => {},
    });

    expect(await bundle.scheduled!.pause("rt-1")).toEqual({ ok: false, code: "network" });
    expect(await bundle.customize!.remember("Closed Sunday")).toEqual({ ok: false, code: "network" });
    expect(await bundle.sites!.remove("si-1")).toEqual({ ok: false, code: "network" });
    expect(await bundle.data!.exportData()).toEqual({ ok: false, code: "network" });
    expect(await bundle.data!.deleteAccount([{ shop: SHOP, name: "Northlight Studio" }])).toEqual({ ok: false, code: "network" });
    expect(sent).toHaveLength(0);
    // Pre-flight offline refusal never sent the deletion, so nothing was held.
    expect(hasHeldCloudDeletion()).toBe(false);

    // Turning online allows requests through.
    online = true;
    await bundle.scheduled!.pause("rt-1");
    expect(sent).toHaveLength(1);
  });

  it("holds confirmation across deletion_incomplete/503/429/401, allows accountOnly retry, and clears on 200 or name_mismatch", async () => {
    const replies: CloudReply[] = [
      { status: 500, body: { error: "deletion_incomplete" } },
      { status: 503, body: { error: "account_unavailable" } },
      { status: 429, body: { error: "rate_limited" } },
      { status: 401, body: { error: "signed_out" } },
      { status: 200, body: { deleted: true } },
    ];
    let deletedCount = 0;
    let endedCount = 0;
    const { client, forgotten } = makeTransport(() => replies.shift() ?? { status: 400, body: { error: "name_mismatch" } });
    const ws: CloudWorkspace = { id: SHOP, name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
    const api = cloudDataApi(client, SHOP, [ws], { onDeleted: () => (deletedCount += 1), onEnded: () => (endedCount += 1) });
    const conf = [{ shop: SHOP, name: "Northlight Studio" }];

    expect(await api.deleteAccount(conf)).toEqual({ ok: false, code: "deletion_incomplete" });
    expect(api.pending()).toEqual(conf);
    expect(await api.deleteAccount(conf)).toEqual({ ok: false, code: "account_unavailable" });
    expect(api.pending()).toEqual(conf);
    expect(await api.deleteAccount(conf)).toEqual({ ok: false, code: "rate_limited" });
    expect(api.pending()).toEqual(conf);
    expect(await api.deleteAccount(conf)).toEqual({ ok: false, code: "signed_out" });
    expect(api.pending()).toEqual(conf);
    expect(endedCount).toBe(1);

    // After signing back in with zero owned workspaces, accountOnlyDataApi finishes with the held confirmation.
    const accountOnly = cloudAccountOnlyDataApi(client, { onDeleted: () => (deletedCount += 1), onEnded: () => (endedCount += 1) });
    expect(accountOnly.accountOnly).toBe(true);
    expect(await accountOnly.exportData()).toEqual({ ok: false, code: "no_workspace" });
    expect(await accountOnly.deleteAccount(accountOnly.pending()!)).toEqual({ ok: true, value: null });
    expect(hasHeldCloudDeletion()).toBe(false);
    expect(deletedCount).toBe(1);
    expect(forgotten()).toBe(1);
  });

  it("scopes factory strictly by owner vs helper role and picks active workspace safely", () => {
    const ownerWs: CloudWorkspace = { id: "ws_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
    const helperWs: CloudWorkspace = { id: "ws_2", name: "Noi Studio", ownerName: "Noi", role: "helper", you: "h-1", ready: true };
    const unreadyWs: CloudWorkspace = { id: "ws_3", name: "Pending", ownerName: "Fon", role: "owner", you: "o-1", ready: false };

    expect(pickActiveWorkspace([ownerWs, helperWs], null)?.id).toBe("ws_1");
    expect(pickActiveWorkspace([ownerWs, helperWs], "ws_2")?.id).toBe("ws_2");
    expect(pickActiveWorkspace([ownerWs, helperWs], "ws_missing")?.id).toBe("ws_1");
    expect(pickActiveWorkspace([ownerWs, unreadyWs], "ws_3")?.id).toBe("ws_1");

    const { client } = makeTransport(() => ({ status: 200, body: {} }));
    const factory = createCloudControlsFactory();
    const helperBundle = factory({
      client,
      workspace: helperWs,
      workspaces: [ownerWs, helperWs],
      words: WORDS,
      now: () => NOW,
      onEnded: () => {},
      onDeleted: () => {},
    });
    expect(helperBundle.scheduled).toBeNull();
    expect(helperBundle.customize).toBeNull();
    expect(helperBundle.sites).toBeNull();
    expect(helperBundle.data).toBeNull();
    expect(helperBundle.readBudget).not.toBeNull();
  });

  it("revalidates on owner-only 403 owner_only and any 401, but not on helper budget 403 owner_only", async () => {
    let ended = 0;
    const { client } = makeTransport((req) => {
      if (req.path === "/v1/web/budget") return { status: 403, body: { error: "owner_only" } };
      if (req.path === "/v1/web/routines") return { status: 403, body: { error: "owner_only" } };
      return { status: 401, body: { error: "session_expired" } };
    });

    // Helper budget 403 owner_only is expected and must not trigger account revalidation.
    expect(await readCloudBudget(client, SHOP, { onEnded: () => (ended += 1) })).toBeNull();
    expect(ended).toBe(0);

    // Owner-only control route 403 owner_only triggers account revalidation so a demoted helper loses owner pages.
    const sched = cloudScheduledApi(client, SHOP, { onEnded: () => (ended += 1) });
    expect(await sched.list()).toEqual({ ok: false, code: "owner_only" });
    expect(ended).toBe(1);

    // Any 401 (even with an error code other than signed_out) triggers account revalidation.
    const cust = cloudCustomizeApi(client, SHOP, WORDS, { onEnded: () => (ended += 1) });
    expect(await cust.list()).toEqual({ ok: false, code: "session_expired" });
    expect(ended).toBe(2);
  });

  it("consumes step-3 approval on ambiguous post-dispatch failure (500/network/bad 200) while keeping pre-flight offline and 429 retryable", async () => {
    let online = false;
    const step3Replies: Array<CloudReply> = [
      { status: 429, body: { error: "rate_limited" } },
      { status: 500, body: { error: "internal" } },
    ];
    let step3Count = 0;
    const { client } = makeTransport((req) => {
      if (req.path === "/v1/web/routines/removal") {
        return {
          status: 200,
          body: {
            request: makeCommandRequest("ask-replay", {
              action: "routine.remove",
              routineId: "rt-1",
              name: "Daily check",
              tenant: SHOP,
            }),
          },
        };
      }
      if (req.path === "/v1/web/routines/removal/decision") {
        return { status: 200, body: { decision: makeOwnerDecision("ask-replay", "remove", 1) } };
      }
      if (req.path === "/v1/web/routines/remove") {
        step3Count += 1;
        return step3Replies.shift() ?? { status: 200, body: { removed: "rt-1" } };
      }
      return { status: 404, body: { error: "not_found" } };
    });

    const api = cloudScheduledApi(client, SHOP, { now: () => NOW, isOnline: () => online });
    online = true;
    const ask = await api.openRemoval({ id: "rt-1", name: "Daily check", when: "08:00", paused: false, next: null, night: null, window: null });
    expect(ask.ok).toBe(true);
    if (!ask.ok) return;
    expect(await api.decideRemoval(ask.value, true)).toEqual({ ok: true, value: null });

    // Pre-flight offline refuses without sending or consuming the approval.
    online = false;
    expect(await api.remove("rt-1", ask.value)).toEqual({ ok: false, code: "network" });
    expect(step3Count).toBe(0);

    // 429 rate_limited leaves the approval spendable.
    online = true;
    expect(await api.remove("rt-1", ask.value)).toEqual({ ok: false, code: "rate_limited" });
    expect(step3Count).toBe(1);

    // 500 ambiguous post-dispatch failure consumes the approval so a retry cannot replay the POST.
    expect(await api.remove("rt-1", ask.value)).toEqual({ ok: false, code: "internal" });
    expect(step3Count).toBe(2);
    expect(await api.remove("rt-1", ask.value)).toEqual({ ok: false, code: "approval_required" });
    expect(step3Count).toBe(2);
  });

  it("scopes heldCloudDeletion by person id and notifies subscribers reactively", async () => {
    const userA: CloudWorkspace = { id: "ws_a", name: "Shop A", ownerName: "Fon", role: "owner", you: "person-a", ready: true };
    const userB: CloudWorkspace = { id: "ws_b", name: "Shop B", ownerName: "Noi", role: "helper", you: "person-b", ready: true };
    let notifications = 0;
    const unsub = subscribeHeldCloudDeletion(() => (notifications += 1));
    try {
      const { client } = makeTransport(() => ({ status: 500, body: { error: "deletion_incomplete" } }));
      const apiA = cloudDataApi(client, userA.id, [userA], { onDeleted: () => {} });
      await apiA.deleteAccount([{ shop: userA.id, name: userA.name }]);
      expect(notifications).toBe(1);
      expect(hasHeldCloudDeletion([userA])).toBe(true);
      expect(hasHeldCloudDeletion([])).toBe(true);
      // A different signed-in person never inherits userA's held deletion or account-only recovery.
      expect(hasHeldCloudDeletion([userB])).toBe(false);
      const factory = createCloudControlsFactory();
      const bundleB = factory({
        client,
        workspace: userB,
        workspaces: [userB],
        words: WORDS,
        now: () => NOW,
        onEnded: () => {},
        onDeleted: () => {},
      });
      expect(bundleB.hasPendingDeletion).toBe(false);
      expect(bundleB.data).toBeNull();
      forgetHeldCloudDeletion();
      expect(notifications).toBe(2);
    } finally {
      unsub();
    }
  });

  it("reopens on 401 session_ended and retries safe GET once, never replaying POST writes", async () => {
    let listCalls = 0;
    let pauseCalls = 0;
    let reopenCalls = 0;
    let ended = 0;
    const { client } = makeTransport((req) => {
      if (req.path === "/v1/web/shops") {
        reopenCalls += 1;
        return { status: 200, body: { shops: [{ id: SHOP, name: "Shop A", ownerName: "Fon", role: "owner", you: "o-1", ready: true }] } };
      }
      if (req.path === "/v1/web/routines") {
        listCalls += 1;
        return listCalls === 1
          ? { status: 401, body: { error: "session_ended" } }
          : { status: 200, body: { routines: [] } };
      }
      if (req.path === "/v1/web/routines/pause") {
        pauseCalls += 1;
        return { status: 401, body: { error: "session_ended" } };
      }
      return { status: 500, body: {} };
    });
    const api = cloudScheduledApi(client, SHOP, { now: () => NOW, onEnded: () => (ended += 1) });
    expect(await api.list()).toEqual({ ok: true, value: [] });
    expect(listCalls).toBe(2);
    expect(reopenCalls).toBe(1);
    expect(ended).toBe(0);

    // POST write on 401 session_ended reopens once for manual retry but never replays the POST.
    expect(await api.pause("rt-1")).toEqual({ ok: false, code: "session_ended" });
    expect(pauseCalls).toBe(1);
    expect(reopenCalls).toBe(2);
    expect(ended).toBe(0);

    // If reopen reveals the account is signed out, `onEnded` fires and returns `signed_out`.
    const signedOutClient = makeTransport((req) =>
      req.path === "/v1/web/shops"
        ? { status: 401, body: { error: "signed_out", emailSignIn: true } }
        : { status: 401, body: { error: "session_ended" } },
    ).client;
    let signedOutEnded = 0;
    const apiOut = cloudScheduledApi(signedOutClient, SHOP, { now: () => NOW, onEnded: () => (signedOutEnded += 1) });
    expect(await apiOut.list()).toEqual({ ok: false, code: "signed_out" });
    expect(signedOutEnded).toBe(1);
  });

  it("stages Scheduled list parsing so a malformed sibling row never mutates allowance rules", async () => {
    let calls = 0;
    const { client, sent } = makeTransport((req) => {
      if (req.path === "/v1/web/routines") {
        calls += 1;
        if (calls === 1) {
          return {
            status: 200,
            body: {
              routines: [
                {
                  id: "rt-1",
                  name: "Night replies",
                  when: "21:00 to 08:00",
                  action: "reply",
                  timeZone: "Asia/Bangkok",
                  paused: false,
                  next: null,
                  trigger: { kind: "window", from: "21:00", to: "08:00" },
                  allowable: true,
                  allowance: null,
                },
              ],
            },
          };
        }
        // Second list tries to shift rt-1 to an ineligible action, then fails validation on the sibling row.
        return {
          status: 200,
          body: {
            routines: [
              {
                id: "rt-1",
                name: "Night replies",
                when: "21:00 to 08:00",
                action: "brief",
                timeZone: "Asia/Bangkok",
                paused: false,
                next: null,
                trigger: { kind: "cron" },
                allowable: false,
                allowance: null,
              },
              { id: 123 },
            ],
          },
        };
      }
      if (req.path === "/v1/web/routines/allowance") {
        return {
          status: 200,
          body: {
            routine: {
              id: "rt-1",
              name: "Night replies",
              when: "21:00 to 08:00",
              action: "reply",
              timeZone: "Asia/Bangkok",
              paused: false,
              next: null,
              trigger: { kind: "window", from: "21:00", to: "08:00" },
              allowable: true,
              allowance: { from: "21:00", to: "08:00" },
            },
          },
        };
      }
      return { status: 500, body: {} };
    });

    const api = cloudScheduledApi(client, SHOP, { now: () => NOW });
    expect((await api.list()).ok).toBe(true);
    expect(await api.list()).toEqual({ ok: false, code: "bad_response" });
    // Because the rejected second list did not mutate `rules`, `allow("rt-1")` still succeeds against the accepted rule.
    expect((await api.allow("rt-1")).ok).toBe(true);
    expect(sent.some((r) => r.path === "/v1/web/routines/allowance")).toBe(true);
  });

  it("rejects mismatched ask.revision on step-3 remove, forget, and removeChat, and wipes offline copy on uncertain chat delete", async () => {
    let step3Calls = 0;
    const { client } = makeTransport((req) => {
      if (req.path === "/v1/web/routines/removal") {
        return {
          status: 200,
          body: {
            request: makeCommandRequest("ask-rt", { action: "routine.remove", routineId: "rt-1", name: "Check", tenant: SHOP }, { revision: 2 }),
          },
        };
      }
      if (req.path === "/v1/web/memory/removal") {
        return {
          status: 200,
          body: {
            request: makeCommandRequest("ask-mem", { action: "memory.forget", factId: "f-1", text: "Fact", tenant: SHOP }, { revision: 2 }),
          },
        };
      }
      if (req.path === "/v1/web/chat/threads/removal") {
        return {
          status: 200,
          body: {
            request: makeCommandRequest("ask-chat", { action: "chat.thread.remove", threadId: "ch-1", title: "Order", tenant: SHOP }, { revision: 2 }),
          },
        };
      }
      if (req.path.endsWith("/decision")) {
        const body = req.body as { approval: string; seenRevision: number };
        return { status: 200, body: { decision: makeOwnerDecision(body.approval, "remove", body.seenRevision) } };
      }
      step3Calls += 1;
      return { status: 500, body: { error: "internal" } };
    });

    const sched = cloudScheduledApi(client, SHOP, { now: () => NOW });
    const rtAsk = await sched.openRemoval({ id: "rt-1", name: "Check", when: "08:00", paused: false, next: null, night: null, window: null });
    if (!rtAsk.ok) throw new Error("expected rtAsk");
    expect(await sched.decideRemoval(rtAsk.value, true)).toEqual({ ok: true, value: null });
    expect(await sched.remove("rt-1", { ...rtAsk.value, revision: 1 })).toEqual({ ok: false, code: "approval_required" });

    const cust = cloudCustomizeApi(client, SHOP, WORDS, { now: () => NOW });
    const fact = { id: "f-1", text: "Fact", status: "confirmed" as const, source: WORDS.sourceOwner, corrected: false, notUsed: null };
    const memAsk = await cust.openForget(fact);
    if (!memAsk.ok) throw new Error("expected memAsk");
    expect(await cust.decideForget(memAsk.value, true)).toEqual({ ok: true, value: null });
    expect(await cust.forget(fact, { ...memAsk.value, revision: 1 })).toEqual({ ok: false, code: "approval_required" });

    const removedOffline: string[] = [];
    const data = cloudDataApi(client, SHOP, [], { now: () => NOW, onDeleted: () => {}, onChatRemoved: (id) => removedOffline.push(id) });
    const chat = { id: "ch-1", title: "Order", messageCount: 2 };
    const chatAsk = await data.openChatRemoval(chat);
    if (!chatAsk.ok) throw new Error("expected chatAsk");
    expect(await data.decideChatRemoval(chatAsk.value, true)).toEqual({ ok: true, value: null });
    expect(await data.removeChat(chat, { ...chatAsk.value, revision: 1 })).toEqual({ ok: false, code: "approval_required" });
    expect(step3Calls).toBe(0);
    expect(removedOffline).toEqual([]);

    // Now send with the matching revision: post-dispatch 500 consumes the approval and triggers fail-closed offline wipe.
    expect(await data.removeChat(chat, chatAsk.value)).toEqual({ ok: false, code: "internal" });
    expect(step3Calls).toBe(1);
    expect(removedOffline).toEqual(["ch-1"]);
    expect(await data.removeChat(chat, chatAsk.value)).toEqual({ ok: false, code: "approval_required" });
  });

  it("keeps the offline copy and the approval when the proxy refused the chat removal before dispatch (CodeRabbit on #766)", async () => {
    let posts = 0;
    let reopenWorks = true;
    const { client } = makeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") {
        return { status: 200, body: { request: makeCommandRequest("ask-chat", { action: "chat.thread.remove", threadId: "ch-1", title: "Order", tenant: SHOP }) } };
      }
      if (req.path.endsWith("/decision")) {
        const body = req.body as { approval: string; seenRevision: number };
        return { status: 200, body: { decision: makeOwnerDecision(body.approval, "remove", body.seenRevision) } };
      }
      if (req.path === "/v1/web/shops") {
        return reopenWorks
          ? { status: 200, body: { shops: [{ id: SHOP, name: "Shop A", ownerName: "Fon", role: "owner", you: "o-1", ready: true }] } }
          : { error: "offline" };
      }
      posts += 1;
      return posts < 3 ? { status: 401, body: { error: "session_ended" } } : { status: 200, body: { id: "ch-1" } };
    });
    const removedOffline: string[] = [];
    const removedIn: string[] = [];
    const data = cloudDataApi(client, SHOP, [], { now: () => NOW, onDeleted: () => {}, onChatRemoved: (id, workspace) => (removedOffline.push(id), removedIn.push(workspace)) });
    const chat = { id: "ch-1", title: "Order", messageCount: 2 };
    const ask = await data.openChatRemoval(chat);
    if (!ask.ok) throw new Error("expected ask");
    expect(await data.decideChatRemoval(ask.value, true)).toEqual({ ok: true, value: null });
    expect(await data.removeChat(chat, ask.value)).toEqual({ ok: false, code: "session_ended" });
    reopenWorks = false;
    expect(await data.removeChat(chat, ask.value)).toEqual({ ok: false, code: "network" });
    expect(removedOffline).toEqual([]);
    // The same approval still works once the write can go through.
    reopenWorks = true;
    expect(await data.removeChat(chat, ask.value)).toEqual({ ok: true, value: null });
    expect(removedOffline).toEqual(["ch-1"]);
    // The callback is told the workspace the removal was sent from (CodeRabbit on #766).
    expect(removedIn).toEqual([SHOP]);
  });

  it("handles too_large exports, skips save when workspace switches mid-export, and retries only forget() after failed Keychain cleanup", async () => {
    const saved: string[] = [];
    const tooLargeClient = makeTransport(() => ({ error: "too_large" })).client;
    const tooLargeData = cloudDataApi(tooLargeClient, SHOP, [], { now: () => NOW, onDeleted: () => {}, save: (name) => { saved.push(name); } });
    expect(await tooLargeData.exportData()).toEqual({ ok: false, code: "too_large" });
    expect(saved).toEqual([]);

    // Workspace switching while GET /v1/web/tenant/export is in flight skips save().
    const gate = deferred<CloudReply>();
    let stillActive = true;
    const slowClient = makeTransport(() => gate.promise).client;
    const slowData = cloudDataApi(slowClient, SHOP, [], {
      now: () => NOW,
      onDeleted: () => {},
      isStillActive: () => stillActive,
      save: async (name) => { saved.push(name); },
    });
    const exporting = slowData.exportData();
    stillActive = false;
    gate.resolve({ status: 200, body: { tenant: SHOP, chats: [] } });
    expect(await exporting).toEqual({ ok: false, code: "workspace_changed" });
    expect(saved).toEqual([]);

    // Confirmed 200 account deletion with failing transport.forget() never repeats deletion POST and retries only forget() on check.
    let forgetAttempts = 0;
    let forgetSucceeds = false;
    const deletionRequests: CloudRequest[] = [];
    const jarTransport: CloudTransport = {
      send: async (req) => {
        deletionRequests.push(req);
        if (req.path === "/v1/web/account/deletion") return { status: 200, body: { deleted: true } };
        return { status: 200, body: { shops: [] } };
      },
      forget: async () => {
        forgetAttempts += 1;
        return forgetSucceeds;
      },
      mayHaveSession: async () => !forgetSucceeds,
    };
    const jarClient = cloudClient(jarTransport);
    const events: string[] = [];
    const jarData = cloudDataApi(jarClient, SHOP, [], {
      now: () => NOW,
      onDeleted: () => events.push("deleted"),
      onJarCleanupFailed: () => events.push("jar"),
    });
    expect(await jarData.deleteAccount([{ shop: SHOP, name: "Shop A" }])).toEqual({ ok: true, value: null });
    expect(events).toEqual(["deleted", "jar"]);
    expect(forgetAttempts).toBe(1);

    // Next workspaces() check retries ONLY forget(), reports jarCleanupFailed while failing, then clears once forget() succeeds.
    expect(await jarClient.workspaces()).toEqual({ ok: true, value: { signedIn: false, emailSignIn: true, jarCleanupFailed: true } });
    expect(forgetAttempts).toBe(2);
    expect(deletionRequests.map((r) => r.path)).toEqual(["/v1/web/account/deletion"]);

    forgetSucceeds = true;
    expect(await jarClient.workspaces()).toEqual({ ok: true, value: { signedIn: false, emailSignIn: true } });
    expect(forgetAttempts).toBe(3);
    expect(deletionRequests.map((r) => r.path)).toEqual(["/v1/web/account/deletion"]);
  });
});

describe("overlapping jar cleanup retries share one clear (CodeRabbit on #766)", () => {
  it("starts one native clear for a workspace check and a sign-in, and sends the sign-in only after it", async () => {
    const clearing = deferred<boolean>();
    let forgets = 0;
    const order: string[] = [];
    const t: CloudTransport = {
      send: async (req) => {
        order.push(req.path);
        if (req.path === "/v1/web/account/deletion") return { status: 200, body: { deleted: true } };
        return { status: 200, body: {} };
      },
      forget: () => {
        forgets += 1;
        // The deletion's own clear fails; the retry is the one held open.
        return forgets === 1 ? Promise.resolve(false) : clearing.promise;
      },
    };
    const client = cloudClient(t);
    await client.accountDeletion([{ shop: SHOP, name: "A" }]);
    expect(forgets).toBe(1);
    const check = client.workspaces();
    const signing = client.signIn("a@b.co", "123456");
    await Promise.resolve();
    await Promise.resolve();
    expect(forgets).toBe(2);
    expect(order).toEqual(["/v1/web/account/deletion"]);
    clearing.resolve(true);
    await check;
    expect(await signing).toEqual({ ok: true, value: true });
    expect(forgets).toBe(2);
    expect(order.indexOf("/v1/web/sign-in")).toBeGreaterThan(0);
  });
});

describe("a held account deletion belongs to the person and the deletion that made it (CodeRabbit on #766)", () => {
  const ws = (id: string, you: string | null, role: "owner" | "helper" = "owner"): CloudWorkspace => ({ id, name: id, ownerName: "Fon", role, you, ready: true });
  const X = ws("ws_x", "m-x");
  const Y = ws("ws_y", "m-y");
  const conf = [
    { shop: "ws_x", name: "X" },
    { shop: "ws_y", name: "Y" },
  ];

  it("keeps Finish deleting when the first workspace is gone, and offers it to nobody else", async () => {
    const { client } = makeTransport(() => ({ status: 500, body: { error: "deletion_incomplete" } }));
    const api = cloudDataApi(client, "ws_x", [X, Y], { onDeleted: () => {}, epoch: 1 });
    expect(await api.deleteAccount(conf)).toEqual({ ok: false, code: "deletion_incomplete" });
    // X was removed: Y is first now, with its own membership id, and the same person has more to finish.
    expect(hasHeldCloudDeletion([Y], 1)).toBe(true);
    expect(cloudDataApi(client, "ws_y", [Y], { onDeleted: () => {}, epoch: 1 }).pending()).toEqual(conf);
    // Another person, with other membership ids, is not offered it.
    expect(hasHeldCloudDeletion([ws("ws_z", "m-z")], 2)).toBe(false);
  });

  it("copies no membership ids from another account's held record, and keeps the same account's (CodeRabbit on #766)", async () => {
    const { client } = makeTransport(() => ({ status: 500, body: { error: "deletion_incomplete" } }));
    await cloudDataApi(client, "ws_x", [X], { onDeleted: () => {}, epoch: 1 }).deleteAccount(conf);
    // B, a different account in a later session, stops part way: A's id m-x must not join B's record.
    const B = ws("ws_b", "m-b");
    await cloudDataApi(client, "ws_b", [B], { onDeleted: () => {}, epoch: 2 }).deleteAccount([{ shop: "ws_b", name: "B" }]);
    // Each account keeps its own record: B's did not replace A's, and each finds only its own confirmation.
    expect(hasHeldCloudDeletion([ws("ws_a2", "m-x")], 3)).toBe(true);
    expect(hasHeldCloudDeletion([B], 3)).toBe(true);
    expect(cloudDataApi(client, "ws_b", [B], { onDeleted: () => {}, epoch: 3 }).pending()).toEqual([{ shop: "ws_b", name: "B" }]);
    expect(cloudDataApi(client, "ws_x", [ws("ws_a2", "m-x")], { onDeleted: () => {}, epoch: 3 }).pending()).toEqual(conf);
  });

  it("an empty release does not void another deletion's hold", async () => {
    const late = deferred<CloudReply>();
    const lateB = deferred<CloudReply>();
    const first = makeTransport(() => late.promise);
    const second = makeTransport(() => lateB.promise);
    forgetHeldCloudDeletion();
    const running = cloudDataApi(first.client, "ws_x", [X], { onDeleted: () => {}, epoch: 1 }).deleteAccount(conf);
    const other = ws("ws_b", "m-b");
    const stopped = cloudDataApi(second.client, "ws_b", [other], { onDeleted: () => {}, epoch: 2 });
    const secondRun = stopped.deleteAccount([{ shop: "ws_b", name: "B" }]);
    // Both answers are gated: A's 200 lands and settles with nothing held while B's is still on its way, so only A's
    // release can have run when B then stops and writes its hold.
    late.resolve({ status: 200, body: { deleted: true } });
    await running;
    expect(hasHeldCloudDeletion([other], 2)).toBe(false);
    lateB.resolve({ status: 500, body: { error: "deletion_incomplete" } });
    await secondRun;
    expect(hasHeldCloudDeletion([other], 2)).toBe(true);
  });

  it("the account-only adapter keeps the membership context, so a surviving workspace still finds the hold", async () => {
    const { client } = makeTransport(() => ({ status: 500, body: { error: "deletion_incomplete" } }));
    const H = ws("ws_h", "m-x", "helper");
    await cloudDataApi(client, "ws_x", [X, H], { onDeleted: () => {}, epoch: 1 }).deleteAccount(conf);
    expect(cloudAccountOnlyDataApi(client, { onDeleted: () => {}, epoch: 9 }, [H]).pending()).toEqual(conf);
    expect(cloudAccountOnlyDataApi(client, { onDeleted: () => {}, epoch: 9 }, [ws("ws_z", "m-z")]).pending()).toBeNull();
  });

  it("matches a person with no workspace only in the session that recorded it", async () => {
    const { client } = makeTransport(() => ({ status: 500, body: { error: "deletion_incomplete" } }));
    const api = cloudDataApi(client, "ws_x", [X], { onDeleted: () => {}, epoch: 4 });
    await api.deleteAccount(conf);
    expect(hasHeldCloudDeletion([], 4)).toBe(true);
    expect(hasHeldCloudDeletion([], 5)).toBe(false);
    expect(cloudAccountOnlyDataApi(client, { onDeleted: () => {}, epoch: 5 }).pending()).toBeNull();
    expect(cloudAccountOnlyDataApi(client, { onDeleted: () => {}, epoch: 4 }).pending()).toEqual(conf);
  });

  it("does not let an older deletion's late 200 clear a record another session made", async () => {
    const late = deferred<CloudReply>();
    const first = makeTransport(() => late.promise);
    const second = makeTransport(() => ({ status: 500, body: { error: "deletion_incomplete" } }));
    let deleted = 0;
    const a = cloudDataApi(first.client, "ws_x", [X], { onDeleted: () => (deleted += 1), epoch: 1 });
    const running = a.deleteAccount(conf);
    // Signed out, and another person's deletion stops part way, before A's answer arrives.
    forgetHeldCloudDeletion();
    const other = ws("ws_b", "m-b");
    await cloudDataApi(second.client, "ws_b", [other], { onDeleted: () => {}, epoch: 2 }).deleteAccount([{ shop: "ws_b", name: "B" }]);
    expect(hasHeldCloudDeletion([other], 2)).toBe(true);
    late.resolve({ status: 200, body: { deleted: true } });
    expect(await running).toEqual({ ok: true, value: null });
    // The host is still told, and it guards by session; the other person's record is untouched.
    expect(deleted).toBe(1);
    expect(hasHeldCloudDeletion([other], 2)).toBe(true);
  });

  it("keeps a prepared export across a rebuild for an unrelated workspace's new name, and drops it when the workspace changes", async () => {
    const { client } = makeTransport(() => ({ status: 200, body: { tenant: "ws_x" } }));
    let needTap = true;
    const delivered: string[] = [];
    const save = (name: string) => {
      if (needTap) throw new Error("share_needs_tap");
      delivered.push(name);
    };
    const first = cloudDataApi(client, "ws_x", [X, Y], { onDeleted: () => {}, epoch: 1, save, now: () => NOW });
    expect(await first.exportData()).toEqual({ ok: false, code: "export_ready" });
    needTap = false;
    // Y was renamed: the adapter is rebuilt, and the second tap still finds the file.
    const rebuilt = cloudDataApi(client, "ws_x", [X, { ...Y, name: "Renamed" }], { onDeleted: () => {}, epoch: 1, save, now: () => NOW });
    expect((await rebuilt.finishExport!()).ok).toBe(true);
    expect(delivered).toHaveLength(1);
    // A file prepared for one workspace is never handed over under another.
    needTap = true;
    await first.exportData();
    needTap = false;
    const other = cloudDataApi(client, "ws_y", [X, Y], { onDeleted: () => {}, epoch: 1, save, now: () => NOW });
    expect(await other.finishExport!()).toEqual({ ok: false, code: "save_failed" });
    forgetPreparedExport();
  });

  it("keeps A's held record when B's deletion later succeeds, and B's when A's succeeds (one record per account)", async () => {
    forgetHeldCloudDeletion();
    const stop = makeTransport(() => ({ status: 500, body: { error: "deletion_incomplete" } }));
    const done = makeTransport(() => ({ status: 200, body: { deleted: true } }));
    const B = ws("ws_b", "m-b");
    await cloudDataApi(stop.client, "ws_b", [B], { onDeleted: () => {}, epoch: 2 }).deleteAccount([{ shop: "ws_b", name: "B" }]);
    await cloudDataApi(done.client, "ws_x", [X], { onDeleted: () => {}, epoch: 1 }).deleteAccount(conf);
    expect(hasHeldCloudDeletion([B], 2)).toBe(true);
    forgetHeldCloudDeletion();
  });

  it("checks the session after a deletion whose answer was lost, never sending the deletion again", async () => {
    forgetHeldCloudDeletion();
    let signedIn = false;
    const { client, sent } = makeTransport((req) =>
      req.path === "/v1/web/account/deletion"
        ? { error: "failed" }
        : signedIn ? { status: 200, body: { shops: [] } } : { status: 401, body: { error: "signed_out" } });
    let ended = 0;
    const api = cloudDataApi(client, "ws_x", [X], { onDeleted: () => {}, onEnded: () => (ended += 1), epoch: 1 });
    expect(await api.deleteAccount(conf)).toEqual({ ok: false, code: "network" });
    expect(ended).toBe(1);
    expect(sent.filter((r) => r.path === "/v1/web/account/deletion")).toHaveLength(1);
    // The signed-out answer of that one check is applied as it stands, not asked for again (a second check could fail
    // offline and leave the previous workspace on screen), and the deletion stays unconfirmed and held.
    let over = 0;
    let appliedEnded = 0;
    const applied = cloudDataApi(client, "ws_x", [X], { onDeleted: () => {}, onEnded: () => (appliedEnded += 1), onSessionOver: () => (over += 1), epoch: 1 });
    const sentBefore = sent.length;
    expect(await applied.deleteAccount(conf)).toEqual({ ok: false, code: "network" });
    expect(over).toBe(1);
    expect(appliedEnded).toBe(0);
    // One deletion request that was lost and one session check, nothing else (no second check).
    expect(sent.length - sentBefore).toBe(2);
    expect(applied.pending()).toEqual(conf);
    // Still signed in: nothing ends, and the confirmation stays for Finish deleting.
    signedIn = true;
    expect(await api.deleteAccount(conf)).toEqual({ ok: false, code: "network" });
    expect(ended).toBe(1);
    expect(api.pending()).toEqual(conf);
    forgetHeldCloudDeletion();
  });

  it("keeps the approval and the offline copy when the owner check refuses a chat removal before any write", async () => {
    let refuse = true;
    const { client } = makeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") {
        return { status: 200, body: { request: makeCommandRequest("ask-chat", { action: "chat.thread.remove", threadId: "ch-1", title: "Order", tenant: SHOP }) } };
      }
      if (req.path.endsWith("/decision")) {
        const body = req.body as { approval: string; seenRevision: number };
        return { status: 200, body: { decision: makeOwnerDecision(body.approval, "remove", body.seenRevision) } };
      }
      return refuse ? { status: 403, body: { error: "owner_only" } } : { status: 200, body: { id: "ch-1" } };
    });
    const removed: string[] = [];
    const data = cloudDataApi(client, SHOP, [], { now: () => NOW, onDeleted: () => {}, onChatRemoved: (id) => removed.push(id) });
    const chat = { id: "ch-1", title: "Order", messageCount: 2 };
    const ask = await data.openChatRemoval(chat);
    if (!ask.ok) throw new Error("expected ask");
    await data.decideChatRemoval(ask.value, true);
    expect(await data.removeChat(chat, ask.value)).toEqual({ ok: false, code: "owner_only" });
    expect(removed).toEqual([]);
    refuse = false;
    expect(await data.removeChat(chat, ask.value)).toEqual({ ok: true, value: null });
    expect(removed).toEqual(["ch-1"]);
  });

  it("leaves a prepared export alone when the scope changed while the save was pending", async () => {
    forgetPreparedExport();
    const { client } = makeTransport(() => ({ status: 200, body: { tenant: "ws_x" } }));
    let active = true;
    const gate = deferred<void>();
    const saveStarted = deferred<void>();
    const api = cloudDataApi(client, "ws_x", [X], {
      onDeleted: () => {},
      epoch: 1,
      now: () => NOW,
      isStillActive: () => active,
      save: () => {
        saveStarted.resolve();
        return gate.promise.then(() => { throw new Error("share_needs_tap"); });
      },
    });
    const exporting = api.exportData();
    // The switch comes only once the save is pending, so the guard that is tested is the one after the save.
    await saveStarted.promise;
    active = false;
    gate.resolve();
    expect(await exporting).toEqual({ ok: false, code: "workspace_changed" });
    expect(await api.finishExport!()).toEqual({ ok: false, code: "save_failed" });
  });

  it("clears only the export that finished sharing, not a newer one staged while it was handed over", async () => {
    forgetPreparedExport();
    const { client } = makeTransport(() => ({ status: 200, body: { tenant: "ws_x" } }));
    const gate = deferred<void>();
    const saveStarted = deferred<void>();
    let calls = 0;
    const api = cloudDataApi(client, "ws_x", [X], {
      onDeleted: () => {},
      epoch: 1,
      now: () => NOW,
      save: () => {
        calls += 1;
        // The first call asks for a tap and stages the file; the second (A's finish) waits; the third is the newer finish.
        if (calls === 1) throw new Error("share_needs_tap");
        if (calls === 2) { saveStarted.resolve(); return gate.promise; }
        return undefined;
      },
    });
    expect(await api.exportData()).toEqual({ ok: false, code: "export_ready" });
    const finishing = api.finishExport!();
    await saveStarted.promise;
    // A newer export is staged for the same workspace while the first is still being handed over.
    const staged = cloudDataApi(client, "ws_x", [X], {
      onDeleted: () => {},
      epoch: 1,
      now: () => NOW + 1000,
      save: () => { throw new Error("share_needs_tap"); },
    });
    expect(await staged.exportData()).toEqual({ ok: false, code: "export_ready" });
    gate.resolve();
    expect((await finishing).ok).toBe(true);
    // The first one's completion left the newer file where it was, so its tap still has something to hand over.
    expect((await api.finishExport!()).ok).toBe(true);
    expect(calls).toBe(3);
  });

  it("forgets the held confirmation on name_mismatch, so the person types a new name", async () => {
    const replies: CloudReply[] = [
      { status: 500, body: { error: "deletion_incomplete" } },
      { status: 409, body: { error: "name_mismatch" } },
    ];
    const { client } = makeTransport(() => replies.shift()!);
    const api = cloudDataApi(client, "ws_x", [X], { onDeleted: () => {}, epoch: 1 });
    await api.deleteAccount(conf);
    expect(api.pending()).toEqual(conf);
    expect(await api.deleteAccount(conf)).toEqual({ ok: false, code: "name_mismatch" });
    expect(api.pending()).toBeNull();
  });

  it("builds export filenames with linear trimming across dashes, punctuation-only names, and long inputs", () => {
    expect(cloudExportName("---Northlight Studio---", NOW)).toBe("manut-ai-export-northlight-studio-2026-12-07.json");
    expect(cloudExportName("...!!!...", NOW)).toBe("manut-ai-export-workspace-2026-12-07.json");
    expect(cloudExportName(`${"-".repeat(50_000)}Shop!`, NOW)).toBe("manut-ai-export-shop-2026-12-07.json");
  });
});
