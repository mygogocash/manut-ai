// Desktop bridge & in-memory reactive store for workspace AI characters.
// - In Tauri desktop, persists atomically via `characters_list`, `characters_save`, `characters_delete` (0600 JSON).
// - In browser/Practice/test environments, stays strictly in memory (zero localStorage/sessionStorage secrets).
// - Subscribes to `onDraftGen` so deliberate sign-outs clear cached characters and active selections immediately.
// - The side menu and My team read a workspace's list as they show it (`useCharacterList`). A read's answer counts only while nothing newer
//   came, and a read that failed is kept as that: a file that could not be opened is not a workspace with no characters.
import { buildCharacterSystemPrompt } from "@manut/agent-prompts";
import {
  CHARACTER_JOB_KINDS,
  CHARACTER_PRESETS,
  MAX_CHARACTERS_PER_WORKSPACE,
  MAX_MEMBER_SENTENCE_CHARS,
  draftFromPreset,
  isCharacterId,
  isCharacterJobKind,
  proposeMemberFromSentence,
  sanitizeCharacter,
  validateCharacter,
  type CharacterConnectorRef,
  type CharacterDraftInput,
  type CharacterJobKind,
  type CharacterPreset,
  type CharacterProfile,
  type CharacterValidation,
  type MemberSentenceProposal,
  type MemberSentenceProposalResult,
} from "@manut/character-agents";
import {
  canCustomMemberWork,
  capabilitiesForJobKind,
  mergeCharacterPowersToNever,
  parseWriteChoice,
  rosterMemberForCustom,
  withChoice,
  type WriteChoice,
} from "@manut/member-grants";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { onDraftGen } from "../app/draftScope";
import { maskSecrets } from "../lib/secrets";

export {
  CHARACTER_JOB_KINDS,
  CHARACTER_PRESETS,
  MAX_CHARACTERS_PER_WORKSPACE,
  MAX_MEMBER_SENTENCE_CHARS,
  draftFromPreset,
  isCharacterId,
  isCharacterJobKind,
  proposeMemberFromSentence,
  sanitizeCharacter,
  validateCharacter,
  type CharacterConnectorRef,
  type CharacterDraftInput,
  type CharacterJobKind,
  type CharacterPreset,
  type CharacterProfile,
  type CharacterValidation,
  type MemberSentenceProposal,
  type MemberSentenceProposalResult,
};

const EMPTY_LIST: readonly CharacterProfile[] = [];
const byShop = new Map<string, readonly CharacterProfile[]>();
const activeByShop = new Map<string, string | null>();
/** The workspaces whose last read failed. What was read before stays in `byShop`. */
const unreadShops = new Set<string>();
/** The newest read or write of each workspace's list, from one counter that never goes back. An answer that is not the newest any more is
 *  dropped: a list read before a save would take the saved character away again, and one read before a sign-out would bring them all back. */
const newest = new Map<string, number>();
let counter = 0;
/** When everything was last cleared, in the same count. A save or a delete still on its way then belongs to whoever signed out. */
let clearedAt = 0;
const listeners = new Set<() => void>();
let pendingStudio: { readonly id: string | null } | null = null;

function emit(): void {
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function hasTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Clears every cached character profile and active character selection (called on deliberate sign-out and in tests). */
export function clearCharactersCache(): void {
  byShop.clear();
  activeByShop.clear();
  unreadShops.clear();
  newest.clear();
  counter += 1;
  clearedAt = counter;
  pendingStudio = null;
  emit();
}

/** Marks a read or a write of `shopId`'s list as the newest one, and gives its number. */
function begin(shopId: string): number {
  counter += 1;
  newest.set(shopId, counter);
  return counter;
}

/** Keeps the list a read or a write came back with. It is the whole list, so whatever failed before is over. */
function keep(shopId: string, list: readonly CharacterProfile[]): void {
  byShop.set(shopId, list);
  unreadShops.delete(shopId);
  const active = activeByShop.get(shopId);
  if (active && !list.some((c) => c.id === active)) activeByShop.delete(shopId);
  emit();
}

onDraftGen(clearCharactersCache);

/** Requests TeamPage to open CharacterStudio on mount (id=null creates a new character). Avoids static imports from Sidebar/Home/Header. */
export function requestOpenStudio(id: string | null): void {
  pendingStudio = { id };
  emit();
}

/** Reads the pending studio open request without clearing it. */
export function getStudioRequest(): { readonly id: string | null } | null {
  return pendingStudio;
}

/** Consumes and clears the pending studio open request once TeamPage handles it. */
export function consumeStudioRequest(): { readonly id: string | null } | null {
  const next = pendingStudio;
  if (next) {
    pendingStudio = null;
    emit();
  }
  return next;
}

/** Reactive subscription for TeamPage to react to studio open requests. */
export function useStudioRequest(): { readonly id: string | null } | null {
  return useSyncExternalStore(subscribe, getStudioRequest, () => null);
}

/** Synchronous snapshot of loaded characters for `shopId`. */
export function getCharactersSnapshot(shopId: string): readonly CharacterProfile[] {
  return byShop.get(shopId) ?? EMPTY_LIST;
}

/** Synchronous snapshot of the active character ID for `shopId`. */
export function getActiveCharacterId(shopId: string): string | null {
  return activeByShop.get(shopId) ?? null;
}

/** Selects (or clears with null) the active custom character for `shopId`. */
export function setActiveCharacterId(shopId: string, id: string | null): void {
  if (!shopId) return;
  const next = id && getCharactersSnapshot(shopId).some((c) => c.id === id) ? id : null;
  if (getActiveCharacterId(shopId) === next) return;
  activeByShop.set(shopId, next);
  emit();
}

/** Returns the active CharacterProfile for `shopId`, or null if none is selected. */
export function getActiveCharacter(shopId: string): CharacterProfile | null {
  const id = getActiveCharacterId(shopId);
  if (!id) return null;
  return getCharactersSnapshot(shopId).find((c) => c.id === id) ?? null;
}

/** Reactive list of characters for `shopId`. */
export function useCharacters(shopId: string): readonly CharacterProfile[] {
  return useSyncExternalStore(
    subscribe,
    () => getCharactersSnapshot(shopId),
    () => EMPTY_LIST,
  );
}

/** `shopId`'s characters for a screen that shows them: read as it is shown and at each switch, with `failed` when the last read did not
 *  work and `reload` to try it again. The ones read before stay while a read runs, and when it fails. */
export function useCharacterList(shopId: string): {
  readonly characters: readonly CharacterProfile[];
  readonly failed: boolean;
  readonly reload: () => void;
} {
  const characters = useCharacters(shopId);
  const failed = useSyncExternalStore(
    subscribe,
    () => unreadShops.has(shopId),
    () => false,
  );
  // A failure is kept beside the list and drawn from there, so nobody has to catch it here.
  const reload = useCallback(() => void listCharacters(shopId).catch(() => {}), [shopId]);
  useEffect(reload, [reload]);
  return { characters, failed, reload };
}

/** Reactive active character for `shopId`. */
export function useActiveCharacter(shopId: string): CharacterProfile | null {
  return useSyncExternalStore(
    subscribe,
    () => getActiveCharacter(shopId),
    () => null,
  );
}

/** Loads characters for `shopId` from Tauri disk storage (or returns current in-memory entries). A read that failed is remembered and thrown,
 *  and one that something newer overtook gives what is kept now. */
export async function listCharacters(shopId: string): Promise<readonly CharacterProfile[]> {
  if (!shopId) return EMPTY_LIST;
  if (!hasTauri()) return getCharactersSnapshot(shopId);
  const mine = begin(shopId);
  let raw: unknown[];
  try {
    raw = await invoke<unknown[]>("characters_list", { shop: shopId });
  } catch (error) {
    if (newest.get(shopId) === mine) {
      unreadShops.add(shopId);
      emit();
    }
    throw error;
  }
  if (newest.get(shopId) !== mine) return getCharactersSnapshot(shopId);
  keep(
    shopId,
    Array.isArray(raw) ? raw.map((item) => sanitizeCharacter(item)).filter((c): c is CharacterProfile => c !== null) : [],
  );
  return getCharactersSnapshot(shopId);
}

/** Updates one write power of a custom working member in `shopId` strictly between `"ask"` and `"never"` (item 386b).
 *  Fails closed on `"allowed"`, talk-only members, unknown capabilities, or read capabilities. */
export async function updateCharacterPower(
  shopId: string,
  characterId: string,
  powerId: string,
  answer: WriteChoice,
): Promise<CharacterValidation> {
  if (!shopId || !isCharacterId(characterId)) return { ok: false, reason: "invalid_id" };
  const choice = parseWriteChoice(answer);
  if (choice === null) return { ok: false, reason: "invalid_power", field: "powers" };
  const existing = getCharactersSnapshot(shopId).find((c) => c.id === characterId);
  if (!existing || !canCustomMemberWork(existing)) return { ok: false, reason: "invalid_job_kind", field: "jobKind" };
  const caps = capabilitiesForJobKind(existing.jobKind);
  const currentNever = mergeCharacterPowersToNever(caps, existing.powers, existing.neverPowers);
  const next = withChoice({ never: [...currentNever] }, existing.id, powerId, choice, [
    rosterMemberForCustom({ id: existing.id, jobKind: existing.jobKind }),
  ]);
  if (!next.ok) return { ok: false, reason: "invalid_power", field: "powers" };
  const nextExternalWrites: WriteChoice = next.choices.never.length > 0 ? "never" : "ask";
  return saveCharacter(shopId, {
    ...existing,
    neverPowers: [...next.choices.never],
    powers: { ...existing.powers, externalWrites: nextExternalWrites },
  });
}

/** Validates, secret-masks, and saves a character for `shopId`. */
export async function saveCharacter(
  shopId: string,
  input: CharacterDraftInput & { readonly updatedAt?: number },
): Promise<CharacterValidation> {
  if (!shopId) return { ok: false, reason: "invalid_request" };
  const checked = validateCharacter(input);
  if (!checked.ok) return checked;

  const began = counter;
  const existing = getCharactersSnapshot(shopId);
  const replacing = existing.some((c) => c.id === checked.character.id);
  if (!replacing && existing.length >= MAX_CHARACTERS_PER_WORKSPACE) {
    return { ok: false, reason: "too_many_items", field: "characters" };
  }

  if (hasTauri()) {
    const raw = await invoke<unknown[]>("characters_save", { shop: shopId, profile: checked.character });
    const clean = Array.isArray(raw)
      ? raw.map((item) => sanitizeCharacter(item)).filter((c): c is CharacterProfile => c !== null)
      : [...existing.filter((c) => c.id !== checked.character.id), checked.character];
    // it is on disk, and after a sign-out there is nobody left here to show it to
    if (began < clearedAt) return { ok: true, character: checked.character };
    begin(shopId);
    keep(shopId, clean);
  } else {
    const next = replacing
      ? existing.map((c) => (c.id === checked.character.id ? checked.character : c))
      : [...existing, checked.character];
    keep(shopId, next);
  }
  return { ok: true, character: checked.character };
}

/** Deletes a character by ID from `shopId`. */
export async function deleteCharacter(shopId: string, id: string): Promise<readonly CharacterProfile[]> {
  if (!shopId || !isCharacterId(id)) return getCharactersSnapshot(shopId);
  const began = counter;
  if (hasTauri()) {
    const raw = await invoke<unknown[]>("characters_delete", { shop: shopId, id });
    const clean = Array.isArray(raw)
      ? raw.map((item) => sanitizeCharacter(item)).filter((c): c is CharacterProfile => c !== null)
      : getCharactersSnapshot(shopId).filter((c) => c.id !== id);
    if (began < clearedAt) return EMPTY_LIST;
    begin(shopId);
    keep(shopId, clean);
  } else {
    keep(
      shopId,
      getCharactersSnapshot(shopId).filter((c) => c.id !== id),
    );
  }
  return getCharactersSnapshot(shopId);
}

/** Updates one write power of a custom working member in `shopId` strictly between `"ask"` and `"never"` (item 386b).
 *  Fails closed on `"allowed"`, talk-only members, unknown capabilities, or read capabilities. */
export async function updateCharacterPower(
  shopId: string,
  characterId: string,
  powerId: string,
  answer: WriteChoice,
): Promise<CharacterValidation> {
  if (!shopId || !isCharacterId(characterId)) return { ok: false, reason: "invalid_id" };
  const choice = parseWriteChoice(answer);
  if (choice === null) return { ok: false, reason: "invalid_power", field: "powers" };
  const existing = getCharactersSnapshot(shopId).find((c) => c.id === characterId);
  if (!existing || !canCustomMemberWork(existing)) return { ok: false, reason: "invalid_job_kind", field: "jobKind" };
  const caps = capabilitiesForJobKind(existing.jobKind);
  const currentNever = mergeCharacterPowersToNever(caps, existing.powers, existing.neverPowers);
  const next = withChoice({ never: [...currentNever] }, existing.id, powerId, choice, [
    rosterMemberForCustom({ id: existing.id, jobKind: existing.jobKind }),
  ]);
  if (!next.ok) return { ok: false, reason: "invalid_power", field: "powers" };
  const nextExternalWrites: WriteChoice = next.choices.never.length > 0 ? "never" : "ask";
  return saveCharacter(shopId, {
    ...existing,
    neverPowers: [...next.choices.never],
    powers: { ...existing.powers, externalWrites: nextExternalWrites },
  });
}

/** Builds the masked, fenced system prompt for the active character in `shopId`, or null when none is active. */
export function buildActiveCharacterPrompt(
  shopId: string,
  options: { shopName?: string; shopSells?: string; practice?: boolean } = {},
): string | null {
  const active = getActiveCharacter(shopId);
  if (!active) return null;
  return buildCharacterSystemPrompt(active, { ...options, mask: maskSecrets });
}

/** Computes the MCP server names to deny for `character` given all configured MCP servers.
 *  When a character lists specific MCP connectors, every other server is denied fail-closed. */
export function disallowedMcpServersFor(
  character: CharacterProfile | null,
  allMcpServers: readonly string[],
): string[] {
  if (!character) return [];
  const allowedMcp = new Set(
    character.connectors
      .filter((c) => c.kind === "mcp")
      .map((c) => c.id),
  );
  if (allowedMcp.size === 0) return [];
  return allMcpServers.filter((name) => /^[a-zA-Z0-9_-]{1,64}$/.test(name) && !allowedMcp.has(name));
}
