// Sites and Data controls' data layer (src/app/sites.ts, src/api/practiceSites.ts, `webShop` and `webAccountDeletion` in
// src/api/client.ts; item 344b): the client sends exactly the documented routes, a password only in the one body that carries it and
// never in an address, and the account's deletion as exactly `{ owned }`; the practice world answers with the API's rules and
// approval-core's own store; the readers keep theirs: no answer's password is read, Google's page comes only from Google, a chat's
// removal is three steps with step 3 refused without step 2's yes, and a stopped account deletion is finished with the very
// confirmation it was first sent with, even after the workspaces listed have changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type PilotApi, type WebAnswer } from "../src/api";
import { createHttpApi } from "../src/api/client";
import { createFakeApi, PRACTICE_SIGN_IN_CODE } from "../src/api/fake";
import { checkOwned, PRACTICE_SHOPS } from "../src/api/practiceOwner";
import { appEn as s } from "@manut/mobile-ui";
import { consentUrl, dataApi, exportName, forgetHeldDeletion, sitesApi } from "../src/app/sites";

const OWNER = PRACTICE_SHOPS[0]!.id;
const HELPER = PRACTICE_SHOPS[1]!.id;
const SECRET = "correct-horse-practice";

async function practice(): Promise<PilotApi> {
  const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
  await api.requestEmailCode("fon@northlight.example");
  await api.webSignIn({ email: "fon@northlight.example", code: PRACTICE_SIGN_IN_CODE });
  return api;
}

let logs: unknown[][] = [];
beforeEach(() => {
  logs = [];
  forgetHeldDeletion();
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logs.push(a));
});
afterEach(() => vi.restoreAllMocks());

describe("the real client", () => {
  const ORIGIN = "https://pilot.manut.test";
  function client(status = 200, body: unknown = { ok: true }) {
    const sent: { url: string; init: RequestInit }[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), init: init ?? {} });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    });
    return { api: createHttpApi({ origin: ORIGIN, operatorKey: () => "operator-key", fetch }), sent };
  }

  it("sends a new password once, in the body of the one route, never in the address or a header", async () => {
    const { api, sent } = client();
    await sitesApi(api, "pilot:a").setPassword("si1", SECRET);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(`${ORIGIN}/v1/web/vault/sign-ins/password`);
    expect(sent[0]!.url).not.toContain(SECRET);
    expect(JSON.stringify(sent[0]!.init.headers)).not.toContain(SECRET);
    expect(JSON.parse(String(sent[0]!.init.body))).toEqual({ signInId: "si1", password: SECRET, shop: "pilot:a" });
    expect(sent[0]!.init.credentials).toBe("same-origin");
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });

  it("puts a refusal's code in the answer, and never the password", async () => {
    const { api } = client(400, { error: "invalid_password" });
    const got = await sitesApi(api, "pilot:a").add({ site: "S", origins: ["https://s.example"], username: "u", members: ["nam"] }, SECRET);
    expect(got).toEqual({ ok: false, code: "invalid_password" });
    expect(JSON.stringify(got)).not.toContain(SECRET);
  });

  it("reads the export with the workspace in the query and asks the browser to keep no copy", async () => {
    const { api, sent } = client(200, { tenant: "pilot:a", exportedAt: "x" });
    const saved: string[] = [];
    const got = await dataApi(api, "pilot:a", [], { onDeleted: () => {}, save: (name) => saved.push(name), now: () => Date.parse("2026-12-05T01:00:00Z") }).exportData();
    expect(got).toEqual({ ok: true, value: "manut-ai-export-pilot-a-2026-12-05.json" });
    expect(saved).toEqual(["manut-ai-export-pilot-a-2026-12-05.json"]);
    expect(sent[0]!.url).toBe(`${ORIGIN}/v1/web/tenant/export?shop=pilot%3Aa`);
    expect(sent[0]!.init.cache).toBe("no-store");
  });

  it("sends the account's deletion as exactly { owned }, each entry exactly { shop, name }", async () => {
    const { api, sent } = client(200, { deleted: true, shops: [], left: [] });
    await api.webAccountDeletion([{ shop: "pilot:a", name: "Northlight Studio", extra: "x" } as { shop: string; name: string }]);
    expect(sent[0]!.url).toBe(`${ORIGIN}/v1/web/account/deletion`);
    expect(JSON.parse(String(sent[0]!.init.body))).toEqual({ owned: [{ shop: "pilot:a", name: "Northlight Studio" }] });
  });

  it("sends each new route exactly as the table names it", async () => {
    const { api, sent } = client();
    const shop = "pilot:a";
    for (const route of [
      "GET /v1/web/vault/sign-ins",
      "GET /v1/web/vault/outposts",
      "GET /v1/web/google",
      "GET /v1/web/chat/threads",
      "POST /v1/web/google/connect",
      "POST /v1/web/chat/threads/remove",
    ] as const) {
      await api.webShop({ shop, route });
    }
    expect(sent.map((s) => `${s.init.method} ${s.url.replace(ORIGIN, "")}`)).toEqual([
      "GET /v1/web/vault/sign-ins?shop=pilot%3Aa",
      "GET /v1/web/vault/outposts?shop=pilot%3Aa",
      "GET /v1/web/google?shop=pilot%3Aa",
      "GET /v1/web/chat/threads?shop=pilot%3Aa",
      "POST /v1/web/google/connect",
      "POST /v1/web/chat/threads/remove",
    ]);
  });
});

describe("Sites over practice", () => {
  it("adds a sign-in whose answer, and every list after, says only that a password is set", async () => {
    const api = await practice();
    const sites = sitesApi(api, OWNER);
    const added = await sites.add({ site: "Line Shopping", origins: ["https://shop.line.example"], username: "fon", members: ["ton"] }, SECRET);
    expect(added.ok).toBe(true);
    const list = await sites.signIns();
    expect(list.ok && list.value.map((s) => s.site)).toEqual(["Project board", "Accounting portal", "Line Shopping"]);
    const raw = await api.webShop({ shop: OWNER, route: "GET /v1/web/vault/sign-ins" });
    expect(JSON.stringify(raw)).not.toContain(SECRET);
    expect(JSON.stringify(added)).not.toContain(SECRET);
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });

  it("checks a change as the vault does: a new account needs the password, the same one is no change", async () => {
    const sites = sitesApi(await practice(), OWNER);
    expect(await sites.change("si-shopee", ["https://board.example"], "other", null)).toEqual({ ok: false, code: "password_required" });
    expect(await sites.change("si-shopee", ["https://board.example"], "northlight", null)).toEqual({ ok: false, code: "no_change" });
    const mended = await sites.setPassword("si-lazada", SECRET);
    expect(mended.ok && mended.value.broken).toBe(false);
  });

  it("removes a sign-in and a machine, and a second removal is not found", async () => {
    const sites = sitesApi(await practice(), OWNER);
    expect(await sites.remove("si-shopee")).toEqual({ ok: true, value: "si-shopee" });
    expect(await sites.remove("si-shopee")).toEqual({ ok: false, code: "sign_in_not_found" });
    expect(await sites.removeOutpost("op-cloud")).toEqual({ ok: true, value: "op-cloud" });
    const renamed = await sites.renameOutpost("op-mac", " Fon's Mac ");
    expect(renamed.ok && renamed.value.name).toBe("Fon's Mac");
  });

  it("is refused to a helper on every route", async () => {
    const sites = sitesApi(await practice(), HELPER);
    for (const got of [await sites.signIns(), await sites.outposts(), await sites.google(), await sites.setPassword("si-shopee", SECRET)]) {
      expect(got).toEqual({ ok: false, code: "owner_only" });
    }
  });

  it("reads Google connected, keeps a draft for a month in practice, refuses a month not over, and disconnects once", async () => {
    const sites = sitesApi(await practice(), OWNER);
    const google = await sites.google();
    expect(google.ok && google.value.connected).toBe(true);
    const books = await sites.books("2026-01");
    expect(books.ok && books.value.outcome).toBe("done");
    expect(await sites.books("2999-01")).toEqual({ ok: false, code: "month_not_over" });
    expect(await sites.connect()).toEqual({ ok: false, code: "google_not_configured" });
    expect(await sites.disconnect()).toEqual({ ok: true, value: null });
    expect(await sites.disconnect()).toEqual({ ok: false, code: "not_connected" });
  });

  it("takes Google's page only from accounts.google.com over https", () => {
    expect(consentUrl({ url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" })).toBe("https://accounts.google.com/o/oauth2/v2/auth?x=1");
    expect(consentUrl({ url: "https://accounts.google.com.evil.example/" })).toBeNull();
    expect(consentUrl({ url: "http://accounts.google.com/" })).toBeNull();
    expect(consentUrl({ url: "javascript:alert(1)" })).toBeNull();
    expect(consentUrl({})).toBeNull();
  });
});

describe("Data controls over practice", () => {
  const data = (api: PilotApi, extra: Partial<Parameters<typeof dataApi>[3]> = {}) => dataApi(api, OWNER, PRACTICE_SHOPS, { onDeleted: () => {}, save: () => {}, ...extra });

  it("removes a chat only through its three steps, and a second removal with the same yes is refused", async () => {
    const api = await practice();
    const d = data(api);
    const list = await d.chats();
    const chat = list.ok ? list.value[0]! : null;
    expect(chat?.title).toBe("What should I post this week?");
    const ask = await d.openChatRemoval(chat!);
    expect(ask.ok).toBe(true);
    if (!ask.ok) return;
    // Step 3 before step 2 is refused here, and nothing is sent.
    const send = vi.spyOn(api, "webShop");
    expect(await d.removeChat(chat!, ask.value)).toEqual({ ok: false, code: "approval_required" });
    expect(send).not.toHaveBeenCalled();
    expect(await d.decideChatRemoval(ask.value, true)).toEqual({ ok: true, value: null });
    expect(await d.removeChat(chat!, ask.value)).toEqual({ ok: true, value: null });
    expect(await d.removeChat(chat!, ask.value)).toEqual({ ok: false, code: "approval_required" });
    const after = await d.chats();
    expect(after.ok && after.value.map((c) => c.id)).toEqual(["cht-practice-2"]);
  });

  it("keeps the chat on Keep, and refuses step 3 after a no", async () => {
    const d = data(await practice());
    const list = await d.chats();
    const chat = list.ok ? list.value[1]! : null;
    const ask = await d.openChatRemoval(chat!);
    if (!ask.ok) throw new Error("no ask");
    expect(await d.decideChatRemoval(ask.value, false)).toEqual({ ok: true, value: null });
    expect(await d.removeChat(chat!, ask.value)).toEqual({ ok: false, code: "approval_required" });
    // A second answer to the same ask is refused by approval-core's settle-once rule.
    expect(await d.decideChatRemoval(ask.value, true)).toEqual({ ok: false, code: "already_decided" });
  });

  it("refuses to open a removal for a title that is not the chat's", async () => {
    const d = data(await practice());
    expect(await d.openChatRemoval({ id: "cht-practice-1", title: "Something else", messageCount: 4 })).toEqual({ ok: false, code: "thread_changed" });
  });

  it("does not take an ask that names another chat as this chat's question", async () => {
    const api = await practice();
    const real = api.webShop.bind(api);
    vi.spyOn(api, "webShop").mockImplementation(async (call) => {
      const answer = await real(call);
      if (call.route !== "POST /v1/web/chat/threads/removal") return answer;
      const body = answer.body as { request: { detail: Record<string, unknown> } };
      body.request.detail.threadId = "cht-practice-2";
      return answer;
    });
    const got = await data(api).openChatRemoval({ id: "cht-practice-1", title: "What should I post this week?", messageCount: 4 });
    expect(got).toEqual({ ok: false, code: "bad_response" });
  });

  it("saves the export as a file named for the workspace and the day", async () => {
    const saved: { name: string; body: string }[] = [];
    const got = await data(await practice(), { save: (name, body) => saved.push({ name, body }), now: () => Date.parse("2026-12-05T01:00:00Z") }).exportData();
    expect(got).toEqual({ ok: true, value: "manut-ai-export-shop-northlight-2026-12-05.json" });
    expect(JSON.parse(saved[0]!.body).tenant).toBe(OWNER);
    expect(exportName("pilot:practice-khao-soi-nimman", 0)).toBe("manut-ai-export-pilot-practice-khao-soi-nimman-1970-01-01.json");
  });

  it("deletes the account in practice only with the exact names, and then the practice sign-in has ended", async () => {
    const api = await practice();
    const onDeleted = vi.fn();
    const d = data(api, { onDeleted });
    expect(d.owned).toEqual([{ shop: OWNER, name: "Northlight Studio" }]);
    expect(await d.deleteAccount([{ shop: OWNER, name: "Northlight Studios" }])).toEqual({ ok: false, code: "name_mismatch" });
    expect(await d.deleteAccount([])).toEqual({ ok: false, code: "owned_changed" });
    expect(onDeleted).not.toHaveBeenCalled();
    expect(await d.deleteAccount([{ shop: OWNER, name: " Northlight Studio " }])).toEqual({ ok: true, value: null });
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect((await api.webShops()).signedIn).toBe(false);
  });

  it("checks owned as the API does: exactly the keys, exactly the workspaces owned", () => {
    expect(checkOwned(PRACTICE_SHOPS, [{ shop: OWNER, name: "Northlight Studio", role: "owner" }]).status).toBe(400);
    expect(checkOwned(PRACTICE_SHOPS, [{ shop: OWNER, name: "Northlight Studio" }, { shop: HELPER, name: "Noi Photography" }]).body).toMatchObject({ error: "owned_changed" });
    expect(checkOwned(PRACTICE_SHOPS, [{ shop: OWNER, name: "Northlight Studio" }]).body).toMatchObject({ deleted: true, left: [{ id: HELPER }] });
  });
});

describe("a stopped account deletion", () => {
  it("is finished with the very confirmation it was first sent with, through a sign-out, after the list has changed", async () => {
    const answers: WebAnswer[] = [
      { status: 500, body: { error: "deletion_incomplete", step: "shops", failed: ["x"] } },
      { status: 401, body: { error: "signed_out" } },
      { status: 200, body: { deleted: true, shops: [], left: [] } },
    ];
    const sent: unknown[] = [];
    const api = { webAccountDeletion: vi.fn(async (owned: unknown) => (sent.push(owned), answers.shift()!)) } as unknown as PilotApi;
    const onDeleted = vi.fn();
    const first = dataApi(api, "pilot:a", [{ id: "pilot:a", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o", ready: true }], { onDeleted });
    const confirmation = [{ shop: "pilot:a", name: "Northlight Studio" }];
    expect(await first.deleteAccount(confirmation)).toEqual({ ok: false, code: "deletion_incomplete" });
    expect(first.pending()).toBe(confirmation);
    expect(await first.deleteAccount(first.pending()!)).toEqual({ ok: false, code: "signed_out" });
    // Signed in again, the workspaces listed are not the ones that were confirmed (one was already deleted), and a page made anew
    // still holds, and sends, the original.
    const again = dataApi(api, "pilot:other", [], { onDeleted });
    expect(again.pending()).toBe(confirmation);
    expect(await again.deleteAccount(again.pending()!)).toEqual({ ok: true, value: null });
    expect(sent).toEqual([confirmation, confirmation, confirmation]);
    expect(sent.every((s) => s === confirmation)).toBe(true);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(again.pending()).toBeNull();
  });

  it("is let go when the confirmation itself is refused", async () => {
    const api = {
      webAccountDeletion: vi
        .fn()
        .mockResolvedValueOnce({ status: 500, body: { error: "deletion_incomplete" } })
        .mockResolvedValueOnce({ status: 409, body: { error: "owned_changed", owned: [] } }),
    } as unknown as PilotApi;
    const d = dataApi(api, "pilot:a", [], { onDeleted: () => {} });
    await d.deleteAccount([{ shop: "pilot:a", name: "A" }]);
    expect(d.pending()).not.toBeNull();
    expect(await d.deleteAccount(d.pending()!)).toEqual({ ok: false, code: "owned_changed" });
    expect(d.pending()).toBeNull();
  });

  it("keeps the confirmation through a retry that is only held up, and sends the same one again", async () => {
    // A 503 or a 429 says nothing about the confirmation. Letting it go would rebuild one from the workspaces listed now, which
    // leaves out one already deleted, and the API would then refuse the rebuilt one as owned_changed.
    for (const held of [{ status: 503, body: { error: "account_unavailable" } }, { status: 429, body: { error: "rate_limited" } }]) {
      forgetHeldDeletion();
      const api = {
        webAccountDeletion: vi
          .fn()
          .mockResolvedValueOnce({ status: 500, body: { error: "deletion_incomplete" } })
          .mockResolvedValueOnce(held)
          .mockResolvedValueOnce({ status: 200, body: { deleted: true } }),
      } as unknown as PilotApi;
      const d = dataApi(api, "pilot:a", [], { onDeleted: () => {} });
      const confirmation = [{ shop: "pilot:a", name: "A" }];
      await d.deleteAccount(confirmation);
      expect(await d.deleteAccount(d.pending()!)).toEqual({ ok: false, code: held.body.error });
      expect(d.pending()).toBe(confirmation);
      expect(await d.deleteAccount(d.pending()!)).toEqual({ ok: true, value: null });
    }
  });
});

describe("the words for a failed change on Data controls", () => {
  it("do not claim nothing changed, since a chat removal whose answer could not be read may have gone through", () => {
    expect(s.data.changeFailed).not.toMatch(/nothing was changed/i);
  });
});

describe("a books run that Pause everyone stopped", () => {
  it("is read as a failed run that keeps its reason, so Sites can say the team is paused", async () => {
    const api = { webShop: vi.fn(async () => ({ status: 200, body: { outcome: "cancelled", reason: "team_paused" } })) } as unknown as PilotApi;
    expect(await sitesApi(api, OWNER).books("2026-01")).toEqual({ ok: true, value: { outcome: "failed", reason: "team_paused" } });
  });
});

describe("web data controls chat list holds 500 chats (item 383c5)", () => {
  it("returns all 500 chats from GET /v1/web/chat/threads without truncating", async () => {
    const threads = Array.from({ length: 500 }, (_, i) => ({
      id: `cht-${String(i + 1).padStart(4, "0")}`,
      title: `Chat ${i + 1}`,
      messageCount: 2,
    }));
    const api = { webShop: vi.fn(async () => ({ status: 200, body: { threads } })) } as unknown as PilotApi;
    const got = await dataApi(api, OWNER, PRACTICE_SHOPS, { onDeleted: () => {} }).chats();
    expect(got.ok).toBe(true);
    if (got.ok) {
      expect(got.value).toHaveLength(500);
      expect(got.value[499]).toEqual({ id: "cht-0500", title: "Chat 500", messageCount: 2 });
    }
  });
});
