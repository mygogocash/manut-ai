// A member's name and face on the connected runtime (item 238h; docs/connected-writes.md, 6; the routes are docs/connected-writes.md and
// docs/pilot-api.md, "Routines"): `bots.rename`, `bots.set_avatar` and `bots.avatar` through `POST /v1/team/name`, `POST /v1/team/face`
// and `GET /v1/team/face`, for the shop the person owns and the shop viewed. A fake of the API answers as apps/api does (a name masked and
// kept, a face kept under a revision that moves, the team in `GET /v1/routines` carrying `names` and `faceRevs` and never a picture).
// Each is checked for what it sends and with whose session, what is refused here with nothing sent (a long or broken name, a picture that
// is no PNG, JPEG or WebP label or is too large, Manut), every refusal the API gives and the words it is said in, that a face is read
// once per revision, and that a helper's shop has no team to change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError, BridgeEvent } from "../../lib/protocol";
import { ShopCache } from "./cache";
import { HttpHost } from "./host";
import { faceRefusal, identityWords, MAX_FACE_BYTES, nameToSend } from "./identity";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  fakeApi,
  memoryCacheStore,
  memoryVault,
  ORIGIN,
  serveShops,
  SHOP_A,
  SHOP_B,
  shopToken,
  storedSession,
  T0,
  useMicrotaskCrypto,
  type FakeAnswer,
  type FakeApi,
  type ServedShops,
  type ShopJson,
} from "./testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const NAME = "/v1/team/name";
const FACE = "/v1/team/face";

/** A picture as a data URL, whose first bytes are `head` and whose decoded size is `total`. */
function picture(mime: string, head: number[], total = 64): string {
  const bytes = new Uint8Array(total);
  bytes.set(head);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return `data:${mime};base64,${btoa(text)}`;
}
const PNG = picture("image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = picture("image/jpeg", [0xff, 0xd8, 0xff, 0xe0]);
const SVG = `data:image/svg+xml;base64,${btoa("<svg xmlns='http://www.w3.org/2000/svg'/>")}`;

/** The API's routes for a member's look over `served`, as apps/api answers them: the owner's session only, exactly the body it reads,
 *  a revision that moves with each change, and the picture itself only from its own route. `reply` replaces what a change answers. */
function serveLook(api: FakeApi, served: ServedShops, reply: { name?: FakeAnswer; face?: FakeAnswer } = {}) {
  const faces = new Map<string, { rev: number; data: string }>();
  let rev = 1000;
  const owner = (bearer: string | null) => {
    const held = bearer ? served.tokens.get(bearer) : undefined;
    return held && held.role === "owner" ? served.work[held.shop] : undefined;
  };
  api
    .on("POST", NAME, (req) => {
      if (reply.name) return reply.name;
      const work = owner(req.bearer);
      const body = req.body as { member?: string; name?: string };
      if (!work) return { status: 403, json: { error: "owner_only" } };
      const names = { ...work.team.names };
      const name = (body.name ?? "").trim().replace(/sk-[a-z0-9-]{20,}/gi, "••••");
      if (name === "") delete names[body.member!];
      else names[body.member!] = name;
      work.team = { ...work.team, names };
      return { status: 200, json: { member: body.member, name } };
    })
    .on("POST", FACE, (req) => {
      if (reply.face) return reply.face;
      const work = owner(req.bearer);
      const body = req.body as { member: string; face: string | null };
      if (!work) return { status: 403, json: { error: "owner_only" } };
      const faceRevs = { ...work.team.faceRevs };
      if (body.face === null) {
        delete faceRevs[body.member];
        faces.delete(body.member);
      } else {
        faceRevs[body.member] = ++rev;
        faces.set(body.member, { rev, data: body.face });
      }
      work.team = { ...work.team, faceRevs };
      return { status: 200, json: { member: body.member, faceRev: faceRevs[body.member] ?? null } };
    })
    .on("GET", FACE, (req) => {
      const member = new URL(req.url).searchParams.get("member") ?? "";
      const face = faces.get(member);
      return owner(req.bearer) && face ? { status: 200, json: face } : { status: 404, json: { error: "not_found" } };
    });
  return {
    /** A face the API already held, as if another device had set it. */
    seed(shop: string, member: string, data: string) {
      faces.set(member, { rev: ++rev, data });
      const work = served.work[shop]!;
      work.team = { ...work.team, faceRevs: { ...work.team.faceRevs, [member]: rev } };
    },
  };
}

async function opened(list: ShopJson[] = [SHOP_A], reply: Parameters<typeof serveLook>[2] = {}) {
  const api = fakeApi();
  const shops = serveShops(api, list, {}, () => NOW);
  const look = serveLook(api, shops, reply);
  const cache = new ShopCache(memoryCacheStore());
  // A change's reply can be held back after the API has made it, to answer in the order a test chooses (`gate`).
  const held: (() => void)[] = [];
  const gate = { on: false, paths: [NAME, FACE] };
  const fetch: typeof api.fetch = async (url, init) => {
    const answer = api.fetch(url, init);
    if (gate.on && gate.paths.includes(new URL(url).pathname) && (init.method === "POST" || new URL(url).pathname === FACE)) await new Promise<void>((release) => held.push(release));
    return answer;
  };
  const session = new ApiSession({ origin: ORIGIN, fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const host = new HttpHost({ session, cache });
  const rt = new HttpRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((ev) => events.push(ev));
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, shops, look, host, rt, req, events, gate, held };
}

/** Lets the read that follows a change run to its end, as the app's own minute would. */
async function settled() {
  for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(5);
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);
/** Every request that is not a GET, apart from opening a shop: what the owner's changes sent. */
const sent = (api: FakeApi) => api.calls.filter((c) => c.method !== "GET" && c.path !== "/v1/shops/session").map((c) => [c.method, c.path, c.bearer, c.body]);
const botOf = async (req: Awaited<ReturnType<typeof opened>>["req"], name: string) => ((await req("bots.list")).bots as { name: string; display_name: string; avatar_rev: number | null }[]).find((b) => b.name === name);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what is checked before anything is sent", () => {
  it("takes a name trimmed, of at most 64 characters, on one line", () => {
    expect(nameToSend("  Mook  ")).toEqual({ ok: true, name: "Mook" });
    expect(nameToSend("")).toEqual({ ok: true, name: "" });
    expect(nameToSend("ก".repeat(64))).toEqual({ ok: true, name: "ก".repeat(64) });
    expect(nameToSend("ก".repeat(65))).toEqual({ ok: false, code: "name_too_long" });
    for (const broken of ["two\nlines", "tab\there", "a\u2028b", "a\u2029b", "a\u0000b"]) expect(nameToSend(broken), JSON.stringify(broken)).toEqual({ ok: false, code: "name_not_one_line" });
    for (const other of [7, null, undefined, {}]) expect(nameToSend(other)).toEqual({ ok: false, code: "bad_request" });
  });

  it("takes a picture labelled PNG, JPEG or WebP of at most 320 KiB, and never an SVG", () => {
    expect(faceRefusal(PNG)).toBeNull();
    expect(faceRefusal(JPEG)).toBeNull();
    expect(faceRefusal(picture("image/webp", [0x52, 0x49, 0x46, 0x46]))).toBeNull();
    expect(faceRefusal(picture("image/png", [0x89], MAX_FACE_BYTES))).toBeNull();
    expect(faceRefusal(picture("image/png", [0x89], MAX_FACE_BYTES + 1))).toBe("face_too_large");
    for (const bad of [SVG, "data:image/gif;base64,R0lGODlh", "https://example.org/face.png", "", "data:image/png;base64,", "data:image/png;base64,@@@", 7, null, undefined]) {
      expect(faceRefusal(bad), String(bad)).toBe("invalid_face");
    }
  });

  it("says each refusal in words of its own, and nothing for a code it does not know", () => {
    expect(identityWords("name_too_long")).toBe(t("rt.name.tooLong", { max: 64 }));
    expect(identityWords("name_not_one_line")).toBe(t("rt.name.oneLine"));
    expect(identityWords("invalid_face")).toBe("Use a PNG, JPEG or WebP picture.");
    expect(identityWords("face_too_large")).toBe("That picture is too large.");
    expect(identityWords("body_too_large")).toBe("That picture is too large.");
    expect(identityWords("member_off")).toBe(t("rt.face.memberOff"));
    expect(identityWords("buddy_keeps")).toBe(t("rt.face.buddyKeeps"));
    expect(identityWords("something_else")).toBeNull();
  });
});

describe("a member's name", () => {
  it("is sent as exactly { member, name } with the shop's owner session, shown at once, and goes back with an empty one", async () => {
    const { api, req, events } = await opened();
    expect((await botOf(req, "nam"))?.display_name).toBe("Nam");

    expect(await req("bots.rename", { bot: "nam", name: "  Mook  " })).toEqual({ display_name: "Mook" });
    expect(sent(api)).toEqual([["POST", NAME, OWNER_A, { member: "nam", name: "Mook", expectedShop: SHOP_A.id }]]);
    expect((await botOf(req, "nam"))?.display_name).toBe("Mook");
    // The screens are told the team moved, and the read that followed holds the same name.
    expect(events.some((e) => e.event === "bots.update")).toBe(true);
    expect((await req("bots.list")).bots.map((b: { display_name: string }) => b.display_name)).toEqual(["Manut", "Mook", "Pim", "Ton"]);

    await settled();
    expect(await req("bots.rename", { bot: "nam", name: "" })).toEqual({ display_name: "Nam" });
    expect((await botOf(req, "nam"))?.display_name).toBe("Nam");
  });

  it("shows the name the API answers, which it has masked", async () => {
    const { req } = await opened();
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
    const answer = await req("bots.rename", { bot: "pim", name: `Pim ${key}` });
    expect(answer.display_name).toBe("Pim ••••");
    expect((await botOf(req, "pim"))?.display_name).toBe("Pim ••••");
  });

  it("refuses a long name, a broken one and Manut here, in words, with nothing sent", async () => {
    const { api, req } = await opened();
    expect(await refusal(req("bots.rename", { bot: "nam", name: "x".repeat(65) }))).toMatchObject({ code: "name_too_long", message: t("rt.name.tooLong", { max: 64 }) });
    expect(await refusal(req("bots.rename", { bot: "nam", name: "a\nb" }))).toMatchObject({ code: "name_not_one_line", message: t("rt.name.oneLine") });
    expect(await refusal(req("bots.rename", { bot: "buddy", name: "Bud" }))).toMatchObject({ code: "buddy_keeps", message: t("rt.face.buddyKeeps") });
    expect(await refusal(req("bots.rename", { bot: "zed", name: "Zed" }))).toMatchObject({ code: "unknown_bot" });
    expect(sent(api)).toEqual([]);
    expect((await botOf(req, "buddy"))?.display_name).toBe("Manut");
  });

  it("refuses bots.rename with shop_moved and sends nothing when the named shop no longer matches (item 327b)", async () => {
    const { api, req } = await opened();
    expect(await refusal(req("bots.rename", { bot: "nam", name: "Mook", shop: SHOP_B.id }))).toMatchObject({ code: "shop_moved" });
    expect(sent(api)).toEqual([]);
  });

  it("says the API's refusal in words, and a change that got no reply is never sent again", async () => {
    const refused = await opened([SHOP_A], { name: { status: 400, json: { error: "member_off" } } });
    expect(await refusal(refused.req("bots.rename", { bot: "nam", name: "Mook" }))).toMatchObject({ code: "member_off", message: t("rt.face.memberOff") });
    expect((await botOf(refused.req, "nam"))?.display_name).toBe("Nam");

    const silent = await opened([SHOP_A], { name: "failed" });
    expect(await refusal(silent.req("bots.rename", { bot: "nam", name: "Mook" }))).toMatchObject({ code: "unavailable", message: t("rt.change.noReply") });
    expect(silent.api.to("POST", NAME)).toHaveLength(1);

    const other = await opened([SHOP_A], { name: { status: 400, json: { error: "invalid_request" } } });
    expect(await refusal(other.req("bots.rename", { bot: "nam", name: "Mook" }))).toMatchObject({ message: t("rt.change.refused") });

    const unreadable = await opened([SHOP_A], { name: { status: 200, json: { member: "pim", name: "Mook" } } });
    expect(await refusal(unreadable.req("bots.rename", { bot: "nam", name: "Mook" }))).toMatchObject({ code: "unavailable", message: t("rt.change.unreadable") });
    expect((await botOf(unreadable.req, "nam"))?.display_name).toBe("Nam");
  });
});

describe("a member's face", () => {
  it("is sent as exactly { member, face }, held under the revision the API answers, and taken away with clear", async () => {
    const { api, req, events } = await opened();
    expect(await req("bots.avatar", { bot: "ton" })).toEqual({ rev: null, data: null });

    const set = await req("bots.set_avatar", { bot: "ton", data: PNG });
    expect(set.avatar_rev).toBeGreaterThan(0);
    expect(sent(api)).toEqual([["POST", FACE, OWNER_A, { member: "ton", face: PNG }]]);
    expect(events.some((e) => e.event === "bots.update")).toBe(true);
    expect((await botOf(req, "ton"))?.avatar_rev).toBe(set.avatar_rev);
    // The picture just sent is held: it is not read back.
    expect(await req("bots.avatar", { bot: "ton" })).toEqual({ rev: set.avatar_rev, data: PNG });
    expect(api.to("GET", FACE)).toHaveLength(0);

    await settled();
    expect(await req("bots.set_avatar", { bot: "ton", clear: true })).toEqual({ avatar_rev: null });
    expect(sent(api).at(-1)).toEqual(["POST", FACE, OWNER_A, { member: "ton", face: null }]);
    expect(await req("bots.avatar", { bot: "ton" })).toEqual({ rev: null, data: null });
    expect((await botOf(req, "ton"))?.avatar_rev).toBeNull();
  });

  it("is read once per revision: from its own route when the minute's read says it moved, never carried by the read itself", async () => {
    const { api, shops, look, req } = await opened();
    look.seed(SHOP_A.id, "pim", JPEG);
    await vi.advanceTimersByTimeAsync(60_000);
    const rev = (await botOf(req, "pim"))?.avatar_rev;
    expect(rev).toBeGreaterThan(0);
    // What the API answered, not what was asked: no read of the team ever carried a picture.
    const answers = api.to("GET", "/v1/routines").map((c) => api.replyTo(c) ?? "");
    expect(answers.length).toBeGreaterThan(0);
    expect(answers.join("")).not.toContain("base64");
    expect(answers.join("")).toContain("faceRevs");

    expect(await req("bots.avatar", { bot: "pim" })).toEqual({ rev, data: JPEG });
    expect(await req("bots.avatar", { bot: "pim" })).toEqual({ rev, data: JPEG });
    expect(api.to("GET", FACE).map((c) => [new URL(c.url).search, c.bearer])).toEqual([["?member=pim", OWNER_A]]);

    // Another device changes it: the revision moves and the picture is read again, once.
    look.seed(SHOP_A.id, "pim", PNG);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await req("bots.avatar", { bot: "pim" })).toEqual({ rev: shops.work[SHOP_A.id]!.team.faceRevs!.pim, data: PNG });
    expect(api.to("GET", FACE)).toHaveLength(2);
  });

  it("shows no picture, and tries again at the next ask, when the picture cannot be read", async () => {
    const { api, shops, look, req } = await opened();
    look.seed(SHOP_A.id, "nam", PNG);
    await vi.advanceTimersByTimeAsync(60_000);
    api.on("GET", FACE, "failed");
    expect(await req("bots.avatar", { bot: "nam" })).toEqual({ rev: null, data: null });
    api.on("GET", FACE, { status: 200, json: { rev: 1, data: "not a picture" } });
    expect(await req("bots.avatar", { bot: "nam" })).toEqual({ rev: null, data: null });
    // A picture newer than the roster's revision is not returned: it would be cached under the older revision's key.
    const rosterRev = shops.work[SHOP_A.id]!.team.faceRevs!.nam!;
    api.on("GET", FACE, { status: 200, json: { rev: rosterRev + 1, data: PNG } });
    expect(await req("bots.avatar", { bot: "nam" })).toEqual({ rev: null, data: null });
    api.on("GET", FACE, { status: 200, json: { rev: rosterRev, data: PNG } });
    expect(await req("bots.avatar", { bot: "nam" })).toEqual({ rev: rosterRev, data: PNG });
  });

  it("refuses an SVG, a picture too large, a label that is none, and Manut here, with nothing sent", async () => {
    const { api, req } = await opened();
    expect(await refusal(req("bots.set_avatar", { bot: "nam", data: SVG }))).toMatchObject({ code: "invalid_face", message: "Use a PNG, JPEG or WebP picture." });
    expect(await refusal(req("bots.set_avatar", { bot: "nam", data: "not a picture" }))).toMatchObject({ code: "invalid_face" });
    expect(await refusal(req("bots.set_avatar", { bot: "nam" }))).toMatchObject({ code: "invalid_face" });
    expect(await refusal(req("bots.set_avatar", { bot: "nam", data: picture("image/png", [0x89], MAX_FACE_BYTES + 1) }))).toMatchObject({ code: "face_too_large", message: "That picture is too large." });
    expect(await refusal(req("bots.set_avatar", { bot: "buddy", data: PNG }))).toMatchObject({ code: "buddy_keeps" });
    expect(await req("bots.avatar", { bot: "buddy" })).toEqual({ rev: null, data: null });
    expect(sent(api)).toEqual([]);
  });

  it("says the API's refusal in words: a picture whose bytes are not its label, one too large, no reply, and an answer it cannot read", async () => {
    const mislabelled = await opened([SHOP_A], { face: { status: 400, json: { error: "invalid_face" } } });
    expect(await refusal(mislabelled.req("bots.set_avatar", { bot: "nam", data: PNG }))).toMatchObject({ code: "invalid_face", message: "Use a PNG, JPEG or WebP picture." });
    expect((await botOf(mislabelled.req, "nam"))?.avatar_rev).toBeNull();

    const large = await opened([SHOP_A], { face: { status: 413, json: { error: "face_too_large" } } });
    expect(await refusal(large.req("bots.set_avatar", { bot: "nam", data: PNG }))).toMatchObject({ code: "face_too_large", message: "That picture is too large." });
    const body = await opened([SHOP_A], { face: { status: 413, json: { error: "body_too_large" } } });
    expect(await refusal(body.req("bots.set_avatar", { bot: "nam", data: PNG }))).toMatchObject({ message: "That picture is too large." });

    const silent = await opened([SHOP_A], { face: "failed" });
    expect(await refusal(silent.req("bots.set_avatar", { bot: "nam", data: PNG }))).toMatchObject({ code: "unavailable", message: t("rt.change.noReply") });
    expect(silent.api.to("POST", FACE)).toHaveLength(1);

    const unreadable = await opened([SHOP_A], { face: { status: 200, json: { member: "nam", faceRev: "soon" } } });
    expect(await refusal(unreadable.req("bots.set_avatar", { bot: "nam", data: PNG }))).toMatchObject({ code: "unavailable", message: t("rt.change.unreadable") });
  });
});

describe("a late answer, a kept read and a shop that left", () => {
  /** Lets the requests a test sent reach the API and be held. */
  const reached = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  it("sends a member's second rename only after the first has answered, so the API ends on the later name", async () => {
    const { api, req, gate, held } = await opened();
    gate.on = true;
    const first = req("bots.rename", { bot: "nam", name: "One" });
    await reached();
    const second = req("bots.rename", { bot: "nam", name: "Two" });
    await reached();
    // Two requests in flight could commit in either order; only the first has reached the API.
    expect(api.calls.filter((c) => c.path === NAME)).toHaveLength(1);
    held[0]!();
    await first;
    await reached();
    expect(api.calls.filter((c) => c.path === NAME).map((c) => (c.body as { name: string }).name)).toEqual(["One", "Two"]);
    held[1]!();
    await second;
    expect((await botOf(req, "nam"))?.display_name).toBe("Two");
  });

  it("sends a face change after the rename before it, and a failed write frees the queue without being sent again", async () => {
    const { api, req, gate, held } = await opened();
    gate.on = true;
    const rename = req("bots.rename", { bot: "nam", name: "One" });
    await reached();
    const face = req("bots.set_avatar", { bot: "nam", data: PNG });
    await reached();
    expect(api.calls.filter((c) => c.path === FACE)).toHaveLength(0);
    held[0]!();
    await rename;
    await reached();
    expect(api.calls.filter((c) => c.path === FACE)).toHaveLength(1);
    held[1]!();
    await face;

    // A write the API refuses lets the next one go, and is not replayed.
    gate.on = false;
    api.on("POST", NAME, () => ({ status: 500, json: { error: "boom" } }));
    expect(await refusal(req("bots.rename", { bot: "nam", name: "Bad" }))).not.toBeNull();
    const calls = api.calls.filter((c) => c.path === NAME).length;
    api.on("POST", NAME, (r) => ({ status: 200, json: { member: (r.body as { member: string }).member, name: "Fine" } }));
    await req("bots.rename", { bot: "nam", name: "Fine" });
    expect(api.calls.filter((c) => c.path === NAME)).toHaveLength(calls + 1);
  });

  it("never puts an older face revision over a newer one, and a clear queued before a face never takes it away", async () => {
    const { api, req, gate, held } = await opened();
    gate.on = true;
    const first = req("bots.set_avatar", { bot: "ton", data: PNG });
    await reached();
    const second = req("bots.set_avatar", { bot: "ton", data: JPEG });
    await reached();
    expect(api.calls.filter((c) => c.path === FACE)).toHaveLength(1);
    held[0]!();
    // Its answer is not applied, a newer change of the member having been made, so it reports what is held: nothing yet.
    expect((await first).avatar_rev).toBeNull();
    await reached();
    held[1]!();
    const newest = (await second).avatar_rev as number;
    expect(newest).toBeGreaterThan(0);
    expect((await botOf(req, "ton"))?.avatar_rev).toBe(newest);
    expect(await req("bots.avatar", { bot: "ton" })).toEqual({ rev: newest, data: JPEG });

    await settled();
    held.length = 0;
    const clear = req("bots.set_avatar", { bot: "ton", clear: true });
    await reached();
    const again = req("bots.set_avatar", { bot: "ton", data: PNG });
    await reached();
    held[0]!();
    await clear;
    await reached();
    held[1]!();
    const latest = (await again).avatar_rev as number;
    expect((await botOf(req, "ton"))?.avatar_rev).toBe(latest);
  });

  it("does not return or keep a picture that was taken away while it was being read", async () => {
    const { api, look, req, gate, held } = await opened();
    look.seed(SHOP_A.id, "pim", JPEG);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await botOf(req, "pim"))?.avatar_rev).toBeGreaterThan(0);
    gate.on = true;
    gate.paths = [FACE];
    const read = req("bots.avatar", { bot: "pim" });
    await reached();
    expect(held).toHaveLength(1);
    const cleared = req("bots.set_avatar", { bot: "pim", clear: true });
    await reached();
    held[1]!();
    await cleared;
    held[0]!();
    expect(await read).toEqual({ rev: null, data: null });
    gate.on = false;
    expect((await botOf(req, "pim"))?.avatar_rev).toBeNull();
    expect(api.to("GET", FACE)).toHaveLength(1);
  });

  it("shows no picture from memory, and reads none, while only a kept read is shown", async () => {
    const { api, look, host, req } = await opened();
    look.seed(SHOP_A.id, "pim", JPEG);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await botOf(req, "pim"))?.avatar_rev).toBeGreaterThan(0);
    // The picture is read and held in the host's memory first, so the guard, not a miss, is what answers during the outage.
    expect((await req("bots.avatar", { bot: "pim" })).data).toBe(JPEG);
    expect(api.to("GET", FACE)).toHaveLength(1);
    api.on("GET", "/v1/shops", "offline");
    await vi.advanceTimersByTimeAsync(61_000);
    expect(host.cache.kind).toBe("showing");
    expect(await req("bots.avatar", { bot: "pim" })).toEqual({ rev: null, data: null });
    expect(api.to("GET", FACE)).toHaveLength(1);
  });

  it("gives no face revision in a kept read, so a loaded picture is dropped, and gives it back with a live read", async () => {
    const { api, shops, look, host, req } = await opened();
    look.seed(SHOP_A.id, "pim", JPEG);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await botOf(req, "pim"))?.avatar_rev).toBeGreaterThan(0);
    api.on("GET", "/v1/shops", "offline");
    await vi.advanceTimersByTimeAsync(61_000);
    expect(host.cache.kind).toBe("showing");
    expect((await botOf(req, "pim"))?.avatar_rev).toBeNull();
    api.on("GET", "/v1/shops", { status: 200, json: { shops: shops.list } });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(host.cache.kind).not.toBe("showing");
    expect((await botOf(req, "pim"))?.avatar_rev).toBeGreaterThan(0);
  });

  it("sends no queued write once only a kept read is shown, and lets the queue move on", async () => {
    const { api, host, req, gate, held } = await opened();
    gate.on = true;
    const first = req("bots.rename", { bot: "nam", name: "One" });
    await reached();
    const rename = req("bots.rename", { bot: "nam", name: "Two" });
    const face = req("bots.set_avatar", { bot: "nam", data: PNG });
    await reached();
    api.on("GET", "/v1/shops", "offline");
    await vi.advanceTimersByTimeAsync(61_000);
    expect(host.cache.kind).toBe("showing");
    held[0]!();
    await first;
    expect(await refusal(rename)).toMatchObject({ code: "offline" });
    expect(await refusal(face)).toMatchObject({ code: "offline" });
    expect(api.calls.filter((c) => c.path === NAME)).toHaveLength(1);
    expect(api.calls.filter((c) => c.path === FACE)).toHaveLength(0);
  });

  it("keeps a newer name another device gave while a rename was out, and gives it to the caller", async () => {
    const { shops, req, gate, held } = await opened();
    gate.on = true;
    const one = req("bots.rename", { bot: "nam", name: "One" });
    await reached();
    // Another device renames the member to Two, and a read shows it before this reply arrives.
    const work = shops.work[SHOP_A.id]!;
    work.team = { ...work.team, names: { ...work.team.names, nam: "Two" } };
    await vi.advanceTimersByTimeAsync(60_000);
    held[0]!();
    expect(await one).toEqual({ display_name: "Two" });
    expect((await botOf(req, "nam"))?.display_name).toBe("Two");
  });

  it("returns no picture, and keeps none, when the link drops while the face read is out", async () => {
    const { api, shops, look, host, req, gate, held } = await opened();
    look.seed(SHOP_A.id, "pim", JPEG);
    await vi.advanceTimersByTimeAsync(60_000);
    const rev = (await botOf(req, "pim"))?.avatar_rev;
    expect(rev).toBeGreaterThan(0);
    gate.on = true;
    gate.paths = [FACE];
    const read = req("bots.avatar", { bot: "pim" });
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    expect(held).toHaveLength(1);
    // The next minute's read fails, so only a kept read is shown, and it still holds the same face revision.
    api.on("GET", "/v1/shops", "offline");
    await vi.advanceTimersByTimeAsync(61_000);
    expect(host.cache.kind).toBe("showing");
    // The kept read still holds the revision inside, but shows none.
    expect((await botOf(req, "pim"))?.avatar_rev).toBeNull();
    held[0]!();
    expect(await read).toEqual({ rev: null, data: null });
    // Nothing was kept: once the link is back, the picture is read again.
    gate.on = false;
    api.on("GET", "/v1/shops", { status: 200, json: { shops: shops.list } });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(host.cache.kind).not.toBe("showing");
    expect((await req("bots.avatar", { bot: "pim" })).data).not.toBeNull();
    expect(api.to("GET", FACE)).toHaveLength(2);
  });

  it("leaves a shop the face read says the person left, as every other read does", async () => {
    const { api, look, req } = await opened();
    look.seed(SHOP_A.id, "pim", JPEG);
    await vi.advanceTimersByTimeAsync(60_000);
    // The API ends the person's place in the shop with a 401 that says so, which only a read of this route meets.
    api.on("GET", FACE, { status: 401, json: { error: "unlinked", unlinkedAt: new Date(NOW - 60_000).toISOString() } });
    expect(await req("bots.avatar", { bot: "pim" })).toEqual({ rev: null, data: null });
    expect((await req("shops.list", {})).left).toMatchObject([{ id: SHOP_A.id, why: "unlinked" }]);
  });
});

describe("whose team it is", () => {
  it("is the owner's: a shop the person only helps at has no team to rename, so nothing is sent", async () => {
    const { api, req } = await opened([SHOP_B]);
    expect((await req("bots.list")).bots.map((b: { name: string }) => b.name)).toEqual(["buddy"]);
    expect(await refusal(req("bots.rename", { bot: "nam", name: "Mook" }))).toMatchObject({ code: "unknown_bot" });
    expect(await refusal(req("bots.set_avatar", { bot: "nam", data: PNG }))).toMatchObject({ code: "unknown_bot" });
    expect(await req("bots.avatar", { bot: "buddy" })).toEqual({ rev: null, data: null });
    expect(sent(api)).toEqual([]);
  });
});

describe("a face another device cleared while an upload was out", () => {
  const reached = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  it("is not put back by the upload's late answer", async () => {
    const { shops, look, req, gate, held } = await opened();
    look.seed(SHOP_A.id, "pim", JPEG);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await botOf(req, "pim"))?.avatar_rev).toBeGreaterThan(0);
    gate.on = true;
    gate.paths = [FACE];
    const upload = req("bots.set_avatar", { bot: "pim", data: PNG });
    await reached();
    // Another device clears the face, and the minute's read shows it gone before the upload's reply arrives.
    const work = shops.work[SHOP_A.id]!;
    const rest = { ...work.team.faceRevs };
    delete rest.pim;
    work.team = { ...work.team, faceRevs: rest };
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await botOf(req, "pim"))?.avatar_rev).toBeNull();
    held[0]!();
    await upload;
    expect((await botOf(req, "pim"))?.avatar_rev).toBeNull();
  });
});

describe("a clear whose reply is no longer current", () => {
  const reached = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  it("answers with the revision another device's upload put there, never null, so the caller keeps the picture", async () => {
    const { shops, look, req, gate, held } = await opened();
    look.seed(SHOP_A.id, "pim", JPEG);
    await vi.advanceTimersByTimeAsync(60_000);
    gate.on = true;
    gate.paths = [FACE];
    const clear = req("bots.set_avatar", { bot: "pim", clear: true });
    await reached();
    // Another device uploads a newer face and the minute's read shows it before the clear's reply arrives.
    look.seed(SHOP_A.id, "pim", PNG);
    const newer = (shops.work[SHOP_A.id]!.team.faceRevs ?? {}).pim as number;
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await botOf(req, "pim"))?.avatar_rev).toBe(newer);
    held[0]!();
    expect((await clear).avatar_rev).toBe(newer);
    expect((await botOf(req, "pim"))?.avatar_rev).toBe(newer);
  });
});
