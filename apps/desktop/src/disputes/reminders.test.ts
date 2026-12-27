// @vitest-environment jsdom
// Unit tests for S4 dispute reminders, Notify me setting, in-flight cancellation, receipt retention on mark failure,
// single-case freshness reads, role-sync failure propagation, sign-out suspension, and zero network calls (item 390).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { showOutside } from "../lib/notify";
import { HttpHost, POLL_MS } from "../runtime/http/host";
import { HttpRuntime } from "../runtime/http/index";
import { ApiSession } from "../runtime/http/session";
import {
  fakeApi,
  memoryVault,
  ORIGIN,
  serveShops,
  SHOP_A,
  SHOP_B,
  storedSession,
  T0,
  tokens,
} from "../runtime/http/testkit";
import { getStore, setNotifyEnabled } from "../state/store";
import { HOUR_MS, parseBangkokTime } from "./deadlines";
import {
  beginDisputeSession,
  buildDisputeRoleEntries,
  isDisputeSessionShut,
  MockDisputesHost,
  nextDisputeRoleSyncSeq,
  observeDisputeShops,
  resetDisputeRoleSyncCache,
  resetDisputeSessionForTest,
  resolveDisputeScope,
  retryPendingDisputeClear,
  setDisputesHostForTest,
  shutDisputeSession,
  syncDisputeRoles,
  TauriDisputesHost,
  type DisputesHost,
} from "./host";
import {
  clearDisputeSessionState,
  DisputeReminderEngine,
  formatReminderWords,
  planCaseReminder,
  startDisputeReminders,
  stopDisputeRemindersForTest,
  type ReminderNotifier,
} from "./reminders";
import type { DisputeCase, DisputeCaseInput, DisputeListResult } from "./types";

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function sampleInput(over: Partial<DisputeCaseInput> = {}): DisputeCaseInput {
  return {
    marketplace: "shopee",
    step: "shopee_return_decision",
    orderNumber: "SHP-SECRET-998877",
    reason: "wrong_item",
    requestAt: "2026-12-26T09:00",
    noticeAt: null,
    refundAt: null,
    returnSentAt: null,
    returnArrivedAt: "2026-12-26T10:00",
    staffAskedAt: null,
    manualDeadline: null,
    outcome: "open",
    amountSatang: 50_000,
    notes: "Canary buyer Somchai 089-555-0199",
    ...over,
  };
}

async function hostWithOwners(workspaces: readonly string[]): Promise<MockDisputesHost> {
  const host = new MockDisputesHost({});
  await host.syncRoles(
    workspaces.map((workspace) => ({ workspace, role: "owner" as const })),
    true,
    nextDisputeRoleSyncSeq(),
  );
  return host;
}

describe("dispute reminders, role sync, and sign-out suspension", () => {
  beforeEach(() => {
    setLang("en");
    localStorage.clear();
    sessionStorage.clear();
    resetDisputeSessionForTest();
  });

  afterEach(() => {
    stopDisputeRemindersForTest();
    resetDisputeRoleSyncCache();
    resetDisputeSessionForTest();
    setDisputesHostForTest(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reminds once at creation, once at 24h left, and once at 6h left, using single-case get() for freshness and never leaking order number", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("S4 must make zero network requests");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const host = await hostWithOwners(["ws-1"]);
    await host.save("ws-1", "owner", sampleInput());
    // Effective deadline: 2026-12-28 10:00 Bangkok.
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    let clock = deadlineMs - 40 * HOUR_MS; // 40h left

    const delivered: { title: string; body: string; buckets: readonly string[] }[] = [];
    const notifier: ReminderNotifier = {
      async send(plan, words, _open, stillValid) {
        if (stillValid && !(await stillValid())) return false;
        delivered.push({ title: words.title, body: words.body, buckets: plan.bucketsToMark });
        return true;
      },
    };
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier,
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    host.control.calls.length = 0;
    // 1. At 40h left: reminds at once ("now") with ONE workspace list and targeted get() calls.
    expect(await engine.checkOnce()).toBe(1);
    expect(host.control.calls.filter((c) => c.op === "list")).toHaveLength(1);
    expect(host.control.calls.filter((c) => c.op === "get").length).toBeGreaterThanOrEqual(1);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].buckets).toEqual(["now"]);
    expect(delivered[0].title).toContain("Shopee");
    expect(delivered[0].body).toContain("Shopee");
    expect(delivered[0].title).not.toContain("SHP-SECRET-998877");
    expect(delivered[0].body).not.toContain("SHP-SECRET-998877");
    expect(delivered[0].body).not.toContain("Somchai");
    expect(delivered[0].body).not.toContain("089-555-0199");

    // Repeating at 39h left does nothing (idempotent second delivery).
    clock = deadlineMs - 39 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);
    expect(delivered).toHaveLength(1);

    // 2. At 23h left: reminds once for 24h bucket.
    clock = deadlineMs - 23 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1].buckets).toEqual(["24h"]);
    expect(delivered[1].body).toContain("23h");

    // Another tick at 20h left does nothing.
    clock = deadlineMs - 20 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);

    // 3. At 5h left: reminds once for 6h bucket.
    clock = deadlineMs - 5 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(3);
    expect(delivered[2].buckets).toEqual(["6h"]);
    expect(delivered[2].body).toContain("5h");

    // Another tick at 1h left or past due does nothing (all 3 buckets already delivered for this deadline).
    clock = deadlineMs - 1 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);
    clock = deadlineMs + 2 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("respects the Notify me setting and keeps buckets pending for catch-up when re-enabled", async () => {
    const shown: { title: string; body: string }[] = [];
    class FakeNotification {
      static permission = "granted";
      onclick: (() => void) | null = null;
      constructor(title: string, opts?: { body?: string }) {
        shown.push({ title, body: opts?.body ?? "" });
      }
      close() {}
    }
    vi.stubGlobal("Notification", FakeNotification);

    const host = await hostWithOwners(["ws-1"]);
    await host.save("ws-1", "owner", sampleInput());
    // 14:00 Bangkok (outside 22:00-08:00 quiet hours) with 20h left.
    const clock = parseBangkokTime("2026-12-27T14:00")!;
    vi.spyOn(Date, "now").mockReturnValue(clock);

    const engine = new DisputeReminderEngine({
      host: () => host,
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    // Turn "Notify me" off: defaultNotifier must return false without showing or marking buckets.
    setNotifyEnabled(false);
    expect(await engine.checkOnce()).toBe(0);
    expect(shown).toHaveLength(0);
    expect((await host.list("ws-1", "owner")).cases[0].reminded.buckets).toEqual([]);

    // Re-enable "Notify me": catch-up sends ONE notification and marks the due buckets.
    setNotifyEnabled(true);
    expect(await engine.checkOnce()).toBe(1);
    expect(shown).toHaveLength(1);
    expect(shown[0].title).toContain("Shopee");
    expect((await host.list("ws-1", "owner")).cases[0].reminded.buckets).toEqual(["now", "24h"]);
  });

  it("carries cancellation through showOutside async waits so a case closed or signed out in flight never notifies", async () => {
    const shown: string[] = [];
    class FakeNotification {
      static permission = "granted";
      onclick: (() => void) | null = null;
      constructor(title: string) {
        shown.push(title);
      }
      close() {}
    }
    vi.stubGlobal("Notification", FakeNotification);

    // Hold stillValid on a deferred signal so we can close the case during the async wait before OS display.
    const host = await hostWithOwners(["ws-1"]);
    const saved = await host.save("ws-1", "owner", sampleInput());
    const clock = parseBangkokTime("2026-12-27T14:00")!;
    vi.spyOn(Date, "now").mockReturnValue(clock);

    const waitInsideSend = deferred();
    const sendStarted = deferred();
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(plan, words, open, stillValid) {
          sendStarted.resolve();
          await waitInsideSend.promise;
          return showOutside(
            { kind: "notice", title: words.title, body: words.body },
            { open },
            `manut:dispute:${plan.caseId}`,
            false,
            1,
            stillValid,
          );
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    const checking = engine.checkOnce();
    await sendStarted.promise;
    // Close the case while notification permission/setup is in flight.
    await host.save("ws-1", "owner", sampleInput({ id: saved.id, outcome: "won" }));
    waitInsideSend.resolve();
    expect(await checking).toBe(0);
    expect(shown).toEqual([]);

    // Also verify sign-out during the wait aborts display cleanly.
    const saved2 = await host.save("ws-1", "owner", sampleInput({ orderNumber: "SHP-SIGNOUT-RACE" }));
    const wait2 = deferred();
    const started2 = deferred();
    const engine2 = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(plan, words, open, stillValid) {
          started2.resolve();
          await wait2.promise;
          return showOutside(
            { kind: "notice", title: words.title, body: words.body },
            { open },
            `manut:dispute:${plan.caseId}`,
            false,
            1,
            stillValid,
          );
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    const checking2 = engine2.checkOnce();
    await started2.promise;
    await shutDisputeSession(host);
    wait2.resolve();
    expect(await checking2).toBe(0);
    expect(shown).toEqual([]);
    expect(saved2.id).not.toBe(saved.id);
  });

  it("retains delivery receipt when markReminded fails so later ticks retry persistence without resending", async () => {
    const host = await hostWithOwners(["ws-1"]);
    await host.save("ws-1", "owner", sampleInput());
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    let clock = deadlineMs - 30 * HOUR_MS;
    let sendCalls = 0;

    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send() {
          sendCalls += 1;
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    // Notification succeeds, but persisting markReminded fails on disk.
    host.control.failNextMark = "io_failed";
    expect(await engine.checkOnce()).toBe(1);
    expect(sendCalls).toBe(1);
    expect((await host.list("ws-1", "owner")).cases[0].reminded.buckets).toEqual([]);

    // Next check MUST retry markReminded WITHOUT sending a duplicate notification!
    expect(await engine.checkOnce()).toBe(0);
    expect(sendCalls).toBe(1);
    expect((await host.list("ws-1", "owner")).cases[0].reminded.buckets).toEqual(["now"]);

    // Subsequent check at the same bucket sends nothing.
    expect(await engine.checkOnce()).toBe(0);
    expect(sendCalls).toBe(1);

    // Later threshold (24h left) still sends normally once.
    clock = deadlineMs - 20 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(sendCalls).toBe(2);
    expect((await host.list("ws-1", "owner")).cases[0].reminded.buckets).toEqual(["now", "24h"]);
  });

  it("does not consume a reminder when notifier returns false (e.g. quiet hours), and delivers catch-up once allowed", async () => {
    const host = await hostWithOwners(["ws-1"]);
    await host.save("ws-1", "owner", sampleInput());
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    let clock = deadlineMs - 30 * HOUR_MS;
    let allowNotify = true;

    const delivered: { body: string; buckets: readonly string[] }[] = [];
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(plan, words) {
          if (!allowNotify) return false;
          delivered.push({ body: words.body, buckets: plan.bucketsToMark });
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(1);

    allowNotify = false;
    clock = deadlineMs - 6 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);
    expect(delivered).toHaveLength(1);
    expect((await host.list("ws-1", "owner")).cases[0].reminded.buckets).toEqual(["now"]);

    allowNotify = true;
    clock = deadlineMs - 2 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1].buckets).toEqual(["24h", "6h"]);
    expect(delivered[1].body).toContain("2h");
    expect(await engine.checkOnce()).toBe(0);
  });

  it("serializes overlapping checks using explicit deferred signals (no sleeps) and skips a case closed in flight", async () => {
    const backing = await hostWithOwners(["ws-1"]);
    const saved = await backing.save("ws-1", "owner", sampleInput());
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    const clock = deadlineMs - 30 * HOUR_MS;

    // 1. Overlapping checks held deterministically on list and send deferreds must send ONCE, never twice.
    let sentCount = 0;
    let listCount = 0;
    const firstListEntered = deferred();
    const releaseFirstList = deferred();
    const sendEntered = deferred();
    const releaseSend = deferred();

    const signaledHost: DisputesHost = {
      kind: "mock",
      syncRoles: (...a) => backing.syncRoles(...a),
      async list(ws, role) {
        listCount += 1;
        if (listCount === 1) {
          firstListEntered.resolve();
          await releaseFirstList.promise;
        }
        return backing.list(ws, role);
      },
      get: (...a) => backing.get(...a),
      save: (...a) => backing.save(...a),
      markReminded: (...a) => backing.markReminded(...a),
      delete: (...a) => backing.delete(...a),
      pickEvidence: (...a) => backing.pickEvidence(...a),
      removeEvidence: (...a) => backing.removeEvidence(...a),
      deleteEvidenceFiles: (...a) => backing.deleteEvidenceFiles(...a),
      dismissRetention: (...a) => backing.dismissRetention(...a),
      openCaseFolder: (...a) => backing.openCaseFolder(...a),
    };
    const engine = new DisputeReminderEngine({
      host: () => signaledHost,
      notifier: {
        async send() {
          sendEntered.resolve();
          await releaseSend.promise;
          sentCount += 1;
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    const first = engine.checkOnce();
    await firstListEntered.promise;
    // Queue a second check while the first is still paused inside list().
    const second = engine.checkOnce();
    releaseFirstList.resolve();
    await sendEntered.promise;
    releaseSend.resolve();

    const [a, b] = await Promise.all([first, second]);
    expect(a + b).toBe(1);
    expect(sentCount).toBe(1);

    // 2. Case closed as won while the first list() is in flight must NOT notify (verified via get()).
    const saved2 = await backing.save("ws-1", "owner", sampleInput({ orderNumber: "SHP-CLOSING" }));
    const holdList = deferred<DisputeListResult>();
    const staleHost: DisputesHost = {
      kind: "mock",
      syncRoles: (...a) => backing.syncRoles(...a),
      list() {
        return holdList.promise;
      },
      get: (...a) => backing.get(...a),
      save: (...a) => backing.save(...a),
      markReminded: (...a) => backing.markReminded(...a),
      delete: (...a) => backing.delete(...a),
      pickEvidence: (...a) => backing.pickEvidence(...a),
      removeEvidence: (...a) => backing.removeEvidence(...a),
      deleteEvidenceFiles: (...a) => backing.deleteEvidenceFiles(...a),
      dismissRetention: (...a) => backing.dismissRetention(...a),
      openCaseFolder: (...a) => backing.openCaseFolder(...a),
    };
    const sentOnClosed: string[] = [];
    const engine2 = new DisputeReminderEngine({
      host: () => staleHost,
      notifier: {
        async send(plan) {
          sentOnClosed.push(plan.caseId);
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    const snapshotBeforeClose = await backing.list("ws-1", "owner");
    const checkPromise = engine2.checkOnce();
    await backing.save("ws-1", "owner", sampleInput({ id: saved2.id, orderNumber: "SHP-CLOSING", outcome: "won" }));
    holdList.resolve(snapshotBeforeClose);
    expect(await checkPromise).toBe(0);
    expect(sentOnClosed).toEqual([]);
    expect(saved.id).not.toBe(saved2.id);
  });

  it("propagates TauriDisputesHost.syncRoles failures without caching and retries on next check", async () => {
    let attempts = 0;
    class FailingTauriHost extends TauriDisputesHost {
      protected override async core() {
        return {
          invoke: async () => {
            attempts += 1;
            if (attempts === 1) throw "io_failed";
            return undefined as never;
          },
        };
      }
    }
    const tauriHost = new FailingTauriHost();
    const shops = { list: [{ id: "ws-t", name: "Team", owner: "Fon", role: "owner" as const }], current: "ws-t", loaded: true };
    // First sync rejects and must NOT stay cached.
    await expect(syncDisputeRoles(tauriHost, shops, true)).rejects.toThrow("io_failed");
    expect(attempts).toBe(1);
    // Second sync with the exact same shops retries and succeeds.
    await expect(syncDisputeRoles(tauriHost, shops, true)).resolves.toBeUndefined();
    expect(attempts).toBe(2);
    // Third sync hits the cached resolved promise without re-invoking.
    await expect(syncDisputeRoles(tauriHost, shops, true)).resolves.toBeUndefined();
    expect(attempts).toBe(2);
  });

  it("blocks role sync and reads on failed owner->helper downgrade and retries until sync succeeds", async () => {
    const host = new MockDisputesHost({});
    const ownerShops = { list: [{ id: "ws-1", name: "Team", owner: "Fon", role: "owner" as const }], current: "ws-1", loaded: true };
    const helperShops = { list: [{ id: "ws-1", name: "Team", owner: "Fon", role: "helper" as const }], current: "ws-1", loaded: true };
    await syncDisputeRoles(host, ownerShops, true);
    await host.save("ws-1", "owner", sampleInput());

    // Role changes from owner -> helper, and that sync fails: shell still holds owner, cache MUST NOT treat failure as synced.
    host.control.failNextSync = "io_failed";
    await expect(syncDisputeRoles(host, helperShops, true)).rejects.toThrow("io_failed");
    expect(host.control.roles["ws-1"]).toBe("owner");

    // Next attempt retries syncing the helper role and revokes owner in the shell; zero cases are read.
    host.control.calls.length = 0;
    await expect(syncDisputeRoles(host, helperShops, true)).resolves.toBeUndefined();
    expect(host.control.roles["ws-1"]).toBe("helper");
    await expect(host.list("ws-1", "owner")).rejects.toThrow("owner_only");
    expect(host.control.calls).toEqual([]);
  });

  it("keeps disputes shut from sign-out through late sync, failed clear, timer, and focus until new authenticated sign-in", async () => {
    vi.useFakeTimers();
    const backing = new MockDisputesHost({});
    const lateOwnerGate = deferred();
    const ownerSyncStarted = deferred();
    let holdFirstOwnerSync = true;
    const observedReads: string[] = [];

    const racingHost: DisputesHost = {
      kind: "mock",
      async syncRoles(entries, clear, seq) {
        if (holdFirstOwnerSync && entries.some((e) => e.role === "owner")) {
          holdFirstOwnerSync = false;
          ownerSyncStarted.resolve();
          await lateOwnerGate.promise;
        }
        return backing.syncRoles(entries, clear, seq);
      },
      async list(ws, role) {
        observedReads.push(ws);
        return backing.list(ws, role);
      },
      get: (...a) => backing.get(...a),
      save: (...a) => backing.save(...a),
      markReminded: (...a) => backing.markReminded(...a),
      delete: (...a) => backing.delete(...a),
      pickEvidence: (...a) => backing.pickEvidence(...a),
      removeEvidence: (...a) => backing.removeEvidence(...a),
      deleteEvidenceFiles: (...a) => backing.deleteEvidenceFiles(...a),
      dismissRetention: (...a) => backing.dismissRetention(...a),
      openCaseFolder: (...a) => backing.openCaseFolder(...a),
    };
    setDisputesHostForTest(racingHost);

    // Store holds an owner workspace; start an owner sync that pauses in flight.
    getStore().dispatch({
      type: "shops",
      list: [{ id: "ws-race", name: "Race Team", owner: "Fon", role: "owner" }],
      current: "ws-race",
      left: [],
    });
    const inFlightSync = syncDisputeRoles(racingHost, getStore().getState().shops, false);
    await ownerSyncStarted.promise;

    // Sign-out starts BEFORE the owner sync finishes and BEFORE the store empties!
    // Also fail the clear once first to verify disputes STAY shut even when clear fails.
    backing.control.failNextSync = "io_failed";
    clearDisputeSessionState();
    await Promise.resolve();
    expect(isDisputeSessionShut()).toBe(true);

    // Retry the failed clear -> succeeds with higher seq.
    await retryPendingDisputeClear(racingHost);
    expect(isDisputeSessionShut()).toBe(true);

    // Now the older owner sync arrives LATE at the shell -> refused with stale_sync, gate stays empty!
    lateOwnerGate.resolve();
    await expect(inFlightSync).rejects.toThrow(/stale_sync|signed_out/);
    expect(backing.control.roles).toEqual({});

    // Start the background reminder loop and fire BOTH the 30s timer AND window focus while store STILL holds old owner!
    startDisputeReminders();
    const syncsBefore = backing.control.syncCalls?.length ?? 0;
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(60_000);
    // Zero owner syncs and zero case reads while shut!
    const newOwnerSyncs = (backing.control.syncCalls ?? [])
      .slice(syncsBefore)
      .filter((s) => s.entries.some((e) => e.role === "owner"));
    expect(newOwnerSyncs).toEqual([]);
    expect(observedReads).toEqual([]);

    // New authenticated sign-in starts: stays shut in awaiting_shops until fresh shops arrive!
    beginDisputeSession(getStore().getState().shops);
    expect(isDisputeSessionShut()).toBe(true);

    // Fresh shops arrive for a HELPER -> resumes, pushes helper role, reads ZERO cases.
    getStore().dispatch({
      type: "shops",
      list: [{ id: "ws-race", name: "Race Team", owner: "Fon", role: "helper" }],
      current: "ws-race",
      left: [],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(isDisputeSessionShut()).toBe(false);
    expect(backing.control.roles["ws-race"]).toBe("helper");
    expect(observedReads).toEqual([]);

    // Sign out again, then sign in as OWNER with fresh shops -> resumes and reads cases.
    clearDisputeSessionState();
    await Promise.resolve();
    expect(isDisputeSessionShut()).toBe(true);
    beginDisputeSession(getStore().getState().shops);
    getStore().dispatch({
      type: "shops",
      list: [{ id: "ws-owner-2", name: "Owner 2", owner: "Fon", role: "owner" }],
      current: "ws-owner-2",
      left: [],
    });
    observeDisputeShops(getStore().getState().shops);
    await vi.advanceTimersByTimeAsync(1);
    expect(isDisputeSessionShut()).toBe(false);
    expect(backing.control.roles["ws-owner-2"]).toBe("owner");
    expect(observedReads).toContain("ws-owner-2");
  });

  it("coalesces missed reminders when the computer was asleep into ONE reminder with the true time left, not a queue", async () => {
    const host = await hostWithOwners(["ws-1"]);
    await host.save("ws-1", "owner", sampleInput({ marketplace: "tiktok_shop", step: "tiktok_return_decision" }));
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    let clock = deadlineMs - 36 * HOUR_MS; // 36h left

    const delivered: { title: string; body: string; buckets: readonly string[] }[] = [];
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(plan, words) {
          delivered.push({ title: words.title, body: words.body, buckets: plan.bucketsToMark });
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(1);

    clock = deadlineMs - 4 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1].buckets).toEqual(["24h", "6h"]);
    expect(delivered[1].body).toContain("TikTok Shop");
    expect(delivered[1].body).toContain("4h");

    expect(await engine.checkOnce()).toBe(0);
    expect(delivered).toHaveLength(2);
  });

  it("shows one past-due reminder with true overdue time if the computer slept past the deadline", async () => {
    const host = await hostWithOwners(["ws-1"]);
    await host.save("ws-1", "owner", sampleInput({ marketplace: "lazada", step: "lazada_return_decision" }));
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    let clock = deadlineMs - 30 * HOUR_MS;

    const delivered: { body: string }[] = [];
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(_plan, words) {
          delivered.push({ body: words.body });
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    await engine.checkOnce();
    clock = deadlineMs + 2 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1].body).toContain("Lazada");
    expect(delivered[1].body).toContain("2h");
    expect(delivered[1].body).toContain("passed");
  });

  it("resets reminders when a case's deadline is changed and skips unknown or closed cases", async () => {
    const host = await hostWithOwners(["ws-1"]);
    const saved = await host.save("ws-1", "owner", sampleInput());
    const d1 = parseBangkokTime("2026-12-28T10:00")!;
    const clock = d1 - 2 * HOUR_MS;

    const delivered: string[] = [];
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(plan) {
          delivered.push(plan.deadlineIso);
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    expect(await engine.checkOnce()).toBe(1);
    expect(await engine.checkOnce()).toBe(0);

    await host.save("ws-1", "owner", sampleInput({ id: saved.id, manualDeadline: "2026-12-30 15:00" }));
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1]).not.toBe(delivered[0]);

    const closed = await host.save("ws-1", "owner", sampleInput({ id: saved.id, outcome: "won", manualDeadline: "2026-12-31T15:00" }));
    expect(planCaseReminder(closed, clock)).toBeNull();
    expect(await engine.checkOnce()).toBe(0);

    const unknown = await host.save(
      "ws-1",
      "owner",
      sampleInput({ step: "shopee_answer_request", returnArrivedAt: null, manualDeadline: null }),
    );
    expect(planCaseReminder(unknown, clock)).toBeNull();
  });

  it("refuses helper and unknown workspaces, enforces strict shell parity, and isolates workspaces completely", async () => {
    const host = await hostWithOwners(["ws-a", "ws-b"]);
    const a = await host.save("ws-a", "owner", sampleInput({ orderNumber: "ORD-A" }));
    await host.save("ws-b", "owner", sampleInput({ orderNumber: "ORD-B" }));

    const listA = await host.list("ws-a", "owner");
    const listB = await host.list("ws-b", "owner");
    expect(listA.cases.map((c) => c.orderNumber)).toEqual(["ORD-A"]);
    expect(listB.cases.map((c) => c.orderNumber)).toEqual(["ORD-B"]);

    await expect(host.list("ws-unknown", "owner")).rejects.toThrow("owner_only");
    await expect(host.get("ws-unknown", "owner", a.id)).rejects.toThrow("owner_only");
    await expect(host.list("ws-a", "helper")).rejects.toThrow("owner_only");
    await expect(host.save("ws-a", "helper", sampleInput())).rejects.toThrow("owner_only");
    await expect(host.delete("ws-a", "helper", a.id)).rejects.toThrow("owner_only");

    const thaiSaved = await host.save(
      "ws-a",
      "owner",
      sampleInput({ orderNumber: "ORD-TH", notes: "ก".repeat(1000), manualDeadline: "2026-12-28 18:00" }),
    );
    expect(thaiSaved.manualDeadline).toBe("2026-12-28T18:00");
    await expect(host.save("ws-a", "owner", sampleInput({ id: "dc-gone" }))).rejects.toThrow("not_found");

    const sendSpy = vi.fn(async () => true);
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: { send: sendSpy },
      now: () => parseBangkokTime("2026-12-27T10:00")!,
      getScope: () => ({ workspace: "ws-a", owner: false }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });
    expect(await engine.checkOnce()).toBe(0);
    expect(sendSpy).not.toHaveBeenCalled();

    setLang("th");
    const th = formatReminderWords({ marketplace: "shopee", remainingMs: 5 * HOUR_MS });
    expect(th.title).toContain("Shopee");
    expect(th.body).toContain("5 ชม.");
    expect(th.body).not.toMatch(/ค่ะ|คะ|ครับ/);
    const dummy: DisputeCase | null = await host.get("ws-a", "owner", a.id);
    expect(dummy?.id).toBe(a.id);
  });

  it("rejects a waiting owner sync when a newer downgrade sync supersedes it and fails, and keeps retrying failed sign-out clears during awaiting_shops", async () => {
    const backing = new MockDisputesHost({});
    const firstSyncStarted = deferred();
    const firstSyncRelease = deferred();
    let syncCount = 0;

    const racyHost: DisputesHost = {
      kind: "mock",
      async syncRoles(entries, clear, seq) {
        syncCount += 1;
        if (syncCount === 1) {
          firstSyncStarted.resolve();
          await firstSyncRelease.promise;
          return backing.syncRoles(entries, clear, seq);
        }
        // Second sync (owner -> helper downgrade) fails!
        if (syncCount === 2) {
          throw new Error("io_failed");
        }
        return backing.syncRoles(entries, clear, seq);
      },
      list: (w, r) => backing.list(w, r),
      get: (w, r, id) => backing.get(w, r, id),
      save: (w, r, i) => backing.save(w, r, i),
      markReminded: (w, r, id, d, b) => backing.markReminded(w, r, id, d, b),
      delete: (w, r, id) => backing.delete(w, r, id),
      pickEvidence: (w, r, id, s) => backing.pickEvidence(w, r, id, s),
      removeEvidence: (w, r, id, fid) => backing.removeEvidence(w, r, id, fid),
      deleteEvidenceFiles: (w, r, id) => backing.deleteEvidenceFiles(w, r, id),
      dismissRetention: (w, r, id) => backing.dismissRetention(w, r, id),
      openCaseFolder: (w, r, id) => backing.openCaseFolder(w, r, id),
    };

    const ownerShops = {
      list: [{ id: "ws-1", name: "Owner", owner: "Fon", role: "owner" as const }],
      current: "ws-1",
      loaded: true,
    };
    const helperShops = {
      list: [{ id: "ws-1", name: "Owner", owner: "Fon", role: "helper" as const }],
      current: "ws-1",
      loaded: true,
    };

    // Start slow owner sync #1.
    const pendingOwnerSync = syncDisputeRoles(racyHost, ownerShops, true);
    await firstSyncStarted.promise;

    // While sync #1 is in flight, role downgrades to helper and sync #2 FAILS.
    await expect(syncDisputeRoles(racyHost, helperShops, true)).rejects.toThrow("io_failed");

    // Now sync #1 resolves: waiting caller MUST still be rejected because newer sync #2 failed!
    firstSyncRelease.resolve();
    await expect(pendingOwnerSync).rejects.toThrow("io_failed");

    // P2-2: if sign-out's empty clear fails, entering awaiting_shops on new sign-in MUST keep retrying the clear!
    const clearHost = new MockDisputesHost({});
    await clearHost.syncRoles([{ workspace: "ws-1", role: "owner" }], true, nextDisputeRoleSyncSeq());
    clearHost.control.failSyncs = "io_failed";

    await shutDisputeSession(clearHost, ownerShops);
    expect(clearHost.control.roles["ws-1"]).toBe("owner");

    // New sign-in moves phase to awaiting_shops while clear is still unconfirmed.
    beginDisputeSession(ownerShops);
    expect(isDisputeSessionShut()).toBe(true);

    // Shell recovers before B's workspace list arrives -> retryPendingDisputeClear clears A's stale role!
    clearHost.control.failSyncs = null;
    await retryPendingDisputeClear(clearHost);
    expect(clearHost.control.roles).toEqual({});
    expect(isDisputeSessionShut()).toBe(true);
  });

  it("never reopens the dispute gate for user B from owner A's in-flight HttpHost workspace read", async () => {
    vi.useFakeTimers();
    try {
      const now = T0 + 600_000;
      vi.setSystemTime(now);
      const disputeHost = new MockDisputesHost({});
      setDisputesHostForTest(disputeHost);
      await disputeHost.syncRoles([{ workspace: SHOP_A.id, role: "owner" }], true, nextDisputeRoleSyncSeq());
      await disputeHost.save(SHOP_A.id, "owner", sampleInput({ orderNumber: "ORD-A-SECRET" }));

      const api = fakeApi();
      serveShops(api, [SHOP_A, SHOP_B]);
      api
        .on("GET", "/v1/shops", (req) =>
          req.bearer === "access-2"
            ? { status: 200, json: { shops: [SHOP_B] } }
            : { status: 200, json: { shops: [SHOP_A] } },
        )
        .on("DELETE", "/v1/auth/session", { status: 200, json: {} })
        .on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:user-b") });

      const vault = memoryVault(storedSession(now));
      const session = new ApiSession({
        origin: ORIGIN,
        fetch: api.fetch,
        vault,
        deviceId: () => "device-p1",
        onSignOut: () => clearDisputeSessionState(),
        onSignIn: () => beginDisputeSession(getStore().getState().shops),
      });
      const httpHost = new HttpHost({ session });
      const rt = new HttpRuntime(httpHost);
      await rt.connect();

      const applyShopsFromRt = async () => {
        const res = (await rt.request("shops.list", {})) as {
          shops: { id: string; name: string; owner: string; role: "owner" | "helper" }[];
        };
        getStore().dispatch({
          type: "shops",
          list: res.shops,
          current: res.shops[0]?.id ?? null,
          left: [],
        });
      };
      await applyShopsFromRt();

      // Hold A's next poll read while A signs out and B signs in.
      const heldA = api.hold("GET", "/v1/shops", (req) => req.bearer === "access-1");
      await vi.advanceTimersByTimeAsync(POLL_MS);

      await session.signOut();
      expect(isDisputeSessionShut()).toBe(true);
      expect(disputeHost.control.roles).toEqual({});

      expect(await session.signIn("eyJhbGciOiJFUzI1NiJ9.e30.sig", "nonce-b")).toMatchObject({
        kind: "signed_in",
        tenant: "apple:user-b",
      });
      await vi.advanceTimersByTimeAsync(0);

      // Even when A's slow read resolves now, HttpHost drops it and B only ever sees B's helper workspace.
      heldA.release();
      await vi.advanceTimersByTimeAsync(0);
      await applyShopsFromRt();

      observeDisputeShops(getStore().getState().shops);
      await syncDisputeRoles(disputeHost, getStore().getState().shops, true);
      expect(disputeHost.control.roles[SHOP_A.id]).toBeUndefined();
      expect(disputeHost.control.roles[SHOP_B.id]).toBe("helper");
      await expect(disputeHost.list(SHOP_A.id, "owner")).rejects.toThrow("owner_only");
      rt.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays fail-closed when shops.list is omitted from a partial store snapshot", () => {
    expect(resolveDisputeScope({ current: "ws-a" }, true)).toEqual({
      workspace: "ws-a",
      role: "helper",
      owner: false,
      pending: false,
    });
    expect(buildDisputeRoleEntries({ current: "ws-a" }, true)).toEqual([]);
    expect(buildDisputeRoleEntries({ current: null }, false)).toEqual([{ workspace: "local", role: "owner" }]);
  });
});
