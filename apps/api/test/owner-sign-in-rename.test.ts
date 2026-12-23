import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSecret, type SealedSecret } from "../src/cred-crypto";
import { tenantSession } from "./authenticated-fixtures";
import { admin, asSession, auditEntries, bindings, joinHelper, linkedOwner, setupShop } from "./people-fixtures";

// The owner renaming a sign-in's site, from their own session (docs/browser-control.md, "The owner's Connections"). Only the
// name people use changes: not the password, the account, the addresses, who may use it, or whether it works. The shop is the
// session's, a helper's session is refused, and the log names the owner and the sign-in by id only, never the name typed.

const VAULT_KEY = "48b0c940489d799edf8202d721c46affd57351019df8ccc01579fbb82d2b2569";
const PASSWORD = `pw-rename-${crypto.randomUUID()}`;
const NEW_SIGN_IN = { site: "Shopee Seller Centre", origins: ["https://seller.shopee.co.th"], username: "northlight@example.com",
  password: PASSWORD, members: ["nam", "ton"] };

type SignIn = { id: string; site: string; origins: string[]; username: string; members: string[]; state: string };

afterEach(() => {
  vi.restoreAllMocks();
});

const rename = (headers: { authorization?: string }, body: unknown) =>
  asSession<{ signIn?: SignIn; error?: string }>(headers, "POST", "/v1/vault/sign-ins/rename", body);
const operatorAdd = (tenant: string, fields: Record<string, unknown>) =>
  admin<{ signIn?: SignIn; error?: string }>("POST", "/v1/admin/vault/sign-ins", { tenant, ...fields });
const operatorList = async (tenant: string) =>
  (await admin<{ signIns: SignIn[] }>("GET", `/v1/admin/vault/sign-ins?tenant=${encodeURIComponent(tenant)}`)).body.signIns;
const stored = (tenant: string, signInId: string) =>
  runInDurableObject(bindings.CRED.get(bindings.CRED.idFromName(`t:${tenant}`)), (_instance, state) =>
    state.storage.get<Record<string, unknown>>(`signin:${signInId}`));

async function shopWithSignIn() {
  const shop = await setupShop();
  const fon = await linkedOwner(shop);
  const added = await operatorAdd(shop.tenant, NEW_SIGN_IN);
  expect(added.status).toBe(200);
  return { shop, fon, signIn: added.body.signIn! };
}

describe("the owner renaming a sign-in's site", () => {
  it("changes only the name, keeps the seal and everything beside it, and logs signin.renamed with the id only", async () => {
    const { shop, fon, signIn } = await shopWithSignIn();
    const before = await stored(shop.tenant, signIn.id);

    // Trimmed, and Thai counts the same as English.
    const renamed = await rename(fon.headers, { signInId: signIn.id, site: "  ร้านค้า Shopee  " });
    expect(renamed).toEqual({ status: 200, body: { signIn: { ...signIn, site: "ร้านค้า Shopee" } } });
    expect(await operatorList(shop.tenant)).toEqual([{ ...signIn, site: "ร้านค้า Shopee" }]);
    expect(await stored(shop.tenant, signIn.id)).toEqual({ ...before, site: "ร้านค้า Shopee" });
    expect(await openSecret((await stored(shop.tenant, signIn.id))!.sealed as SealedSecret, VAULT_KEY)).toBe(PASSWORD);

    const entries = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "signin.renamed");
    expect(entries.map(({ actor, action, subject, outcome }) => ({ actor, action, subject, outcome }))).toEqual([
      { actor: { kind: "owner", id: fon.accountId }, action: "signin.renamed", subject: { signInId: signIn.id }, outcome: "ok" },
    ]);
    // The name typed is in no entry.
    expect(JSON.stringify(await auditEntries(shop.tenant))).not.toContain("ร้านค้า");
  });

  it("names the shop's own session in the log when it is the one that renamed", async () => {
    const tenant = (await setupShop()).tenant;
    const headers = await tenantSession(tenant, false);
    const added = await operatorAdd(tenant, NEW_SIGN_IN);
    expect((await rename(headers, { signInId: added.body.signIn!.id, site: "Shopee" })).body.signIn?.site).toBe("Shopee");
    expect((await auditEntries(tenant)).filter((entry) => entry.action === "signin.renamed").map((entry) => entry.actor))
      .toEqual([{ kind: "owner", id: "owner-session" }]);
  });

  it("refuses a name the vault would not keep, and changes and logs nothing", async () => {
    const { shop, fon, signIn } = await shopWithSignIn();
    for (const site of ["", "   ", "x".repeat(81), "line\nbreak", "tab\there", "\u0000"]) {
      expect(await rename(fon.headers, { signInId: signIn.id, site }), JSON.stringify(site))
        .toEqual({ status: 400, body: { error: "invalid_site" } });
    }
    // Exactly eighty letters is taken.
    expect((await rename(fon.headers, { signInId: signIn.id, site: "x".repeat(80) })).status).toBe(200);
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action === "signin.renamed")).toHaveLength(1);
  });

  it("refuses a sign-in that is not the shop's or is gone, and a body that is not exactly an id and a site", async () => {
    const { shop, fon, signIn } = await shopWithSignIn();
    const other = await shopWithSignIn();
    const gone = await operatorAdd(shop.tenant, { ...NEW_SIGN_IN, site: "Carrier portal" });
    expect((await admin("POST", "/v1/admin/vault/sign-ins/remove", { tenant: shop.tenant, signInId: gone.body.signIn!.id }))
      .status).toBe(200);
    for (const signInId of [crypto.randomUUID(), "not-an-id", other.signIn.id, gone.body.signIn!.id]) {
      expect(await rename(fon.headers, { signInId, site: "Mine" }), signInId)
        .toEqual({ status: 404, body: { error: "sign_in_not_found" } });
    }
    for (const body of [
      { signInId: signIn.id, site: "Mine", tenant: other.shop.tenant },
      { signInId: signIn.id, site: "Mine", origins: ["https://evil.example"] },
      { signInId: signIn.id },
      { site: "Mine" },
      { signInId: signIn.id, site: 7 },
      [signIn.id, "Mine"],
    ]) {
      expect(await rename(fon.headers, body), JSON.stringify(body)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect(await operatorList(shop.tenant)).toEqual([signIn]);
    expect(await operatorList(other.shop.tenant)).toEqual([other.signIn]);
  });

  it("refuses a helper's session with owner_only and changes nothing", async () => {
    const { shop, signIn } = await shopWithSignIn();
    const helper = await joinHelper(shop);
    expect((await asSession(helper.headers, "POST", "/v1/vault/sign-ins/rename", { signInId: signIn.id, site: "Mine" })).body)
      .toEqual({ error: "owner_only" });
    expect(await operatorList(shop.tenant)).toEqual([signIn]);
  });
});
