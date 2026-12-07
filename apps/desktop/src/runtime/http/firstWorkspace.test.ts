// Signing in lands a person in a workspace of their own (item 305; docs/pilot-api.md, "Your first workspace"), over a fake
// API: the first read of a sign-in that finds them in none asks `POST /v1/shops/first` once, with the sign-in and names in
// their language, keeps the owner session it answers and shows the workspace; a person who already has one, or whose
// place in one ended, is never given another; and a refusal is asked once, not every minute.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import { fakeApi, iso, memoryVault, ORIGIN, serveShop, serveShops, shopToken, storedSession, T0, type FakeAnswer } from "./testkit";

const NOW = T0 + 600_000;
const MADE_ID = "pilot:first-1";
const MADE_TOKEN = shopToken(MADE_ID, "owner", 7);

function setup(opts: { answer?: FakeAnswer; listed?: { id: string; name: string; ownerName: string; role: "owner" | "helper" }[] } = {}) {
  const api = fakeApi();
  const served = serveShops(api, opts.listed ?? []);
  serveShop(api);
  api.on("POST", "/v1/shops/first", (req): FakeAnswer => {
    if (opts.answer) return opts.answer;
    const body = req.body as { name: string; ownerName: string };
    served.list.push({ id: MADE_ID, name: body.name, ownerName: body.ownerName, role: "owner" });
    served.tokens.set(MADE_TOKEN, { shop: MADE_ID, role: "owner" });
    return { status: 201, json: { shop: { id: MADE_ID, name: body.name, ownerName: body.ownerName, template: null }, role: "owner",
      account: { id: "owner-account-7" }, session: { accessToken: MADE_TOKEN, expiresAt: iso(NOW + 30 * 86_400_000) },
      teamWaits: "not_counted_in" } };
  });
  const vault = memoryVault(storedSession(NOW));
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault });
  const host = new HttpHost({ session, landInFirst: true });
  return { api, served, vault, rt: new HttpRuntime(host) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
});

afterEach(() => {
  vi.useRealTimers();
  setLang("en");
});

describe("the first workspace on the connected runtime", () => {
  it("asks once with the sign-in, keeps the owner session, and shows the workspace", async () => {
    const { api, vault, rt } = setup();
    await rt.connect();
    const sent = api.to("POST", "/v1/shops/first");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.bearer).toBe("access-1");
    expect(sent[0]!.body).toEqual({ name: "My workspace", ownerName: "Owner" });
    const kept = JSON.parse(vault.value ?? "{}") as { shops?: Record<string, { role: string; accessToken: string }> };
    expect(kept.shops?.[MADE_ID]).toMatchObject({ role: "owner", accessToken: MADE_TOKEN });
    expect(await rt.request("shops.list", {})).toEqual({ shops: [{ id: MADE_ID, name: "My workspace", owner: "Owner", role: "owner" }],
      current: MADE_ID, left: [] });
    // Later reads find it listed and ask for nothing more.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(api.to("POST", "/v1/shops/first")).toHaveLength(1);
  });

  it("names the workspace in the person's language", async () => {
    setLang("ja");
    const { api, rt } = setup();
    await rt.connect();
    expect(api.to("POST", "/v1/shops/first")[0]!.body).toEqual({ name: "マイワークスペース", ownerName: "オーナー" });
  });

  it("asks nothing for a person already in a workspace", async () => {
    const { api, rt } = setup({ listed: [{ id: "pilot:theirs", name: "Northlight Studio", ownerName: "Fon", role: "helper" }] });
    await rt.connect();
    expect(api.to("POST", "/v1/shops/first")).toEqual([]);
  });

  it("reads the list again when another device made it a moment ago", async () => {
    const { api, served, rt } = setup();
    // The other device's workspace is listed by the time this one is told it has one.
    api.on("POST", "/v1/shops/first", () => {
      served.list.push({ id: MADE_ID, name: "My workspace", ownerName: "Owner", role: "owner" });
      served.tokens.set(MADE_TOKEN, { shop: MADE_ID, role: "owner" });
      return { status: 409, json: { error: "has_workspace" } };
    });
    await rt.connect();
    expect(await rt.request("shops.list", {})).toMatchObject({ shops: [{ id: MADE_ID }], current: MADE_ID });
  });

  it("asks again on the next read when the other device's make is still counting, so a failed one leaves no one without a workspace", async () => {
    const { api, served, rt } = setup();
    let asked = 0;
    // The first answer comes while the other make is counting: the list has nothing yet. The other make then fails, so the
    // second ask is the one that makes the workspace.
    api.on("POST", "/v1/shops/first", () => {
      asked++;
      if (asked === 1) return { status: 409, json: { error: "has_workspace" } };
      served.list.push({ id: MADE_ID, name: "My workspace", ownerName: "Owner", role: "owner" });
      served.tokens.set(MADE_TOKEN, { shop: MADE_ID, role: "owner" });
      return { status: 201, json: { shop: { id: MADE_ID, name: "My workspace", ownerName: "Owner", template: null }, role: "owner",
        account: { id: "owner-account-7" }, session: { accessToken: MADE_TOKEN, expiresAt: iso(NOW + 30 * 86_400_000) },
        teamWaits: "not_counted_in" } };
    });
    await rt.connect();
    expect(await rt.request("shops.list", {})).toMatchObject({ shops: [] });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(asked).toBe(2);
    expect(await rt.request("shops.list", {})).toMatchObject({ shops: [{ id: MADE_ID }] });
  });

  it("asks nothing when the shop a person owned was unlinked in this very read", async () => {
    const { api, served, rt } = setup({ listed: [{ id: "pilot:theirs", name: "Northlight Studio", ownerName: "Fon", role: "owner" }] });
    await rt.connect();
    // An operator unlinks them: the list no longer has the shop, and the session this Mac holds for it is ended.
    served.list.splice(0, served.list.length);
    served.ended["pilot:theirs"] = { error: "unlinked", at: new Date(NOW).toISOString() } as never;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(api.to("POST", "/v1/shops/first")).toEqual([]);
  });

  it("asks once when the API refuses, not on every read, and shows no workspace", async () => {
    for (const answer of [{ status: 403, json: { error: "sign_ups_closed" } }, { status: 404, json: { error: "not_found" } },
      { status: 429, json: { error: "too_many_from_here", retryAfter: 60 } }, "offline"] as FakeAnswer[]) {
      const { api, rt } = setup({ answer });
      await rt.connect().catch(() => undefined);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(api.to("POST", "/v1/shops/first"), JSON.stringify(answer)).toHaveLength(1);
      expect(await rt.request("shops.list", {})).toMatchObject({ shops: [], current: null });
    }
  });
});
