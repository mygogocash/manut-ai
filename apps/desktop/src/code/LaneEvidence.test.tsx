// @vitest-environment jsdom
// Review evidence panel tests (UX E01, #1116, src/code/LaneEvidence.tsx): pure rendering in every locale,
// "Live" and "Deployed" never appearing, late async reads dropped across worktree switches, immediate clearing
// of Verified in the same render a buffer turns dirty, expiry timer, focus account switch, and Check again recovery.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const makeRow = (over: Partial<LaneRow> = {}): Pick<LaneRow, "id" | "dir" | "folder" | "worktree" | "branch" | "status" | "passed" | "replayed" | "pull"> => ({
  id: "s1",
  dir: WT_A,
  folder: WT_A,
  worktree: WT_A,
  branch: { name: "kit/lane-a", kind: "own", base: "main", dir: WT_A },
  status: "checked",
  passed: 12,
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
    folder: { head: HEAD_A, clean: true, readAt: NOW - 2_000 },
    remote: { said: readyOf(), readAt: NOW - 2_000, account: ACCT_A },
    remoteFailed: false,
    activeAccount: ACCT_A,
    now: NOW,
    checking: false,
    onCheckAgain: () => undefined,
    ...over,
  });

  it("shows Verified with branch, short head, Clean, Local and GitHub lines naming their revisions, and Deployment: no proof here", () => {
    const html = renderToString(createElement(LaneEvidenceView, baseProps()));
    const text = words(html);
    expect(html).toContain('data-verified="true"');
    expect(text).toContain("Verified");
    expect(text).toContain("Branch kit/lane-a");
    expect(text).toContain(`Revision ${HEAD_A.slice(0, 7)}`);
    expect(text).toContain("Clean");
    expect(text).toContain("Local");
    expect(text).toContain("GitHub");
    expect(text).toContain("3 of 3 passed");
    expect(text).toContain("Approved");
    expect(text).toContain("No conflicts");
    expect(text).toContain("Deployment: no proof here");
    expect(text).toContain("Check again");
    expect(html).not.toContain('data-testid="lane-evidence-gaps"');
  });

  it("never renders Live or Deployed in any state or locale", () => {
    const cases: LaneEvidenceViewProps[] = [
      baseProps(),
      baseProps({ remote: { said: readyOf({ head: HEAD_B }), readAt: NOW - 2_000, account: ACCT_A } }),
      baseProps({ unsaved: 1 }),
      baseProps({ folder: null, remote: null, activeAccount: null }),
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

  it("shows Not verified, names each gap reason, and displays Unsaved edits when dirty or unsaved", () => {
    const html = renderToString(
      createElement(
        LaneEvidenceView,
        baseProps({
          unsaved: 1,
          remote: { said: readyOf({ head: HEAD_B }), readAt: NOW - 2_000, account: ACCT_A },
        }),
      ),
    );
    const text = words(html);
    expect(html).toContain('data-verified="false"');
    expect(text).toContain("Not verified");
    expect(text).toContain("Unsaved edits");
    expect(text).toContain(HEAD_A.slice(0, 7));
    expect(text).toContain(HEAD_B.slice(0, 7));
    expect(html).toContain('data-gap="unsaved_buffers"');
    expect(html).toContain('data-gap="head_mismatch"');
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

  it("reads on mount and reaches Verified, and a buffer turning dirty clears Verified in the same render", async () => {
    const { remoteHost, tasksHost } = makeHosts();
    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow(), remoteHost, tasksHost }));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");
    expect(el.querySelector('[data-testid="lane-evidence-clean"]')?.textContent).toBe("Clean");

    // Open a buffer in this lane's folder and edit it: Verified must clear synchronously in the same render.
    const flow = openBuffer(
      WT_A,
      { path: "src/app.ts", kind: "text", content: "const a = 1;\n", cut: false, hash: "c".repeat(64), tracked: true },
      { laneFileSave: vi.fn() },
    );
    flow.begin();
    act(() => {
      flow.change("const a = 2;\n");
    });
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-testid="lane-evidence-clean"]')?.textContent).toBe("Unsaved edits");
    expect(el.querySelector('[data-gap="unsaved_buffers"]')).not.toBeNull();
    // Flush the follow-up refresh triggered by the unsaved-count change so no state update leaks after unmount.
    await flush();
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
    expect(el.querySelector('[data-testid="lane-evidence-local-rev"]')?.textContent).toBe(HEAD_B.slice(0, 7));
  });

  it("clears Verified automatically when the earliest read reaches PULLS_MAX_AGE without polling the host", async () => {
    vi.useFakeTimers({ now: NOW });
    const { remoteHost, tasksHost, laneRemote, ready } = makeHosts();

    await act(async () => {
      root.render(createElement(LaneEvidence, { row: makeRow(), remoteHost, tasksHost }));
    });
    await flush();
    expect(panel().getAttribute("data-verified")).toBe("true");
    const callsBefore = { laneRemote: laneRemote.mock.calls.length, ready: ready.mock.calls.length };

    act(() => {
      vi.advanceTimersByTime(PULLS_MAX_AGE - 1);
    });
    expect(panel().getAttribute("data-verified")).toBe("true");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="folder_stale"]')).not.toBeNull();
    expect(el.querySelector('[data-gap="remote_stale"]')).not.toBeNull();
    // Timer only re-renders; it does not poll the host
    expect(laneRemote).toHaveBeenCalledTimes(callsBefore.laneRemote);
    expect(ready).toHaveBeenCalledTimes(callsBefore.ready);
  });

  it("re-checks account on focus and recovers from a failed read on Check again", async () => {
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

    // Switch account and focus window: ghAccounts(true) runs and new account has no verified read if remote fails
    login = "bob";
    failRemote = true;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(ghAccounts).toHaveBeenLastCalledWith(true);
    expect(panel().getAttribute("data-verified")).toBe("false");
    expect(el.querySelector('[data-gap="account_changed"]')).not.toBeNull();
  });
});
