// The owner's workspace ops on the connected runtime (workspace.ts, item 237u) over a fake owner link: a rename goes to the
// named workspace with its own session and only one the person owns, the limit plus one is refused with nothing sent, a lost
// rename answer reads the workspaces again; the deletion ask goes once with the sign-in, and its outcome is confirmed, known not
// to have sent, or unknown; the devices are the owner's own with exactly one marked as this one.
import { beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import type { ShopRole } from "../../lib/protocol";
import { OpError } from "../opError";
import { MAX_WORKSPACE_NAME } from "../workspace";
import type { OwnerLink } from "./connections";
import { SECURITY_PATH } from "./people";
import type { ShopAnswer } from "./shops";
import { deletionAskedOf, EXPORT_MAX_BYTES, EXPORT_PATH, ownDevicesOf, RENAME_PATH, SIGN_OUT_MINE_PATH, SIGN_OUT_OTHERS_PATH, WORKSPACE_DELETION_PATH, workspaceHandlers } from "./workspace";

const SHOP = "pilot:northlight";
const HELPED = "pilot:other";
type Call = { method: string; shop: string | null; path: string; body?: unknown; once?: boolean };

function fakeLink(answer: (c: Call) => ShopAnswer) {
  const calls: Call[] = [];
  const roles: Record<string, ShopRole> = { [SHOP]: "owner", [HELPED]: "helper" };
  const record = (c: Call) => answer(calls[calls.push(c) - 1]!);
  const link = {
    live: () => undefined,
    viewed: async () => ({ shop: SHOP, role: "owner" as ShopRole }),
    roleAt: (shop: string) => roles[shop],
    inShops: () => true,
    read: async (shop: string | null, path: string) => record({ method: "GET", shop, path }),
    write: async (shop: string | null, path: string, body: unknown) => record({ method: "POST", shop, path, body }),
    writeOnce: async (shop: string | null, path: string, body: unknown) => record({ method: "POST", shop, path, body, once: true }),
    departed: () => new OpError("left", "left"),
  } as unknown as OwnerLink;
  return { link, calls };
}

const codeOf = (p: Promise<unknown>) => p.then(() => null, (e: OpError) => e.code);
const ok = (json: unknown): ShopAnswer => ({ kind: "ok", status: 200, json });

beforeEach(() => setLang("en"));

describe("workspace.rename", () => {
  it("renames the named workspace with its own session and reads the workspaces again", async () => {
    const { link, calls } = fakeLink(() => ok({ shop: { id: SHOP, name: "Northlight Studio Lab" } }));
    let reads = 0;
    const h = workspaceHandlers(link, { renamed: async () => void (reads += 1) });
    expect(await h["workspace.rename"]({ shop: SHOP, name: "  Northlight Studio Lab " })).toEqual({ shop: SHOP, name: "Northlight Studio Lab" });
    expect(calls).toEqual([{ method: "POST", shop: SHOP, path: RENAME_PATH, body: { name: "Northlight Studio Lab" } }]);
    expect(reads).toBe(1);
  });

  it("refuses a workspace the person helps at, and one not theirs, with nothing sent", async () => {
    const { link, calls } = fakeLink(() => ok({}));
    const h = workspaceHandlers(link);
    expect(await codeOf(h["workspace.rename"]({ shop: HELPED, name: "X" }))).toBe("owner_only");
    expect(await codeOf(h["workspace.rename"]({ shop: "pilot:stranger", name: "X" }))).toBe("not_found");
    expect(calls).toEqual([]);
  });

  it("takes the limit in code points and refuses the limit plus one with nothing sent", async () => {
    const { link, calls } = fakeLink((c) => ok({ shop: { id: SHOP, name: (c.body as { name: string }).name } }));
    const h = workspaceHandlers(link);
    const atLimit = "🌸".repeat(MAX_WORKSPACE_NAME);
    expect((await h["workspace.rename"]({ shop: SHOP, name: atLimit })).name).toBe(atLimit);
    expect(await codeOf(h["workspace.rename"]({ shop: SHOP, name: "🌸".repeat(MAX_WORKSPACE_NAME + 1) }))).toBe("invalid_name");
    expect(await codeOf(h["workspace.rename"]({ shop: SHOP, name: "   " }))).toBe("invalid_name");
    expect(calls).toHaveLength(1);
  });

  it("passes a refusal on and reads nothing again, but a lost answer reads the workspaces again", async () => {
    let reads = 0;
    const refused = workspaceHandlers(fakeLink(() => ({ kind: "refused", status: 403, code: "owner_only", json: {} })).link, { renamed: async () => void (reads += 1) });
    expect(await codeOf(refused["workspace.rename"]({ shop: SHOP, name: "New" }))).toBe("owner_only");
    expect(reads).toBe(0);
    const lost = workspaceHandlers(fakeLink(() => ({ kind: "unavailable" })).link, { renamed: async () => void (reads += 1) });
    expect(await codeOf(lost["workspace.rename"]({ shop: SHOP, name: "New" }))).toBe("unavailable");
    expect(reads).toBe(1);
    // A connection that dropped after the rename was sent is the same unknown: the workspaces are read again (#880).
    const dropped = workspaceHandlers(fakeLink(() => ({ kind: "offline" })).link, { renamed: async () => void (reads += 1) });
    expect(await codeOf(dropped["workspace.rename"]({ shop: SHOP, name: "New" }))).toBe("unavailable");
    expect(reads).toBe(2);
  });
});

describe("workspace.export", () => {
  // `{ "a": "<n x>" }` written with two spaces is the n characters and 13 more (`JSON.stringify({ a: "" }, null, 2)`).
  const sized = (bytes: number) => ({ a: "x".repeat(bytes - 13) });

  it("reads the named workspace's copy with its own session, up to the shell's limit, and refuses one byte more", async () => {
    const { link, calls } = fakeLink((c) => ok(c.path === EXPORT_PATH ? sized(EXPORT_MAX_BYTES) : {}));
    const got = await workspaceHandlers(link)["workspace.export"]({ shop: SHOP });
    expect(new TextEncoder().encode(got.text).length).toBe(EXPORT_MAX_BYTES);
    expect(calls).toEqual([{ method: "GET", shop: SHOP, path: EXPORT_PATH }]);
    const over = workspaceHandlers(fakeLink(() => ok(sized(EXPORT_MAX_BYTES + 1))).link);
    expect(await codeOf(over["workspace.export"]({ shop: SHOP }))).toBe("too_large");
  });

  it("is refused at a workspace the person helps at, with nothing read", async () => {
    const { link, calls } = fakeLink(() => ok({}));
    expect(await codeOf(workspaceHandlers(link)["workspace.export"]({ shop: HELPED }))).toBe("owner_only");
    expect(calls).toEqual([]);
  });
});

describe("workspace.askDeletion", () => {
  const at = "2026-12-09T03:00:00.000Z";

  it("goes once, with the sign-in, naming the workspace, and says what the API confirmed", async () => {
    const { link, calls } = fakeLink(() => ({ kind: "ok", status: 202, json: { status: "sent", expiresAt: at } }));
    const h = workspaceHandlers(link);
    expect(await h["workspace.askDeletion"]({ shop: SHOP })).toEqual({ status: "sent", expiresAt: Date.parse(at) });
    expect(calls).toEqual([{ method: "POST", shop: null, path: WORKSPACE_DELETION_PATH, body: { shop: SHOP }, once: true }]);
  });

  it("is refused at a workspace the person does not own, with nothing sent", async () => {
    const { link, calls } = fakeLink(() => ok({}));
    expect(await codeOf(workspaceHandlers(link)["workspace.askDeletion"]({ shop: HELPED }))).toBe("owner_only");
    expect(calls).toEqual([]);
  });

  it.each([
    [{ kind: "refused", status: 409, code: "no_email", json: {} }, "no_email"],
    [{ kind: "refused", status: 409, code: "deletion_waiting", json: {} }, "deletion_waiting"],
    [{ kind: "unavailable", status: 503, code: "send_refused" }, "send_refused"],
    [{ kind: "unavailable", status: 503, code: "email_not_configured" }, "unavailable"],
    [{ kind: "unavailable", status: 502, code: "send_unconfirmed" }, "unconfirmed"],
    [{ kind: "unavailable" }, "unconfirmed"],
    [{ kind: "offline" }, "unconfirmed"],
    [{ kind: "ok", status: 202, json: { status: "mailed" } }, "unconfirmed"],
    [{ kind: "signed_out" }, "signed_out"],
  ] as [ShopAnswer, string][])("answer %j is %s", async (answer, code) => {
    expect(await codeOf(workspaceHandlers(fakeLink(() => answer).link)["workspace.askDeletion"]({ shop: SHOP }))).toBe(code);
  });

  it("reads only the two confirmed shapes", () => {
    expect(deletionAskedOf({ status: "already_sent", expiresAt: at })).toEqual({ status: "already_sent", expiresAt: Date.parse(at) });
    expect(deletionAskedOf({ status: "sent" })).toBeNull();
    expect(deletionAskedOf({ status: "sent", expiresAt: "soon" })).toBeNull();
  });
});

describe("the owner's devices", () => {
  const device = (id: string, current: boolean, seen = "2026-12-09T02:00:00.000Z") => ({ id, kind: "iphone", signedInAt: "2026-12-01T00:00:00.000Z", lastSeenAt: seen, current });

  it("lists this device first and the others last seen first", async () => {
    const json = { helpers: [], owner: { devices: [device("b", false, "2026-12-08T00:00:00.000Z"), device("c", false), device("a", true, "2026-12-01T00:00:00.000Z")] } };
    const { link, calls } = fakeLink(() => ok(json));
    const got = await workspaceHandlers(link)["workspace.devices"]({});
    expect(got.shop).toBe(SHOP);
    expect(got.devices.map((d) => d.id)).toEqual(["a", "c", "b"]);
    expect(calls).toEqual([{ method: "GET", shop: SHOP, path: SECURITY_PATH }]);
  });

  it("refuses a list with no device, or two, marked as this one, so this device is never offered to sign out", () => {
    expect(ownDevicesOf({ owner: { devices: [device("a", false)] } })).toBeNull();
    expect(ownDevicesOf({ owner: { devices: [device("a", true), device("b", true)] } })).toBeNull();
  });

  it("says a sign-in with no owner session has no devices to list", async () => {
    expect(await codeOf(workspaceHandlers(fakeLink(() => ok({ helpers: [], owner: null })).link)["workspace.devices"]({}))).toBe("owner_session_only");
  });

  it("signs one device out of the named workspace, and every other one", async () => {
    const { link, calls } = fakeLink((c) => ok(c.path === SIGN_OUT_MINE_PATH ? { signedOut: "b" } : { signedOut: 2 }));
    const h = workspaceHandlers(link);
    expect(await h["workspace.signOutDevice"]({ shop: SHOP, device: "b" })).toEqual({ device: "b" });
    expect(await h["workspace.signOutOthers"]({ shop: SHOP })).toEqual({ signedOut: 2 });
    expect(calls).toEqual([
      { method: "POST", shop: SHOP, path: SIGN_OUT_MINE_PATH, body: { deviceId: "b" } },
      { method: "POST", shop: SHOP, path: SIGN_OUT_OTHERS_PATH, body: {} },
    ]);
  });

  it("passes on the sessions that ended with the device, and only a list naming it (item 237u2)", async () => {
    const answered = (json: unknown) => workspaceHandlers(fakeLink(() => ok(json)).link)["workspace.signOutDevice"]({ shop: SHOP, device: "b" });
    expect(await answered({ signedOut: "b", ended: ["b", "c"] })).toEqual({ device: "b", ended: ["b", "c"] });
    for (const ended of [["c"], "b", [7], [""], Array.from({ length: 65 }, (_, i) => (i === 0 ? "b" : `s${i}`))]) {
      expect(await answered({ signedOut: "b", ended })).toEqual({ device: "b" });
    }
    expect(await answered({ signedOut: "b", ended: Array.from({ length: 64 }, (_, i) => (i === 0 ? "b" : `s${i}`)) })).toHaveProperty("ended");
  });

  it("reads sign_out_unavailable as a refusal and sign_out_unconfirmed as unknown (item 237u2)", async () => {
    const failing = (code: string) => workspaceHandlers(fakeLink(() => ({ kind: "unavailable", status: 503, code })).link);
    for (const op of ["workspace.signOutDevice", "workspace.signOutOthers"] as const) {
      expect(await codeOf(failing("sign_out_unavailable")[op]({ shop: SHOP, device: "b" }))).toBe("sign_out_unavailable");
      expect(await codeOf(failing("sign_out_unconfirmed")[op]({ shop: SHOP, device: "b" }))).toBe("unavailable");
      expect(await codeOf(failing("people_unavailable")[op]({ shop: SHOP, device: "b" }))).toBe("unavailable");
    }
  });

  it("passes this_device and unknown_device on, and a lost answer as unavailable", async () => {
    const refusal = (code: string) => workspaceHandlers(fakeLink(() => ({ kind: "refused", status: code === "this_device" ? 409 : 404, code, json: {} })).link);
    expect(await codeOf(refusal("this_device")["workspace.signOutDevice"]({ shop: SHOP, device: "a" }))).toBe("this_device");
    expect(await codeOf(refusal("unknown_device")["workspace.signOutDevice"]({ shop: SHOP, device: "z" }))).toBe("unknown_device");
    expect(await codeOf(workspaceHandlers(fakeLink(() => ({ kind: "unavailable" })).link)["workspace.signOutOthers"]({ shop: SHOP }))).toBe("unavailable");
  });

  it("calls a sign-out whose connection dropped after it was sent unknown, never offline, so the list is read again (#880)", async () => {
    const dropped = workspaceHandlers(fakeLink(() => ({ kind: "offline" })).link);
    expect(await codeOf(dropped["workspace.signOutDevice"]({ shop: SHOP, device: "b" }))).toBe("unavailable");
    expect(await codeOf(dropped["workspace.signOutOthers"]({ shop: SHOP }))).toBe("unavailable");
    // a read offline changed nothing and stays offline
    expect(await codeOf(dropped["workspace.devices"]({}))).toBe("offline");
  });
});
