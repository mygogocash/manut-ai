// Desktop bridge & in-memory reactive store for workspace AI characters.
// - In Tauri desktop, persists atomically via `characters_list`, `characters_save`, `characters_delete` (0600 JSON).
// - In browser/Practice/test environments, stays strictly in memory (zero localStorage/sessionStorage secrets).
// - Subscribes to `onDraftGen` so deliberate sign-outs clear cached characters and active selections immediately.
import { buildCharacterSystemPrompt } from "@manut/agent-prompts";
import {
  CHARACTER_PRESETS,
  MAX_CHARACTERS_PER_WORKSPACE,
  draftFromPreset,
  isCharacterId,
  sanitizeCharacter,
  validateCharacter,
  type CharacterConnectorRef,
  type CharacterDraftInput,
  type CharacterPreset,
  type CharacterProfile,
  type CharacterValidation,
} from "@manut/character-agents";
import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { onDraftGen } from "../app/draftScope";
import { maskSecrets } from "../lib/secrets";

export {
  CHARACTER_PRESETS,
  MAX_CHARACTERS_PER_WORKSPACE,
  draftFromPreset,
  isCharacterId,
  sanitizeCharacter,
  validateCharacter,
  type CharacterConnectorRef,
  type CharacterDraftInput,
  type CharacterPreset,
  type CharacterProfile,
  type CharacterValidation,
};

const EMPTY_LIST: readonly CharacterProfile[] = [];
const byShop = new Map<string, readonly CharacterProfile[]>();
const activeByShop = new Map<string, string | null>();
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
  pendingStudio = null;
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

/** Reactive active character for `shopId`. */
export function useActiveCharacter(shopId: string): CharacterProfile | null {
  return useSyncExternalStore(
    subscribe,
    () => getActiveCharacter(shopId),
    () => null,
  );
}

/** Loads characters for `shopId` from Tauri disk storage (or returns current in-memory entries). */
export async function listCharacters(shopId: string): Promise<readonly CharacterProfile[]> {
  if (!shopId) return EMPTY_LIST;
  if (!hasTauri()) return getCharactersSnapshot(shopId);
  const raw = await invoke<unknown[]>("characters_list", { shop: shopId });
  const clean = Array.isArray(raw)
    ? raw.map((item) => sanitizeCharacter(item)).filter((c): c is CharacterProfile => c !== null)
    : [];
  byShop.set(shopId, clean);
  const active = activeByShop.get(shopId);
  if (active && !clean.some((c) => c.id === active)) activeByShop.delete(shopId);
  emit();
  return clean;
}

/** Validates, secret-masks, and saves a character for `shopId`. */
export async function saveCharacter(
  shopId: string,
  input: CharacterDraftInput & { readonly updatedAt?: number },
): Promise<CharacterValidation> {
  if (!shopId) return { ok: false, reason: "invalid_request" };
  const checked = validateCharacter(input);
  if (!checked.ok) return checked;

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
    byShop.set(shopId, clean);
  } else {
    const next = replacing
      ? existing.map((c) => (c.id === checked.character.id ? checked.character : c))
      : [...existing, checked.character];
    byShop.set(shopId, next);
  }
  emit();
  return { ok: true, character: checked.character };
}

/** Deletes a character by ID from `shopId`. */
export async function deleteCharacter(shopId: string, id: string): Promise<readonly CharacterProfile[]> {
  if (!shopId || !isCharacterId(id)) return getCharactersSnapshot(shopId);
  if (hasTauri()) {
    const raw = await invoke<unknown[]>("characters_delete", { shop: shopId, id });
    const clean = Array.isArray(raw)
      ? raw.map((item) => sanitizeCharacter(item)).filter((c): c is CharacterProfile => c !== null)
      : getCharactersSnapshot(shopId).filter((c) => c.id !== id);
    byShop.set(shopId, clean);
  } else {
    byShop.set(
      shopId,
      getCharactersSnapshot(shopId).filter((c) => c.id !== id),
    );
  }
  if (activeByShop.get(shopId) === id) activeByShop.delete(shopId);
  emit();
  return getCharactersSnapshot(shopId);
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
