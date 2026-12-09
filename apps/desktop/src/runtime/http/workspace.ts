// The owner's own workspace and devices on the connected runtime (item 237u; docs/pilot-api.md, "The owner's workspace"):
// renaming the workspace, its export, asking for the link that deletes it to be mailed, and the owner's own devices.
//
// Rules this module keeps:
// - Every change goes to the workspace the page named (`p.shop`), with that workspace's own session, and only to one the person
//   owns: one they help at is refused here (`owner_only`) with nothing sent.
// - The one exception is asking for the deletion link, which goes with the person's sign-in (the API mails the address that
//   sign-in verified) and names the workspace in its body; the API checks that the sign-in owns it. It is sent once
//   (`writeOnce`), and its outcome is confirmed, refused, or unknown: an answer that never came is `unconfirmed`, never "sent"
//   and never "nothing happened".
// - What the API answers is read field by field; anything else reads as unavailable, so nothing is shown on a guess.
// - The export is the workspace's whole record, held only in the page that asked until the shell saves it. It is refused past
//   `EXPORT_MAX_BYTES`, the shell's own limit on a saved file (src-tauri/src/csv_save.rs, `MAX_BYTES`).
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import type { HelperDeviceKind } from "../people";
import { OpError } from "../opError";
import { workspaceNameOf, type DeletionAsked, type OwnDevice, type WorkspaceOps } from "../workspace";
import type { OwnerLink } from "./connections";
import { SECURITY_PATH } from "./people";
import type { ShopAnswer } from "./shops";

export const RENAME_PATH = "/v1/shops/rename";
export const EXPORT_PATH = "/v1/tenant/export";
export const WORKSPACE_DELETION_PATH = "/v1/shops/deletion";
export const SIGN_OUT_MINE_PATH = "/v1/people/devices/mine/sign-out";
export const SIGN_OUT_OTHERS_PATH = "/v1/people/devices/mine/sign-out-others";

/** The largest export this page hands the shell to save, in UTF-8 bytes: the shell refuses a bigger file (csv_save.rs). */
export const EXPORT_MAX_BYTES = 32 * 1024 * 1024;

const DEVICE_KINDS: readonly string[] = ["app", "mac", "windows", "linux", "iphone", "ipad", "android", "other"];

/** An ISO time the API wrote, in seconds, or undefined for anything else. */
function seconds(v: unknown): number | undefined {
  if (typeof v !== "string") return undefined;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

/** One of the owner's devices of a `GET /v1/people/security` answer's `owner`, or null when this build cannot read it whole. */
export function decodeOwnDevice(v: unknown): OwnDevice | null {
  if (!isObj(v) || typeof v.id !== "string" || v.id.length === 0 || v.id.length > 256 || typeof v.current !== "boolean") return null;
  const signedInAt = seconds(v.signedInAt);
  const lastSeenAt = seconds(v.lastSeenAt);
  if (signedInAt === undefined || lastSeenAt === undefined) return null;
  const kind = typeof v.kind === "string" && DEVICE_KINDS.includes(v.kind) ? (v.kind as HelperDeviceKind) : null;
  return { id: v.id, kind, signedInAt, lastSeenAt, current: v.current };
}

/** The owner's devices of an answer, this one first and the rest last seen first, or null when it is not one. A device this
 *  build cannot read is left out, so none is offered to sign out on a guess; an answer with no device marked as this one is
 *  not one either, since the page would then offer to sign this device out. */
export function ownDevicesOf(json: unknown): OwnDevice[] | null {
  if (!isObj(json) || !isObj(json.owner) || !Array.isArray(json.owner.devices)) return null;
  const devices = json.owner.devices.map(decodeOwnDevice).filter((d): d is OwnDevice => d !== null);
  if (devices.filter((d) => d.current).length !== 1) return null;
  return devices.sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt);
}

/** What asking for the deletion link came to, read from the API's answer: `{ status, expiresAt }` on 202 or 200. */
export function deletionAskedOf(json: unknown): DeletionAsked | null {
  if (!isObj(json) || (json.status !== "sent" && json.status !== "already_sent") || typeof json.expiresAt !== "string") return null;
  const expiresAt = Date.parse(json.expiresAt);
  return Number.isFinite(expiresAt) ? { status: json.status, expiresAt } : null;
}

/** The 5xx codes the API answers before anything is mailed, so a press that got one is known to have sent nothing. Every other
 *  failure of the deletion ask (502 `send_unconfirmed`, a 5xx with no code, no answer at all) leaves it unknown. */
const NOT_SENT = new Set(["send_refused", "email_not_configured", "not_configured", "shop_unavailable", "audit_unavailable", "rate_limit_unavailable"]);

const failed = (code: string) => new OpError(code, t("wsx.err.failed"));

/** A device sign-out's answer, with the API's 503 `sign_out_unavailable` read as the refusal it is (item 237u2): the account
 *  sign-in could not be ended, so nothing was written in the workspace and every device is still signed in there. Every
 *  other 5xx, `sign_out_unconfirmed` included, stays unavailable: the sign-out may have been done. */
function notSignedOut(answer: ShopAnswer): ShopAnswer {
  return answer.kind === "unavailable" && answer.code === "sign_out_unavailable"
    ? { kind: "refused", status: 503, code: "sign_out_unavailable", json: null }
    : answer;
}

/** The most session ids a device sign-out's `ended` may list: an account keeps at most 10 owner sessions in a workspace
 *  (`MAX_OWNER_SESSIONS`), so a longer list is not one the API wrote, and is read as no list. */
const ENDED_MAX = 64;

/** Session ids a device sign-out ended, with `device` among them, or null when the answer has no such list. */
function endedOf(value: unknown, device: string): string[] | null {
  if (!Array.isArray(value) || value.length > ENDED_MAX || !value.every((id) => typeof id === "string" && id.length > 0 && id.length <= 256)) return null;
  return value.includes(device) ? (value as string[]) : null;
}

type Handlers = { [K in keyof WorkspaceOps]: (p: WorkspaceOps[K]["params"]) => Promise<WorkspaceOps[K]["result"]> };

/** The workspace ops over `link`. `renamed` reads the person's workspaces again, so the switcher shows the new name. */
export function workspaceHandlers(link: OwnerLink, hooks: { renamed?: () => Promise<void> } = {}): Handlers {
  const ok = (answer: ShopAnswer, shop: string, changing = false): unknown => {
    if (answer.kind === "ok") return answer.json;
    if (answer.kind === "left") throw link.departed(shop, answer.departure);
    if (answer.kind === "refused") throw failed(answer.code || "refused");
    if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    // A change that went out and met a dropped connection (curl's timeout or a lost reply also reads as offline) may have
    // been done: it is unknown, as a change with no answer is, and the caller reads again. A read offline changed nothing,
    // and a change refused before it was sent never gets here (`link.live()` throws first).
    if (answer.kind === "offline" && !changing) throw new OpError("offline", t("rt.offline"));
    throw new OpError("unavailable", changing ? t("rt.change.noReply") : t("rt.unavailable"));
  };
  const target = (shop: unknown): string => {
    const role = typeof shop === "string" ? link.roleAt(shop) : undefined;
    if (!role) throw failed("not_found");
    if (role !== "owner") throw failed("owner_only");
    return shop as string;
  };

  return {
    "workspace.rename": async (p) => {
      link.live();
      const shop = target(p.shop);
      const name = workspaceNameOf(p.name);
      if (!name) throw failed("invalid_name");
      const answer = await link.write(shop, RENAME_PATH, { name });
      // Offline here is after the write was sent, so the rename may have been done: read again, as with no answer.
      const json = answer.kind === "unavailable" || answer.kind === "offline" ? null : ok(answer, shop, true);
      if (!isObj(json) || !isObj(json.shop) || json.shop.id !== shop || typeof json.shop.name !== "string") {
        // The rename may or may not have happened, so the switcher reads the workspaces again and shows the name the API
        // has now, which is the page's only honest answer to "did it save" (the page says so in `wsx.renameUnknown`).
        await hooks.renamed?.().catch(() => undefined);
        throw new OpError("unavailable", t("rt.change.noReply"));
      }
      // The rename is done whatever the list read says; a read that fails leaves the old name in the switcher until the next.
      await hooks.renamed?.().catch(() => undefined);
      return { shop, name: json.shop.name };
    },

    "workspace.export": async (p) => {
      link.live();
      const shop = target(p.shop);
      const json = ok(await link.read(shop, EXPORT_PATH), shop);
      if (!isObj(json)) throw new OpError("unavailable", t("rt.unavailable"));
      const text = JSON.stringify(json, null, 2);
      if (new TextEncoder().encode(text).length > EXPORT_MAX_BYTES) throw failed("too_large");
      return { shop, text };
    },

    "workspace.askDeletion": async (p) => {
      link.live();
      const shop = target(p.shop);
      const answer = await link.writeOnce(null, WORKSPACE_DELETION_PATH, { shop });
      if (answer.kind === "ok") {
        const asked = deletionAskedOf(answer.json);
        // The API answered and said it was done, in a shape this build cannot read: what it did is not known here.
        if (!asked) throw failed("unconfirmed");
        return asked;
      }
      if (answer.kind === "refused") throw failed(answer.code || "refused");
      if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
      if (answer.kind === "left") throw link.departed(shop, answer.departure);
      if (answer.kind === "unavailable" && answer.code && NOT_SENT.has(answer.code)) throw failed(answer.code === "send_refused" ? "send_refused" : "unavailable");
      // Offline included: the request may have left before the connection dropped, so the mail may have gone.
      throw failed("unconfirmed");
    },

    "workspace.devices": async () => {
      link.live();
      const viewed = await link.viewed();
      if (!viewed) throw failed("no_shop");
      if (viewed.role !== "owner") throw failed("owner_only");
      const json = ok(await link.read(viewed.shop, SECURITY_PATH), viewed.shop);
      if (isObj(json) && json.owner === null) throw failed("owner_session_only");
      const devices = ownDevicesOf(json);
      if (!devices) throw new OpError("unavailable", t("rt.unavailable"));
      return { shop: viewed.shop, devices };
    },

    "workspace.signOutDevice": async (p) => {
      link.live();
      const shop = target(p.shop);
      if (typeof p.device !== "string" || p.device.length === 0 || p.device.length > 256) throw failed("unknown_device");
      const json = ok(notSignedOut(await link.write(shop, SIGN_OUT_MINE_PATH, { deviceId: p.device })), shop, true);
      if (!isObj(json) || json.signedOut !== p.device) throw new OpError("unavailable", t("rt.change.noReply"));
      // The device's other sessions here end with it when they share its sign-in (item 237u2). A list this build cannot
      // read whole is left out: the page then takes off the one device, and the next read shows the rest.
      const ended = endedOf(json.ended, p.device);
      return ended ? { device: p.device, ended } : { device: p.device };
    },

    "workspace.signOutOthers": async (p) => {
      link.live();
      const shop = target(p.shop);
      const json = ok(notSignedOut(await link.write(shop, SIGN_OUT_OTHERS_PATH, {})), shop, true);
      if (!isObj(json) || typeof json.signedOut !== "number" || !Number.isSafeInteger(json.signedOut) || json.signedOut < 0) {
        throw new OpError("unavailable", t("rt.change.noReply"));
      }
      return { signedOut: json.signedOut };
    },
  };
}
