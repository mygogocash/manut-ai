// Custom (workspace-created) team members grounded strictly in real worker capabilities (item 386b).
//
// A custom member only enters the working roster when it declares a supported `jobKind` from the real worker jobs that
// run today (`reply`, `post`, `page`, `price_sheet`, `daily_summary`). `books_sheet` is intentionally excluded until the
// owner decides on Drive spreadsheet creation. Every capability is lifted directly from `DEFAULT_ROSTER` — never invented
// — and every write capability strictly allows only `"ask"` or `"never"`, never `"allowed"`. A custom member without a
// `jobKind` (including legacy talk-only characters) gets `capabilities: []` so the app truthfully says it can talk but
// not work.
import { DEFAULT_ROSTER, type Capability, type Member, type Roster } from "./roster";

/// The real worker job kinds a custom member may be assigned today.
export const CUSTOM_MEMBER_JOB_KINDS = ["reply", "post", "page", "price_sheet", "daily_summary"] as const;
export type CustomMemberJobKind = (typeof CUSTOM_MEMBER_JOB_KINDS)[number];

export function isCustomMemberJobKind(value: unknown): value is CustomMemberJobKind {
  return typeof value === "string" && (CUSTOM_MEMBER_JOB_KINDS as readonly string[]).includes(value);
}

const ROSTER_CAP_BY_ID: ReadonlyMap<string, Capability> = new Map(
  DEFAULT_ROSTER.flatMap((member) => member.capabilities.map((cap) => [cap.id, cap] as const)),
);

function pickRosterCaps(ids: readonly string[]): readonly Capability[] {
  return Object.freeze(
    ids.map((id) => {
      const cap = ROSTER_CAP_BY_ID.get(id);
      if (!cap) throw new Error(`missing capability in DEFAULT_ROSTER: ${id}`);
      return Object.freeze({ ...cap });
    }),
  );
}

/// Exact capabilities for each supported custom-member job kind, least-privilege and grounded 1:1 in `DEFAULT_ROSTER`.
const JOB_CAPABILITIES: Readonly<Record<CustomMemberJobKind, readonly Capability[]>> = Object.freeze({
  reply: pickRosterCaps(["read_orders", "order_status", "reply_customers"]),
  post: pickRosterCaps(["draft_posts", "publish_posts"]),
  page: pickRosterCaps(["draft_posts"]),
  price_sheet: pickRosterCaps(["draft_books"]),
  daily_summary: pickRosterCaps(["read_payments", "check_slips", "draft_books", "send_books"]),
});

/// The primary capability checked by `decide` when running `kind`, matching `@manut/shop-jobs`.
const PRIMARY_CAPABILITY: Readonly<Record<CustomMemberJobKind, string>> = Object.freeze({
  reply: "reply_customers",
  post: "draft_posts",
  page: "draft_posts",
  price_sheet: "draft_books",
  daily_summary: "draft_books",
});

/// Capabilities for a custom member that runs `kind`. Never returns invented capabilities or `"allowed"` writes.
export function capabilitiesForJobKind(kind: CustomMemberJobKind): readonly Capability[] {
  return JOB_CAPABILITIES[kind];
}

/// Write capability ids for `kind` (the subset that offers strictly `["ask", "never"]` controls).
export function writeCapabilityIdsForJobKind(kind: CustomMemberJobKind): readonly string[] {
  return JOB_CAPABILITIES[kind].filter((c) => c.access === "write").map((c) => c.id);
}

/// The primary capability id checked when executing `kind`.
export function primaryCapabilityForJobKind(kind: CustomMemberJobKind): string {
  return PRIMARY_CAPABILITY[kind];
}

export interface CustomRosterMemberInput {
  readonly id: string;
  readonly jobKind?: CustomMemberJobKind | null;
}

/// Whether a custom member profile declares a real job it can run (false for legacy talk-only characters).
export function canCustomMemberWork(
  member: { readonly jobKind?: unknown } | null | undefined,
): member is { readonly jobKind: CustomMemberJobKind } {
  return member !== null && member !== undefined && isCustomMemberJobKind(member.jobKind);
}

/// Builds a `Member` entry for a custom member. Talk-only members (no valid `jobKind`) receive `[]` capabilities.
export function rosterMemberForCustom(input: CustomRosterMemberInput): Member {
  return {
    id: input.id,
    capabilities: isCustomMemberJobKind(input.jobKind) ? capabilitiesForJobKind(input.jobKind) : [],
  };
}

/// Appends workspace-created custom members to `base` (`DEFAULT_ROSTER` by default). Refuses ID collisions with built-in
/// members or duplicate custom IDs so a custom entry can never shadow or widen a built-in member's roster record.
export function rosterWithCustomMembers(
  custom: readonly CustomRosterMemberInput[],
  base: Roster = DEFAULT_ROSTER,
): Roster {
  const seen = new Set(base.map((m) => m.id));
  const extended: Member[] = [...base];
  for (const entry of custom) {
    if (!entry || typeof entry.id !== "string" || entry.id === "" || seen.has(entry.id)) continue;
    seen.add(entry.id);
    extended.push(rosterMemberForCustom(entry));
  }
  return extended;
}
