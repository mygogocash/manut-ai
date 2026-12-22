// @vitest-environment jsdom
// Review evidence panel tests (UX E01, #1116, src/code/LaneEvidence.tsx): pure rendering in every locale,
// "Live" and "Deployed" never appearing, late async reads dropped across worktree switches, immediate clearing
// of Verified in the same render a buffer turns dirty or is saved after a run, expiry clock, Check again updating
// the shared cache across focus refreshes, polite live region announcements, failed-retry preservation, and honest states.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hhmm } from "../app/time";
import { LANGS, setLang } from "../i18n";
import type { TaskHost } from "../tasks/host";
import { PULLS_MAX_AGE, resetPulls, type LanePull } from "../tasks/pulls";
import { NOTHING_SAID, type GhAccounts, type PullReady } from "../tasks/types";
import { forgetBuffers, openBuffer } from "./editBuffers";
import { LaneEvidence, LaneEvidenceView, type LaneEvidenceViewProps } from "./LaneEvidence";
import type { LaneRow } from "./Lanes";
import type { LaneRemote, ReadsLaneRemote } from "./laneRemote";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HEAD_A = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const HEAD_B = "9876543210fedcba9876543210fedcba98765432";
const ACCT_A = "alice@github.com";
const WT_A = "/home/you/.manut/lanes/app/lane-a";
const WT_B = "/home/you/.manut/lanes/app/lane-b";
const NOW = 50_000_000;

const PULL_A: LanePull = {
  source: "github",
  repo: "you/app",
  number: 42,
  state: "open",
  title: "Add review evidence",
  checks: { passed: 3, failed: 0, pending: 0, total: 3 },
  review: "approved",
  conflict: false,
};

const PULL_B: LanePull = {
  source: "github",
  repo: "you/app",
  number: 43,
  state: "open",
  title: "Second lane",
  checks: { passed: 1, failed: 0, pending: 0, total: 1 },
};

const PULL_GITLAB: LanePull = {
  source: "gitlab",
  repo: "you/app",
  number: 7,
  state: "open",
  title: "GitLab MR",
  checks: { passed: 2, failed: 0, pending: 0, total: 2 },
};

const makeRow = (
  over: Partial<LaneRow> = {},
): Pick<LaneRow, "id" | "dir" | "folder" | "worktree" | "branch" | "status" | "passed" | "replayed" | "ranAt" | "pull" | "helper"> => ({
  id: "s1",
  dir: WT_A,
  folder: WT_A,
  worktree: WT_A,
  branch: { name: "kit/lane-a", kind: "own", base: "main", dir: WT_A },
  status: "checked",
  passed: 12,
  ranAt: NOW - 10_000,
  pull: PULL_A,
  ...over,
});

const readyOf = (over: Partial<PullReady> = {}): PullReady => ({
  ...NOTHING_SAID,
  state: "open",
  draft: false,
  head: HEAD_A,
  updated: "2026-12-20T10:00:00Z",
  mergeable: "MERGEABLE",
  status: "CLEAN",
  review: "approved",
  checks: { passed: 3, failed: 0, pending: 0, total: 3 },
  ...over,
});

const accountsOf = (login: string): GhAccounts => ({
  installed: true,
  accounts: [{ host: "github.com", login, active: true, state: "success", scopes: [] }],
});

const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

beforeEach(() => {
  setLang("en");
  resetPulls();
  forgetBuffers();
});

afterEach(() => {
  setLang("en");
  forgetBuffers();
  resetPulls();
  vi.useRealTimers();
});

describe("LaneEvidenceView display", () => {
  const baseProps = (over: Partial<LaneEvidenceViewProps> = {}): LaneEvidenceViewProps => ({
    row: makeRow(),
    unsaved: 0,
    savedAt: null,
    folder: { head: HEAD_A, clean: true, readAt: NOW - 2_000 },
    folderLoading: false,
    folderFailed: false,
    remote: { said: readyOf(), readAt: NOW - 2_000, account: ACCT_A },
    remoteLoading: false,
    remoteFailed: false,
    activeAccount: ACCT_A,
    now: NOW,
    checking: false,
    onCheckAgain: () => undefined,
    ...over,
  });

  it("shows Verified with branch-specific aria-label, short head, Clean, Local without folder rev, GitHub with rev, polite live region, and Deployment dt/dd", () => {
    const html = renderToString(createElement(LaneEvidenceView, baseProps()));
    const text = words(html);
    expect(html).toContain('data-verified="true"');
    expect(html).toContain('aria-label="Review evidence for kit/lane-a"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("lane-evidence-again");
    expect(html).not.toContain("lane-evidence-btn");
    expect(html).not.toContain('data-testid="lane-evidence-local-rev"');
    expect(html).toContain("<dt>Deployment</dt><dd>No proof here</dd>");
    expect(text).toContain("Verified");
    expect(text).toContain("Branch kit/lane-a");
    expect(text).toContain(`Revision ${HEAD_A.slice(0, 7)}`);
    expect(text).toContain("Clean");
    expect(text).toContain("Local");
    expect(text).toContain("GitHub");
    expect(text).toContain("3 of 3 passed");
    expect(text).toContain("Approved");
    expect(text).toContain("No conflicts");
    expect(text).toContain("Check again");
    expect(html).not.toContain('data-testid="lane-evidence-gaps"');
  });

  it("never renders Live or Deployed in any state or locale", () => {
    const cases: LaneEvidenceViewProps[] = [
      baseProps(),
      baseProps({ remote: { said: readyOf({ head: HEAD_B }), readAt: NOW - 2_000, account: ACCT_A } }),
      baseProps({ unsaved: 1 }),
      baseProps({ folder: { head: HEAD_A, clean: false, readAt: NOW - 2_000 } }),
      baseProps({ folder: null, remote: null, activeAccount: null }),
      baseProps({ row: makeRow({ pull: undefined }), remote: null }),
      baseProps({ row: makeRow({ pull: PULL_GITLAB }), remote: { said: readyOf(), readAt: NOW - 2_000, account: null }, activeAccount: null }),
      baseProps({ row: makeRow({ helper: { lead: "s0", n: 1, leadTitle: "Lead" } }) }),
      baseProps({ row: makeRow({ dir: null, worktree: undefined }) }),
      baseProps({ remoteFailed: true }),
    ];
    for (const lang of LANGS) {
      setLang(lang);
      for (const props of cases) {
        const text = words(renderToString(createElement(LaneEvidenceView, props)));
        expect(text, lang).not.toMatch(/\bLive\b/i);
        expect(text, lang).not.toMatch(/\bDeployed\b/i);
        expect(text, lang).not.toMatch(/lane\.evidence\./);
      }
    }
  });

  it("separates Unsaved edits (unsaved buffers) from Uncommitted changes (dirty folder with 0 unsaved buffers)", () => {
    const unsavedHtml = renderToString(createElement(LaneEvidenceView, baseProps({ unsaved: 1 })));
    expect(unsavedHtml).toContain('data-state="unsaved"');
    expect(words(unsavedHtml)).toContain("Unsaved edits");
    expect(unsavedHtml).toContain('data-gap="unsaved_buffers"');

    const dirtyHtml = renderToString(
      createElement(LaneEvidenceView, baseProps({ unsaved: 0, folder: { head: HEAD_A, clean: false, readAt: NOW - 2_000 } })),
    );
    expect(dirtyHtml).toContain('data-state="dirty"');
    expect(words(dirtyHtml)).toContain("Uncommitted changes");
    expect(words(dirtyHtml)).not.toContain("Unsaved edits");
    expect(dirtyHtml).toContain('data-gap="folder_dirty"');
  });

  it("shows no_pull when no PR exists, gitlab_account_unsupported for GitLab, and one clear line for helper or no-folder lanes", () => {
    const noPullHtml = renderToString(createElement(LaneEvidenceView, baseProps({ row: makeRow({ pull: undefined }), remote: null })));
    expect(noPullHtml).toContain('data-gap="no_pull"');
    expect(noPullHtml).not.toContain('data-gap="remote_unread"');

    const gitlabHtml = renderToString(
      createElement(
        LaneEvidenceView,
        baseProps({
          row: makeRow({ pull: PULL_GITLAB }),
          remote: { said: readyOf(), readAt: NOW - 2_000, account: null },
          activeAccount: null,
        }),
      ),
    );
    expect(gitlabHtml).toContain('data-gap="gitlab_account_unsupported"');
    expect(words(gitlabHtml)).toContain("GitLab");

    const helperHtml = renderToString(
      createElement(LaneEvidenceView, baseProps({ row: makeRow({ helper: { lead: "s0", n: 1, leadTitle: "Lead" } }) })),
    );
    expect(helperHtml).toContain('data-testid="lane-evidence-unavailable"');
    expect(helperHtml).not.toContain('data-testid="lane-evidence-gaps"');
    expect(words(helperHtml)).toContain("helper lanes");

    const noFolderHtml = renderToString(
      createElement(LaneEvidenceView, baseProps({ row: makeRow({ dir: null, worktree: undefined }) })),
    );
    expect(noFolderHtml).toContain('data-testid="lane-evidence-unavailable"');
    expect(noFolderHtml).not.toContain('data-testid="lane-evidence-gaps"');
    expect(words(noFolderHtml)).toContain("own folder");
  });

  it("shows a loading state instead of folder_unread while initial folder read is in flight", () => {
    const html = renderToString(createElement(LaneEvidenceView, baseProps({ folder: null, folderLoading: true })));
    expect(html).toContain('data-loading="true"');
    expect(html).not.toContain('data-gap="folder_unread"');
    expect(words(html)).toContain("Reading…");
  });
});

describe("LaneEvidence live behavior", () => {
  let el: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
  });

  afterEach(() => {
    act(() => root.unmount());
    el.remove();
  });

  const panel = () => el.querySelector<HTMLElement>('[data-testid="lane-evidence"]')!;
  const statusEl = () => el.querySelector<HTMLElement>('[data-testid="lane-evidence-status"]')!;

  function makeHosts(opts: {
    remote?: (wt: string) => Promise<LaneRemote | null>;
    accounts?: (fresh?: boolean) => Promise<GhAccounts>;
    ready?: (source: string, repo: string, number: number) => Promise<PullReady>;
  } = {}) {
    const laneRemote = vi.fn(
      opts.remote ?? (async () => ({ upstream: "origin/kit/lane-a", ahead: 0, behind: 0, head: HEAD_A, clean: true })),
    );
    const ghAccounts = vi.fn(opts.accounts ?? (async () => accountsOf("alice")));
    const ready = vi.fn(opts.ready ?? (async () => readyOf()));
    const remoteHost: ReadsLaneRemote = { laneRemote };
    const tasksHost = { kind: "mock", ghAccounts, ready } as unknown as TaskHost;
    return { remoteHost, tasksHost, laneRemote, ghAccounts, ready };
  }

  const flush = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  it("M1a: Check again returning failed checks stays Not verified across a subsequent focus refresh", async () => {
    let call = 0;
    const { remoteHost, tasksHost } = makeHosts({
      ready: async () => {
        call++;
        if (call === 1) return readyOf({ checks: { passed: 3, failed: 0, pending: 0, total: 3 } });
        return readyOf({ checks: { passed: 2, failed: 1, pending: 0, total: 3 } });
      },
    });

    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow(), remoteHost, tasksHost }));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");

    // Click Check again -> R1 returns failed: 1
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="lane-evidence-check"]')?.click();
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="checks_failed"]')).not.toBeNull();

    // Focus with the same account must NOT restore the older cached Verified read R0
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="checks_failed"]')).not.toBeNull();
  });

  it("M1b: Check again returning passing checks after pending stays Verified across a subsequent focus refresh", async () => {
    let call = 0;
    const { remoteHost, tasksHost } = makeHosts({
      ready: async () => {
        call++;
        if (call === 1) return readyOf({ checks: { passed: 2, failed: 0, pending: 1, total: 3 } });
        return readyOf({ checks: { passed: 3, failed: 0, pending: 0, total: 3 } });
      },
    });

    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow(), remoteHost, tasksHost }));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="checks_pending"]')).not.toBeNull();

    // Click Check again -> R1 returns all passed
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="lane-evidence-check"]')?.click();
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");

    // Focus with the same account keeps Verified
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");
  });

  it("M2: polite live region updates once on Check again verdict flip, and announces error while keeping prior proof when Check again fails", async () => {
    vi.useFakeTimers({ now: NOW });
    let mode: "pending" | "pass" | "fail" = "pending";
    const { remoteHost, tasksHost } = makeHosts({
      ready: async () => {
        if (mode === "fail") throw new Error("network down");
        if (mode === "pending") return readyOf({ checks: { passed: 1, failed: 0, pending: 1, total: 2 } });
        return readyOf({ checks: { passed: 2, failed: 0, pending: 0, total: 2 } });
      },
    });

    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow(), remoteHost, tasksHost }));
    });
    await flush();
    expect(statusEl().getAttribute("role")).toBe("status");
    expect(statusEl().getAttribute("aria-live")).toBe("polite");
    expect(statusEl().textContent).toBe("Not verified");

    // Observe text changes on the live region
    const seenTexts: string[] = [];
    const obs = new MutationObserver(() => {
      seenTexts.push(statusEl().textContent ?? "");
    });
    obs.observe(statusEl(), { childList: true, subtree: true, characterData: true });

    // Activate Check again via keyboard focus + click (button Enter dispatches click)
    mode = "pass";
    vi.setSystemTime(NOW + 60_000);
    const passTime = hhmm(new Date(NOW + 60_000));
    const btn = el.querySelector<HTMLButtonElement>('[data-testid="lane-evidence-check"]')!;
    btn.focus();
    await act(async () => {
      btn.click();
    });
    await flush();
    expect(statusEl().textContent).toBe("Verified");
    // Only a single live-region update occurred (Not verified -> Verified, no intermediate churn)
    expect(seenTexts).toEqual(["Verified"]);

    // Now fail Check again while an earlier Verified proof exists: prior proof stays, error notice is shown and announced
    seenTexts.length = 0;
    mode = "fail";
    vi.setSystemTime(NOW + 120_000);
    await act(async () => {
      btn.click();
    });
    await flush();
    const expectedNotice = `Could not check again; showing the read from ${passTime}`;
    expect(el.querySelector('[data-testid="lane-evidence-retry-failed"]')?.textContent).toBe(expectedNotice);
    expect(statusEl().textContent).toContain(expectedNotice);
    // Earlier remote proof is still shown (not wiped out)
    expect(el.querySelector('[data-testid="lane-evidence-remote"]')?.textContent).toContain("2 of 2 passed");
    expect(seenTexts.length).toBe(1);
    obs.disconnect();
  });

  it("M3: saving an edited buffer in the lane's folder after ranAt flips the panel to Not verified with local_edited_after_run", async () => {
    vi.useFakeTimers({ now: NOW });
    const { remoteHost, tasksHost } = makeHosts();
    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow({ ranAt: NOW - 10_000 }), remoteHost, tasksHost }));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");

    // Open a buffer, edit it (unsaved), and save it at NOW + 1_000 (> ranAt)
    const flow = openBuffer(
      WT_A,
      { path: "src/app.ts", kind: "text", content: "const a = 1;\n", cut: false, hash: "c".repeat(64), tracked: true },
      { laneFileSave: vi.fn(async () => ({ status: "saved" as const, hash: "d".repeat(64) })) },
    );
    flow.begin();
    act(() => {
      flow.change("const a = 2;\n");
    });
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="unsaved_buffers"]')).not.toBeNull();

    vi.setSystemTime(NOW + 1_000);
    await act(async () => {
      await flow.save();
    });
    await flush();
    // Even with 0 unsaved buffers and a clean git folder, local_edited_after_run prevents Verified
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="unsaved_buffers"]')).toBeNull();
    expect(el.querySelector('[data-gap="local_edited_after_run"]')).not.toBeNull();
  });

  it("shows loading state while initial folder read is in flight instead of folder_unread", async () => {
    let resolveFolder!: (r: LaneRemote | null) => void;
    const { remoteHost, tasksHost } = makeHosts({
      remote: () => new Promise<LaneRemote | null>((resolve) => { resolveFolder = resolve; }),
    });
    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow(), remoteHost, tasksHost }));
    });
    expect(panel().getAttribute("data-loading")).toBe("true");
    expect(el.querySelector('[data-gap="folder_unread"]')).toBeNull();

    await act(async () => {
      resolveFolder(null);
    });
    await flush();
    expect(panel().getAttribute("data-loading")).toBeNull();
    expect(el.querySelector('[data-gap="folder_unread"]')).not.toBeNull();
  });

  it("drops a late async read after switching to another worktree", async () => {
    let resolveSlowA: ((r: LaneRemote) => void) | null = null;
    let resolveSlowReadyA: ((r: PullReady) => void) | null = null;
    const { remoteHost, tasksHost } = makeHosts({
      remote: (wt) => {
        if (wt === WT_A) return new Promise<LaneRemote>((resolve) => { resolveSlowA = resolve; });
        return Promise.resolve({ upstream: "origin/kit/lane-b", ahead: 0, behind: 0, head: HEAD_B, clean: true });
      },
      ready: (_s, _r, n) => {
        if (n === 42) return new Promise<PullReady>((resolve) => { resolveSlowReadyA = resolve; });
        return Promise.resolve(readyOf({ head: HEAD_B, checks: { passed: 1, failed: 0, pending: 0, total: 1 } }));
      },
    });

    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow({ id: "a", dir: WT_A, worktree: WT_A, pull: PULL_A }), remoteHost, tasksHost }));
    });
    // Switch to worktree B before A's reads settle
    await act(async () => {
      root.render(
        createElement(LaneEvidence, {
          row: makeRow({ id: "b", dir: WT_B, folder: WT_B, worktree: WT_B, branch: { name: "kit/lane-b", kind: "own", base: "main", dir: WT_B }, pull: PULL_B }),
          remoteHost,
          tasksHost,
        }),
      );
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");
    expect(el.querySelector('[data-testid="lane-evidence-head"]')?.textContent).toContain(HEAD_B.slice(0, 7));

    // Now resolve A's slow responses with dirty/mismatched data: B must remain untouched
    await act(async () => {
      resolveSlowA?.({ upstream: "origin/kit/lane-a", ahead: 0, behind: 0, head: HEAD_A, clean: false });
      resolveSlowReadyA?.(readyOf({ head: HEAD_A, checks: { passed: 0, failed: 1, pending: 0, total: 1 } }));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");
    expect(el.querySelector('[data-testid="lane-evidence-head"]')?.textContent).toContain(HEAD_B.slice(0, 7));
    expect(el.querySelector('[data-testid="lane-evidence-remote-rev"]')?.textContent).toBe(HEAD_B.slice(0, 7));
  });

  it("clears Verified automatically via useOwnerClock when the earliest read reaches PULLS_MAX_AGE without polling the host, capturing folder readAt before await", async () => {
    vi.useFakeTimers({ now: NOW });
    let resolveFolder!: (r: LaneRemote) => void;
    const { remoteHost, tasksHost, laneRemote, ready } = makeHosts({
      remote: () => new Promise<LaneRemote>((resolve) => { resolveFolder = resolve; }),
    });

    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow(), remoteHost, tasksHost }));
    });
    // Advance clock by 5 s while laneRemote is in flight: readAt was captured at NOW before await
    vi.advanceTimersByTime(5_000);
    await act(async () => {
      resolveFolder({ upstream: "origin/kit/lane-a", ahead: 0, behind: 0, head: HEAD_A, clean: true });
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");
    const callsBefore = { laneRemote: laneRemote.mock.calls.length, ready: ready.mock.calls.length };

    // Remaining time until NOW + PULLS_MAX_AGE is PULLS_MAX_AGE - 5_000
    act(() => {
      vi.advanceTimersByTime(PULLS_MAX_AGE - 5_001);
    });
    expect(panel().getAttribute("data-verified")).toBe("true");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="folder_stale"]')).not.toBeNull();
    // Timer only re-renders; it does not poll the host
    expect(laneRemote).toHaveBeenCalledTimes(callsBefore.laneRemote);
    expect(ready).toHaveBeenCalledTimes(callsBefore.ready);
  });

  it("re-checks account on focus, drops prior account's proof on switch, and recovers from a failed read on Check again", async () => {
    let failRemote = true;
    let login = "alice";
    const { remoteHost, tasksHost, ghAccounts, ready } = makeHosts({
      accounts: async () => accountsOf(login),
      ready: async () => {
        if (failRemote) throw new Error("offline");
        return readyOf();
      },
    });

    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow(), remoteHost, tasksHost }));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-testid="lane-evidence-remote"]')?.textContent).toContain("Could not read remote checks");

    // Recover network and click Check again
    failRemote = false;
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="lane-evidence-check"]')?.click();
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");
    expect(ready).toHaveBeenCalledTimes(2);

    // Switch account and focus window: ghAccounts(true) runs and bob's failed read never reuses alice's cached Verified proof
    login = "bob";
    failRemote = true;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(ghAccounts).toHaveBeenLastCalledWith(true);
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="remote_unread"]')).not.toBeNull();
  });

  it("skips host reads and shows a single explanatory line for helper lanes", async () => {
    const { remoteHost, tasksHost, laneRemote, ready } = makeHosts();
    await act(async () => {
      root.render(
        createElement(LaneEvidence, {
          row: makeRow({ helper: { lead: "s0", n: 1, leadTitle: "Lead" } }),
          remoteHost,
          tasksHost,
        }),
      );
    });
    await flush();
    expect(laneRemote).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    expect(el.querySelector('[data-testid="lane-evidence-unavailable"]')?.textContent).toContain("helper lanes");
  });
});
