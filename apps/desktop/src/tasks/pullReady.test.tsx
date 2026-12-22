// What the host says of one request (item 251g): `pulls.ts` keeping each request's last such read with the time the app asked
// (`readAt`) and the time it first saw that head commit with that update time (`headSince`), set by this read and by nothing else,
// and the page host's call for it (the shell's, the stand-in's and the masking wrapper's). The shell's own reading of the answer is
// tested in src-tauri/src/pulls.rs.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { MaskingTaskHost, MockTaskHost, TauriTaskHost, type MockTaskCall, type MockTasks, type TaskHost } from "./host";
import { dropPull, notePulls, PULLS_MAX_AGE, pullFor, readPulls, readReady, readReadyForced, readyFailed, readyFor, resetPulls, shouldReadReady, usePullsVersion } from "./pulls";
import { NOTHING_SAID, type PullReady, type TaskItem } from "./types";

const NOW = 1_000_000;
const A = "a".repeat(40);
const B = "b".repeat(40);
const U1 = "2026-12-03T13:54:38Z";
const U2 = "2026-12-03T14:10:00Z";
const U3 = "2026-12-03T14:20:00Z";

/** A complete answer for a request that is ready, with `over` put over it. */
const said = (over: Partial<PullReady> = {}): PullReady => ({ ...NOTHING_SAID, state: "open", draft: false, head: A, updated: U1, mergeable: "MERGEABLE", status: "CLEAN", review: "approved", checks: { passed: 1, failed: 0, pending: 0, total: 1 }, ...over });

type Answer = Partial<PullReady> | Error;

/** A host whose `ready` answers each call from `answers` in turn (the last again after them), exactly as given: an answer that is not
 *  complete stays so, as a host's might. Only what these tests ask of a host is there. */
function readyHost(...answers: Answer[]) {
  let n = 0;
  const ready = vi.fn(async (_source: string, _repo: string, _number: number) => {
    const answer = answers[Math.min(n++, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    return answer as PullReady;
  });
  const board = vi.fn(async () => ({ items: [], more: false, at: 0 }));
  return { host: { kind: "mock", ready, board } as unknown as TaskHost, ready, board };
}

/** The note `Review.tsx` makes of a request it has just opened. */
const justOpened = (number: number): TaskItem => ({ number, title: "t", state: "open", url: "", labels: [], author: "", created: 0, updated: 0, checks: null, head: "kit/x", same: true });

beforeEach(() => resetPulls());

describe("keeping what the host said of one request", () => {
  it("keeps the last read as the host said it, with the time the app asked and the time it first saw the head", async () => {
    const { host, ready } = readyHost(said());
    await readReady(host, "github", "o/r", 12, NOW);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledWith("github", "o/r", 12);
    expect(readyFor("github", "o/r", 12)).toEqual({ said: said(), readAt: NOW, headSince: NOW });
    expect(readyFailed("github", "o/r", 12)).toBe(false);
  });

  // a request is known by its host, its repository and its number, each of which another request may share with it
  it("keeps a read for its own number, not for another request of the repository", async () => {
    await readReady(readyHost(said()).host, "github", "o/r", 12, NOW);
    expect(readyFor("github", "o/r", 13)).toBeNull();
    expect(readyFailed("github", "o/r", 13)).toBe(false);
  });

  it("keeps a read for its own repository, not for the same number of another", async () => {
    await readReady(readyHost(said()).host, "github", "o/r", 12, NOW);
    expect(readyFor("github", "x/y", 12)).toBeNull();
    expect(readyFailed("github", "x/y", 12)).toBe(false);
  });

  it("keeps a read for its own host, not for the same repository and number on the other", async () => {
    await readReady(readyHost(said()).host, "github", "o/r", 12, NOW);
    expect(readyFor("gitlab", "o/r", 12)).toBeNull();
    expect(readyFailed("gitlab", "o/r", 12)).toBe(false);
  });

  // gh acts as its active account, so a switch can change what it answers (item 251g, CodeRabbit's review of #349)
  describe("as the account gh acts as", () => {
    const ME = "me@github.com";
    const YOU = "you@github.com";

    it("does not return an entry cached under one account under another", async () => {
      await readReady(readyHost(said()).host, "github", "o/r", 12, NOW, ME);
      expect(readyFor("github", "o/r", 12, ME)).toEqual({ said: said(), readAt: NOW, headSince: NOW });
      expect(readyFor("github", "o/r", 12, YOU)).toBeNull();
      expect(readyFor("github", "o/r", 12)).toBeNull();
      expect(readyFailed("github", "o/r", 12, YOU)).toBe(false);
    });

    it("reads again for the other account at once, as another account's read is not this one's", async () => {
      const { host, ready } = readyHost(said());
      await readReady(host, "github", "o/r", 12, NOW, ME);
      expect(shouldReadReady("github", "o/r", 12, NOW + 1, ME)).toBe(false);
      expect(shouldReadReady("github", "o/r", 12, NOW + 1, YOU)).toBe(true);
      await readReady(host, "github", "o/r", 12, NOW + 1, YOU);
      expect(ready).toHaveBeenCalledTimes(2);
      expect(readyFor("github", "o/r", 12, YOU)?.readAt).toBe(NOW + 1);
      expect(readyFor("github", "o/r", 12, ME)?.readAt).toBe(NOW);
    });

    it("does not carry one account's headSince over to another that sees the same head and update time", async () => {
      const { host } = readyHost(said());
      await readReady(host, "github", "o/r", 12, NOW, ME);
      await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE, YOU);
      expect(readyFor("github", "o/r", 12, YOU)?.headSince).toBe(NOW + PULLS_MAX_AGE);
      // and the first account's own count carries on as before
      await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE, ME);
      expect(readyFor("github", "o/r", 12, ME)?.headSince).toBe(NOW);
    });

    it("keeps a failed ask to its own account", async () => {
      const { host } = readyHost(new Error("boom"));
      await readReady(host, "github", "o/r", 12, NOW, ME);
      expect(readyFailed("github", "o/r", 12, ME)).toBe(true);
      expect(readyFailed("github", "o/r", 12, YOU)).toBe(false);
      expect(shouldReadReady("github", "o/r", 12, NOW + 1, YOU)).toBe(true);
    });
  });

  it("keeps a field the answer lacks as unknown, never as a default", async () => {
    // nothing said at all
    await readReady(readyHost({}).host, "github", "o/r", 12, NOW);
    expect(readyFor("github", "o/r", 12)?.said).toEqual(NOTHING_SAID);
    // only a head said: no draft flag is "not a draft", no checks are "no checks", and no update time means no sighting counted
    await readReady(readyHost({ head: A }).host, "github", "o/r", 13, NOW);
    const read = readyFor("github", "o/r", 13);
    expect(read?.said).toEqual({ ...NOTHING_SAID, head: A });
    expect(read?.said.draft).toBeNull();
    expect(read?.said.checks).toBeNull();
    expect(read?.said.review).toBeNull();
    expect(read?.headSince).toBeNull();
    // a key the host sent as undefined is as lacking as one it left out
    await readReady(readyHost({ ...said(), draft: undefined } as never).host, "github", "o/r", 14, NOW);
    expect(readyFor("github", "o/r", 14)?.said.draft).toBeNull();
  });

  it("carries an empty review decision as none, UNKNOWN mergeability and UNSTABLE as said, and none listed as a total of 0", async () => {
    const answer = said({ review: "none", mergeable: "UNKNOWN", status: "UNSTABLE", checks: { passed: 0, failed: 0, pending: 0, total: 0 } });
    await readReady(readyHost(answer).host, "github", "o/r", 12, NOW);
    const kept = readyFor("github", "o/r", 12)?.said;
    expect(kept).toEqual(answer);
    // none is a word of its own: neither unknown (null) nor an approval, and not the empty text a falsy check would pass over
    expect(kept?.review).toBe("none");
    expect(kept?.mergeable).toBe("UNKNOWN");
    expect(kept?.status).toBe("UNSTABLE");
    expect(kept?.checks).toEqual({ passed: 0, failed: 0, pending: 0, total: 0 });
    // GitLab's words stay GitLab's
    await readReady(readyHost(said({ mergeable: null, review: null, status: "ci_still_running" })).host, "gitlab", "g/p", 9, NOW);
    expect(readyFor("gitlab", "g/p", 9)?.said).toMatchObject({ mergeable: null, review: null, status: "ci_still_running" });
  });
});

describe("headSince", () => {
  it("holds across reads of one head with one update time, while the read time moves", async () => {
    const { host } = readyHost(said());
    for (const k of [0, 1, 2]) await readReady(host, "github", "o/r", 12, NOW + k * PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)).toMatchObject({ readAt: NOW + 2 * PULLS_MAX_AGE, headSince: NOW });
  });

  it("starts again on a new head, and holds that one after it", async () => {
    const { host } = readyHost(said({ head: A }), said({ head: B }), said({ head: B }));
    await readReady(host, "github", "o/r", 12, NOW);
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.headSince).toBe(NOW + PULLS_MAX_AGE);
    await readReady(host, "github", "o/r", 12, NOW + 2 * PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)).toMatchObject({ readAt: NOW + 2 * PULLS_MAX_AGE, headSince: NOW + PULLS_MAX_AGE });
  });

  it("starts again on a new update time with the head unchanged, as when a head goes from A to B and back to A between two reads", async () => {
    // the first read sees A at U1; the host then sees B and a force push back to A, which move the update time to U3, and the next
    // read sees the same head A as the first did
    const { host } = readyHost(said({ head: A, updated: U1 }), said({ head: A, updated: U3 }), said({ head: A, updated: U3 }));
    await readReady(host, "github", "o/r", 12, NOW);
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.said.head).toBe(A);
    expect(readyFor("github", "o/r", 12)?.headSince).toBe(NOW + PULLS_MAX_AGE);
    // and an update that is only a comment starts it again too, which costs only another wait
    await readReady(host, "github", "o/r", 12, NOW + 2 * PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.headSince).toBe(NOW + PULLS_MAX_AGE);
    const { host: later } = readyHost(said({ head: A, updated: U2 }));
    await readReady(later, "github", "o/r", 12, NOW + 3 * PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.headSince).toBe(NOW + 3 * PULLS_MAX_AGE);
  });

  it("counts no sighting for a read that lacks the head or the update time, and starts again at the next that has both", async () => {
    const { host } = readyHost(said(), said({ head: null }), said(), said({ updated: null }), said());
    await readReady(host, "github", "o/r", 12, NOW);
    expect(readyFor("github", "o/r", 12)?.headSince).toBe(NOW);
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.headSince).toBeNull();
    // the same head and update time as the first read, but not carried across a read that could not say them
    await readReady(host, "github", "o/r", 12, NOW + 2 * PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.headSince).toBe(NOW + 2 * PULLS_MAX_AGE);
    await readReady(host, "github", "o/r", 12, NOW + 3 * PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.headSince).toBeNull();
    await readReady(host, "github", "o/r", 12, NOW + 4 * PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.headSince).toBe(NOW + 4 * PULLS_MAX_AGE);
  });

  it("is kept for each request on its own", async () => {
    const { host } = readyHost(said({ head: A }), said({ head: B }), said({ head: A }));
    await readReady(host, "github", "o/r", 12, NOW);
    await readReady(host, "github", "o/r", 13, NOW + 1_000);
    // a different head on 13 does not start 12's count again
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE);
    expect(readyFor("github", "o/r", 12)?.headSince).toBe(NOW);
    expect(readyFor("github", "o/r", 13)?.headSince).toBe(NOW + 1_000);
  });
});

describe("what sets a read", () => {
  it("is this read alone: the note of a request just opened sets none and counts for no ask", async () => {
    notePulls("github", "o/r", [justOpened(12)], NOW);
    expect(readyFor("github", "o/r", 12)).toBeNull();
    expect(shouldReadReady("github", "o/r", 12, NOW)).toBe(true);
    const { host, ready } = readyHost(said());
    await readReady(host, "github", "o/r", 12, NOW + 1);
    expect(ready).toHaveBeenCalledTimes(1);
    // a note after a read leaves the read as it was, and leaves the limit as it was
    notePulls("github", "o/r", [{ ...justOpened(12), checks: null }], NOW + 10);
    expect(readyFor("github", "o/r", 12)).toEqual({ said: said(), readAt: NOW + 1, headSince: NOW + 1 });
    expect(shouldReadReady("github", "o/r", 12, NOW + 10)).toBe(false);
    await readReady(host, "github", "o/r", 12, NOW + 10);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("is this read alone: a read of the repository's list sets none, and this read changes nothing a list said", async () => {
    const row = { ...justOpened(12), checks: { passed: 0, failed: 1, pending: 0, total: 1 }, review: "changes" as const, conflict: true, base: "main" };
    const { host, ready, board } = readyHost(said());
    board.mockResolvedValue({ items: [row], more: false, at: 0 } as never);
    await readPulls(host, "github", "o/r", NOW);
    expect(board).toHaveBeenCalledTimes(1);
    expect(readyFor("github", "o/r", 12)).toBeNull();
    expect(ready).not.toHaveBeenCalled();
    const listed = pullFor("github", "o/r", "kit/x");
    expect(listed).toEqual({ source: "github", repo: "o/r", number: 12, state: "open", title: "t", checks: { passed: 0, failed: 1, pending: 0, total: 1 }, review: "changes", conflict: true });
    // the request's own read says the checks passed and nothing conflicts; the list's row stays as the list said it
    await readReady(host, "github", "o/r", 12, NOW + 1_000);
    expect(readyFor("github", "o/r", 12)?.said.checks).toEqual({ passed: 1, failed: 0, pending: 0, total: 1 });
    expect(pullFor("github", "o/r", "kit/x")).toEqual(listed);
  });

  it("leaves the read of a request the app merged where it was: only a read changes it", async () => {
    const { host } = readyHost(said());
    notePulls("github", "o/r", [justOpened(12)], NOW, true);
    await readReady(host, "github", "o/r", 12, NOW);
    dropPull("github", "o/r", 12);
    expect(readyFor("github", "o/r", 12)).toMatchObject({ readAt: NOW });
  });
});

describe("the limit on asking", () => {
  it("reads a request once in PULLS_MAX_AGE, whoever asks, and again once it has passed", async () => {
    const { host, ready } = readyHost(said());
    await readReady(host, "github", "o/r", 12, NOW);
    await readReady(host, "github", "o/r", 12, NOW + 1_000);
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE - 1);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(shouldReadReady("github", "o/r", 12, NOW + PULLS_MAX_AGE - 1)).toBe(false);
    expect(shouldReadReady("github", "o/r", 12, NOW + PULLS_MAX_AGE)).toBe(true);
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE);
    expect(ready).toHaveBeenCalledTimes(2);
    expect(readyFor("github", "o/r", 12)?.readAt).toBe(NOW + PULLS_MAX_AGE);
  });

  it("does not try a failed read again within the limit, keeps the last answer, and says the later ask failed", async () => {
    const { host, ready } = readyHost(said(), new Error("gh: not signed in"), said({ head: B }));
    await readReady(host, "github", "o/r", 12, NOW);
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE);
    expect(ready).toHaveBeenCalledTimes(2);
    expect(readyFailed("github", "o/r", 12)).toBe(true);
    // the answer before it stays as it was, with its own time
    expect(readyFor("github", "o/r", 12)).toEqual({ said: said(), readAt: NOW, headSince: NOW });
    // not tried again within the limit of that ask
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE + 5_000);
    await readReady(host, "github", "o/r", 12, NOW + 2 * PULLS_MAX_AGE - 1);
    expect(ready).toHaveBeenCalledTimes(2);
    // and tried again after it, an answer then taking the failure back
    await readReady(host, "github", "o/r", 12, NOW + 2 * PULLS_MAX_AGE);
    expect(ready).toHaveBeenCalledTimes(3);
    expect(readyFailed("github", "o/r", 12)).toBe(false);
    expect(readyFor("github", "o/r", 12)).toMatchObject({ readAt: NOW + 2 * PULLS_MAX_AGE, headSince: NOW + 2 * PULLS_MAX_AGE });
  });

  it("keeps no read for a request whose first read failed, and does not try it again at once", async () => {
    const { host, ready } = readyHost(new Error("no #77"));
    await expect(readReady(host, "github", "o/r", 77, NOW)).resolves.toBeUndefined();
    await readReady(host, "github", "o/r", 77, NOW + 1_000);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(readyFor("github", "o/r", 77)).toBeNull();
    expect(readyFailed("github", "o/r", 77)).toBe(true);
  });

  it("makes one call when two lanes ask for the same request at the same moment", async () => {
    const { host, ready } = readyHost(said());
    await Promise.all([readReady(host, "github", "o/r", 12, NOW), readReady(host, "github", "o/r", 12, NOW)]);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("limits each request on its own", async () => {
    const { host, ready } = readyHost(said());
    await readReady(host, "github", "o/r", 12, NOW);
    await readReady(host, "github", "o/r", 13, NOW + 1);
    await readReady(host, "github", "x/y", 12, NOW + 2);
    await readReady(host, "gitlab", "o/r", 12, NOW + 3);
    expect(ready.mock.calls).toEqual([
      ["github", "o/r", 12],
      ["github", "o/r", 13],
      ["github", "x/y", 12],
      ["gitlab", "o/r", 12],
    ]);
  });

  it("counts a host with no such read as a failed one", async () => {
    const bare = { kind: "mock" } as unknown as TaskHost;
    await readReady(bare, "github", "o/r", 12, NOW);
    expect(readyFor("github", "o/r", 12)).toBeNull();
    expect(readyFailed("github", "o/r", 12)).toBe(true);
    expect(shouldReadReady("github", "o/r", 12, NOW + 1)).toBe(false);
  });
});

describe("which requests are read", () => {
  it("reads a request that no list shows, by its number, and asks the host for no list", async () => {
    // nothing is known of the repository: no list was read or noted, and request 77 is in none
    const { host, ready, board } = readyHost(said());
    await readReady(host, "github", "o/r", 77, NOW);
    expect(ready).toHaveBeenCalledWith("github", "o/r", 77);
    expect(board).not.toHaveBeenCalled();
    expect(readyFor("github", "o/r", 77)?.said).toEqual(said());
    expect(pullFor("github", "o/r", "kit/x")).toBeNull();
  });

  it("asks nothing for a name or a number the shell would refuse, and counts no ask", async () => {
    const { host, ready } = readyHost(said());
    for (const [repo, n] of [["-x/y", 12], ["a/b/c", 12], ["o/r", 0], ["o/r", -1], ["o/r", 1.5], ["o/r", NaN], ["o/r", 1_000_000_000]] as const) {
      await readReady(host, "github", repo, n, NOW);
      expect(readyFailed("github", repo, n), `${repo} ${n}`).toBe(false);
    }
    expect(ready).not.toHaveBeenCalled();
    // GitLab takes a project under subgroups
    await readReady(host, "gitlab", "g/sub/p", 9, NOW);
    expect(ready).toHaveBeenCalledWith("gitlab", "g/sub/p", 9);
  });
});

describe("telling those who watch the cache", () => {
  // The number is taken from an attribute by a pattern that matches only it, so no markup is stripped to find it
  // (a tag-stripping pattern is what code scanning calls incomplete sanitization, and nothing here needs one).
  const Probe = () => <i data-version={usePullsVersion()} />;
  const version = () => Number(/data-version="(\d+)"/.exec(renderToString(<Probe />))?.[1]);

  it("wakes them when a read lands or fails, and not when the limit stops an ask", async () => {
    const v0 = version();
    const { host } = readyHost(said(), new Error("offline"));
    await readReady(host, "github", "o/r", 12, NOW);
    const v1 = version();
    expect(v1).toBeGreaterThan(v0);
    // a failed read wakes them too, since the line that waits says so
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE);
    const v2 = version();
    expect(v2).toBeGreaterThan(v1);
    await readReady(host, "github", "o/r", 12, NOW + PULLS_MAX_AGE + 1_000);
    expect(version()).toBe(v2);
  });

  it("readReadyForced skips shouldReadReady while keeping pullLaneSource, tried, firstSeen, failure preservation, bump, and late-answer drop", async () => {
    const acct = "alice@github.com";
    // Invalid repo or number is still refused
    const { host: badHost, ready: badReady } = readyHost(said());
    await readReadyForced(badHost, "github", "-bad/repo", 12, NOW, acct);
    await readReadyForced(badHost, "github", "o/r", 0, NOW, acct);
    expect(badReady).not.toHaveBeenCalled();

    // Forces a read inside PULLS_MAX_AGE, keeps firstSeen when head/updated match, and resets tried
    const { host, ready } = readyHost(
      said({ head: A, updated: U1 }),
      said({ head: A, updated: U1, checks: { passed: 0, failed: 1, pending: 0, total: 1 } }),
      new Error("offline"),
    );
    await readReady(host, "github", "o/r", 12, NOW, acct);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(shouldReadReady("github", "o/r", 12, NOW + 1_000, acct)).toBe(false);

    await readReadyForced(host, "github", "o/r", 12, NOW + 1_000, acct);
    expect(ready).toHaveBeenCalledTimes(2);
    expect(readyFor("github", "o/r", 12, acct)).toMatchObject({
      readAt: NOW + 1_000,
      headSince: NOW,
      said: { checks: { passed: 0, failed: 1, pending: 0, total: 1 } },
    });
    // Subsequent throttled readReady respects the forced read's tried stamp
    expect(shouldReadReady("github", "o/r", 12, NOW + 1_000 + PULLS_MAX_AGE - 1, acct)).toBe(false);

    // Forced read failure keeps the prior read and sets readyFailed true
    await readReadyForced(host, "github", "o/r", 12, NOW + 2_000, acct);
    expect(readyFailed("github", "o/r", 12, acct)).toBe(true);
    expect(readyFor("github", "o/r", 12, acct)?.readAt).toBe(NOW + 1_000);

    // Late answer from an older readReady must not overwrite a newer readReadyForced answer
    let resolveSlow!: (v: PullReady) => void;
    let call = 0;
    const racingHost = {
      kind: "mock",
      ready: vi.fn(() => {
        call++;
        if (call === 1) return new Promise<PullReady>((resolve) => { resolveSlow = resolve; });
        return Promise.resolve(said({ head: B }));
      }),
    } as unknown as TaskHost;
    const slow = readReady(racingHost, "github", "o/r", 99, NOW, acct);
    const fast = readReadyForced(racingHost, "github", "o/r", 99, NOW + 500, acct);
    await fast;
    expect(readyFor("github", "o/r", 99, acct)?.said.head).toBe(B);
    resolveSlow(said({ head: A }));
    await slow;
    expect(readyFor("github", "o/r", 99, acct)?.said.head).toBe(B);
  });
});

describe("the page host's call", () => {
  it("is the shell's pulls_ready with the source, the repository and the number, and nothing else", async () => {
    const invoke = vi.fn(async () => said());
    vi.doMock("@tauri-apps/api/core", () => ({ invoke }));
    try {
      expect(await new TauriTaskHost().ready("gitlab", "g/sub/p", 9)).toEqual(said());
      expect(invoke.mock.calls).toEqual([["pulls_ready", { source: "gitlab", repo: "g/sub/p", number: 9 }]]);
    } finally {
      vi.doUnmock("@tauri-apps/api/core");
    }
  });

  const setup = (data: MockTasks) => {
    const g: { __manutTasks?: MockTasks; __manutTaskCalls?: MockTaskCall[] } = { __manutTasks: data };
    return { g, host: new MockTaskHost(g) };
  };

  it("is answered by the stand-in from its own data by number, never from the list, a field not named unknown", async () => {
    const { g, host } = setup({ ready: { "github:o/r:12": { head: A, draft: false } } });
    expect(await host.ready("github", "o/r", 12)).toEqual({ ...NOTHING_SAID, head: A, draft: false });
    expect(g.__manutTaskCalls).toEqual([{ op: "ready", source: "github", repo: "o/r", number: 12 }]);
    // a request the stand-in has no answer for fails the read, as a request the host does not have does
    await expect(host.ready("github", "o/r", 13)).rejects.toThrow("no #13");
    // and a list that shows the request is no answer
    const { host: listed } = setup({ boards: { "github:o/r": [{ number: 13, title: "t", state: "open", url: "", labels: [], author: "", created: 0, updated: 0, checks: null, review: "", conflict: false, base: "main" }] } });
    await expect(listed.ready("github", "o/r", 13)).rejects.toThrow("no #13");
  });

  it("fails every read of a repository the stand-in is told fails", async () => {
    const { host } = setup({ errors: { "github:o/r": "gh: not signed in" }, ready: { "github:o/r:12": { head: A } } });
    await expect(host.ready("github", "o/r", 12)).rejects.toThrow("gh: not signed in");
  });

  it("passes the masking wrapper's answer through as it is, masks a failed call's line, and is no_shell without a shell read", async () => {
    const fake = `ghp_${"X".repeat(36)}`;
    const inner = { kind: "mock", ready: vi.fn(async () => said()) } as unknown as TaskHost;
    expect(await new MaskingTaskHost(inner).ready("github", "o/r", 12)).toEqual(said());
    expect(inner.ready).toHaveBeenCalledWith("github", "o/r", 12);
    const failing = new MaskingTaskHost({ kind: "mock", ready: async () => Promise.reject(new Error(`failure credential=${fake}`)) } as unknown as TaskHost);
    await expect(failing.ready("github", "o/r", 12)).rejects.toThrow("failure credential=••••");
    await expect(new MaskingTaskHost({ kind: "mock" } as unknown as TaskHost).ready("github", "o/r", 12)).rejects.toThrow("no_shell");
  });
});
