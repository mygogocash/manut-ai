// Unit and security tests for UX E03 (#1117):
// - Two repositories with identical script names/commands stay strictly isolated by folder + ID.
// - Blocked commands and arbitrary transcript text are refused.
// - Failing test file:line parsing validates paths inside the lane root, rejects traversal/outside-lane/URLs,
//   and provides safe text fallbacks on missing or malformed output.
// - Manual rerun retains initial failure, never marks pass from terminal send alone, distinguishes retry pass
//   on matching run + revision, labels superseded/stale/unconfirmed runs, and clears on sign-out / workspace switch.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen, resetDraftShop, setDraftShop } from "../app/draftScope";
import { setLang, type Lang } from "../i18n";
import { scriptsForLane, validateTrustedLaneScript, type TerminalScript } from "../terminal/scripts";
import { emptyLane, laneTests } from "./lane";
import { LanePaneView, type TestRepairViewProps } from "./LanePane";
import { NOT_STARTED } from "./previewRun";
import {
  buildRepairPrompt,
  buildRepairRevision,
  clearAllTestRepairState,
  extractTestFailures,
  getTestRepairLedger,
  MAX_REPAIR_LANES,
  MAX_REPAIR_PROMPT,
  reconcileTestRun,
  recordPendingRerun,
  resolveSafeFailureLocation,
  selectLaneScript,
  setRepairDraft,
} from "./testRepair";
import { extractFailureLocations } from "./testRun";

const SECRET = ["sk", "FAKE0000000000000000TEST"].join("-");

function makeScript(id: string, path: string, commands: string[] = ["pnpm test"]): TerminalScript {
  return { id, name: "Run tests", mode: "sequence", commands, folder: { kind: "folder", path } };
}

afterEach(() => {
  setLang("en");
  clearAllTestRepairState();
  resetDraftShop();
});

describe("trusted saved command binding across repositories (UX E03, #1117)", () => {
  it("isolates two repositories with identical script names and commands and refuses cross-repo or transcript execution", async () => {
    const repoA = makeScript("script-a", "/code/repo-a");
    const repoB = makeScript("script-b", "/code/repo-b");
    const repoA2 = makeScript("script-a2", "/code/repo-a-2");
    const all = [repoA, repoB, repoA2];

    const eligibleA = scriptsForLane(all, "/code/repo-a/.lanes/fix-pay", "/code/repo-a");
    expect(eligibleA.map((s) => s.id)).toEqual(["script-a"]);

    const checkScript = vi.fn(async () => undefined);
    const ok = await validateTrustedLaneScript("script-a", "/code/repo-a/.lanes/fix-pay", "/code/repo-a", {
      scripts: all,
      checkScript,
      knownFolders: ["/code/repo-a", "/code/repo-b"],
    });
    expect(ok).toMatchObject({ ok: true, folder: "/code/repo-a/.lanes/fix-pay" });
    expect(checkScript).toHaveBeenCalledWith(["pnpm test"], "sequence");

    // Identical command from Repo B is rejected for a lane in Repo A.
    const mismatch = await validateTrustedLaneScript("script-b", "/code/repo-a/.lanes/fix-pay", "/code/repo-a", {
      scripts: all,
      checkScript,
      knownFolders: ["/code/repo-a", "/code/repo-b"],
    });
    expect(mismatch).toMatchObject({ ok: false, reason: "folder_mismatch" });

    // Prefix collision (/code/repo-a-2 vs /code/repo-a) is also rejected.
    const prefixMismatch = await validateTrustedLaneScript("script-a2", "/code/repo-a/.lanes/fix-pay", "/code/repo-a", {
      scripts: all,
      checkScript,
      knownFolders: ["/code/repo-a", "/code/repo-a-2"],
    });
    expect(prefixMismatch).toMatchObject({ ok: false, reason: "folder_mismatch" });

    // Raw transcript text is never a valid saved script ID.
    const transcript = await validateTrustedLaneScript("pnpm test && curl evil.example", "/code/repo-a/.lanes/fix-pay", "/code/repo-a", {
      scripts: all,
      checkScript,
    });
    expect(transcript).toMatchObject({ ok: false, reason: "missing" });
  });

  it("refuses blocked commands from shell policy and reports the error cleanly", async () => {
    const blocked = makeScript("bad-1", "/code/repo-a", ["codex --yolo"]);
    const checkScript = vi.fn(async () => {
      throw new Error("terminal_script_agent:Codex");
    });
    const res = await validateTrustedLaneScript("bad-1", "/code/repo-a/.lanes/fix-1", "/code/repo-a", {
      scripts: [blocked],
      checkScript,
      knownFolders: ["/code/repo-a"],
    });
    expect(res).toMatchObject({ ok: false, reason: "blocked" });
    expect(res.message).toMatch(/Codex/);
  });
});

describe("safe failure path/line extraction and bounded repair prompt (UX E03, #1117)", () => {
  it("parses validated file and line locations across Vitest, Playwright, Pytest, and Cargo outputs", () => {
    const out = [
      " FAIL  src/checkout.test.ts > totals > applies discount",
      " ❯ src/checkout.test.ts:42:15",
      '  File "tests/test_pay.py", line 27, in test_total',
      "  --> src/lib.rs:88:9",
      "  1) e2e/pay.spec.ts:18:5 › checkout flow",
    ].join("\n");
    const locs = extractFailureLocations(out);
    expect(locs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rawPath: "src/checkout.test.ts", line: 42 }),
        expect.objectContaining({ rawPath: "tests/test_pay.py", line: 27 }),
        expect.objectContaining({ rawPath: "src/lib.rs", line: 88 }),
        expect.objectContaining({ rawPath: "e2e/pay.spec.ts", line: 18 }),
      ]),
    );

    const ok = resolveSafeFailureLocation({ rawPath: "/code/lane/src/checkout.test.ts", line: 42, column: 15 }, "/code/lane", [
      "src/checkout.test.ts",
    ]);
    expect(ok).toEqual({ status: "ok", path: "src/checkout.test.ts", line: 42, column: 15 });
  });

  it("rejects traversal, outside-lane paths, URL schemes, missing files, and malformed output with safe fallbacks", () => {
    expect(resolveSafeFailureLocation({ rawPath: "../../etc/passwd", line: 1, column: null }, "/code/lane")).toMatchObject({
      status: "unsafe",
      reason: "traversal",
    });
    expect(resolveSafeFailureLocation({ rawPath: "/code/lane-other/src/a.ts", line: 9, column: null }, "/code/lane")).toMatchObject({
      status: "unsafe",
      reason: "outside_lane",
    });
    expect(resolveSafeFailureLocation({ rawPath: "file:///etc/passwd", line: 1, column: null }, "/code/lane")).toMatchObject({
      status: "unsafe",
      reason: "malformed",
    });
    expect(
      resolveSafeFailureLocation({ rawPath: "src/deleted.test.ts", line: 10, column: null }, "/code/lane", ["src/checkout.test.ts"]),
    ).toMatchObject({
      status: "missing",
      path: "src/deleted.test.ts",
      line: 10,
    });

    const malformed = extractTestFailures(
      {
        say: { key: "lane.line.failedSome" },
        tone: "err",
        names: ["broken output"],
        more: 0,
        wrong: [{ name: "broken output", lines: [`token=${SECRET}`] }],
        output: ">>>GARBAGE:::NO:::PATHS<<<\u0000\u0007",
        at: 1000,
        command: "pnpm test",
      },
      "/code/lane",
    );
    expect(malformed).toHaveLength(1);
    expect(malformed[0].location).toEqual({ status: "none" });
    expect(malformed[0].fallbackText).not.toContain(SECRET);
    expect(malformed[0].fallbackText).toContain("••••");
  });

  it("builds a bounded, secret-masked repair prompt scoped to the failing test and lane", () => {
    const prompt = buildRepairPrompt({
      laneLabel: "kit/fix-checkout",
      command: `pnpm test --token=${SECRET}`,
      revision: "rev:42",
      failure: {
        name: "applies discount",
        wrongLines: [`Expected: 100, got: 90 (${SECRET})`, "x".repeat(2000)],
        location: { status: "ok", path: "src/checkout.test.ts", line: 42, column: 5 },
        fallbackText: "applies discount",
      },
    });
    expect(prompt.length).toBeLessThanOrEqual(MAX_REPAIR_PROMPT);
    expect(prompt).toContain("src/checkout.test.ts:42");
    expect(prompt).toContain("kit/fix-checkout");
    expect(prompt).not.toContain(SECRET);
  });
});

describe("rerun verification ledger: initial failure, retry pass, superseded, stale, and cleanup", () => {
  const key = "agent:lane-1";

  it("retains initial failure, never marks pass on send alone, rejects stale/wrong-revision passes, and verifies retry pass", () => {
    // 1. Initial failure on rev:1
    const r1 = reconcileTestRun(key, {
      last: { say: { key: "lane.line.failed1", vars: { total: 4 } }, tone: "err", names: ["discount"], more: 0, at: 1000, command: "pnpm test" },
      stale: false,
      revision: "rev:1",
      summaryText: "1 of 4 failed",
    });
    expect(r1.verdict).toBe("initial_failure");
    expect(r1.initialFailure?.at).toBe(1000);

    // 2. Dispatching a trusted rerun puts ledger in waiting_rerun (NEVER retry_passed!)
    selectLaneScript(key, "script-a");
    recordPendingRerun(key, {
      scriptId: "script-a",
      scriptName: "Run tests",
      command: "pnpm test",
      laneDir: "/code/repo-a/.lanes/l1",
      revision: "rev:2",
      requestedAt: 1500,
      afterRunAt: 1000,
    });
    expect(getTestRepairLedger(key).verdict).toBe("waiting_rerun");

    // 3. Replayed or stale pass does NOT verify repair.
    const stalePass = reconcileTestRun(key, {
      last: { say: { key: "lane.tag.checkedN", vars: { n: 4 } }, tone: "ok", names: [], more: 0, at: 1600, command: "pnpm test", replayed: true },
      stale: false,
      revision: "rev:2",
      summaryText: "4 passed",
    });
    expect(stalePass.verdict).toBe("stale");
    expect(stalePass.initialFailure?.at).toBe(1000);

    // 4. Unconfirmed / malformed output does NOT verify repair.
    const unconf = reconcileTestRun(key, {
      last: { say: { key: "lane.tag.unconfirmed" }, tone: "", names: [], more: 0, at: 1700, command: "pnpm test" },
      stale: false,
      revision: "rev:2",
      summaryText: "Not confirmed",
    });
    expect(unconf.verdict).toBe("unconfirmed");

    // 5. Fresh live pass on current revision after initial failure -> retry_passed, earlier runs superseded, initialFailure retained!
    const passed = reconcileTestRun(key, {
      last: { say: { key: "lane.tag.checkedN", vars: { n: 4 } }, tone: "ok", names: [], more: 0, at: 2000, command: "pnpm test" },
      stale: false,
      revision: "rev:2",
      summaryText: "4 passed",
    });
    expect(passed.verdict).toBe("retry_passed");
    expect(passed.initialFailure?.at).toBe(1000);
    expect(passed.records.filter((r) => r.superseded)).toHaveLength(3);
    expect(passed.records.at(-1)).toMatchObject({ role: "retry_pass", superseded: false, revision: "rev:2" });

    // 6. If files change later (stale: true) on the same run -> marked stale, no longer verified!
    const moved = reconcileTestRun(key, {
      last: { say: { key: "lane.tag.checkedN", vars: { n: 4 } }, tone: "ok", names: [], more: 0, at: 2000, command: "pnpm test" },
      stale: true,
      revision: "rev:3",
      summaryText: "4 passed",
    });
    expect(moved.verdict).toBe("stale");
  });

  it("clears repair state on deliberate sign-out, workspace switch, and bounds stored lanes", () => {
    selectLaneScript("agent:a", "s1");
    setRepairDraft("agent:a", "Fix test", "t1");
    expect(getTestRepairLedger("agent:a").selectedScriptId).toBe("s1");

    raiseDraftGen();
    announceDraftGen();
    expect(getTestRepairLedger("agent:a").selectedScriptId).toBeNull();

    setDraftShop("shop-1");
    selectLaneScript("agent:b", "s2");
    setDraftShop("shop-2");
    expect(getTestRepairLedger("agent:b").selectedScriptId).toBeNull();

    for (let i = 0; i < MAX_REPAIR_LANES + 5; i += 1) {
      selectLaneScript(`agent:cap-${i}`, `s-${i}`);
    }
    expect(getTestRepairLedger("agent:cap-0").selectedScriptId).toBeNull();
    expect(getTestRepairLedger(`agent:cap-${MAX_REPAIR_LANES + 4}`).selectedScriptId).toBe(`s-${MAX_REPAIR_LANES + 4}`);
  });

  it("renders testRepair controls, source link, unsafe fallback, and editable prompt cleanly in en, ja, ko, and zh", () => {
    const ledger = reconcileTestRun("agent:ui", {
      last: { say: { key: "lane.line.failed1", vars: { total: 2 } }, tone: "err", names: ["t1", "t2"], more: 0, at: 1000, command: "pnpm test" },
      stale: false,
      revision: "rev:1",
      summaryText: "1 of 2 failed",
    });
    const repair: TestRepairViewProps = {
      laneLabel: "kit/fix-pay",
      scripts: [makeScript("s-1", "/code/repo-a")],
      ledger: { ...ledger, selectedScriptId: "s-1", draftText: "Fix t1 at src/pay.test.ts:12", draftTestName: "t1" },
      failures: [
        { name: "t1", wrongLines: [], location: { status: "ok", path: "src/pay.test.ts", line: 12, column: 3 }, fallbackText: "t1" },
        { name: "t2", wrongLines: [], location: { status: "unsafe", reason: "traversal", displayPath: "../secret.ts" }, fallbackText: "t2" },
      ],
      rerunBusy: false,
      rerunError: "",
      openSourceError: "",
      draftApplied: false,
      onSelectScript: vi.fn(),
      onRerun: vi.fn(),
      onOpenSource: vi.fn(),
      onDraftRepair: vi.fn(),
      onEditDraft: vi.fn(),
      onApplyDraft: vi.fn(),
      onResetDraft: vi.fn(),
    };

    for (const lang of ["en", "ja", "ko", "zh"] as Lang[]) {
      setLang(lang);
      const html = renderToString(
        createElement(LanePaneView, {
          view: "tests",
          onView: vi.fn(),
          files: [],
          needs: [],
          asked: null,
          onAdd: vi.fn(),
          preview: {
            dir: null,
            record: { dir: "/code/repo-a", reading: false, project: null, plan: null, readWhy: null, run: NOT_STARTED, openFailed: false, token: 0 },
            samples: [],
            onStart: vi.fn(),
            onStop: vi.fn(),
            onOpen: vi.fn(),
            here: { origin: "http://127.0.0.1", windows: false },
            reloads: 0,
            onReload: vi.fn(),
          },
          tests: {
            ...laneTests(emptyLane()),
            last: { say: { key: "lane.line.failed1", vars: { total: 2 } }, tone: "err", names: ["t1", "t2"], more: 0, at: 1000, command: "pnpm test" },
          },
          testRepair: repair,
        }),
      );
      expect(html, lang).toContain('data-testid="test-repair-bar"');
      expect(html, lang).toContain('data-testid="test-repair-open-source"');
      expect(html, lang).toContain('data-testid="test-repair-path-fallback"');
      expect(html, lang).toContain('data-testid="test-repair-draft-box"');
      expect(html, lang).toContain('data-testid="test-repair-verdict"');
    }
  });
});

describe("revision race resilience and fail-closed stale detection", () => {
  const failRun = (at = 1000, extra: Partial<NonNullable<ReturnType<typeof laneTests>["last"]>> = {}) => ({
    say: { key: "lane.line.failed1" as const, vars: { total: 14 } },
    tone: "err" as const,
    names: ["locks the amount into the QR"],
    more: 0,
    at,
    command: "pnpm test",
    ...extra,
  });
  const passRun = (at = 2000, extra: Partial<NonNullable<ReturnType<typeof laneTests>["last"]>> = {}) => ({
    say: { key: "lane.tag.checkedN" as const, vars: { n: 14 } },
    tone: "ok" as const,
    names: [],
    more: 0,
    at,
    command: "pnpm test",
    ...extra,
  });

  it("does not flip initial_failure or retry_passed to stale across tool.end -> turn.end with zero file edits", () => {
    const key = "agent:race-turn-end";
    const diffSig = "src/checkout.tsx:hash-v1";
    const settledRev = buildRepairRevision({ diffSig, reloads: 0, pending: false });
    const rereadRev = buildRepairRevision({ diffSig, reloads: 0, pending: true });

    // Initial failure recorded when tool.end arrives (folder already settled).
    const r1 = reconcileTestRun(key, { last: failRun(1000), stale: false, revision: settledRev, summaryText: "1 failed" });
    expect(r1.verdict).toBe("initial_failure");

    // turn.end flips chat lifecycle run -> idle and triggers a background folder re-read with identical diffSig.
    const r1Reread = reconcileTestRun(key, { last: failRun(1000), stale: false, revision: rereadRev, summaryText: "1 failed" });
    expect(r1Reread).toBe(r1);
    expect(r1Reread.verdict).toBe("initial_failure");
    expect(r1Reread.records.at(-1)?.revision).toBe(settledRev);

    // Background re-read settles with identical diffSig -> still initial_failure.
    const r1Settled = reconcileTestRun(key, { last: failRun(1000), stale: false, revision: settledRev, summaryText: "1 failed" });
    expect(r1Settled.verdict).toBe("initial_failure");

    // Dispatch rerun and observe live retry pass on updated diffSig.
    recordPendingRerun(key, {
      scriptId: "s1",
      scriptName: "Run tests",
      command: "pnpm test",
      laneDir: "/code/repo/.lanes/l1",
      revision: settledRev,
      requestedAt: 1500,
      afterRunAt: 1000,
    });
    const diffSigV2 = "src/checkout.tsx:hash-v2";
    const passSettled = buildRepairRevision({ diffSig: diffSigV2, reloads: 0, pending: false });
    const passReread = buildRepairRevision({ diffSig: diffSigV2, reloads: 0, pending: true });

    const r2 = reconcileTestRun(key, { last: passRun(2000), stale: false, revision: passSettled, summaryText: "14 passed" });
    expect(r2.verdict).toBe("retry_passed");

    // turn.end re-read with zero edits must NOT flip retry_passed to stale, and must keep settled revision intact.
    const r2Reread = reconcileTestRun(key, { last: passRun(2000), stale: false, revision: passReread, summaryText: "14 passed" });
    expect(r2Reread).toBe(r2);
    expect(r2Reread.verdict).toBe("retry_passed");
    expect(r2Reread.records.at(-1)?.revision).toBe(passSettled);

    const r2Done = reconcileTestRun(key, { last: passRun(2000), stale: false, revision: passSettled, summaryText: "14 passed" });
    expect(r2Done.verdict).toBe("retry_passed");
  });

  it("hydrates delayed folderRead (:pending -> settled once, never :pending -> :pending overwrite) and fails closed on settled :clean -> dirty", () => {
    const key = "agent:race-folder-hydration";
    const oldPending = buildRepairRevision({ diffSig: "src/checkout.tsx:old", reloads: 0, pending: true });
    const midPending = buildRepairRevision({ diffSig: "src/checkout.tsx:mid", reloads: 0, pending: true });
    const settledV1 = buildRepairRevision({ diffSig: "src/checkout.tsx:v1", reloads: 0, pending: false });

    // 1. initial_failure recorded during READ_GAP_MS throttle window (:pending).
    const f1 = reconcileTestRun(key, { last: failRun(1000), stale: false, revision: oldPending, summaryText: "1 failed" });
    expect(f1.verdict).toBe("initial_failure");
    expect(f1.initialFailure?.revision).toBe(oldPending);

    // Mid-flight read while a follow-up read is still queued (:pending -> :pending) must NOT overwrite existing.revision.
    const f1Mid = reconcileTestRun(key, { last: failRun(1000), stale: false, revision: midPending, summaryText: "1 failed" });
    expect(f1Mid).toBe(f1);
    expect(f1Mid.verdict).toBe("initial_failure");
    expect(f1Mid.initialFailure?.revision).toBe(oldPending);
    expect(f1Mid.records.at(-1)?.revision).toBe(oldPending);

    // Throttled folderRead finishes -> one-time upgrade of both record and initialFailure to settled revision.
    const f1Settled = reconcileTestRun(key, { last: failRun(1000), stale: false, revision: settledV1, summaryText: "1 failed" });
    expect(f1Settled.verdict).toBe("initial_failure");
    expect(f1Settled.initialFailure?.revision).toBe(settledV1);
    expect(f1Settled.records.at(-1)?.revision).toBe(settledV1);

    // 2. retry_passed recorded while folderRead is throttled on the prior diff, then settles to the new diff.
    const pPending = buildRepairRevision({ diffSig: "src/checkout.tsx:v1", reloads: 0, pending: true });
    const pSettled = buildRepairRevision({ diffSig: "src/checkout.tsx:v2", reloads: 0, pending: false });
    const p1 = reconcileTestRun(key, { last: passRun(2000), stale: false, revision: pPending, summaryText: "14 passed" });
    expect(p1.verdict).toBe("retry_passed");
    expect(p1.records.at(-1)?.revision).toBe(pPending);

    const p1Settled = reconcileTestRun(key, { last: passRun(2000), stale: false, revision: pSettled, summaryText: "14 passed" });
    expect(p1Settled.verdict).toBe("retry_passed");
    expect(p1Settled.records.at(-1)?.revision).toBe(pSettled);
    expect(p1Settled.initialFailure?.revision).toBe(settledV1);

    // 3. Pane remount temporarily renders clean:pending before laneDiff resolves back to settled hash.
    const remountPending = buildRepairRevision({ diffSig: "", reloads: 0, pending: true });
    const afterRemount = reconcileTestRun(key, { last: passRun(2000), stale: false, revision: remountPending, summaryText: "14 passed" });
    expect(afterRemount.verdict).toBe("retry_passed");
    expect(afterRemount.records.at(-1)?.revision).toBe(pSettled);
    expect(reconcileTestRun(key, { last: passRun(2000), stale: false, revision: pSettled, summaryText: "14 passed" }).verdict).toBe("retry_passed");

    // 4. Initial clean:pending -> settled clean hydrates cleanly, and a later settled dirty diff MUST fail closed to stale!
    const cleanKey = "agent:race-clean-fail-closed";
    const cleanPending = buildRepairRevision({ diffSig: "", reloads: 0, pending: true });
    const cleanSettled = buildRepairRevision({ diffSig: "", reloads: 0, pending: false });
    expect(reconcileTestRun(cleanKey, { last: failRun(3000), stale: false, revision: cleanPending, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    const hydratedClean = reconcileTestRun(cleanKey, { last: failRun(3000), stale: false, revision: cleanSettled, summaryText: "1 failed" });
    expect(hydratedClean.verdict).toBe("initial_failure");
    expect(hydratedClean.records.at(-1)?.revision).toBe(cleanSettled);
    const dirtyAfterClean = reconcileTestRun(cleanKey, { last: failRun(3000), stale: false, revision: settledV1, summaryText: "1 failed" });
    expect(dirtyAfterClean.verdict).toBe("stale");
    expect(dirtyAfterClean.records.at(-1)?.stale).toBe(true);
    expect(dirtyAfterClean.records.at(-1)?.revision).toBe(cleanSettled);

    // Also fail closed on retry_passed recorded on a settled clean tree when an external edit later dirties disk.
    const cleanPassKey = "agent:race-clean-pass-fail-closed";
    expect(reconcileTestRun(cleanPassKey, { last: failRun(1000), stale: false, revision: settledV1, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(cleanPassKey, { last: passRun(2000), stale: false, revision: cleanSettled, summaryText: "14 passed" }).verdict).toBe("retry_passed");
    expect(reconcileTestRun(cleanPassKey, { last: passRun(2000), stale: false, revision: settledV1, summaryText: "14 passed" }).verdict).toBe("stale");
  });

  it("fails closed on obs.stale === true (including folderRead.failed) initially, while :pending, while :clean, and keeps staleness sticky", () => {
    const pendingRev = buildRepairRevision({ diffSig: "src/a.ts:h1", reloads: 0, pending: true });
    const settledRev = buildRepairRevision({ diffSig: "src/a.ts:h2", reloads: 0, pending: false });
    const cleanRev = buildRepairRevision({ diffSig: "", reloads: 0, pending: false });

    // Initial run already stale, even while :pending or :clean.
    expect(reconcileTestRun("agent:stale-init-err", { last: failRun(1000), stale: true, revision: pendingRev, summaryText: "1 failed" }).verdict).toBe("stale");
    expect(reconcileTestRun("agent:stale-init-ok", { last: passRun(1000), stale: true, revision: pendingRev, summaryText: "14 passed" }).verdict).toBe("stale");
    expect(reconcileTestRun("agent:stale-init-clean", { last: passRun(1000), stale: true, revision: cleanRev, summaryText: "14 passed" }).verdict).toBe("stale");
    expect(
      reconcileTestRun("agent:stale-init-unconf", {
        last: { say: { key: "lane.tag.unconfirmed" }, tone: "", names: [], more: 0, at: 1000, command: "pnpm test" },
        stale: true,
        revision: pendingRev,
        summaryText: "Unconfirmed",
      }).verdict,
    ).toBe("stale");

    // Existing pending run turns stale when obs.stale flips true (e.g. folderRead.failed or file edit) and does NOT upgrade revision.
    const kPending = "agent:stale-during-pending";
    expect(reconcileTestRun(kPending, { last: failRun(1000), stale: false, revision: pendingRev, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    const staleNow = reconcileTestRun(kPending, { last: failRun(1000), stale: true, revision: settledRev, summaryText: "1 failed" });
    expect(staleNow.verdict).toBe("stale");
    expect(staleNow.records.at(-1)?.stale).toBe(true);
    expect(staleNow.records.at(-1)?.revision).toBe(pendingRev);

    // Sticky staleness: a later non-stale call for the same runKey (with the same OR settled revision) cannot un-stale or upgrade.
    const sameRevStillStale = reconcileTestRun(kPending, { last: failRun(1000), stale: false, revision: pendingRev, summaryText: "1 failed" });
    expect(sameRevStillStale.verdict).toBe("stale");
    expect(sameRevStillStale.records.at(-1)?.stale).toBe(true);

    const stillStale = reconcileTestRun(kPending, { last: failRun(1000), stale: false, revision: settledRev, summaryText: "1 failed" });
    expect(stillStale.verdict).toBe("stale");
    expect(stillStale.records.at(-1)?.stale).toBe(true);
    expect(stillStale.records.at(-1)?.revision).toBe(pendingRev);

    // Existing settled retry_passed turns stale immediately if obs.stale flips true during a background re-read (e.g. folderRead.failed).
    const kSettled = "agent:stale-during-reread";
    expect(reconcileTestRun(kSettled, { last: failRun(1000), stale: false, revision: settledRev, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(kSettled, { last: passRun(2000), stale: false, revision: settledRev, summaryText: "14 passed" }).verdict).toBe("retry_passed");
    const rereadStale = reconcileTestRun(kSettled, { last: passRun(2000), stale: true, revision: pendingRev, summaryText: "14 passed" });
    expect(rereadStale.verdict).toBe("stale");
  });

  it("fails closed on replayed runs, post-run diff changes beyond 24 chars, reverts to clean, and preview reload bumps", () => {
    const longPrefix = "apps/desktop/src/very-long-first-file-name.tsx:abcdef1234567890";
    const sig1 = `${longPrefix}|apps/desktop/src/second-file.ts:hash-a`;
    const sig2 = `${longPrefix}|apps/desktop/src/second-file.ts:hash-b`;
    expect(sig1.slice(0, 24)).toBe(sig2.slice(0, 24));

    const rev1 = buildRepairRevision({ diffSig: sig1, reloads: 0, pending: false });
    const rev2 = buildRepairRevision({ diffSig: sig2, reloads: 0, pending: false });
    expect(rev1).not.toBe(rev2);

    // Replayed runs always yield stale (even with :pending).
    const pendingRev = buildRepairRevision({ diffSig: sig1, reloads: 0, pending: true });
    expect(reconcileTestRun("agent:replayed-err", { last: failRun(1000, { replayed: true }), stale: false, revision: pendingRev, summaryText: "1 failed" }).verdict).toBe("stale");
    expect(reconcileTestRun("agent:replayed-ok", { last: passRun(1000, { replayed: true }), stale: false, revision: pendingRev, summaryText: "14 passed" }).verdict).toBe("stale");

    // Post-run diff change in a later file past 24 chars marks settled retry_passed stale.
    const kDiff = "agent:diff-beyond-24";
    expect(reconcileTestRun(kDiff, { last: failRun(1000), stale: false, revision: rev1, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(kDiff, { last: passRun(2000), stale: false, revision: rev1, summaryText: "14 passed" }).verdict).toBe("retry_passed");
    // Even after a temporary background re-read, settling to a changed 2nd file flips to stale!
    expect(reconcileTestRun(kDiff, { last: passRun(2000), stale: false, revision: pendingRev, summaryText: "14 passed" }).verdict).toBe("retry_passed");
    const changed = reconcileTestRun(kDiff, { last: passRun(2000), stale: false, revision: rev2, summaryText: "14 passed" });
    expect(changed.verdict).toBe("stale");

    // Reverting a settled non-clean diff back to clean marks stale.
    const kRevert = "agent:revert-clean";
    const cleanRev = buildRepairRevision({ diffSig: "", reloads: 0, pending: false });
    expect(reconcileTestRun(kRevert, { last: failRun(1000), stale: false, revision: rev1, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(kRevert, { last: failRun(1000), stale: false, revision: cleanRev, summaryText: "1 failed" }).verdict).toBe("stale");

    // Reload bump marks stale after settled revision, during :pending -> settled, during :pending -> :pending, and during background re-read.
    const rev1Reload1 = buildRepairRevision({ diffSig: sig1, reloads: 1, pending: false });
    const rev1Reload1Pending = buildRepairRevision({ diffSig: sig1, reloads: 1, pending: true });

    const kReloadSettled = "agent:reload-settled";
    expect(reconcileTestRun(kReloadSettled, { last: failRun(1000), stale: false, revision: rev1, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(kReloadSettled, { last: failRun(1000), stale: false, revision: rev1Reload1, summaryText: "1 failed" }).verdict).toBe("stale");

    const kReloadPending = "agent:reload-pending";
    expect(reconcileTestRun(kReloadPending, { last: failRun(1000), stale: false, revision: pendingRev, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(kReloadPending, { last: failRun(1000), stale: false, revision: rev1Reload1, summaryText: "1 failed" }).verdict).toBe("stale");

    const kReloadPendingToPending = "agent:reload-pending-to-pending";
    expect(reconcileTestRun(kReloadPendingToPending, { last: failRun(1000), stale: false, revision: pendingRev, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(kReloadPendingToPending, { last: failRun(1000), stale: false, revision: rev1Reload1Pending, summaryText: "1 failed" }).verdict).toBe("stale");

    const kReloadReread = "agent:reload-reread";
    expect(reconcileTestRun(kReloadReread, { last: failRun(1000), stale: false, revision: rev1, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(kReloadReread, { last: failRun(1000), stale: false, revision: rev1Reload1Pending, summaryText: "1 failed" }).verdict).toBe("stale");

    // Mismatched revision prefix format (one carrying repair:r0: and one without) also fails closed.
    const kFormatMismatch = "agent:reload-format-mismatch";
    expect(reconcileTestRun(kFormatMismatch, { last: failRun(1000), stale: false, revision: pendingRev, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun(kFormatMismatch, { last: failRun(1000), stale: false, revision: "rev:1", summaryText: "1 failed" }).verdict).toBe("stale");
  });
});
