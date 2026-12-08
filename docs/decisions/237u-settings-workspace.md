# Item 237u: Settings, the owner's workspace and their own devices

## Design

Three things the owner could not do from Settings: rename the workspace, delete it, and see and sign out their own devices.
Each reuses what exists, and nothing new can send, post, pay or delete without the owner's own yes.

### Rename

`POST /v1/shops/rename` with exactly `{ name }` and the workspace's owner session (`mos1.`, or the workspace's own lifted
session) as the bearer. The workspace is the session's alone (`callerOf`, people.ts): the body names no workspace, and a body
with any other field is 400. A helper's session is 403 `owner_only`, checked in the handler. The name is read as a made
workspace's name is read (`keptName`, people-store.ts): outer spaces off, NFC, 1 to 80 code points, no control characters;
81 is 400 `invalid_name`. The workspace's object writes the new name and a `shop.renamed` entry in one put
(`POST /pilot/shop-name`, pilot-store.ts), naming the account by its id and never the name. The same name again writes
nothing.

### Delete, by a mailed link

`POST /v1/shops/deletion` with exactly `{ shop }` and the person's own sign-in as the bearer. The sign-in is needed because
the mail goes to the address that sign-in verified, and an owner session carries no address (an email sign-in's subject is
the address's hash). `shop` only picks which of the person's workspaces: the API answers 404 `not_found` unless the
workspace's own people record links the signed-in account as its owner now, exactly as `POST /v1/shops/session` reads it,
so naming someone else's workspace learns nothing.

It deletes nothing. It opens the owner confirmation the operator's request already opens (`/pilot-deletions/open`,
pilot-store.ts, approval-core's `openTransition`), with `askedBy` set to the owner's linked account and a one-hour life (the
canvas: "Links for deletes last 1 hour"), mints the deletion link the web's deletion page already answers
(`mintDeletionToken`, `apps/web/src/delete/`), and mails it to the verified address. The deletion happens only when the owner
opens the link, types the workspace's name (`confirm.ts`) and presses Delete forever, through the same
`/pilot-deletions/decide` and `wipeShop` (the deletion record and `tenantDelete`) as today.

- **Single use.** approval-core settles the confirmation once; a second decision is 409 `already_decided`.
- **Expires.** The confirmation's `expiresAt` is in the signed token and in the record; past it the link is 410.
- **Bound to this workspace and this owner.** The token names the workspace and the confirmation; the confirmation names
  the owner's account (`askedBy`). When the owner says yes on the web page, the API checks again that this account is
  still the one linked, and claims the workspace for it (`claimDeletion`, as the owner's own account deletion does) before
  the decision is settled. An account unlinked since is refused 404 `link_invalid`, and nothing is decided.
- **Never in a log or a URL the API logs.** The link is only in the mail's text and in no answer, unlike the operator's
  route, whose answer carries `confirmUrl` for the operator to send. The send's failure is logged by its code only.
- **No second mail.** AuthObject records a claim on the confirmation (`/pilot-deletions/mail`) before the mail is handed to
  Resend. A second request while that confirmation waits finds the claim and mails nothing (200 `{ status: "already_sent" }`).
  A send Resend refused (a known refusal) gives the claim back, so asking again mails; a send whose answer was lost keeps the
  claim, because the mail may have gone, and the app says "we could not confirm".
- **Words.** The app says "We sent the link" only on 202 `{ status: "sent" }`. A lost answer is "We could not confirm that
  the mail was sent", with Ask again, which is safe because of the claim.
- **Limited.** Every try counts against `TENANT_DELETE_LIMITER`, as account deletion does.

The export comes first in the ask: the app's ask offers "Save a copy first" (`GET /v1/tenant/export` with the workspace's
owner session, saved as a JSON file through a new shell command, `save_json_file`, beside the activity log's CSV one), and
says plainly what goes: every chat, job, member, connection, routine and the record of what the team did, for everyone in
the workspace.

### The owner's own devices

These are the owner's sessions of this workspace (`ownerSessions` in its people record, `mos1.`), one for each device the
owner opened the workspace on, as a helper's devices are their helper sessions (item 237k). Each now keeps its kind, when it
was opened and when it was last seen, as a helper session does.

- `GET /v1/people/security` answers `owner: { devices: [...] }` beside the helpers, for an owner session: the linked
  account's live sessions, each with its id, kind, times and `current: true` on the session that asked. The workspace's own
  lifted session has no owner devices, and gets `owner: null`.
- `POST /v1/people/devices/mine/sign-out` with exactly `{ deviceId }`: ends that one session, in one write with
  `owner.device_signed_out`. A session that is not one of this account's live owner sessions (another account's, a helper's,
  one that ended, or none) is 404 `unknown_device`, the same answer for each. The device asking is 409 `this_device`: the
  canvas says "You can't sign out the device you're on from here; use Sign out in the account menu", so the one sign-out
  cleanup stays the only way this device signs out.
- `POST /v1/people/devices/mine/sign-out-others` with exactly `{}`: ends every other live session of the account and keeps
  this one, in one write with one `owner.devices_signed_out` entry. The page says this device stays signed in.
- Both are owner-only and the owner session's alone: a helper is 403 `owner_only`, and the workspace's own lifted session is
  403 `owner_session_only`, since it has no devices of its own to keep.

### Left out

- The person's sign-in sessions (the lifted auth's, in AuthObject) are not listed or ended from here: they are the
  account's, across every workspace, and ending one would also end its workspace sessions on that device. Sign out
  everywhere ends every other device's session of this workspace.
- A city for each device (the canvas's "about Chiang Mai"): no location is read anywhere today.
- Deleting from the phone app or the web app: the desktop only.
- A workspace with an unpaid purchase (the canvas's edge case): payments are parked.

## Decisions

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | The design above | The brief asks for it first; each part reuses an existing route, record or page | Claude | This file |
| 9 Dec 2026 | The copy is a "Save a copy first" button above "Send the link", offered and not required | The row asks for the export to be offered first; making it a gate would stop an owner whose copy cannot be saved (an old shell, a very large workspace) from deleting at all | Claude | `WorkspaceDeleteView` |
| 9 Dec 2026 | A workspace name is up to 80 code points, not the canvas's 40 | 80 is the limit the API already keeps for a workspace's name (`MAX_NAME`, the make-your-workspace form); a second, shorter limit in one place would refuse names the switcher already shows | Claude | `MAX_NAME` and `MAX_WORKSPACE_NAME` |
| 9 Dec 2026 | Mailing the deletion link is not an approval of its own | The mail goes only to the owner's own verified address and changes nothing; the deletion itself is the approval, settled once by approval-core when the owner opens the link | Claude | `workspace-settings.ts` |
| 9 Dec 2026 | Practice refuses the deletion ask with `practice` | Practice has no account and no email, and saying "We sent the link" there would be false | Claude | `runtime/mock/host.ts` |
| 9 Dec 2026 | Sign out everywhere else keeps this device, and this device has no Sign out in Security | The canvas says so, and the account menu's Sign out already ends this device; ending the session the page runs on would leave the page with nothing to show the answer on | Claude | `end-owner-others` |
| 9 Dec 2026 | A lost rename answer reads the workspaces again and the field shows the name the API has | A rename whose answer was lost may have happened; the switcher's fresh read is the only honest answer | Claude | `runtime/http/workspace.ts` |
