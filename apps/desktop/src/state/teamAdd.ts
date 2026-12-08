// An add whose reply did not come (item 327; the redesign's team flow, "Add a member"). The runtime's `team.add` can make the member and
// lose the reply on its way back: the connected runtime says so with `unavailable`, after it has read the shop again, and a second add
// of a member that is there is refused, so an owner told "nothing was created" had to look at the roster to learn what had happened,
// and could not finish the setup from the dialog. This is how the app finds out, apart from the store that asks.
import type { TeamState } from "../runtime/mission";

/** The codes of an add that did not answer with the member made, after which the member may be on the team all the same: no reply came
 *  (the API may have made it before the reply was lost), the connection to the runtime closed while the add was out (lib/bridge.ts fails
 *  every call on its way with `disconnected`, whether or not the runtime had taken it), or the member is already there (an earlier try
 *  that got no reply made it, or another device did). Any other refusal made nothing, and says so as it is. A read made while the
 *  connection is down fails at once, so a lost connection is said as not known (`AddUnsure`), never as "nothing was created"
 *  (CodeRabbit, 5 Dec 2026). */
const MAY_BE_ON = new Set(["unavailable", "disconnected", "already_on", "not_found"]);

/** An add that got no reply, with the read that was to say whether it went through failing as well: the member may be on the team, so
 *  nothing may say "nothing was created". Its message is the add's own, in the runtime's words. */
export class AddUnsure extends Error {
  constructor(refusal: unknown) {
    super(typeof (refusal as { message?: unknown } | null)?.message === "string" ? (refusal as { message: string }).message : "");
    this.name = "AddUnsure";
  }
}

/** Another device added this member before our request (the API rejected our distinct `addId` with `already_on`, item 327b).
 *  Carries the latest `team` so the roster lists the member without overwriting the other device's custom name. */
export class AddRaced extends Error {
  readonly team: TeamState;
  constructor(team: TeamState, message = "") {
    super(message);
    this.name = "AddRaced";
    this.team = team;
  }
}

/** A lost-reply add with our `addId` committed and was later removed (the API kept the retired `addId` and returned
 *  `already_decided`). Terminal for this `addId`: retries must stop and only an explicit new attempt may mint a fresh id. */
export class AddSuperseded extends Error {
  constructor(message = "") {
    super(message);
    this.name = "AddSuperseded";
  }
}

/** Codes for which an add with an idempotent `addId` may safely retry once to tell our own lost-reply commit from another
 *  device's race win. */
const RETRY_WITH_ID = new Set(["unavailable", "disconnected"]);

/** What an add with an idempotent `addId` came to when the first call failed (item 327b):
 *  - `already_on` on a call that carried our `addId` proves ANOTHER device won the race -> reread `team.state` and throw `AddRaced`
 *    only when the reread still lists `member` (otherwise another device removed it since, so rethrow the refusal).
 *  - `already_decided` means this `addId` committed earlier and was then removed -> throw `AddSuperseded` (terminal for that `addId`).
 *  - `unavailable` / `disconnected` retries `team.add` ONCE with the exact same `addId`: 200 (`alreadyAddedByThisRequest` or fresh)
 *    proves it was ours (safe to apply our custom name); `already_on` proves another device won (`AddRaced` if still on team);
 *    `already_decided` throws `AddSuperseded`; any other retry failure (including `signed_out`) throws `AddUnsure` because the first call may already have created the member. */
export async function settledAddWithId(
  member: string,
  refusal: unknown,
  retryWithSameId: () => Promise<TeamState & { alreadyAddedByThisRequest?: boolean }>,
  reread: () => Promise<TeamState>,
): Promise<TeamState> {
  const code = (refusal as { code?: unknown } | null)?.code;
  const msg = typeof (refusal as { message?: unknown } | null)?.message === "string" ? (refusal as { message: string }).message : "";
  if (code === "already_decided") throw new AddSuperseded(msg);
  if (code === "already_on") {
    let team: TeamState;
    try {
      team = await reread();
    } catch {
      throw new AddUnsure(refusal);
    }
    if (team.members.includes(member)) throw new AddRaced(team, msg);
    throw refusal;
  }
  if (typeof code !== "string" || !RETRY_WITH_ID.has(code)) throw refusal;
  try {
    return await retryWithSameId();
  } catch (retryErr) {
    const retryCode = (retryErr as { code?: unknown } | null)?.code;
    const retryMsg = typeof (retryErr as { message?: unknown } | null)?.message === "string" ? (retryErr as { message: string }).message : msg;
    if (retryCode === "already_on") {
      let team: TeamState;
      try {
        team = await reread();
      } catch {
        throw new AddUnsure(retryErr);
      }
      if (team.members.includes(member)) {
        throw new AddRaced(team, retryMsg);
      }
      throw retryErr;
    }
    if (retryCode === "already_decided") throw new AddSuperseded(retryMsg);
    // The first call lost its reply, so any other non-`already_on` failure on the retry leaves the outcome unknown: never claim nothing was created.
    throw new AddUnsure(retryErr);
  }
}

/** What an add that was refused came to, once the team is read again where the refusal leaves the member's place open: the team as it
 *  now is when it lists the member (the add went through, or the member was there already), the refusal itself when it does not, or
 *  when the code says nothing was made, and `AddUnsure` when the team could not be read to say. */
export async function settledAdd(member: string, refusal: unknown, reread: () => Promise<TeamState>): Promise<TeamState> {
  const code = (refusal as { code?: unknown } | null)?.code;
  if (typeof code !== "string" || !MAY_BE_ON.has(code)) throw refusal;
  let team: TeamState;
  try {
    team = await reread();
  } catch {
    throw new AddUnsure(refusal);
  }
  if (team.members.includes(member)) return team;
  throw refusal;
}
