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
  jobTemplateSeed,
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
  mergeCharacterPowersToNever,
  parseWriteChoice,
  withChoice,
  type WriteChoice,
} from "@manut/member-grants";
import {
  canCustomMemberWork,
  capabilitiesForJobKind,
  rosterMemberForCustom,
} from "@manut/shop-jobs";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { isShopId } from "../app/draftCut";
import { draftGen, onDraftGen } from "../app/draftScope";
import { durableThreadId, isPreparedThreadId } from "../app/durableThreads";
import { isSafeKey } from "../lib/safeKey";
import { maskSecrets } from "../lib/secrets";

export {
  CHARACTER_JOB_KINDS,
  CHARACTER_PRESETS,
  MAX_CHARACTERS_PER_WORKSPACE,
  MAX_MEMBER_SENTENCE_CHARS,
  draftFromPreset,
  isCharacterId,
  isCharacterJobKind,
  jobTemplateSeed,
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
/** Maximum own-chat character bindings kept per workspace. */
export const MAX_CHAT_CHARACTERS_PER_SHOP = 200;
/** Maximum workspaces tracked for per-chat character bindings. */
export const MAX_CHAT_CHARACTER_SHOPS = 20;
const CHAT_THREAD_REFUSED = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const byShop = new Map<string, readonly CharacterProfile[]>();
const activeByShop = new Map<string, string | null>();
/** Explicit character binding per own chat (`fold:<bot>:<thread>` -> characterId or null for default Manut), scoped by workspace (item 383m). */
const chatCharsByShop = new Map<string, Map<string, string | null>>();
let chatCharGen = draftGen();
const chatCharListeners = new Set<() => void>();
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

function emitChatCharChange(): void {
  for (const fn of chatCharListeners) fn();
}

function syncChatCharGen(): void {
  const now = draftGen();
  if (now !== chatCharGen) {
    chatCharGen = now;
    chatCharsByShop.clear();
  }
}

function parseOwnChatKey(key: string): { bot: string; thread: string } | null {
  if (!isSafeKey(key) || !key.startsWith("fold:")) return null;
  const colon = key.indexOf(":", 5);
  if (colon <= 5 || colon >= key.length - 1) return null;
  const bot = key.slice(5, colon);
  const thread = key.slice(colon + 1);
  if (!isSafeKey(bot) || !isSafeKey(thread)) return null;
  if (thread.length > 200 || bot.includes("\0") || thread.includes("\0") || CHAT_THREAD_REFUSED.test(thread)) return null;
  return { bot, thread };
}

function touchShopMap(shopId: string): Map<string, string | null> {
  const existing = chatCharsByShop.get(shopId);
  if (existing) {
    chatCharsByShop.delete(shopId);
    chatCharsByShop.set(shopId, existing);
    return existing;
  }
  if (chatCharsByShop.size >= MAX_CHAT_CHARACTER_SHOPS) {
    const oldest = chatCharsByShop.keys().next().value;
    if (oldest !== undefined) chatCharsByShop.delete(oldest);
  }
  const fresh = new Map<string, string | null>();
  chatCharsByShop.set(shopId, fresh);
  return fresh;
}

function setBoundedEntry(shopMap: Map<string, string | null>, chatKey: string, value: string | null): void {
  if (shopMap.has(chatKey)) {
    shopMap.delete(chatKey);
  } else if (shopMap.size >= MAX_CHAT_CHARACTERS_PER_SHOP) {
    const oldest = shopMap.keys().next().value;
    if (oldest !== undefined) shopMap.delete(oldest);
  }
  shopMap.set(chatKey, value);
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

/** Clears all per-chat character bindings (called on deliberate sign-out and in tests). */
export function clearChatCharacters(): void {
  chatCharGen = draftGen();
  if (chatCharsByShop.size === 0) return;
  chatCharsByShop.clear();
  emit();
}

/** Clears every cached character profile, active character selection, and per-chat character binding (called on deliberate sign-out and in tests). */
export function clearCharactersCache(): void {
  byShop.clear();
  activeByShop.clear();
  chatCharsByShop.clear();
  chatCharGen = draftGen();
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
  syncChatCharGen();
  byShop.set(shopId, list);
  unreadShops.delete(shopId);
  const active = activeByShop.get(shopId);
  if (active && !list.some((c) => c.id === active)) activeByShop.delete(shopId);
  const chatMap = chatCharsByShop.get(shopId);
  let pruned = false;
  if (chatMap) {
    for (const [chatKey, charId] of chatMap) {
      if (charId !== null && !list.some((c) => c.id === charId)) {
        chatMap.set(chatKey, null);
        pruned = true;
      }
    }
  }
  emit();
  if (pruned) emitChatCharChange();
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

/** Subscribes to changes in per-chat character bindings so the restart snapshot updates promptly (item 383m). */
export function onChatCharacterChange(fn: () => void): () => void {
  chatCharListeners.add(fn);
  return () => {
    chatCharListeners.delete(fn);
  };
}

/** Synchronous snapshot of the character ID bound to own chat `chatKey` in `shopId`, falling back to `getActiveCharacterId(shopId)`
 *  when `chatKey` is absent or has no explicit binding (item 383m). */
export function getChatCharacterId(shopId: string, chatKey?: string): string | null {
  syncChatCharGen();
  if (!shopId) return null;
  if (!chatKey) return getActiveCharacterId(shopId);
  const shopMap = chatCharsByShop.get(shopId);
  if (shopMap) {
    if (shopMap.has(chatKey)) return shopMap.get(chatKey) ?? null;
    const parsed = parseOwnChatKey(chatKey);
    if (parsed) {
      const durable = durableThreadId(shopId, parsed.bot, parsed.thread);
      if (durable && durable !== parsed.thread) {
        const canon = `fold:${parsed.bot}:${durable}`;
        if (shopMap.has(canon)) return shopMap.get(canon) ?? null;
      }
    }
  }
  return getActiveCharacterId(shopId);
}

/** Binds own chat `chatKey` in `shopId` to `id` (or `null` for default Manut) so reopening or restarting keeps that character (item 383m). */
export function setChatCharacterId(shopId: string, chatKey: string, id: string | null): void {
  syncChatCharGen();
  if (!shopId || !isSafeKey(shopId) || !isShopId(shopId)) return;
  if (!parseOwnChatKey(chatKey)) return;
  let next: string | null = null;
  if (typeof id === "string" && isCharacterId(id)) {
    next = !byShop.has(shopId) || getCharactersSnapshot(shopId).some((c) => c.id === id) ? id : null;
  }
  const existingMap = chatCharsByShop.get(shopId);
  if (existingMap?.has(chatKey) && existingMap.get(chatKey) === next) return;
  const shopMap = touchShopMap(shopId);
  setBoundedEntry(shopMap, chatKey, next);
  emit();
  emitChatCharChange();
}

/** Moves an own chat's character binding when its local key is rekeyed to a durable or replacement thread key (item 383m). */
export function rekeyChatCharacter(shopId: string, fromKey: string, toKey: string): void {
  syncChatCharGen();
  if (!shopId || !fromKey || !toKey || fromKey === toKey) return;
  if (!parseOwnChatKey(toKey)) return;
  const shopMap = chatCharsByShop.get(shopId);
  if (!shopMap || !shopMap.has(fromKey)) return;
  const value = shopMap.get(fromKey) ?? null;
  shopMap.delete(fromKey);
  setBoundedEntry(touchShopMap(shopId), toKey, value);
  emit();
  emitChatCharChange();
}

/** Removes an own chat's character binding after the chat is deleted, including any prepared alias resolving to it (item 383m). */
export function deleteChatCharacter(shopId: string, chatKey: string): void {
  syncChatCharGen();
  if (!shopId || !chatKey) return;
  const shopMap = chatCharsByShop.get(shopId);
  if (!shopMap) return;
  let changed = shopMap.delete(chatKey);
  const parsed = parseOwnChatKey(chatKey);
  if (parsed) {
    const targetDurable = durableThreadId(shopId, parsed.bot, parsed.thread) ?? parsed.thread;
    if (targetDurable !== parsed.thread) {
      changed = shopMap.delete(`fold:${parsed.bot}:${targetDurable}`) || changed;
    }
    for (const key of [...shopMap.keys()]) {
      const candidate = parseOwnChatKey(key);
      if (!candidate || candidate.bot !== parsed.bot) continue;
      const candDurable = durableThreadId(shopId, candidate.bot, candidate.thread);
      if (candDurable === targetDurable) {
        changed = shopMap.delete(key) || changed;
      }
    }
  }
  if (!changed) return;
  if (shopMap.size === 0) chatCharsByShop.delete(shopId);
  emit();
  emitChatCharChange();
}

/** Loads `shopId`'s persisted character list from Tauri disk once when a restored binding exists and `byShop` has not loaded yet. */
export async function ensureChatCharacterLoaded(shopId: string, chatKey?: string): Promise<void> {
  if (!hasTauri() || !shopId || byShop.has(shopId)) return;
  if (!getChatCharacterId(shopId, chatKey)) return;
  await listCharacters(shopId).catch(() => {});
}

/** Returns the bound CharacterProfile for own chat `chatKey` in `shopId` (or active character when `chatKey` is absent/unbound). */
export function getChatCharacter(shopId: string, chatKey?: string): CharacterProfile | null {
  const id = getChatCharacterId(shopId, chatKey);
  if (!id) return null;
  return getCharactersSnapshot(shopId).find((c) => c.id === id) ?? null;
}

/** Reactive character for own chat `chatKey` in `shopId` (or workspace active character when `chatKey` is omitted).
 *  Loads `shopId`'s characters from disk once if a restored binding refers to a shop whose list has not been read yet. */
export function useChatCharacter(shopId: string, chatKey?: string): CharacterProfile | null {
  const id = useSyncExternalStore(
    subscribe,
    () => getChatCharacterId(shopId, chatKey),
    () => null,
  );
  const character = useSyncExternalStore(
    subscribe,
    () => getChatCharacter(shopId, chatKey),
    () => null,
  );
  useEffect(() => {
    if (shopId && id && !byShop.has(shopId)) void listCharacters(shopId).catch(() => {});
  }, [shopId, id]);
  return character;
}

/** Exports all per-chat character bindings across workspaces for the restart snapshot (item 383m). */
export function exportAllChatCharacters(): Record<string, Record<string, string | null>> {
  syncChatCharGen();
  const out: Record<string, Record<string, string | null>> = {};
  for (const [shopId, shopMap] of chatCharsByShop) {
    if (!isSafeKey(shopId) || !isShopId(shopId) || shopMap.size === 0) continue;
    const entries: Record<string, string | null> = {};
    for (const [chatKey, charId] of shopMap) {
      if (isSafeKey(chatKey)) entries[chatKey] = charId;
    }
    if (Object.keys(entries).length > 0) out[shopId] = entries;
  }
  return out;
}

/** Restores per-chat character bindings from a restart snapshot before workspace character lists load from disk (item 383m). */
export function loadAllChatCharacters(entries: Readonly<Record<string, Readonly<Record<string, string | null>>>> | undefined): void {
  syncChatCharGen();
  if (!entries || typeof entries !== "object") return;
  let changed = false;
  let shopsAdded = 0;
  for (const [shopId, map] of Object.entries(entries)) {
    if (shopsAdded >= MAX_CHAT_CHARACTER_SHOPS) break;
    if (!isSafeKey(shopId) || !isShopId(shopId) || !map || typeof map !== "object") continue;
    const loadedShop = byShop.has(shopId);
    const known = loadedShop ? getCharactersSnapshot(shopId) : EMPTY_LIST;
    let count = 0;
    let shopMap: Map<string, string | null> | null = null;
    for (const [chatKey, rawId] of Object.entries(map)) {
      if (count >= MAX_CHAT_CHARACTERS_PER_SHOP) break;
      const parsed = parseOwnChatKey(chatKey);
      if (!parsed || isPreparedThreadId(parsed.thread)) continue;
      if (rawId !== null && !isCharacterId(rawId)) continue;
      const value = rawId !== null && loadedShop && !known.some((c) => c.id === rawId) ? null : rawId;
      shopMap ??= touchShopMap(shopId);
      if (!shopMap.has(chatKey)) {
        setBoundedEntry(shopMap, chatKey, value);
        changed = true;
      }
      count += 1;
    }
    if (count > 0) shopsAdded += 1;
  }
  if (changed) emit();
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
  const writeIds = caps.filter((c) => c.access === "write").map((c) => c.id);
  const allWritesBlocked = writeIds.every((wid) => next.choices.never.includes(wid));
  const nextExternalWrites: WriteChoice = allWritesBlocked ? "never" : "ask";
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
