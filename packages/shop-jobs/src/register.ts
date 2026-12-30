/// One register of the jobs the team can run (item 399; docs/decisions/399-shop-jobs-register.md).
///
/// Every kind lives here once: its input shape, the capability it needs from `@manut/member-grants`, the most output tokens
/// one draft may run to, what it makes, where it may be started from, its activity icon, and where it runs. The register
/// never names a team member: whoever holds the capability on the roster does the job (`ownerOf` in `@manut/member-grants`).
///
/// Order matters for `CHAT_JOB_KINDS`: the chat classifier lists the chat-startable kinds in this order, so keeping the five
/// chat-startable kinds in their existing order preserves the exact prompt sent to the model.

export const JOB_INPUT_SHAPES = ["messageId", "topic", "month", "none"] as const;
export type JobInputShape = (typeof JOB_INPUT_SHAPES)[number];

export const JOB_MAKES = ["draft", "file", "rows"] as const;
export type JobMakes = (typeof JOB_MAKES)[number];

export const JOB_START_SOURCES = ["chat", "admin", "routine", "google"] as const;
export type JobStartFrom = (typeof JOB_START_SOURCES)[number];

/// The activity-log icon kinds (`ACTIVITY_KINDS` in apps/desktop/src/runtime/mission.ts).
export const JOB_ICON_KINDS = ["msg", "money", "post", "code", "signin", "settings"] as const;
export type JobIcon = (typeof JOB_ICON_KINDS)[number];

export const JOB_PLACES = ["api", "computer", "cloud"] as const;
export type JobPlace = (typeof JOB_PLACES)[number];

/// One row of the register: pure data, never naming a team member.
export interface JobDefinition {
  readonly input: JobInputShape;
  /// Capability id from `@manut/member-grants`, never an invented name.
  readonly capability: string;
  /// Longest answer in output tokens; 0 means the job calls no model.
  readonly maxOutputTokens: number;
  readonly makes: JobMakes;
  readonly startedFrom: readonly JobStartFrom[];
  readonly icon: JobIcon;
  readonly place: JobPlace;
}

export type JobRegister = Readonly<Record<string, JobDefinition>>;

/// The longest topic a job may be given, in Unicode characters (Thai counted the same as English).
export const MAX_TOPIC = 500;
/// The longest message id a reply job may name (apps/api/src/pilot-store.ts).
export const MAX_MESSAGE_ID = 128;
/// Upper bound on a per-job budget cap in integer satang, matching the API's money cap.
export const MAX_CAP_SATANG = 1_000_000_000_000;
/// Upper bound on the capabilities listed in one job sheet, matching `@manut/member-grants` (`MAX_NEVER_POWERS`).
export const MAX_MAY = 32;

/// The single source of truth for the six team jobs today.
///
/// `books_sheet` is intentionally absent from `"chat"` in `startedFrom`: the first time a month goes to Google Sheets it
/// creates a spreadsheet in the owner's Drive before asking to append rows, so Manut does not start it from a chat until
/// the owner decides on that behavior.
export const SHOP_JOBS = {
  reply: {
    input: "messageId",
    capability: "reply_customers",
    maxOutputTokens: 600,
    makes: "draft",
    startedFrom: ["chat", "admin", "routine"],
    icon: "msg",
    place: "api",
  },
  post: {
    input: "topic",
    capability: "draft_posts",
    maxOutputTokens: 1200,
    makes: "draft",
    startedFrom: ["chat", "admin", "routine"],
    icon: "post",
    place: "api",
  },
  page: {
    input: "topic",
    capability: "draft_posts",
    maxOutputTokens: 4000,
    makes: "file",
    startedFrom: ["chat", "admin"],
    icon: "post",
    place: "api",
  },
  price_sheet: {
    input: "topic",
    capability: "draft_books",
    maxOutputTokens: 4000,
    makes: "rows",
    startedFrom: ["chat", "admin"],
    icon: "money",
    place: "api",
  },
  daily_summary: {
    input: "none",
    capability: "draft_books",
    maxOutputTokens: 600,
    makes: "draft",
    startedFrom: ["chat", "admin", "routine"],
    icon: "money",
    place: "api",
  },
  books_sheet: {
    input: "month",
    capability: "append_books",
    maxOutputTokens: 0,
    makes: "rows",
    startedFrom: ["admin", "google"],
    icon: "money",
    place: "api",
  },
} as const satisfies JobRegister;
