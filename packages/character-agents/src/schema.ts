// Shared schema and bounds for user-defined AI characters.
// Every character shapes persona, skills, and connector references only;
// write capabilities are strictly "ask" or "never" and never store secrets.
import {
  CUSTOM_MEMBER_JOB_KINDS,
  type AnswerLength,
  type AnswerTone,
  type CustomMemberJobKind,
} from "@manut/agent-prompts";
import type { FacePick } from "@manut/faces";

/** Maximum custom characters kept in one workspace across Desktop and Cloud. */
export const MAX_CHARACTERS_PER_WORKSPACE = 20;
export const MAX_CHARACTER_NAME_CHARS = 48;
export const MAX_CHARACTER_ROLE_CHARS = 96;
export const MAX_CHARACTER_SOUL_CHARS = 1200;
export const MAX_CHARACTER_BOUNDARIES_CHARS = 600;
export const MAX_CHARACTER_STARTER_PROMPTS = 4;
export const MAX_CHARACTER_STARTER_CHARS = 120;
export const MAX_CHARACTER_SKILLS = 16;
export const MAX_CHARACTER_SKILL_CHARS = 80;
export const MAX_CHARACTER_CONNECTORS = 16;
export const MAX_CONNECTOR_LABEL_CHARS = 64;
export const MAX_CHARACTER_MODEL_CHARS = 80;
export const MAX_MEMBER_SENTENCE_CHARS = 240;
export const MAX_CHARACTER_NEVER_POWERS = 32;

/** Real worker job kinds a custom member may declare (derived from `@manut/shop-jobs` chat-startable jobs).
 *  Omitted for talk-only characters so the app never promises jobs a member cannot run. */
export const CHARACTER_JOB_KINDS: readonly CustomMemberJobKind[] = CUSTOM_MEMBER_JOB_KINDS;
export type CharacterJobKind = CustomMemberJobKind;

/** Matches minted character IDs (`ch-<slug>-<rand>`), safe for filenames and URL paths. */
export const CHARACTER_ID_RE = /^ch-[a-z0-9][a-z0-9_-]{1,40}$/;

/** Matches connector reference IDs (MCP server names, vault refs, channel ids). */
export const CONNECTOR_REF_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export const CHARACTER_POWER_MODES = ["ask", "never"] as const;
export type CharacterPowerMode = (typeof CHARACTER_POWER_MODES)[number];

export const CHARACTER_CONNECTOR_KINDS = ["mcp", "vault", "channel", "folder"] as const;
export type CharacterConnectorKind = (typeof CHARACTER_CONNECTOR_KINDS)[number];

/** Reference to a connector the character may use. Never holds keys, tokens, passwords, or URLs with credentials. */
export interface CharacterConnectorRef {
  readonly id: string;
  readonly kind: CharacterConnectorKind;
  readonly label: string;
  readonly readOnly?: boolean;
}

/** Persona and working style of a character, bounded and fenced before reaching a model. */
export interface CharacterSoul {
  readonly persona: string;
  readonly tone: AnswerTone;
  readonly length: AnswerLength;
  readonly boundaries: string;
  readonly starterPrompts: readonly string[];
}

/** Safety capability posture for a character. External writes, shell commands, and spending can never bypass asking. */
export interface CharacterPowers {
  readonly externalWrites: CharacterPowerMode;
  readonly shellCommands: CharacterPowerMode;
  readonly spendMoney: CharacterPowerMode;
}

/** Complete validated character profile kept per workspace (local `~/.manut/characters/` or Cloud TenantObject). */
export interface CharacterProfile {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly look: FacePick;
  readonly soul: CharacterSoul;
  readonly skills: readonly string[];
  readonly connectors: readonly CharacterConnectorRef[];
  readonly powers: CharacterPowers;
  /** Optional real worker job this custom member can run (item 386b). Absent for talk-only characters. */
  readonly jobKind?: CharacterJobKind;
  /** Optional one-sentence brief the owner wrote when shaping this member, masked and fenced. */
  readonly sentence?: string;
  /** Optional write capability IDs explicitly set to `"never"` for this custom member's jobKind. */
  readonly neverPowers?: readonly string[];
  readonly model?: string;
  readonly presetId?: string;
  readonly updatedAt: number;
}

/** Default safety powers for every new character: ask before acting, never spend money on its own. */
export const DEFAULT_CHARACTER_POWERS: CharacterPowers = {
  externalWrites: "ask",
  shellCommands: "ask",
  spendMoney: "never",
};

/** Input accepted when creating or updating a character before validation assigns defaults. */
export interface CharacterDraftInput {
  readonly id?: string;
  readonly name: string;
  readonly role: string;
  readonly look: FacePick;
  readonly soul: CharacterSoul;
  readonly skills: readonly string[];
  readonly connectors: readonly CharacterConnectorRef[];
  readonly powers?: Partial<CharacterPowers>;
  readonly jobKind?: CharacterJobKind;
  readonly sentence?: string;
  readonly neverPowers?: readonly string[];
  readonly model?: string;
  readonly presetId?: string;
}

export type CharacterRefusal =
  | "invalid_request"
  | "invalid_id"
  | "name_required"
  | "role_required"
  | "too_long"
  | "too_many_items"
  | "invalid_look"
  | "invalid_connector"
  | "secret_field_forbidden"
  | "invalid_power"
  | "invalid_job_kind"
  | "weakens_approvals";

export type CharacterValidation =
  | { readonly ok: true; readonly character: CharacterProfile }
  | { readonly ok: false; readonly reason: CharacterRefusal; readonly field?: string };
