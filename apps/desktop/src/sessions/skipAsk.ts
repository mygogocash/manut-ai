// Item 355: which lanes the person has confirmed a mode that skips every ask for (Claude Code's Bypass, Codex's Full access).
// The card that turns one on is shown once per lane, keyed by the workspace and the lane (rule 5), so the same lane id in another
// workspace asks again. The memory is this page's only: a reload or a restart asks again, and a lane that comes back after the
// app restarts is in Ask anyway (controls.ts `startAgain`).

/** The most lanes remembered at once; past it the oldest is forgotten, which only means its card shows again (rule 6). */
export const SKIP_CONFIRMED_MAX = 500;

export interface SkipConfirmations {
  /** Whether the person confirmed it for lane `lane` in workspace `workspace` (null: no workspace is active). */
  has(workspace: string | null, lane: string): boolean;
  /** The person pressed Turn on in the card for that lane. */
  add(workspace: string | null, lane: string): void;
  /** The lane went: in every workspace, so a new lane that reuses the id asks again. */
  forget(lane: string): void;
  /** Sign-out: nothing confirmed is kept. */
  clear(): void;
}

export function skipConfirmations(max = SKIP_CONFIRMED_MAX): SkipConfirmations {
  // a key that cannot be confused across the two parts, whatever characters either holds
  const key = (workspace: string | null, lane: string) => JSON.stringify([workspace ?? "", lane]);
  const done = new Map<string, string>();
  return {
    has: (workspace, lane) => done.has(key(workspace, lane)),
    add(workspace, lane) {
      const k = key(workspace, lane);
      done.delete(k);
      done.set(k, lane);
      while (done.size > max) done.delete(done.keys().next().value as string);
    },
    forget(lane) {
      for (const [k, l] of done) if (l === lane) done.delete(k);
    },
    clear: () => done.clear(),
  };
}
