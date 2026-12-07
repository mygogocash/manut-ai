// The owner's one button, decided (src/code/ownerStep.ts, item 251d): `nextStep`'s button, with Merge only where a recent read of the
// request itself says it is ready, by the rule under "How a request is known to be ready" in docs/code-editor.md. Each guard here was
// removed once while writing these tests, and the test named for it failed.
import { describe, expect, it } from "vitest";
import { PULLS_MAX_AGE, type LanePull, type ReadyRead } from "../tasks/pulls";
import { NOTHING_SAID, type PullReady } from "../tasks/types";
import { nextStep, type NextStep, type NextStepInput } from "./LaneStep";
import { ownerStep, type OwnerStepInput, type OwnerWait } from "./ownerStep";

const NOW = 10_000_000;
const A = "a".repeat(40);
const B = "b".repeat(40);
const U1 = "2026-12-04T10:00:00Z";
const U2 = "2026-12-04T10:07:00Z";
const MIN = 60_000;

const PULL: LanePull = { source: "github", repo: "you/shop", number: 12, state: "open", title: "QR", checks: { passed: 3, failed: 0, pending: 0, total: 3 } };
const checks = (passed: number, failed: number, pending: number) => ({ passed, failed, pending, total: passed + failed + pending });

/** A complete answer for a ready GitHub request, with `over` put over it. */
const said = (over: Partial<PullReady> = {}): PullReady => ({ ...NOTHING_SAID, state: "open", draft: false, head: A, updated: U1, mergeable: "MERGEABLE", status: "CLEAN", review: "approved", checks: checks(3, 0, 0), ...over });
/** A read made a minute ago, of a head first seen an hour ago. */
const read = (over: Partial<PullReady> = {}, at = NOW - MIN, since: number | null = NOW - 60 * MIN): ReadyRead => ({ said: said(over), readAt: at, headSince: since });

const merge: NextStep = nextStep({ own: true, can: true, canMerge: true, pull: PULL, merged: false });
const input = (over: Partial<OwnerStepInput> = {}): OwnerStepInput => ({ next: merge, source: "github", read: read(), failed: false, refused: null, now: NOW, ...over });
const step = (over: Partial<OwnerStepInput> = {}) => ownerStep(input(over));

describe("the owner's step starts from nextStep's and never offers more", () => {
  const nexts: { name: string; in: Partial<NextStepInput> }[] = [
    { name: "no request", in: {} },
    { name: "open", in: { pull: PULL } },
    { name: "draft", in: { pull: { ...PULL, state: "draft" } } },
    { name: "merged", in: { merged: true } },
    { name: "no folder of its own", in: { own: false } },
    { name: "a shell that cannot ask", in: { can: false } },
    { name: "a shell that cannot merge", in: { pull: PULL, canMerge: false } },
  ];
  const reads: (ReadyRead | null)[] = [null, read(), read({ checks: checks(0, 1, 0) }), read({}, NOW - 6 * MIN)];
  it("for every branch state and every read, its button is nextStep's or none", () => {
    for (const n of nexts)
      for (const r of reads)
        for (const failed of [false, true]) {
          const next = nextStep({ own: true, can: true, canMerge: true, pull: null, merged: false, ...n.in });
          const got = ownerStep(input({ next, read: r, failed })).button;
          expect(got === null || got === next.button, n.name).toBe(true);
        }
  });

  it("Send for review is nextStep's own, with no read asked of a request there is not", () => {
    const next = nextStep({ own: true, can: true, canMerge: true, pull: null, merged: false });
    expect(step({ next, read: null })).toMatchObject({ button: "review", wait: null, mark: null });
  });

  it("a draft, a merged branch and a shell that cannot merge offer nothing and wait for nothing", () => {
    for (const pull of [{ ...PULL, state: "draft" as const }, null]) {
      const next = nextStep({ own: true, can: true, canMerge: true, pull, merged: pull === null });
      expect(step({ next })).toMatchObject({ button: null, wait: null });
    }
    expect(step({ next: nextStep({ own: true, can: true, canMerge: false, pull: PULL, merged: false }) })).toMatchObject({ button: null, wait: null });
  });
});

describe("Merge only where the host said lately that the request is ready", () => {
  it("a ready request offers Merge with its head as the mark, and the moment it goes again", () => {
    expect(step()).toEqual({ button: "merge", wait: null, failed: 0, mark: { head: A }, readAt: NOW - MIN, until: NOW - MIN + PULLS_MAX_AGE });
    expect(step({ read: read({ status: "HAS_HOOKS" }) }).button).toBe("merge");
  });

  // every state of a request the rule reads, and what the line says it waits for
  const STATES: { name: string; over: Partial<PullReady>; wait: string; failed?: number }[] = [
    { name: "checks running", over: { checks: checks(2, 0, 1) }, wait: "checks" },
    { name: "a check failing", over: { checks: checks(2, 1, 0), status: "UNSTABLE" }, wait: "checksFailed", failed: 1 },
    { name: "two checks failing", over: { checks: checks(1, 2, 0) }, wait: "checksFailed", failed: 2 },
    { name: "mergeable conflicting", over: { mergeable: "CONFLICTING", status: "DIRTY" }, wait: "conflict" },
    { name: "mergeable unknown", over: { mergeable: "UNKNOWN" }, wait: "unknown" },
    { name: "UNSTABLE with passing checks listed", over: { status: "UNSTABLE" }, wait: "checks" },
    { name: "BLOCKED", over: { status: "BLOCKED" }, wait: "blocked" },
    { name: "BEHIND", over: { status: "BEHIND" }, wait: "behind" },
    { name: "a status word the app has no case for", over: { status: "SOMETHING_NEW" }, wait: "unknown" },
    { name: "a review needed", over: { review: "required", status: "BLOCKED" }, wait: "review" },
    { name: "changes asked", over: { review: "changes", status: "BLOCKED" }, wait: "changes" },
    { name: "closed", over: { state: "closed" }, wait: "closed" },
    { name: "merged elsewhere", over: { state: "merged" }, wait: "closed" },
    { name: "a draft by the read", over: { draft: true }, wait: "draft" },
  ];
  for (const s of STATES)
    it(`${s.name} offers none, and says it waits for ${s.wait}`, () => {
      const got = step({ read: read(s.over) });
      expect(got).toMatchObject({ button: null, wait: s.wait, mark: null, until: null });
      if (s.failed) expect(got.failed).toBe(s.failed);
    });

  it("a field missing from the read offers none: each of them, a reviewDecision the read lacks among them", () => {
    for (const field of ["state", "draft", "head", "updated", "mergeable", "status", "review", "checks"] as const)
      expect(step({ read: read({ [field]: null }) }), field).toMatchObject({ button: null, wait: "unknown" });
  });

  it("an empty reviewDecision offers Merge with CLEAN and none with BLOCKED", () => {
    expect(step({ read: read({ review: "none" }) }).button).toBe("merge");
    expect(step({ read: read({ review: "none", status: "BLOCKED" }) })).toMatchObject({ button: null, wait: "blocked" });
  });

  it("a failed read offers none and says so, even beside an answer kept from before", () => {
    expect(step({ failed: true, read: null })).toMatchObject({ button: null, wait: "failed", readAt: null });
    expect(step({ failed: true })).toMatchObject({ button: null, wait: "failed", readAt: NOW - MIN });
  });

  it("no read yet offers none: a request the app noted itself and one no list shows wait for their own read", () => {
    // the list's or the note's words are in `next.pull`, and they are never the rule's
    const noted = nextStep({ own: true, can: true, canMerge: true, pull: { ...PULL, checks: null }, merged: false });
    expect(ownerStep(input({ next: noted, read: null }))).toMatchObject({ button: null, wait: "reading" });
    expect(step({ read: null })).toMatchObject({ button: null, wait: "reading" });
    expect(ownerStep(input({ next: noted })).button).toBe("merge");
  });

  it("a read six minutes old offers none, and one just under five minutes old still does", () => {
    expect(step({ read: read({}, NOW - 6 * MIN) })).toMatchObject({ button: null, wait: "stale", readAt: NOW - 6 * MIN });
    expect(step({ read: read({}, NOW - PULLS_MAX_AGE) }).wait).toBe("stale");
    expect(step({ read: read({}, NOW - PULLS_MAX_AGE + 1) }).button).toBe("merge");
    // a read from a clock that moved back is not taken as fresh
    expect(step({ read: read({}, NOW + MIN) }).wait).toBe("stale");
  });

  it("GitLab: mergeable by its own status word, with no mergeable or review field of GitHub's to ask for", () => {
    const gl = (over: Partial<PullReady>) => read({ mergeable: null, review: null, status: "mergeable", ...over });
    expect(step({ source: "gitlab", read: gl({}) }).button).toBe("merge");
    expect(step({ source: "gitlab", read: gl({ status: "not_approved" }) }).wait).toBe("review");
    expect(step({ source: "gitlab", read: gl({ status: "ci_still_running" }) }).wait).toBe("checks");
    expect(step({ source: "gitlab", read: gl({ status: "conflict" }) }).wait).toBe("conflict");
    expect(step({ source: "gitlab", read: gl({ status: "need_rebase" }) }).wait).toBe("behind");
    expect(step({ source: "gitlab", read: gl({ status: "a_new_word" }) }).wait).toBe("unknown");
    // GitHub's rule is not met by GitLab's word, nor GitLab's by GitHub's
    expect(step({ source: "github", read: gl({}) }).button).toBeNull();
    expect(step({ source: "gitlab", read: read({ status: "CLEAN" }) }).button).toBeNull();
  });

  // The 24 values of `detailed_merge_status` on GitLab's merge requests API page, "Merge status" (docs.gitlab.com/api/merge_requests/,
  // read 7 Dec 2026), each with the wait it is told as. `mergeable` is the only one that offers Merge.
  const GITLAB_WORDS: [string, OwnerWait | "merge"][] = [
    ["approvals_syncing", "unknown"],
    ["checking", "unknown"],
    ["ci_must_pass", "checks"],
    ["ci_still_running", "checks"],
    ["commits_status", "blocked"],
    ["conflict", "conflict"],
    ["discussions_not_resolved", "blocked"],
    ["draft_status", "draft"],
    ["jira_association_missing", "blocked"],
    ["mergeable", "merge"],
    ["merge_request_blocked", "blocked"],
    ["merge_time", "blocked"],
    ["need_rebase", "behind"],
    ["not_approved", "review"],
    ["not_open", "closed"],
    ["preparing", "unknown"],
    ["requested_changes", "changes"],
    ["security_policy_pipeline_check", "checks"],
    ["security_policy_violations", "blocked"],
    ["status_checks_must_pass", "checks"],
    ["unchecked", "unknown"],
    ["locked_paths", "blocked"],
    ["locked_lfs_files", "blocked"],
    ["title_regex", "blocked"],
  ];
  it.each(GITLAB_WORDS)("GitLab's %s is told as %s", (word, want) => {
    const r = step({ source: "gitlab", read: read({ mergeable: null, review: null, status: word }) });
    if (want === "merge") expect(r).toMatchObject({ button: "merge", wait: null });
    else expect(r).toMatchObject({ button: null, wait: want });
  });
  it("lists all 24 once, and a word not on the list, or one JavaScript's objects carry, is unknown and offers nothing", () => {
    expect(new Set(GITLAB_WORDS.map(([w]) => w)).size).toBe(24);
    for (const word of ["blocked_status", "external_status_checks", "constructor", "toString", "__proto__", "MERGEABLE", ""]) {
      expect(step({ source: "gitlab", read: read({ mergeable: null, review: null, status: word }) }), word).toMatchObject({ button: null, wait: "unknown" });
    }
  });
});

describe("a list of no checks counts as none only for a head seen for five minutes before the read", () => {
  const empty = { checks: checks(0, 0, 0) };
  it("offers none while the head has been seen under five minutes, and Merge, with the update time in its mark, once longer", () => {
    expect(step({ read: read(empty, NOW - MIN, NOW - MIN - 4 * MIN) })).toMatchObject({ button: null, wait: "newHead" });
    expect(step({ read: read(empty, NOW - MIN, NOW - MIN - PULLS_MAX_AGE) })).toMatchObject({ button: "merge", mark: { head: A, updated: U1 } });
  });

  it("a head with no time it was first seen offers none", () => {
    expect(step({ read: read(empty, NOW - MIN, null) }).wait).toBe("newHead");
  });

  it("a new head, or a new update time with the head unchanged (A to B and back to A), starts the count again", () => {
    // the read keeps `headSince` from 251g's store, which starts again on either; here, what it then holds
    expect(step({ read: read({ ...empty, head: B }, NOW - MIN, NOW - MIN) }).wait).toBe("newHead");
    expect(step({ read: read({ ...empty, updated: U2 }, NOW - MIN, NOW - MIN) }).wait).toBe("newHead");
  });

  it("checks that are listed and passed need no wait, and the mark then holds the head only", () => {
    expect(step({ read: read({}, NOW - MIN, NOW - MIN) })).toMatchObject({ button: "merge", mark: { head: A } });
    expect(step({ read: read({}, NOW - MIN, NOW - MIN) }).mark).not.toHaveProperty("updated");
  });
});

describe("an ask the shell refused for another head sends it back to read again", () => {
  it("the read whose mark was refused offers none, and a later read is judged again", () => {
    const r = read();
    expect(step({ read: r, refused: r.readAt })).toMatchObject({ button: null, wait: "changed" });
    expect(step({ read: read({ head: B }, NOW - 1000), refused: r.readAt }).button).toBe("merge");
  });
});
