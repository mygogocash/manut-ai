// The phone's share of a cloud chat as a read-only link (item 331d; docs/decisions/331d-share-link-rest.md), over the two
// calls of the server-held share ask (item 331f, `chatLinkAsk` and `chatLinkDecide` in client.ts) and the list of open links
// (`chatLinks`), which is read only to learn what a lost answer did. The server's ask and approval-core decide whether a link
// may be made; this adapter adds no other way to one, and never makes a request the server did not ask about.
//
// One answer is sent per press: a decision for an ask that is already on its way is handed the same promise, and a yes the
// server already answered with its link is answered again from what this adapter holds, without a second call (rule 3).

import type { CloudClient, CloudRefusal, CloudResult, CloudShareAsk, CloudShareDecision } from "./client";

/** The most asks the adapter remembers the answer to; past it, the oldest is forgotten. A forgotten ask's second decision
 *  goes to the server, which settles each ask once and answers `already_decided`, so nothing is made twice. */
export const SHARE_ASKS_HELD = 32;

/** The 403 refusals of the share routes that are an answer about the share, not the end of the person's session. */
const SHARE_REFUSALS_403: ReadonlySet<string> = new Set(["not_yours", "feature_disabled", "approval_owner_mismatch"]);

/** What one share step came to. `unknown` is only a decision's: the request may have reached the server and its answer was
 *  lost, so whether a link was made is not known (rule 7). */
export type ShareDone<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly kind: "refused"; readonly code: string; readonly linkId?: string }
  | { readonly ok: false; readonly kind: "ended"; readonly reason: "signed_out" | "session_ended" }
  | { readonly ok: false; readonly kind: "offline" }
  | { readonly ok: false; readonly kind: "failed" }
  | { readonly ok: false; readonly kind: "unknown" };

export interface ChatShareApi {
  /** Opens the server-held ask to share `thread` (details hidden unless `includeDetails`). */
  ask(thread: string, includeDetails: boolean): Promise<ShareDone<CloudShareAsk>>;
  /** Settles `ask` once: a yes makes the link and answers with its address, shown this once. */
  decide(ask: CloudShareAsk, approve: boolean): Promise<ShareDone<CloudShareDecision>>;
  /** The ids of the open links on `thread`, read to learn what a lost decision did. */
  linksOn(thread: string): Promise<ShareDone<readonly string[]>>;
}

/** The refusal a call came to, in the adapter's words. A lost decision is `unknown`; a lost ask or read is not, since
 *  neither makes anything. */
function refusalOf(refusal: CloudRefusal, deciding: boolean): ShareDone<never> {
  if (refusal.kind === "offline") return deciding ? { ok: false, kind: "unknown" } : { ok: false, kind: "offline" };
  if (refusal.kind === "failed") return deciding ? { ok: false, kind: "unknown" } : { ok: false, kind: "failed" };
  if (refusal.status === 401) return { ok: false, kind: "ended", reason: refusal.code === "signed_out" ? "signed_out" : "session_ended" };
  if (refusal.status === 403 && !SHARE_REFUSALS_403.has(refusal.code)) return { ok: false, kind: "ended", reason: "session_ended" };
  // A 5xx to a decision is not known to have made nothing: the decision's transaction may have committed before it failed.
  if (deciding && refusal.status >= 500) return { ok: false, kind: "unknown" };
  return { ok: false, kind: "refused", code: refusal.code, ...(refusal.linkId !== undefined ? { linkId: refusal.linkId } : {}) };
}

const asDone = <T,>(result: CloudResult<T>, deciding: boolean): ShareDone<T> =>
  result.ok ? { ok: true, value: result.value } : refusalOf(result.refusal, deciding);

/** The live share over the shared cloud client, scoped to one workspace. A workspace switch makes a new one. */
export function cloudChatShare(client: CloudClient, workspace: string): ChatShareApi {
  // Keyed by the ask's id and revision, which is what the decision names.
  const inFlight = new Map<string, Promise<ShareDone<CloudShareDecision>>>();
  const answered = new Map<string, ShareDone<CloudShareDecision>>();
  const keyOf = (ask: CloudShareAsk) => `${ask.id}\n${ask.revision}`;
  return {
    ask: async (thread, includeDetails) => {
      try {
        return asDone(await client.chatLinkAsk(workspace, thread, includeDetails), false);
      } catch {
        return { ok: false, kind: "failed" };
      }
    },
    decide: (ask, approve) => {
      const key = keyOf(ask);
      const held = answered.get(key);
      if (held) return Promise.resolve(held);
      const running = inFlight.get(key);
      if (running) return running;
      const sent = (async (): Promise<ShareDone<CloudShareDecision>> => {
        try {
          const done = asDone(await client.chatLinkDecide({ workspace, approval: ask.id, seenRevision: ask.revision, approve }), true);
          // Only a confirmed answer is held: a refusal or a lost answer may be followed by a read and a second try.
          if (done.ok) {
            answered.set(key, done);
            while (answered.size > SHARE_ASKS_HELD) answered.delete(answered.keys().next().value as string);
          }
          return done;
        } catch {
          return { ok: false, kind: "unknown" };
        } finally {
          inFlight.delete(key);
        }
      })();
      inFlight.set(key, sent);
      return sent;
    },
    linksOn: async (thread) => {
      try {
        const read = asDone(await client.chatLinks(workspace), false);
        return read.ok ? { ok: true, value: read.value.links.filter((link) => link.thread === thread).map((link) => link.id) } : read;
      } catch {
        return { ok: false, kind: "failed" };
      }
    },
  };
}
