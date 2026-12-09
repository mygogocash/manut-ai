// What Settings asks of a runtime about the owner's own workspace and devices (item 237u; docs/pilot-api.md, "The owner's
// workspace"): renaming the workspace, a copy of everything it keeps, asking for the link that deletes it to be mailed to the
// owner, and the owner's own signed-in devices with Sign out on each and Sign out everywhere else. Like the budget ops
// (budget.ts) the shape lives here and `OpMap` in lib/protocol.ts extends it, so a runtime that does not answer it does not
// compile.
//
// Nothing here deletes a workspace. `workspace.askDeletion` only asks the API to mail the owner a link; the deletion happens
// when the owner opens it and confirms on the web's deletion page.
import type { HelperDeviceKind } from "./people";

/** The longest workspace name, in Unicode code points once outer spaces are off (`MAX_NAME` in apps/api/src/people-store.ts,
 *  which the API counts the same way). */
export const MAX_WORKSPACE_NAME = 80;

/** A name as the API keeps it: outer spaces off, NFC, 1 to `MAX_WORKSPACE_NAME` code points, no control characters. Null for
 *  anything else (`keptName` in apps/api/src/people-store.ts). */
export function workspaceNameOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.normalize("NFC").trim();
  return name.length > 0 && [...name].length <= MAX_WORKSPACE_NAME && !/\p{Cc}/u.test(name) ? name : null;
}

/** One of the owner's own devices of the workspace. Its id names the session and is no credential; `current` is this one. */
export interface OwnDevice {
  id: string;
  kind: HelperDeviceKind | null;
  /** seconds */
  signedInAt: number;
  /** seconds */
  lastSeenAt: number;
  current: boolean;
}

/** The owner's devices of the workspace they were read for, this one first. */
export interface OwnDevices {
  shop: string;
  devices: OwnDevice[];
}

/** What asking for the deletion link came to, when the API confirmed it: `sent` (mailed now) or `already_sent` (a link for
 *  the deletion that waits was asked for before, so nothing was mailed again). `expiresAt` is when that link stops working,
 *  in milliseconds. Every other outcome is a refusal with its code: `no_email`, `deletion_waiting`, `already_confirmed`,
 *  `send_refused` (nothing went), and `unconfirmed` (no answer came, so the mail may have gone). */
export interface DeletionAsked {
  status: "sent" | "already_sent";
  expiresAt: number;
}

export interface WorkspaceOps {
  /** Renames `shop`, which the person owns. Refused `invalid_name` (checked here first), `owner_only`, `not_found`. */
  "workspace.rename": { params: { shop: string; name: string }; result: { shop: string; name: string } };
  /** Everything `shop` keeps, as the JSON text of `GET /v1/tenant/export`, for the owner to save before a deletion. */
  "workspace.export": { params: { shop: string }; result: { shop: string; text: string } };
  /** Asks the API to mail the owner the link that deletes `shop`. Deletes nothing. */
  "workspace.askDeletion": { params: { shop: string }; result: DeletionAsked };
  /** The owner's own devices of the workspace the switcher shows. Refused `owner_only` at one they help at, `no_shop` in none. */
  "workspace.devices": { params: Record<string, never>; result: OwnDevices };
  /** Signs one other device of the owner's out of `shop`, and out of the account it signed in with (item 237u2). Refused
   *  `this_device`, `unknown_device` and `sign_out_unavailable` (the account sign-in could not be ended, so nothing changed
   *  here). `ended` is every session that ended with it, the device's other sessions here included, when the API listed them. */
  "workspace.signOutDevice": { params: { shop: string; device: string }; result: { device: string; ended?: string[] } };
  /** Signs every other device of the owner's out of `shop`; this one stays. */
  "workspace.signOutOthers": { params: { shop: string }; result: { signedOut: number } };
}
