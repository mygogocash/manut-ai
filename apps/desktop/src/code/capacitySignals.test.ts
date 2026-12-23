// Unit tests for read-only provider & capacity comparison signals (UX X05, #1129).
// Verifies availability, active/queued counts, source & age, distinct unknown/signed-out/stale/changed-account/
// unsupported/limited states (never implying free capacity), sign-out clearing, bounded tracking, and zero side effects.
import { beforeEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import type { AccountGroup, UsageProvider } from "../lib/protocol";
import type { AgentInfo } from "../sessions/agents";
import {
  buildCapacityComparison,
  CAPACITY_INSPECTION_BOUNDARY,
  clearTrackedCapacityAccounts,
  formatObservationAge,
  MAX_TRACKED_CLI_ACCOUNTS,
  observeCapacityAccount,
  readTrackedCapacityAccounts,
  STALE_OBSERVATION_SEC,
} from "./capacitySignals";

const NOW_MS = Date.UTC(2026, 11, 23, 4, 0, 0);
const NOW_SEC = Math.floor(NOW_MS / 1000);

const AGENTS: AgentInfo[] = [
  { id: "claude", label: "Claude Code", path: "/usr/local/bin/claude" },
  { id: "codex", label: "Codex", path: "/usr/local/bin/codex" },
  { id: "grok", label: "Grok", path: null, off: true },
];

const GROUPS: AccountGroup[] = [
  {
    cli: "claude",
    installed: true,
    active: "work",
    accounts: [{ id: "work", label: "work@example.com", email: "work@example.com", state: "active" }],
  },
  {
    cli: "codex",
    installed: true,
    active: "default",
    accounts: [{ id: "default", label: "dev@example.com", email: "dev@example.com", state: "active" }],
  },
];

beforeEach(() => {
  clearTrackedCapacityAccounts();
});

describe("capacitySignals read-only comparison (#1129)", () => {
  it("reports availability, active/queued counts, observation source & age, and read-only boundary", () => {
    const usage: UsageProvider[] = [
      {
        id: "claude",
        state: "ok",
        source_mtime: NOW_SEC - 120,
        windows: [{ label: "5 hours", used_percent: 42, resets_at: NOW_SEC + 3600 }],
      },
      {
        id: "codex",
        state: "near",
        source_mtime: NOW_SEC - 30,
        windows: [{ label: "5 hours", used_percent: 86, resets_at: NOW_SEC + 1800 }],
      },
    ];

    const report = buildCapacityComparison({
      agents: AGENTS.slice(0, 2),
      sessions: [
        { id: "s1", agent: "claude", status: "running" },
        { id: "s2", agent: "claude", status: "starting" },
      ],
      queuedBySession: { s1: 2 },
      groups: GROUPS,
      usageProviders: usage,
      nowMs: NOW_MS,
      authorized: true,
    });

    expect(report.boundary).toEqual(CAPACITY_INSPECTION_BOUNDARY);
    expect(report.totalActive).toBe(1);
    expect(report.totalQueued).toBe(3);

    const claude = report.options.find((o) => o.agentId === "claude")!;
    expect(claude.state).toBe("busy");
    expect(claude.limitKnown).toBe(true);
    expect(claude.impliesFreeCapacity).toBe(false);
    expect(claude.usedPercent).toBe(42);
    expect(claude.sourceKind).toBe("local_cli_files");
    expect(claude.ageSeconds).toBe(120);
    expect(formatObservationAge(claude.ageSeconds)).toEqual({ kind: "minutes", n: 2 });

    const codex = report.options.find((o) => o.agentId === "codex")!;
    expect(codex.state).toBe("near_limit");
    expect(codex.usedPercent).toBe(86);
    expect(formatObservationAge(codex.ageSeconds)).toEqual({ kind: "just_now", n: 0 });
  });

  it("distinguishes stale, signed-out, changed-account, unsupported, and unknown without ever implying free capacity", () => {
    const staleUsage: UsageProvider[] = [
      {
        id: "claude",
        state: "ok",
        source_mtime: NOW_SEC - (STALE_OBSERVATION_SEC + 120),
        windows: [{ label: "5 hours", used_percent: 10, resets_at: NOW_SEC + 3600 }],
      },
    ];

    // Stale reading drops numeric percent and sets limitKnown=false.
    const staleReport = buildCapacityComparison({
      agents: [AGENTS[0]!],
      sessions: [],
      groups: GROUPS,
      usageProviders: staleUsage,
      nowMs: NOW_MS,
    });
    expect(staleReport.options[0]?.state).toBe("stale");
    expect(staleReport.options[0]?.limitKnown).toBe(false);
    expect(staleReport.options[0]?.usedPercent).toBeNull();
    expect(staleReport.options[0]?.impliesFreeCapacity).toBe(false);

    // Changed account refuses to reuse prior account's usage percent.
    const changedReport = buildCapacityComparison({
      agents: [AGENTS[0]!],
      sessions: [],
      groups: GROUPS,
      lastSeenAccounts: { claude: "personal" },
      usageProviders: [
        {
          id: "claude",
          state: "ok",
          source_mtime: NOW_SEC - 10,
          windows: [{ label: "5 hours", used_percent: 5, resets_at: NOW_SEC + 3600 }],
        },
      ],
      nowMs: NOW_MS,
    });
    expect(changedReport.options[0]?.state).toBe("changed_account");
    expect(changedReport.options[0]?.limitKnown).toBe(false);
    expect(changedReport.options[0]?.usedPercent).toBeNull();

    // Signed out account is explicitly marked signed_out.
    const signedOutReport = buildCapacityComparison({
      agents: [AGENTS[1]!],
      sessions: [],
      groups: GROUPS,
      accountStatus: { "codex:default": { logged_in: false, email: null, plan: null, method: null } },
      nowMs: NOW_MS,
    });
    expect(signedOutReport.options[0]?.state).toBe("signed_out");
    expect(signedOutReport.options[0]?.limitKnown).toBe(false);
    expect(signedOutReport.options[0]?.settingsTarget).toBe("accounts");

    // Disabled/uninstalled agent is marked unsupported; missing usage is marked unknown.
    const mixedReport = buildCapacityComparison({
      agents: AGENTS,
      sessions: [],
      groups: [GROUPS[0]!],
      nowMs: NOW_MS,
    });
    expect(mixedReport.options.find((o) => o.agentId === "claude")?.state).toBe("unknown");
    expect(mixedReport.options.find((o) => o.agentId === "claude")?.limitKnown).toBe(false);
    expect(mixedReport.options.find((o) => o.agentId === "grok")?.state).toBe("unsupported");
  });

  it("detects plan limit from session errors, enforces authorization boundary, and clears tracked accounts on sign-out", () => {
    const limitedReport = buildCapacityComparison({
      agents: [AGENTS[0]!],
      sessions: [
        {
          id: "s-lim",
          agent: "claude",
          status: "failed",
          error: `Claude AI usage limit reached|${NOW_SEC + 1800}`,
        },
      ],
      groups: GROUPS,
      nowMs: NOW_MS,
    });
    expect(limitedReport.options[0]?.state).toBe("limited");
    expect(limitedReport.options[0]?.atLimitLanes).toBe(1);
    expect(limitedReport.options[0]?.resetsAtSec).toBe(NOW_SEC + 1800);

    // Unauthorized workspace redacts account labels and reports unknown fail-closed.
    const unauth = buildCapacityComparison({
      agents: [AGENTS[0]!],
      sessions: [],
      groups: GROUPS,
      nowMs: NOW_MS,
      authorized: false,
    });
    expect(unauth.options[0]?.state).toBe("unknown");
    expect(unauth.options[0]?.accountLabel).toBeNull();
    expect(unauth.options[0]?.limitKnown).toBe(false);

    // Bounded account tracking cleared on deliberate sign-out.
    for (let i = 0; i < MAX_TRACKED_CLI_ACCOUNTS + 4; i += 1) {
      observeCapacityAccount(`cli-${i}`, `acct-${i}`);
    }
    expect(Object.keys(readTrackedCapacityAccounts()).length).toBeLessThanOrEqual(MAX_TRACKED_CLI_ACCOUNTS);
    expect(observeCapacityAccount(`cli-${MAX_TRACKED_CLI_ACCOUNTS + 3}`, "acct-switched")).toBe(
      `acct-${MAX_TRACKED_CLI_ACCOUNTS + 3}`,
    );

    raiseDraftGen();
    announceDraftGen();
    expect(readTrackedCapacityAccounts()).toEqual({});
  });
});
