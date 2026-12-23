import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_FACE_BYTES } from "../src/team-face";
import { tenantCall } from "../src/tenant-data";
import { tenantSession } from "./authenticated-fixtures";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  call,
  callWith,
  emailSignIn,
  failingWhere,
  joinHelper,
  linkedOwner,
  stubLine,
  type Shop,
} from "./people-fixtures";

// A member's name and face from the owner's own session (item 238h, docs/connected-writes.md, 6), through the real Worker and
// objects in workerd: `POST /v1/team/name`, `POST /v1/team/face`, `GET /v1/team/face`, and `names` and `faceRevs` in the team
// of `GET /v1/routines`. A face is checked by its first bytes (never SVG, never what its label says) and its size, a name is
// one masked line, Manut has neither to change, a helper and a person's own sign-in reach none of it, and the log names the
// member, never the name or the picture. The global fetch answers 599 to everything, so a route that sent anything would show.

const enc = encodeURIComponent;
const NAME = "/v1/team/name";
const FACE = "/v1/team/face";

type Headers = { authorization?: string };
type Team = { paused: boolean; members: string[]; names: Record<string, string>; faceRevs: Record<string, number> };

let line: ReturnType<typeof stubLine>;

beforeEach(() => {
  line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function shopFrom(template?: string): Promise<Shop> {
  const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops",
    { name: "Northlight Studio", ownerName: "Fon", ...(template === undefined ? {} : { template }) });
  expect(created.status).toBe(200);
  return { tenant: created.body.tenant, connectionId: "", name: "Northlight Studio" };
}

/// A picture's bytes, base64, after the signature of its kind and then filler.
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const WEBP = [0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];

function url(mime: string, head: number[], total = 64): string {
  const bytes = new Uint8Array(total);
  bytes.set(head);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return `data:${mime};base64,${btoa(text)}`;
}

const svg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')}`;

const teamOf = async (headers: Headers) => {
  const read = await asSession<{ team: Team }>(headers, "GET", "/v1/routines");
  expect(read.status).toBe(200);
  return read.body.team;
};

const nameAs = (headers: Headers, member: unknown, name: unknown) => asSession<Record<string, unknown>>(headers, "POST", NAME,
  { member, name });
const faceAs = (headers: Headers, member: unknown, face: unknown) => asSession<Record<string, unknown>>(headers, "POST", FACE,
  { member, face });

/// What the owner's linked account did to the team's look, named by id.
async function teamEntries(tenant: string) {
  return (await auditEntries(tenant)).filter((entry) => entry.action === "team.renamed" || entry.action === "team.face_changed");
}

describe("a member's name", () => {
  it("is kept, read in the team, named by the member in the log, and taken away with an empty one", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    expect((await teamOf(owner.headers)).names).toEqual({});

    const set = await nameAs(owner.headers, "nam", "  Mook  ");
    expect(set).toEqual({ status: 200, body: { member: "nam", name: "Mook" } });
    expect((await teamOf(owner.headers)).names).toEqual({ nam: "Mook" });
    // The operator's read of the same team carries them too, which is how the console reads a shop.
    const operators = await admin<{ team: Team }>("GET", `/v1/admin/routines?tenant=${enc(shop.tenant)}`);
    expect(operators.body.team.names).toEqual({ nam: "Mook" });

    expect(await nameAs(owner.headers, "nam", "")).toEqual({ status: 200, body: { member: "nam", name: "" } });
    expect((await teamOf(owner.headers)).names).toEqual({});

    const entries = (await teamEntries(shop.tenant)).map((entry) => [entry.action, entry.actor, entry.subject, entry.outcome]);
    const owners = { kind: "owner", id: owner.accountId };
    expect(entries).toEqual([
      ["team.renamed", owners, { memberId: "nam" }, "ok"],
      ["team.renamed", owners, { memberId: "nam" }, "ok"],
    ]);
    expect(JSON.stringify(await auditEntries(shop.tenant))).not.toContain("Mook");
    expect(line.outbound()).toEqual([]);
  });

  it("is one line of at most 64 characters, masked, and for a member of the shop's team only", async () => {
    const shop = await shopFrom("handmade");
    const owner = await linkedOwner(shop);
    const refused = async (member: unknown, name: unknown, error = "invalid_request") =>
      expect(await nameAs(owner.headers, member, name)).toEqual({ status: 400, body: { error } });

    await refused("nam", "two\nlines");
    await refused("nam", "tab\there");
    await refused("nam", "line\u2028separator");
    await refused("nam", "x".repeat(65));
    await refused("nam", 7);
    await refused("nam", null);
    expect((await nameAs(owner.headers, "nam", "ก".repeat(64))).status).toBe(200);
    // Manut and anyone who is not a member are refused the same way: the app's words name Manut everywhere.
    await refused("buddy", "Bud");
    await refused("zed", "Zed");
    await refused(undefined, "Zed");
    // Exactly `{ member, name }`.
    expect(await asSession(owner.headers, "POST", NAME, { member: "nam", name: "A", tenant: shop.tenant }))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await asSession(owner.headers, "POST", NAME, { member: "nam" })).toEqual({ status: 400, body: { error: "invalid_request" } });

    // A key in a name is masked before it is kept, so the team never reads it back and the log never held it.
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
    const masked = await nameAs(owner.headers, "pim", `Pim ${key}`);
    expect(masked.status).toBe(200);
    expect(JSON.stringify((await teamOf(owner.headers)).names)).not.toContain(key);
    expect(JSON.stringify(masked.body)).not.toContain(key);
  });

  it("refuses a member the shop's template turned off", async () => {
    const shop = await shopFrom("handmade");
    const owner = await linkedOwner(shop);
    const { members } = await teamOf(owner.headers);
    const off = ["nam", "pim", "ton"].find((member) => !members.includes(member));
    if (off === undefined) return;
    expect(await nameAs(owner.headers, off, "Zed")).toEqual({ status: 400, body: { error: "member_off" } });
    expect(await faceAs(owner.headers, off, url("image/png", PNG))).toEqual({ status: 400, body: { error: "member_off" } });
  });
});

describe("a member's face", () => {
  it("is kept as a revision in the team and read once from its own route, then replaced and taken away", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    const png = url("image/png", PNG);

    const set = await faceAs(owner.headers, "ton", png);
    expect(set.status).toBe(200);
    const rev = set.body.faceRev as number;
    expect(set.body).toEqual({ member: "ton", faceRev: rev });
    expect(rev).toBeGreaterThan(0);
    // The minute's read carries the revision and never the picture.
    const read = await asSession<{ team: Team }>(owner.headers, "GET", "/v1/routines");
    expect(read.body.team.faceRevs).toEqual({ ton: rev });
    expect(JSON.stringify(read.body)).not.toContain("base64");
    expect(await asSession(owner.headers, "GET", `${FACE}?member=ton`)).toEqual({ status: 200, body: { rev, data: png } });
    expect(await asSession(owner.headers, "GET", `${FACE}?member=nam`)).toEqual({ status: 404, body: { error: "not_found" } });

    // A new picture moves the revision, and a revision never comes back after a change.
    const jpeg = url("image/jpeg", JPEG);
    const second = await faceAs(owner.headers, "ton", jpeg);
    expect(second.body.faceRev as number).toBeGreaterThan(rev);
    expect((await asSession(owner.headers, "GET", `${FACE}?member=ton`)).body).toEqual({ rev: second.body.faceRev, data: jpeg });
    expect((await faceAs(owner.headers, "pim", url("image/webp", WEBP))).status).toBe(200);

    // null takes it away, and taking away nothing is no change and no log entry.
    expect(await faceAs(owner.headers, "ton", null)).toEqual({ status: 200, body: { member: "ton", faceRev: null } });
    expect(await faceAs(owner.headers, "ton", null)).toEqual({ status: 200, body: { member: "ton", faceRev: null } });
    expect(Object.keys((await teamOf(owner.headers)).faceRevs)).toEqual(["pim"]);
    expect((await asSession(owner.headers, "GET", `${FACE}?member=ton`)).status).toBe(404);
    const again = await faceAs(owner.headers, "ton", png);
    expect(again.body.faceRev as number).toBeGreaterThan(second.body.faceRev as number);

    const entries = await teamEntries(shop.tenant);
    expect(entries.map((entry) => [entry.action, entry.subject])).toEqual([
      ["team.face_changed", { memberId: "ton" }], ["team.face_changed", { memberId: "ton" }],
      ["team.face_changed", { memberId: "pim" }], ["team.face_changed", { memberId: "ton" }],
      ["team.face_changed", { memberId: "ton" }],
    ].reverse());
    expect(JSON.stringify(await auditEntries(shop.tenant))).not.toContain("base64");
    expect(line.outbound()).toEqual([]);
  });

  it("never gives a revision again after the only face was taken away, even when the clock stepped back", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    const png = url("image/png", PNG);
    const first = (await faceAs(owner.headers, "ton", png)).body.faceRev as number;
    expect(await faceAs(owner.headers, "ton", null)).toEqual({ status: 200, body: { member: "ton", faceRev: null } });
    expect((await teamOf(owner.headers)).faceRevs).toEqual({});
    // The clock reads earlier than the revision that was cleared, as a step back or a write in the same millisecond would.
    const now = vi.spyOn(Date, "now").mockReturnValue(first - 1000);
    const second = (await faceAs(owner.headers, "ton", png)).body.faceRev as number;
    now.mockRestore();
    expect(second).toBeGreaterThan(first);
  });

  it("answers a face read with no-store, found or not, so no cache keeps a member's picture", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    await faceAs(owner.headers, "ton", url("image/png", PNG));
    const headers = { ...owner.headers, "content-type": "application/json" };
    for (const [member, status] of [["ton", 200], ["nam", 404], ["zed", 400]] as const) {
      const response = await call(`${FACE}?member=${member}`, { method: "GET", headers });
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("refuses an SVG, a mislabelled picture, junk and a picture too large, keeping what was there", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    const png = url("image/png", PNG);
    const kept = (await faceAs(owner.headers, "nam", png)).body.faceRev;
    const invalid = { status: 400, body: { error: "invalid_face" } };

    expect(await faceAs(owner.headers, "nam", svg)).toEqual(invalid);
    // An SVG that says it is a PNG: its first bytes are a tag, not a PNG's signature.
    expect(await faceAs(owner.headers, "nam", `data:image/png;base64,${svg.split(",")[1]}`)).toEqual(invalid);
    // A JPEG labelled PNG, a PNG labelled WebP, a WebP labelled JPEG.
    expect(await faceAs(owner.headers, "nam", url("image/png", JPEG))).toEqual(invalid);
    expect(await faceAs(owner.headers, "nam", url("image/webp", PNG))).toEqual(invalid);
    expect(await faceAs(owner.headers, "nam", url("image/jpeg", WEBP))).toEqual(invalid);
    // RIFF without WEBP, as a WAV or an AVI is.
    expect(await faceAs(owner.headers, "nam", url("image/webp", [0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])))
      .toEqual(invalid);
    for (const bad of ["", "not a picture", "data:image/png;base64,", "data:image/png;base64,@@@@", "data:image/gif;base64,R0lGODlh",
      "https://example.org/face.png", 7, {}, true]) {
      expect(await faceAs(owner.headers, "nam", bad)).toEqual(invalid);
    }
    // A body with no face at all is no body: exactly `{ member, face }`, and a member that is not one of the team.
    expect(await asSession(owner.headers, "POST", FACE, { member: "nam", face: png, tenant: shop.tenant }))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await asSession(owner.headers, "POST", FACE, { member: "nam" })).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await faceAs(owner.headers, "buddy", png)).toEqual({ status: 400, body: { error: "invalid_request" } });
    // The same size check at the edge: exactly the largest picture is kept, one byte more is refused.
    expect((await faceAs(owner.headers, "pim", url("image/png", PNG, MAX_FACE_BYTES))).status).toBe(200);
    expect(await faceAs(owner.headers, "ton", url("image/png", PNG, MAX_FACE_BYTES + 1)))
      .toEqual({ status: 413, body: { error: "face_too_large" } });
    // A body past what even that picture needs is refused as a body.
    const huge = await faceAs(owner.headers, "ton", `data:image/png;base64,${"A".repeat(MAX_FACE_BYTES * 2)}`);
    expect(huge.status).toBe(413);

    // Nothing was kept or logged by any of it, and the face that was there is the face that is.
    const team = await teamOf(owner.headers);
    expect(team.faceRevs.nam).toBe(kept);
    expect(team.faceRevs.ton).toBeUndefined();
    expect((await asSession<{ data: string }>(owner.headers, "GET", `${FACE}?member=nam`)).body.data).toBe(png);
    expect((await teamEntries(shop.tenant)).length).toBe(2);
  });

  it("is displayed only: a member's job never reads a name or a face from the team", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    expect((await nameAs(owner.headers, "ton", "Captain Zed")).status).toBe(200);
    expect((await faceAs(owner.headers, "ton", url("image/png", PNG))).status).toBe(200);
    // The team's own record, which a job reads, holds the name and a revision: the prompts take the roster's names (the
    // model-prompt side of this is tested in workers.test.ts, where the requests to the model are kept).
    const state = await (await tenantCall(bindings, shop.tenant, `/routines?tenant=${enc(shop.tenant)}`)).json();
    expect(JSON.stringify(state)).not.toContain("base64");
  });

  it("goes into the shop's export and is gone with its wipe", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    await nameAs(owner.headers, "nam", "Mook");
    await faceAs(owner.headers, "nam", url("image/png", PNG));
    const exported = await (await tenantCall(bindings, shop.tenant, `/routines/export?tenant=${enc(shop.tenant)}`)).json() as
      { team: Team; faces: { member: string; data: string }[] };
    expect(exported.team.names).toEqual({ nam: "Mook" });
    expect(exported.faces).toEqual([{ member: "nam", data: url("image/png", PNG) }]);

    const wipe = await tenantCall(bindings, shop.tenant, "/tenant-wipe", { method: "POST",
      headers: { "content-type": "application/json", "x-wipe": "1" }, body: JSON.stringify({ tenant: shop.tenant }) });
    expect(wipe.status).toBe(200);
    const after = await (await tenantCall(bindings, shop.tenant, `/routines/export?tenant=${enc(shop.tenant)}`)).json() as
      { team: Team; faces: unknown[] };
    expect(after.faces).toEqual([]);
    expect(after.team.names ?? {}).toEqual({});
  });
});

describe("who may change the team's look", () => {
  it("is the owner's: a helper's session reads and writes none of it, the role checked before the body", async () => {
    const shop = await shopFrom();
    await linkedOwner(shop);
    const helper = await joinHelper(shop);
    const refused = { status: 403, body: { error: "owner_only" } };
    expect(await nameAs(helper.headers, "nam", "Mook")).toEqual(refused);
    expect(await faceAs(helper.headers, "nam", url("image/png", PNG))).toEqual(refused);
    expect(await asSession(helper.headers, "GET", `${FACE}?member=nam`)).toEqual(refused);
    for (const body of [{}, { member: "buddy", name: "x" }, { member: "nam", name: "x", tenant: shop.tenant }]) {
      expect(await asSession(helper.headers, "POST", NAME, body)).toEqual(refused);
    }
    expect(await teamEntries(shop.tenant)).toEqual([]);
  });

  it("takes the shop's own session as the owner's, and a person's own sign-in and no session as none", async () => {
    const shop = await shopFrom();
    const own = await tenantSession(shop.tenant);
    expect((await nameAs(own, "pim", "Mook")).status).toBe(200);
    expect((await teamEntries(shop.tenant))[0]?.actor).toEqual({ kind: "owner", id: "owner-session" });

    const person = await emailSignIn(`face-stranger-${crypto.randomUUID()}@example.org`);
    expect(await nameAs(person.headers, "nam", "Mook")).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await faceAs(person.headers, "nam", url("image/png", PNG))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await asSession(person.headers, "GET", `${FACE}?member=nam`)).toEqual({ status: 404, body: { error: "not_found" } });
    // A body that names a shop is refused before anything is read.
    expect(await asSession(person.headers, "POST", NAME, { member: "nam", name: "x", tenant: shop.tenant }))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
    expect((await asSession(undefined as unknown as Headers, "POST", NAME, { member: "nam", name: "x" })).status).toBe(401);
    expect(await teamEntries(person.tenant)).toEqual([]);
  });

  it("says the shop's object could not be reached, rather than that anything changed", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    const at = (method: string, path: string) => (request: Request) => request.method === method && new URL(request.url).pathname === path;
    for (const throws of [false, true]) {
      const send = (path: string, init: { method: string; body?: unknown }) => callWith(
        failingWhere("TENANT", at(init.method, path), throws), `/v1${path.replace("/routines", "/team")}`, { ...init, headers: owner.headers });
      expect(await send("/routines/name", { method: "POST", body: { member: "nam", name: "Mook" } }))
        .toMatchObject({ status: 503, body: { error: "routines_unavailable" } });
      expect(await send("/routines/face", { method: "POST", body: { member: "nam", face: url("image/png", PNG) } }))
        .toMatchObject({ status: 503, body: { error: "routines_unavailable" } });
    }
    expect((await teamOf(owner.headers)).names).toEqual({});
  });
});
