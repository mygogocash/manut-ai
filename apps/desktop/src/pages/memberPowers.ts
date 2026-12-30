// Plain-sentence powers for a member's own page (item 386a, docs/design/team-first/README.md step 7):
// - Every power is shown as a plain sentence describing what the member may do right now.
// - Send, post, pay, delete and command writes offer ONLY `Asks first` and `Never` (never `Allowed`).
// - Read powers have NO control (`choices: []`, `hasControl: false`), because nothing runs a read by its power yet.
//
// Reads and changes go through `team.powers` and `team.setPower`. Every wire reply is validated strictly for
// matching member, string-array `never`, and `MAX_NEVER_POWERS` so malformed/oversized replies fail closed instead
// of collapsing `"Never"` back to `"Asks first"`. Lost replies re-read once and never resend `team.setPower`.
import {
  DEFAULT_ROSTER,
  MAX_NEVER_POWERS,
  WRITE_CHOICES,
  memberPowerStates,
  mergeCharacterPowersToNever,
  neverOf,
  offeredChoices,
  type Capability,
  type PowerAnswer,
  type WriteChoice,
} from "@manut/member-grants";
import {
  capabilitiesForJobKind,
  rosterMemberForCustom,
  type CustomMemberJobKind,
} from "@manut/shop-jobs";
import { t, type Key } from "../i18n";
import type { RuntimeAdapter } from "../runtime";
import { MEMBER_TEMPLATES, type MemberPowers } from "../runtime/mission";
import { powerWords } from "../runtime/powerWords";
import type { PowerRow } from "./addMemberRules";

const READ_SENTENCES: Readonly<Record<string, Key>> = {
  route_work: "mpow.read.route_work",
  read_orders: "mpow.read.read_orders",
  order_status: "mpow.read.order_status",
  draft_posts: "mpow.read.draft_posts",
  read_payments: "mpow.read.read_payments",
  check_slips: "mpow.read.check_slips",
  draft_books: "mpow.read.draft_books",
};

const ASK_SENTENCES: Readonly<Record<string, Key>> = {
  reply_customers: "mpow.ask.reply_customers",
  place_orders: "mpow.ask.place_orders",
  change_orders: "mpow.ask.change_orders",
  publish_posts: "mpow.ask.publish_posts",
  confirm_payment: "mpow.ask.confirm_payment",
  send_books: "mpow.ask.send_books",
  ask_refund: "mpow.ask.ask_refund",
  append_books: "mpow.ask.append_books",
  run_command: "mpow.ask.run_command",
};

const NEVER_SENTENCES: Readonly<Record<string, Key>> = {
  reply_customers: "mpow.never.reply_customers",
  place_orders: "mpow.never.place_orders",
  change_orders: "mpow.never.change_orders",
  publish_posts: "mpow.never.publish_posts",
  confirm_payment: "mpow.never.confirm_payment",
  send_books: "mpow.never.send_books",
  ask_refund: "mpow.never.ask_refund",
  append_books: "mpow.never.append_books",
  run_command: "mpow.never.run_command",
};

/** Global capability lookup across `DEFAULT_ROSTER` so a cross-member write id can never be misclassified as a read. */
const ROSTER_CAPS: ReadonlyMap<string, Capability> = new Map(
  DEFAULT_ROSTER.flatMap((m) => m.capabilities.map((c) => [c.id, c] as const)),
);

/** One power row drawn on a member's own page. */
export interface MemberPowerRow {
  readonly id: string;
  readonly access: Capability["access"];
  /** Short action label used for accessible group names and polite status announcements. */
  readonly label: string;
  /** Plain sentence describing what the member does for this power right now. */
  readonly sentence: string;
  readonly answer: PowerAnswer;
  /** Strictly `["ask", "never"]` for writes and `[]` for reads (`offeredChoices`). */
  readonly choices: readonly WriteChoice[];
  /** True only for writes (`choices.length > 0`). Read powers never render a control. */
  readonly hasControl: boolean;
}

/** How the member page's read of editable powers stands.
 *  - `static`: the runtime does not keep per-member power overrides for this member, so plain sentences stay read-only.
 *  - `hidden`: the caller is not permitted to view or change powers (for example, a helper).
 *  - `loading`: waiting for `team.powers` before showing any editable choice as active.
 *  - `failed`: the read failed, returned malformed data, or a lost change could not be confirmed; never shown as nothing set to Never.
 *  - `ready`: the runtime returned a valid `never` list for this member and writes can switch between Asks first and Never. */
export type MemberPowersRead =
  | { readonly kind: "static" }
  | { readonly kind: "hidden" }
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly never: readonly string[] };

/** Outcome of one `team.setPower` attempt, preserving the refusal code (such as `not_owner` or `shop_moved`). */
export type MemberPowerChangeOutcome =
  | { readonly kind: "done"; readonly never: readonly string[] }
  | { readonly kind: "refused"; readonly code?: string; readonly never: readonly string[] | null; readonly message: string }
  | { readonly kind: "unsure" };

/** Request error codes where the write left the client and its answer was lost: re-read once, never resend. */
const LOST = new Set(["disconnected", "unavailable", "offline", "timeout"]);

/** Plain sentence for capability `id` at `answer`, or undefined when the dictionary has no sentence for it. */
export function powerSentence(id: string, answer: PowerAnswer, displayName: string): string | undefined {
  if (Object.hasOwn(READ_SENTENCES, id)) return t(READ_SENTENCES[id], { name: displayName });
  const table = answer === "never" ? NEVER_SENTENCES : ASK_SENTENCES;
  if (!Object.hasOwn(table, id)) return undefined;
  return t(table[id], { name: displayName });
}

/** Validates a `team.powers` or `team.setPower` reply for `member`: requires an object with exact matching `member`,
 *  an array `never` of strings, and length `<= MAX_NEVER_POWERS`. Returns null on any mismatch so callers fail closed. */
export function parseMemberPowers(raw: unknown, member: string): string[] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length !== 2 || !Object.hasOwn(rec, "member") || !Object.hasOwn(rec, "never")) return null;
  if (rec.member !== member) return null;
  if (!Array.isArray(rec.never) || rec.never.length > MAX_NEVER_POWERS) return null;
  if (!rec.never.every((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 64)) {
    return null;
  }
  return [...neverOf(rec)];
}

/** The member's powers as plain sentences, in roster order, directly from `@manut/member-grants`. */
export function memberPowerRows(
  member: string,
  displayName: string,
  never: readonly string[] = [],
): MemberPowerRow[] {
  return memberPowerStates(member, { never }).flatMap((state) => {
    const word = powerWords(state.capability.id);
    const sentence = powerSentence(state.capability.id, state.answer, displayName);
    if (!word || !sentence) return [];
    const choices = offeredChoices(state.capability);
    return [
      {
        id: state.capability.id,
        access: state.capability.access,
        label: t(word),
        sentence,
        answer: state.answer,
        choices,
        hasControl: choices.length > 0,
      },
    ];
  });
}

/** Maps a provided list of `PowerRow`s (for `MemberPageView` callers that override `powers`) into strict 386a rows:
 *  reads always have zero controls (`choices: []`, `hasControl: false`), and writes offer only `["ask", "never"]`.
 *  Fails closed on non-roster or mislabelled rows: a row is treated as a read only when its roster capability (if known)
 *  is a read, or when both `standing === "allowed"` AND `choices` permits `"allowed"`. */
export function memberPowerRowsFromBase(
  member: string,
  displayName: string,
  base: readonly PowerRow[],
  never: readonly string[] = [],
): MemberPowerRow[] {
  if (base.length === 0) return [];
  const byId = new Map(memberPowerRows(member, displayName, never).map((row) => [row.id, row]));
  const neverSet = neverOf({ never });
  return base.flatMap((row) => {
    const known = byId.get(row.id);
    if (known) return [known];
    const rosterCap = ROSTER_CAPS.get(row.id);
    const allowsDirect = row.choices.some((c) => c.answer === "allowed" && c.may);
    const isRead = rosterCap ? rosterCap.access === "read" : row.standing === "allowed" && allowsDirect;
    const answer: PowerAnswer = isRead ? "allowed" : neverSet.has(row.id) ? "never" : "ask";
    const sentence = powerSentence(row.id, answer, displayName) ?? row.label;
    return [
      {
        id: row.id,
        access: isRead ? "read" : "write",
        label: row.label,
        sentence,
        answer,
        choices: isRead ? [] : WRITE_CHOICES,
        hasControl: !isRead,
      },
    ];
  });
}

/** Plain-sentence power rows for a custom working member (item 386b), grounded strictly in `capabilitiesForJobKind`.
 *  Writes offer ONLY `["ask", "never"]`, reads offer zero controls (`[]`), and talk-only members have zero rows. */
export function customMemberPowerRows(
  memberId: string,
  displayName: string,
  jobKind: CustomMemberJobKind | null | undefined,
  powers: { readonly externalWrites: WriteChoice; readonly shellCommands: WriteChoice; readonly spendMoney: WriteChoice },
  neverOverride?: readonly string[],
): MemberPowerRow[] {
  if (!jobKind) return [];
  const caps = capabilitiesForJobKind(jobKind);
  const effectiveNever =
    neverOverride !== undefined ? [...neverOf({ never: neverOverride })] : [...mergeCharacterPowersToNever(caps, powers)];
  const customRoster = [rosterMemberForCustom({ id: memberId, jobKind })];
  return memberPowerStates(memberId, { never: effectiveNever }, customRoster).flatMap((state) => {
    const word = powerWords(state.capability.id);
    const sentence = powerSentence(state.capability.id, state.answer, displayName);
    if (!word || !sentence) return [];
    const choices = offeredChoices(state.capability);
    return [
      {
        id: state.capability.id,
        access: state.capability.access,
        label: t(word),
        sentence,
        answer: state.answer,
        choices,
        hasControl: choices.length > 0,
      },
    ];
  });
}

/** Whether the runtime tracks per-member write power overrides for `member` (template members Nam, Pim, Ton). */
export const choosesMemberPowers = (member: string): boolean => Object.hasOwn(MEMBER_TEMPLATES, member);

const shopParam = (shop: string | null): { shop?: string } => (shop ? { shop } : {});

/** Reads `member`'s powers in `shop` for the member page, failing closed on malformed, oversized, or wrong-member replies. */
export async function readMemberPowers(
  client: Pick<RuntimeAdapter, "request">,
  member: string,
  shop: string | null,
): Promise<MemberPowersRead> {
  try {
    const res: MemberPowers = await client.request("team.powers", { member, ...shopParam(shop) });
    const parsed = parseMemberPowers(res, member);
    if (parsed === null) return { kind: "failed" };
    return { kind: "ready", never: parsed };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "unknown_op" || code === "not_found") return { kind: "static" };
    if (code === "not_owner") return { kind: "hidden" };
    return { kind: "failed" };
  }
}

/** Sets one write power to `ask` or `never`, failing closed on any other answer, validating the reply, preserving
 *  the refusal error code, and recovering from a lost reply by reading once without resending `team.setPower`. */
export async function changeMemberPower(
  client: Pick<RuntimeAdapter, "request">,
  member: string,
  shop: string | null,
  power: string,
  answer: WriteChoice,
): Promise<MemberPowerChangeOutcome> {
  if (answer !== "ask" && answer !== "never") {
    return { kind: "refused", code: "not_offered", never: null, message: t("powers.notOffered") };
  }
  try {
    const res = await client.request("team.setPower", { member, power, answer, ...shopParam(shop) });
    const parsed = parseMemberPowers(res, member);
    if (parsed === null) return { kind: "unsure" };
    return { kind: "done", never: parsed };
  } catch (e) {
    const err = e as { code?: unknown; message?: unknown } | null;
    const code = typeof err?.code === "string" ? err.code : undefined;
    const message = typeof err?.message === "string" && err.message ? err.message : t("powers.notChanged");
    if (!code || !LOST.has(code)) return { kind: "refused", code, never: null, message };
    const read = await readMemberPowers(client, member, shop);
    if (read.kind === "hidden") {
      return { kind: "refused", code: "not_owner", never: null, message: t("powers.notOwner") };
    }
    if (read.kind !== "ready") return { kind: "unsure" };
    const landed = read.never.includes(power) === (answer === "never");
    return landed
      ? { kind: "done", never: read.never }
      : { kind: "refused", code, never: read.never, message: t("powers.notChanged") };
  }
}
