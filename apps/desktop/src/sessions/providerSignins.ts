// What the app has read of Cursor's and Antigravity's sign-in, kept where the + menu can see it (item 260).
// Settings › Providers already asks each of them its own status command (`providerSignin`, one at a time, because each is a
// program started and waited for). The + menu used to know nothing of those reads, so a signed-out Cursor looked just like a
// signed-in one until the first message failed. Both now write into this one store: the Providers page after its own reads,
// and the + menu when it opens, at most once a minute per agent so an open-and-close habit never starts a program each time.
// Only whether the agent is signed in (and an email at most) is kept, never a token, and nothing is persisted.
import { useSyncExternalStore } from "react";
import type { SignIn } from "../settings/providers/model";
import { signinAgent } from "../settings/providers/model";
import type { AgentInfo } from "./agents";
import type { SessionHost } from "./host";
import { SESSION_CLI } from "./sessionCli";

/** An agent's read is reused for this long before the menu asks its status command again. */
export const SIGNIN_FRESH_MS = 60_000;

let reads: Readonly<Record<string, SignIn>> = {};
const at = new Map<string, number>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

/** Keep one read, as the Providers page makes them. A `null` answer (the command said nothing) forgets an older read, so
 *  nothing stale is shown as fact. */
export function setProviderSignin(id: string, s: SignIn | null, now: number = Date.now()): void {
  const next = { ...reads };
  if (s) next[id] = s;
  else delete next[id];
  reads = next;
  at.set(id, now);
  emit();
}

export const providerSignins = (): Readonly<Record<string, SignIn>> => reads;

export function useProviderSignins(): Readonly<Record<string, SignIn>> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    providerSignins,
    providerSignins,
  );
}

/** True only when a read says the agent is not signed in. A missing read is "cannot tell", as everywhere else. */
export const providerSignedOut = (reading: Readonly<Record<string, SignIn>>, id: string): boolean => reading[id]?.logged_in === false;

/** Read, one at a time, the sign-in of every installed agent whose own status command the shell can ask, skipping any read
 *  fresher than [`SIGNIN_FRESH_MS`]. A failure leaves the older read as it was. */
export async function readProviderSignins(host: Pick<SessionHost, "providerSignin">, agents: readonly AgentInfo[], now: () => number = Date.now): Promise<void> {
  if (!host.providerSignin) return;
  for (const a of agents) {
    // Grok is read through the accounts, like Claude Code and Codex, so its status command is not started a second time
    if (!a.path || !signinAgent(a.id) || SESSION_CLI[a.id]) continue;
    const last = at.get(a.id);
    if (last !== undefined && now() - last < SIGNIN_FRESH_MS) continue;
    // stamp first so two menus opening together do not start the same program twice
    at.set(a.id, now());
    const s = await host.providerSignin(a.id).catch(() => undefined);
    if (s !== undefined) setProviderSignin(a.id, s, now());
  }
}

/** What a chat of `agent` showed of its sign-in (item 260b): `false` when it ended saying it is not signed in, `true` when a
 *  turn came back. oh-my-pi, OpenCode, DeepSeek Harness and the ACP agents have no status command the app can ask, so this
 *  is the only way the app learns it; with no chat yet in this run their mark stays "unknown". Claude Code, Codex and Grok
 *  are read through their accounts, and Cursor and Antigravity by their own status commands, so a chat never overrides
 *  those reads. Nothing is persisted: a new run starts at "unknown" again. */
export function reportSignin(agent: string, signedIn: boolean, now: number = Date.now()): void {
  if (SESSION_CLI[agent] || signinAgent(agent)) return;
  if (reads[agent]?.logged_in === signedIn) return;
  setProviderSignin(agent, { logged_in: signedIn }, now);
}

/** What a finished turn says of its agent's sign-in. An ACP agent that refuses a prompt for want of a sign-in ends the turn
 *  with `signed_out: true` and sends no `session.error` of kind `signed_out`, so that flag clears an earlier signed-in
 *  mark here; a turn that was answered sets it, unless the chat already knows it is signed out. */
export function reportTurnSignin(agent: string, ev: object, chatSignedOut: boolean, now: number = Date.now()): void {
  const { outcome, signed_out } = ev as { outcome?: unknown; signed_out?: unknown };
  if (signed_out === true) reportSignin(agent, false, now);
  else if (outcome === "done" && !chatSignedOut) reportSignin(agent, true, now);
}

/** Test seam: forget every read. */
export function resetProviderSignins(): void {
  reads = {};
  at.clear();
  emit();
}
