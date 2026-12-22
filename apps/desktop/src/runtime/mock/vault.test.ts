// Practice's vault and outposts (vault.ts), through the in-process runtime as Customize › Connections asks for them: the
// person's own shop's two sample sign-ins and two sample outposts, a new password that mends the refused one and is kept
// nowhere, a rename and a removal by the vault's own rules, and Noi Photography, where the person helps, refused as a helper's
// session is on the connected runtime.
import { beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { MockHost, MockRuntime } from "./index";
import { HELPED_SHOP, OWN_SHOP } from "./shops";

const T0 = 1_800_000_000;
// Made up, and never a real password: a search for it finds only what this file typed.
const PASSWORD = "practice-pw-7f3a9c";

async function open(host = new MockHost({ now: () => T0 })) {
  const rt = new MockRuntime(host);
  await rt.connect();
  return { rt, host };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: { code: string }) => e.code);

beforeEach(() => setLang("en"));

describe("Practice's vault and outposts", () => {
  it("lists the person's own shop's sample sign-ins and outposts, oldest first", async () => {
    const { rt } = await open();
    const listed = await rt.request("connections.list", {});
    expect(listed.shop).toBe(OWN_SHOP);
    expect(listed.signIns).toEqual([
      { id: "practice-signin-board", site: "Project board", username: "hello@northlight.example",
        origins: ["https://board.example", "https://accounts.board.example"], members: ["nam", "ton"], state: "working",
        passwordSetAt: T0 - 20 * 86_400, brokenAt: null, brokenBy: null, lastUsedAt: T0 - 40 * 60, lastUsedBy: "nam", createdAt: T0 - 20 * 86_400 },
      { id: "practice-signin-carrier", site: "Accounting portal", username: "northlight", origins: ["https://books.example"], members: ["nam"],
        state: "broken", passwordSetAt: T0 - 12 * 86_400, brokenAt: T0 - 25 * 60, brokenBy: "nam", lastUsedAt: T0 - 26 * 3600, lastUsedBy: "nam",
        createdAt: T0 - 12 * 86_400 },
    ]);
    expect(listed.outposts.map((o) => [o.name, o.kind, o.online])).toEqual([
      ["Front desk Mac", "this_mac", true],
      ["Cloud outpost", "cloud", false],
    ]);
  });

  it("takes a new password for the refused sign-in, mends it, and keeps the password nowhere", async () => {
    const { rt, host } = await open();
    const { signIn } = await rt.request("connections.password", { shop: OWN_SHOP, signIn: "practice-signin-carrier", password: PASSWORD });
    expect(signIn).toMatchObject({ id: "practice-signin-carrier", state: "working", passwordSetAt: T0, brokenAt: null, brokenBy: null });
    expect((await rt.request("connections.list", {})).signIns[1]).toEqual(signIn);
    // Nothing the runtime holds or answers carries it: not the vault, not any list.
    expect(JSON.stringify(host)).not.toContain(PASSWORD);
    expect(JSON.stringify(await rt.request("connections.list", {}))).not.toContain(PASSWORD);
  });

  it("refuses a password the vault would not take, and a sign-in it does not have", async () => {
    const { rt } = await open();
    for (const password of ["", "x".repeat(1025)]) {
      expect(await refusal(rt.request("connections.password", { shop: OWN_SHOP, signIn: "practice-signin-carrier", password }))).toBe("invalid_password");
    }
    expect(await refusal(rt.request("connections.password", { shop: OWN_SHOP, signIn: "nowhere", password: PASSWORD }))).toBe("sign_in_not_found");
    expect((await rt.request("connections.list", {})).signIns[1].state).toBe("broken");
  });

  it("renames an outpost, trimmed, by the vault's rule for a name, and removes one", async () => {
    const { rt } = await open();
    const { outpost } = await rt.request("connections.rename", { shop: OWN_SHOP, outpost: "practice-outpost-front-desk", name: "  Counter Mac  " });
    expect(outpost).toMatchObject({ id: "practice-outpost-front-desk", name: "Counter Mac", kind: "this_mac" });
    for (const name of ["   ", "x".repeat(81), "Mac\u0007"]) {
      expect(await refusal(rt.request("connections.rename", { shop: OWN_SHOP, outpost: "practice-outpost-front-desk", name }))).toBe("invalid_name");
    }
    expect(await rt.request("connections.remove", { shop: OWN_SHOP, outpost: "practice-outpost-cloud" })).toEqual({ outpost: "practice-outpost-cloud" });
    expect((await rt.request("connections.list", {})).outposts.map((o) => o.name)).toEqual(["Counter Mac"]);
    expect(await refusal(rt.request("connections.remove", { shop: OWN_SHOP, outpost: "practice-outpost-cloud" }))).toBe("outpost_not_found");
  });

  it("refuses Noi Photography, where the person helps, as the API refuses a helper's session, and a shop that is not theirs", async () => {
    const { rt } = await open();
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    expect(await refusal(rt.request("connections.list", {}))).toBe("owner_only");
    expect(await refusal(rt.request("connections.password", { shop: HELPED_SHOP, signIn: "practice-signin-board", password: PASSWORD }))).toBe("owner_only");
    expect(await refusal(rt.request("connections.remove", { shop: "practice:nowhere", outpost: "practice-outpost-cloud" }))).toBe("not_found");
    // A change names the shop its row was read for, so the person's own shop's rows still take one while Noi Photography is viewed.
    expect((await rt.request("connections.rename", { shop: OWN_SHOP, outpost: "practice-outpost-cloud", name: "Night outpost" })).outpost.name).toBe("Night outpost");
  });

  it("starts again from the samples on a reset", async () => {
    const { rt, host } = await open();
    await rt.request("connections.remove", { shop: OWN_SHOP, outpost: "practice-outpost-cloud" });
    host.reset();
    expect((await rt.request("connections.list", {})).outposts).toHaveLength(2);
  });
});

describe("Practice adding a sign-in and choosing who may use one", () => {
  const NEW_SIGN_IN = { site: " Accounting portal ", origins: ["https://books.example"], username: "northlight", password: PASSWORD, members: ["nam", "ton"] };

  it("adds a sign-in by the vault's rules, working and never used, and keeps the password nowhere", async () => {
    const { rt, host } = await open();
    const { signIn } = await rt.request("connections.add", { shop: OWN_SHOP, ...NEW_SIGN_IN });
    expect(signIn).toEqual({ id: "practice-signin-added-1", site: "Accounting portal", username: "northlight", origins: ["https://books.example"],
      members: ["nam", "ton"], state: "working", passwordSetAt: T0, brokenAt: null, brokenBy: null, lastUsedAt: null, lastUsedBy: null, createdAt: T0 });
    expect((await rt.request("connections.list", {})).signIns.map((s) => s.id)).toEqual(["practice-signin-board", "practice-signin-carrier", "practice-signin-added-1"]);
    expect(JSON.stringify(host)).not.toContain(PASSWORD);
    expect(JSON.stringify(await rt.request("connections.list", {}))).not.toContain(PASSWORD);
  });

  it("refuses what the vault would not take, field by field, and a 51st sign-in", async () => {
    const { rt } = await open();
    const cases: [Record<string, unknown>, string][] = [
      [{ site: "" }, "invalid_site"],
      [{ origins: ["http://track.carrier.example"] }, "invalid_origins"],
      [{ origins: ["https://Track.carrier.example"] }, "invalid_origins"],
      [{ username: "   " }, "invalid_username"],
      [{ password: "x".repeat(1025) }, "invalid_password"],
      [{ members: ["buddy"] }, "invalid_members"],
    ];
    for (const [over, code] of cases) {
      expect(await refusal(rt.request("connections.add", { shop: OWN_SHOP, ...NEW_SIGN_IN, ...over })), code).toBe(code);
    }
    expect((await rt.request("connections.list", {})).signIns).toHaveLength(2);
    for (let i = 0; i < 48; i++) await rt.request("connections.add", { shop: OWN_SHOP, ...NEW_SIGN_IN, site: `Site ${i}` });
    expect(await refusal(rt.request("connections.add", { shop: OWN_SHOP, ...NEW_SIGN_IN }))).toBe("too_many_sign_ins");
  });

  it("changes who may use a sign-in, and nothing else about it, by the vault's rule for members", async () => {
    const { rt } = await open();
    const before = (await rt.request("connections.list", {})).signIns[1]!;
    const { signIn } = await rt.request("connections.members", { shop: OWN_SHOP, signIn: "practice-signin-carrier", members: ["nam", "kit"] });
    expect(signIn).toEqual({ ...before, members: ["nam", "kit"] });
    for (const members of [[], ["buddy"], ["nam", "nam"]]) {
      expect(await refusal(rt.request("connections.members", { shop: OWN_SHOP, signIn: "practice-signin-carrier", members })), JSON.stringify(members)).toBe("invalid_members");
    }
    expect(await refusal(rt.request("connections.members", { shop: OWN_SHOP, signIn: "nowhere", members: ["nam"] }))).toBe("sign_in_not_found");
    expect((await rt.request("connections.list", {})).signIns[1]!.members).toEqual(["nam", "kit"]);
  });

  it("renames a sign-in's site, and nothing else about it, by the vault's rule for a name", async () => {
    const { rt } = await open();
    const before = (await rt.request("connections.list", {})).signIns[1]!;
    const { signIn } = await rt.request("connections.renameSignIn", { shop: OWN_SHOP, signIn: "practice-signin-carrier", site: "  Parcels  " });
    expect(signIn).toEqual({ ...before, site: "Parcels" });
    for (const site of ["", "   ", "x".repeat(81), "a\nb"]) {
      expect(await refusal(rt.request("connections.renameSignIn", { shop: OWN_SHOP, signIn: "practice-signin-carrier", site })), JSON.stringify(site)).toBe("invalid_site");
    }
    expect(await refusal(rt.request("connections.renameSignIn", { shop: OWN_SHOP, signIn: "nowhere", site: "x" }))).toBe("sign_in_not_found");
    expect((await rt.request("connections.list", {})).signIns[1]!.site).toBe("Parcels");
  });

  it("refuses both at Noi Photography, where the person helps, as the API refuses a helper's session", async () => {
    const { rt } = await open();
    expect(await refusal(rt.request("connections.add", { shop: HELPED_SHOP, ...NEW_SIGN_IN }))).toBe("owner_only");
    expect(await refusal(rt.request("connections.members", { shop: HELPED_SHOP, signIn: "practice-signin-shopee", members: ["kit"] }))).toBe("owner_only");
    expect(await refusal(rt.request("connections.renameSignIn", { shop: HELPED_SHOP, signIn: "practice-signin-shopee", site: "Shopee" }))).toBe("owner_only");
    expect((await rt.request("connections.list", {})).signIns.map((s) => s.members)).toEqual([["nam", "ton"], ["nam"]]);
  });
});

describe("Practice changing a sign-in's account or addresses, and removing one", () => {
  const SHOPEE = { id: "practice-signin-board", origins: ["https://board.example", "https://accounts.board.example"], username: "hello@northlight.example" };
  const change = (rt: MockRuntime, over: Record<string, unknown>) =>
    rt.request("connections.change", { shop: OWN_SHOP, signIn: SHOPEE.id, origins: SHOPEE.origins, username: SHOPEE.username, password: null, ...over });

  it("refuses, without the password typed again, a change that could send it somewhere new, as the vault does", async () => {
    const { rt } = await open();
    for (const over of [
      { origins: [...SHOPEE.origins, "https://seller-centre.attacker.example"] },
      { origins: ["https://seller-centre.attacker.example"] },
      { username: "orders@northlight.example" },
      { origins: [SHOPEE.origins[0]], username: "orders@northlight.example" },
    ]) {
      expect(await refusal(change(rt, over)), JSON.stringify(over)).toBe("password_required");
    }
    // The same account at the same addresses is no change, in any order, with a password or without.
    expect(await refusal(change(rt, { origins: [...SHOPEE.origins].reverse() }))).toBe("no_change");
    expect(await refusal(change(rt, { password: PASSWORD }))).toBe("no_change");
    // Each value by the rules adding uses, and a sign-in the vault does not have.
    for (const [over, code] of [
      [{ origins: [] }, "invalid_origins"],
      [{ origins: ["http://seller.shopee.co.th"] }, "invalid_origins"],
      [{ username: "  " }, "invalid_username"],
      [{ password: "", origins: ["https://seller-centre.attacker.example"] }, "invalid_password"],
      [{ signIn: "nowhere", password: PASSWORD, origins: ["https://seller-centre.attacker.example"] }, "sign_in_not_found"],
    ] as const) {
      expect(await refusal(change(rt, over)), JSON.stringify(over)).toBe(code);
    }
    expect((await rt.request("connections.list", {})).signIns[0]).toMatchObject({ origins: SHOPEE.origins, username: SHOPEE.username });
  });

  it("takes a new account and addresses with the password typed again, mending a refused sign-in, and keeps the password nowhere", async () => {
    const { rt, host } = await open();
    const before = (await rt.request("connections.list", {})).signIns[1]!;
    const { signIn } = await rt.request("connections.change", { shop: OWN_SHOP, signIn: "practice-signin-carrier",
      origins: ["https://portal.carrier.example"], username: "northlight", password: PASSWORD });
    expect(signIn).toEqual({ ...before, origins: ["https://portal.carrier.example"], username: "northlight", state: "working", passwordSetAt: T0,
      brokenAt: null, brokenBy: null });
    expect(JSON.stringify(host)).not.toContain(PASSWORD);
    expect(JSON.stringify(await rt.request("connections.list", {}))).not.toContain(PASSWORD);
  });

  it("takes addresses away without the password, keeping whether it works and when its password was set", async () => {
    const { rt } = await open();
    const before = (await rt.request("connections.list", {})).signIns[0]!;
    const { signIn } = await change(rt, { origins: [SHOPEE.origins[1]] });
    expect(signIn).toEqual({ ...before, origins: [SHOPEE.origins[1]] });
  });

  it("removes a sign-in once, and refuses both at Noi Photography, where the person helps", async () => {
    const { rt } = await open();
    expect(await refusal(rt.request("connections.removeSignIn", { shop: HELPED_SHOP, signIn: "practice-signin-board" }))).toBe("owner_only");
    expect(await refusal(change(rt, { shop: HELPED_SHOP, origins: [SHOPEE.origins[0]] }))).toBe("owner_only");
    expect(await rt.request("connections.removeSignIn", { shop: OWN_SHOP, signIn: "practice-signin-carrier" })).toEqual({ signIn: "practice-signin-carrier" });
    expect((await rt.request("connections.list", {})).signIns.map((s) => s.id)).toEqual(["practice-signin-board"]);
    expect(await refusal(rt.request("connections.removeSignIn", { shop: OWN_SHOP, signIn: "practice-signin-carrier" }))).toBe("sign_in_not_found");
  });
});
