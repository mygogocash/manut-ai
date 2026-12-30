// Validation, sanitization, secret masking, and ID generation for CharacterProfile records.
// Refuses approval-weakening text, secret-bearing connector fields, and any power mode outside "ask" | "never".
import {
  isAnswerLength,
  isAnswerTone,
  isCustomMemberJobKind,
  instructionCharCount,
  normalizeAnswerInstructions,
  weakensApprovals,
  writeCapabilityIdsForJobKind,
} from "@manut/agent-prompts";
import { parsePick, type FacePick } from "@manut/faces";
import { maskSecrets } from "@manut/mask-secrets";
import {
  CHARACTER_CONNECTOR_KINDS,
  CHARACTER_ID_RE,
  CHARACTER_POWER_MODES,
  CONNECTOR_REF_ID_RE,
  DEFAULT_CHARACTER_POWERS,
  MAX_CHARACTER_BOUNDARIES_CHARS,
  MAX_CHARACTER_CONNECTORS,
  MAX_CHARACTER_MODEL_CHARS,
  MAX_CHARACTER_NAME_CHARS,
  MAX_CHARACTER_NEVER_POWERS,
  MAX_CHARACTER_ROLE_CHARS,
  MAX_CHARACTER_SKILLS,
  MAX_CHARACTER_SKILL_CHARS,
  MAX_CHARACTER_SOUL_CHARS,
  MAX_CHARACTER_STARTER_CHARS,
  MAX_CHARACTER_STARTER_PROMPTS,
  MAX_CONNECTOR_LABEL_CHARS,
  MAX_MEMBER_SENTENCE_CHARS,
  type CharacterConnectorKind,
  type CharacterConnectorRef,
  type CharacterJobKind,
  type CharacterPowerMode,
  type CharacterPowers,
  type CharacterProfile,
  type CharacterValidation,
} from "./schema";

const FORBIDDEN_CONNECTOR_KEYS = new Set([
  "token",
  "secret",
  "password",
  "passphrase",
  "apiKey",
  "api_key",
  "key",
  "credential",
  "credentials",
  "authorization",
  "cookie",
  "headers",
  "env",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPowerMode(value: unknown): value is CharacterPowerMode {
  return typeof value === "string" && (CHARACTER_POWER_MODES as readonly string[]).includes(value);
}

function isConnectorKind(value: unknown): value is CharacterConnectorKind {
  return typeof value === "string" && (CHARACTER_CONNECTOR_KINDS as readonly string[]).includes(value);
}

export function isCharacterId(value: unknown): value is string {
  return typeof value === "string" && CHARACTER_ID_RE.test(value);
}

export function isCharacterJobKind(value: unknown): value is CharacterJobKind {
  return isCustomMemberJobKind(value);
}

function slugPart(name: string): string {
  let out = "";
  let pendingDash = false;
  for (let i = 0; i < name.length && out.length < 18; i += 1) {
    const code = name.charCodeAt(i);
    const isLower = code >= 0x61 && code <= 0x7a;
    const isDigit = code >= 0x30 && code <= 0x39;
    const isUpper = code >= 0x41 && code <= 0x5a;
    if (isLower || isDigit || isUpper) {
      if (pendingDash && out.length > 0) {
        out += "-";
        if (out.length === 18) break;
      }
      pendingDash = false;
      out += isUpper ? String.fromCharCode(code + 32) : name.charAt(i);
    } else if (out.length > 0) {
      pendingDash = true;
    }
  }
  return out || "role";
}

function randomHex(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (typeof webCrypto?.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, length);
}

/** Mints a deterministic-shape, filename-safe character ID (`ch-<slug>-<hex>`). */
export function makeCharacterId(name: string): string {
  return `ch-${slugPart(name)}-${randomHex(8)}`.slice(0, 44);
}

function cleanSingleLine(raw: string): string {
  return maskSecrets(normalizeAnswerInstructions(raw)).replace(/\s+/g, " ").trim();
}

function cleanMultiLine(raw: string): string {
  return maskSecrets(normalizeAnswerInstructions(raw)).trim();
}

function checkTextField(
  raw: unknown,
  field: string,
  maxChars: number,
  options: { required?: boolean; multiLine?: boolean } = {},
): { ok: true; value: string } | Extract<CharacterValidation, { ok: false }> {
  if (typeof raw !== "string") return { ok: false, reason: "invalid_request", field };
  const cleaned = options.multiLine ? cleanMultiLine(raw) : cleanSingleLine(raw);
  if (options.required && cleaned === "") {
    return { ok: false, reason: field === "name" ? "name_required" : "role_required", field };
  }
  if (instructionCharCount(cleaned) > maxChars) {
    return { ok: false, reason: "too_long", field };
  }
  if (cleaned && weakensApprovals(cleaned)) {
    return { ok: false, reason: "weakens_approvals", field };
  }
  return { ok: true, value: cleaned };
}

const ALLOWED_LOOK_KEYS = new Set(["colour", "accessory", "head", "plain"]);

function validateLook(raw: unknown): FacePick | null {
  if (!isRecord(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_LOOK_KEYS.has(key)) return null;
  }
  return parsePick(raw);
}

function validateConnector(raw: unknown): { ok: true; value: CharacterConnectorRef } | Extract<CharacterValidation, { ok: false }> {
  if (!isRecord(raw)) return { ok: false, reason: "invalid_connector", field: "connectors" };
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_CONNECTOR_KEYS.has(key)) {
      return { ok: false, reason: "secret_field_forbidden", field: "connectors" };
    }
  }
  const { id, kind, label, readOnly } = raw;
  if (typeof id !== "string" || !CONNECTOR_REF_ID_RE.test(id)) {
    return { ok: false, reason: "invalid_connector", field: "connectors" };
  }
  if (!isConnectorKind(kind)) {
    return { ok: false, reason: "invalid_connector", field: "connectors" };
  }
  if (typeof label !== "string") {
    return { ok: false, reason: "invalid_connector", field: "connectors" };
  }
  const safeLabel = cleanSingleLine(label);
  if (!safeLabel || instructionCharCount(safeLabel) > MAX_CONNECTOR_LABEL_CHARS) {
    return { ok: false, reason: safeLabel ? "too_long" : "invalid_connector", field: "connectors" };
  }
  if (weakensApprovals(safeLabel)) {
    return { ok: false, reason: "weakens_approvals", field: "connectors" };
  }
  if (readOnly !== undefined && typeof readOnly !== "boolean") {
    return { ok: false, reason: "invalid_connector", field: "connectors" };
  }
  return {
    ok: true,
    value: readOnly === undefined ? { id, kind, label: safeLabel } : { id, kind, label: safeLabel, readOnly },
  };
}

function validatePowers(raw: unknown): { ok: true; value: CharacterPowers } | Extract<CharacterValidation, { ok: false }> {
  if (raw === undefined) return { ok: true, value: DEFAULT_CHARACTER_POWERS };
  if (!isRecord(raw)) return { ok: false, reason: "invalid_power", field: "powers" };
  const externalWrites = raw.externalWrites === undefined ? DEFAULT_CHARACTER_POWERS.externalWrites : raw.externalWrites;
  const shellCommands = raw.shellCommands === undefined ? DEFAULT_CHARACTER_POWERS.shellCommands : raw.shellCommands;
  const spendMoney = raw.spendMoney === undefined ? DEFAULT_CHARACTER_POWERS.spendMoney : raw.spendMoney;
  if (!isPowerMode(externalWrites) || !isPowerMode(shellCommands) || !isPowerMode(spendMoney)) {
    return { ok: false, reason: "invalid_power", field: "powers" };
  }
  return { ok: true, value: { externalWrites, shellCommands, spendMoney } };
}

/** Validates, sanitizes, and secret-masks an untrusted character payload from UI, storage, or API. */
export function validateCharacter(raw: unknown, nowMs: number = Date.now()): CharacterValidation {
  if (!isRecord(raw)) return { ok: false, reason: "invalid_request" };

  const nameRes = checkTextField(raw.name, "name", MAX_CHARACTER_NAME_CHARS, { required: true });
  if (!nameRes.ok) return nameRes;

  const roleRes = checkTextField(raw.role, "role", MAX_CHARACTER_ROLE_CHARS, { required: true });
  if (!roleRes.ok) return roleRes;

  let id: string;
  if (raw.id === undefined || raw.id === "") {
    id = makeCharacterId(nameRes.value);
  } else if (isCharacterId(raw.id)) {
    id = raw.id;
  } else {
    return { ok: false, reason: "invalid_id", field: "id" };
  }

  const look = validateLook(raw.look);
  if (!look) return { ok: false, reason: "invalid_look", field: "look" };

  if (!isRecord(raw.soul)) return { ok: false, reason: "invalid_request", field: "soul" };
  const personaRes = checkTextField(raw.soul.persona ?? "", "soul.persona", MAX_CHARACTER_SOUL_CHARS, { multiLine: true });
  if (!personaRes.ok) return personaRes;
  const boundariesRes = checkTextField(raw.soul.boundaries ?? "", "soul.boundaries", MAX_CHARACTER_BOUNDARIES_CHARS, {
    multiLine: true,
  });
  if (!boundariesRes.ok) return boundariesRes;
  const tone = raw.soul.tone === undefined ? "friendly" : raw.soul.tone;
  const length = raw.soul.length === undefined ? "normal" : raw.soul.length;
  if (!isAnswerTone(tone) || !isAnswerLength(length)) {
    return { ok: false, reason: "invalid_request", field: "soul" };
  }

  const rawStarters = raw.soul.starterPrompts === undefined ? [] : raw.soul.starterPrompts;
  if (!Array.isArray(rawStarters)) return { ok: false, reason: "invalid_request", field: "soul.starterPrompts" };
  if (rawStarters.length > MAX_CHARACTER_STARTER_PROMPTS) {
    return { ok: false, reason: "too_many_items", field: "soul.starterPrompts" };
  }
  const starterPrompts: string[] = [];
  for (const entry of rawStarters) {
    const res = checkTextField(entry, "soul.starterPrompts", MAX_CHARACTER_STARTER_CHARS);
    if (!res.ok) return res;
    if (res.value) starterPrompts.push(res.value);
  }

  const rawSkills = raw.skills === undefined ? [] : raw.skills;
  if (!Array.isArray(rawSkills)) return { ok: false, reason: "invalid_request", field: "skills" };
  if (rawSkills.length > MAX_CHARACTER_SKILLS) return { ok: false, reason: "too_many_items", field: "skills" };
  const seenSkills = new Set<string>();
  const skills: string[] = [];
  for (const entry of rawSkills) {
    const res = checkTextField(entry, "skills", MAX_CHARACTER_SKILL_CHARS);
    if (!res.ok) return res;
    const dedupeKey = res.value.toLowerCase();
    if (res.value && !seenSkills.has(dedupeKey)) {
      seenSkills.add(dedupeKey);
      skills.push(res.value);
    }
  }

  const rawConnectors = raw.connectors === undefined ? [] : raw.connectors;
  if (!Array.isArray(rawConnectors)) return { ok: false, reason: "invalid_connector", field: "connectors" };
  if (rawConnectors.length > MAX_CHARACTER_CONNECTORS) {
    return { ok: false, reason: "too_many_items", field: "connectors" };
  }
  const seenConnectors = new Set<string>();
  const connectors: CharacterConnectorRef[] = [];
  for (const entry of rawConnectors) {
    const res = validateConnector(entry);
    if (!res.ok) return res;
    const key = `${res.value.kind}:${res.value.id}`;
    if (!seenConnectors.has(key)) {
      seenConnectors.add(key);
      connectors.push(res.value);
    }
  }

  const powersRes = validatePowers(raw.powers);
  if (!powersRes.ok) return powersRes;

  let jobKind: CharacterJobKind | undefined;
  if (raw.jobKind !== undefined && raw.jobKind !== null && raw.jobKind !== "") {
    if (!isCharacterJobKind(raw.jobKind)) {
      return { ok: false, reason: "invalid_job_kind", field: "jobKind" };
    }
    jobKind = raw.jobKind;
  }

  let sentence: string | undefined;
  if (raw.sentence !== undefined && raw.sentence !== "") {
    const sentRes = checkTextField(raw.sentence, "sentence", MAX_MEMBER_SENTENCE_CHARS);
    if (!sentRes.ok) return sentRes;
    if (sentRes.value) sentence = sentRes.value;
  }

  let neverPowers: string[] | undefined;
  const allowedWrites = jobKind ? writeCapabilityIdsForJobKind(jobKind) : [];
  if (raw.neverPowers !== undefined) {
    if (!Array.isArray(raw.neverPowers) || raw.neverPowers.length > MAX_CHARACTER_NEVER_POWERS) {
      return { ok: false, reason: "invalid_power", field: "neverPowers" };
    }
    const seenNever = new Set<string>();
    for (const entry of raw.neverPowers) {
      if (typeof entry !== "string" || !allowedWrites.includes(entry)) {
        return { ok: false, reason: "invalid_power", field: "neverPowers" };
      }
      seenNever.add(entry);
    }
    // Keep stored `neverPowers` reconciled with `powers.externalWrites === "never"` so persisted JSON never disagrees.
    if (jobKind && powersRes.value.externalWrites === "never") {
      for (const writeId of allowedWrites) seenNever.add(writeId);
    }
    neverPowers = allowedWrites.filter((id) => seenNever.has(id));
  } else if (jobKind && powersRes.value.externalWrites === "never" && allowedWrites.length > 0) {
    neverPowers = [...allowedWrites];
  }

  let model: string | undefined;
  if (raw.model !== undefined && raw.model !== "") {
    if (typeof raw.model !== "string") return { ok: false, reason: "invalid_request", field: "model" };
    const safeModel = cleanSingleLine(raw.model);
    if (!safeModel || instructionCharCount(safeModel) > MAX_CHARACTER_MODEL_CHARS) {
      return { ok: false, reason: "too_long", field: "model" };
    }
    model = safeModel;
  }

  let presetId: string | undefined;
  if (raw.presetId !== undefined && raw.presetId !== "") {
    if (typeof raw.presetId !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(raw.presetId)) {
      return { ok: false, reason: "invalid_request", field: "presetId" };
    }
    presetId = raw.presetId;
  }

  const updatedAt =
    typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? Math.floor(raw.updatedAt)
      : Math.floor(nowMs);

  const character: CharacterProfile = {
    id,
    name: nameRes.value,
    role: roleRes.value,
    look,
    soul: {
      persona: personaRes.value,
      tone,
      length,
      boundaries: boundariesRes.value,
      starterPrompts,
    },
    skills,
    connectors,
    powers: powersRes.value,
    ...(jobKind !== undefined ? { jobKind } : {}),
    ...(sentence !== undefined ? { sentence } : {}),
    ...(neverPowers !== undefined ? { neverPowers } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(presetId !== undefined ? { presetId } : {}),
    updatedAt,
  };

  return { ok: true, character };
}

/** Convenience wrapper returning a validated CharacterProfile or null (fail-closed for readers). */
export function sanitizeCharacter(raw: unknown, nowMs: number = Date.now()): CharacterProfile | null {
  const checked = validateCharacter(raw, nowMs);
  return checked.ok ? checked.character : null;
}
