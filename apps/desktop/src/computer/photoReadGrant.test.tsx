// @vitest-environment jsdom
// Scoped single-use photo-read grant tests (item #1161, UX I01):
// - Defer -> reopen -> decline reads 0 files, creates 0 previews, and requires a fresh decision for any later ask.
// - Supported single-use grant executes at most 1 read across simultaneous clients; second attempt, wrong job,
//   changed target folder, symlinked folder, expired grant, closed job, or revoked access all fail closed.
// - Unsupported platforms explain the limitation and keep Allow disabled (both UI and controller).
// - Helpers are refused via approval-core owner-only policy (`mayDecide("helper", "command") === false`).
// - History retains minimal metadata ONLY (zero raw images, zero full paths, never implies background access)
//   and wipes cleanly on draftGen / sign-out.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { setLang } from "../i18n";
import type { ApprovalItem } from "../state/store";
import { PhotoReadCard } from "./PhotoReadCard";
import {
  clearPhotoReadHistory,
  createSyntheticPhotoReadAdapter,
  listPhotoReadHistory,
  parsePhotoReadAsk,
  PHOTO_READ_OPERATION,
  photoReadHistoryToActivityEvents,
  PhotoReadGrantSession,
  setPhotoReadAdapterForTest,
  type PhotoReadActor,
  type PhotoReadAsk,
} from "./photoReadGrant";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);
const FOLDER = "/Users/owner/Pictures/menu-photos";
const OTHER_FOLDER = "/Users/owner/Pictures/private-docs";

const OWNER: PhotoReadActor = { id: "owner-1", role: "owner", authorized: true };
const HELPER: PhotoReadActor = { id: "helper-1", role: "helper", authorized: true };
const REVOKED_OWNER: PhotoReadActor = { id: "owner-1", role: "owner", authorized: false };

function makeAsk(over: Partial<PhotoReadAsk> = {}): PhotoReadAsk {
  return {
    requestId: "req-photo-1",
    jobId: "job-menu-1",
    revision: 1,
    member: "Pim",
    purpose: "Pick one dish photo for today's menu post",
    folderPath: FOLDER,
    folderName: "menu-photos",
    operation: PHOTO_READ_OPERATION,
    durationMs: 5 * 60 * 1_000,
    createdAt: NOW,
    expiresAt: NOW + 5 * 60 * 1_000,
    shopId: "pilot:shop-a",
    ...over,
  };
}

let host: HTMLDivElement;
let root: Root;
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

beforeEach(() => {
  setLang("en");
  clearPhotoReadHistory();
  setPhotoReadAdapterForTest(null);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearPhotoReadHistory();
  setPhotoReadAdapterForTest(null);
  vi.restoreAllMocks();
});

describe("photoReadGrant controller & boundary invariants (#1161 UX I01)", () => {
  it("defer -> reopen -> decline reads 0 files, creates 0 previews, and forces a new requestId for a later ask", async () => {
    let clock = NOW;
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: { [FOLDER]: ["pad-thai.jpg", "mango-rice.png"] },
      now: () => clock,
    });
    const session = new PhotoReadGrantSession(makeAsk(), adapter, () => clock);

    session.defer();
    expect(session.deferred).toBe(true);
    expect(session.approvalRecord.status).toBe("pending");
    expect(adapter.stats.readCount).toBe(0);
    expect(adapter.stats.previewCount).toBe(0);

    session.reopen();
    expect(session.deferred).toBe(false);
    expect(session.approvalRecord.status).toBe("pending");
    expect(adapter.stats.readCount).toBe(0);

    clock += 2_000;
    const declined = session.decline(OWNER);
    expect(declined).toEqual({ ok: true, kind: "declined" });
    expect(session.approvalRecord.status).toBe("decided");
    expect(adapter.stats.readCount).toBe(0);
    expect(adapter.stats.previewCount).toBe(0);
    expect(adapter.stats.issueCount).toBe(0);

    // Attempting to allow the declined request fails closed; a later ask needs a fresh decision & requestId.
    const lateAllow = await session.allowOnce(OWNER);
    expect(lateAllow).toEqual({ ok: false, reason: "already_decided" });
    expect(adapter.stats.readCount).toBe(0);

    // A fresh request with a new requestId requires its own new decision and works cleanly.
    const freshSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-photo-2" }), adapter, () => clock);
    const allowed = await freshSession.allowOnce(OWNER);
    expect(allowed.ok).toBe(true);
    expect(adapter.stats.readCount).toBe(1);
  });

  it("enforces at most one authorized read across simultaneous clients and blocks reuse, wrong job, changed/symlink folder, expiry, close, and revoke", async () => {
    let clock = NOW;
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: {
        [FOLDER]: ["pad-thai.jpg", "mango-rice.png", ".env"],
        [OTHER_FOLDER]: ["tax.jpg"],
      },
      now: () => clock,
    });

    // Simultaneous clients racing allowOnce on the same request settle strictly once (<= 1 read).
    const raceSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-race" }), adapter, () => clock);
    const [r1, r2, r3] = await Promise.all([
      raceSession.allowOnce(OWNER),
      raceSession.allowOnce(OWNER),
      raceSession.allowOnce(OWNER),
    ]);
    const wins = [r1, r2, r3].filter((r) => r.ok);
    const losses = [r1, r2, r3].filter((r) => !r.ok);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(2);
    expect(adapter.stats.readCount).toBe(1);
    expect(adapter.stats.previewCount).toBe(0);

    // Direct second consume attempt on the issued grant fails closed (`already_consumed`).
    const grantId = raceSession.grantId!;
    await expect(
      adapter.consumeGrant({
        grantId,
        jobId: "job-menu-1",
        revision: 1,
        folderPath: FOLDER,
        operation: PHOTO_READ_OPERATION,
        nowMs: clock + 1_000,
      }),
    ).rejects.toThrow("already_consumed");
    expect(adapter.stats.readCount).toBe(1);

    // Wrong job, changed target folder, symlinked folder, expired grant, closed job, and revoked access all fail closed with 0 reads.
    const issued = await adapter.issueGrant({
      jobId: "job-scope",
      requestId: "req-scope",
      revision: 1,
      folderPath: FOLDER,
      operation: PHOTO_READ_OPERATION,
      member: "Pim",
      purpose: "Inspect",
      expiresAtMs: clock + 60_000,
      nowMs: clock,
    });

    await expect(
      adapter.consumeGrant({ grantId: issued.grantId, jobId: "job-other", revision: 1, folderPath: FOLDER, operation: PHOTO_READ_OPERATION, nowMs: clock + 1_000 }),
    ).rejects.toThrow("wrong_job");
    await expect(
      adapter.consumeGrant({ grantId: issued.grantId, jobId: "job-scope", revision: 1, folderPath: OTHER_FOLDER, operation: PHOTO_READ_OPERATION, nowMs: clock + 1_000 }),
    ).rejects.toThrow("target_changed");

    adapter.markSymlink(FOLDER, true);
    await expect(
      adapter.consumeGrant({ grantId: issued.grantId, jobId: "job-scope", revision: 1, folderPath: FOLDER, operation: PHOTO_READ_OPERATION, nowMs: clock + 1_000 }),
    ).rejects.toThrow("symlink_not_allowed");
    adapter.markSymlink(FOLDER, false);

    // Revoking access ends active grant immediately.
    await adapter.revoke({ grantId: issued.grantId });
    await expect(
      adapter.consumeGrant({ grantId: issued.grantId, jobId: "job-scope", revision: 1, folderPath: FOLDER, operation: PHOTO_READ_OPERATION, nowMs: clock + 1_000 }),
    ).rejects.toThrow("access_revoked");

    // Closing a job ends its active grant immediately.
    const closeSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-close", jobId: "job-close" }), adapter, () => clock);
    await closeSession.closeJob();
    expect(await closeSession.allowOnce(OWNER)).toEqual({ ok: false, reason: "job_closed" });

    // Expired grant fails closed.
    const expSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-exp", expiresAt: clock + 10_000 }), adapter, () => clock);
    clock += 10_000;
    expect(await expSession.allowOnce(OWNER)).toEqual({ ok: false, reason: "expired" });

    // Helper and unauthorized actors fail closed via approval-core owner-only policy.
    const helperSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-helper", expiresAt: clock + 60_000 }), adapter, () => clock);
    expect(await helperSession.allowOnce(HELPER)).toEqual({ ok: false, reason: "not_permitted" });
    expect(await helperSession.allowOnce(REVOKED_OWNER)).toEqual({ ok: false, reason: "not_permitted" });

    // Still strictly 1 read total across all refusal checks!
    expect(adapter.stats.readCount).toBe(1);
  });

  it("logs minimal metadata only to Activity history with zero full paths or raw images and clears on draftGen", async () => {
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: { [FOLDER]: ["pad-thai.jpg", "mango-rice.png"] },
      now: () => NOW,
    });
    const session = new PhotoReadGrantSession(makeAsk({ requestId: "req-hist" }), adapter, () => NOW);
    const out = await session.allowOnce(OWNER);
    expect(out.ok).toBe(true);

    const entries = listPhotoReadHistory("pilot:shop-a");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      jobId: "job-menu-1",
      member: "Pim",
      folderLabel: "menu-photos",
      operation: "photo_read",
      outcome: "read_once",
      filesInspected: 2,
      singleUseEnded: true,
    });

    // Zero full filesystem paths or raw image payloads anywhere in history or ActivityEvent projection.
    const events = photoReadHistoryToActivityEvents(entries);
    expect(events).toHaveLength(1);
    expect(events[0]!.text).toBeNull();
    expect(events[0]!.note).toContain("No background access");
    const serialized = JSON.stringify({ entries, events });
    expect(serialized).not.toContain("/Users/owner");
    expect(serialized).not.toContain("data:image");

    // Sign-out / draftGen bump wipes minimal history cleanly.
    raiseDraftGen();
    announceDraftGen();
    expect(listPhotoReadHistory("pilot:shop-a")).toHaveLength(0);
  });

  it("parses structured photo_read approvals and rejects non-photo or relative-path envelopes fail-closed", () => {
    const valid: ApprovalItem = {
      kind: "approval",
      id: "a-photo",
      ts: Math.floor(NOW / 1000),
      request_id: "req-p1",
      revision: 1,
      title: "Inspect menu photos",
      command: `photo_read:${JSON.stringify({ jobId: "job-9", folderPath: FOLDER, purpose: "Pick menu photo", durationMs: 300_000 })}`,
      choices: ["once", "deny"],
      member: "Pim",
    };
    expect(parsePhotoReadAsk(valid)).toMatchObject({
      requestId: "req-p1",
      jobId: "job-9",
      folderPath: FOLDER,
      folderName: "menu-photos",
      operation: "photo_read",
    });

    // Relative path or non-photo operation fails closed (returns null).
    expect(
      parsePhotoReadAsk({
        ...valid,
        command: `photo_read:${JSON.stringify({ jobId: "job-9", folderPath: "relative/photos", operation: "photo_read" })}`,
      }),
    ).toBeNull();
    expect(
      parsePhotoReadAsk({
        ...valid,
        command: `photo_read:${JSON.stringify({ jobId: "job-9", folderPath: FOLDER, operation: "shell_exec" })}`,
      }),
    ).toBeNull();
  });
});

describe("PhotoReadCard UI (#1161 UX I01)", () => {
  it("shows member, purpose, exact folder, operation, duration/expiry; keeps Allow disabled on unsupported platforms", async () => {
    const unsupported = createSyntheticPhotoReadAdapter({
      supported: false,
      folders: { [FOLDER]: ["pad-thai.jpg"] },
      now: () => NOW,
    });

    await act(async () => {
      root.render(<PhotoReadCard ask={makeAsk()} actor={OWNER} adapter={unsupported} now={() => NOW} />);
    });

    expect(text(q("photo-read-member"))).toBe("Pim");
    expect(text(q("photo-read-purpose"))).toContain("Pick one dish photo");
    expect(text(q("photo-read-folder"))).toBe("menu-photos");
    expect(text(q("photo-read-operation"))).toContain("photo_read");
    expect(text(q("photo-read-duration"))).toContain("Single read");
    expect(text(q("photo-read-unsupported"))).toContain("One-read enforcement is unavailable");

    const disabledAllow = q("photo-read-allow-disabled") as HTMLButtonElement | null;
    expect(disabledAllow).not.toBeNull();
    expect(disabledAllow!.disabled).toBe(true);
    expect(q("photo-read-confirm-step1")).toBeNull();
    expect(unsupported.stats.readCount).toBe(0);
  });

  it("supports defer -> reopen -> decline (0 reads) and single-use two-step allow (1 read) on supported platforms", async () => {
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: { [FOLDER]: ["pad-thai.jpg", "mango-rice.png"] },
      now: () => NOW,
    });

    // 1. Defer -> reopen -> decline reads 0 files.
    await act(async () => {
      root.render(<PhotoReadCard ask={makeAsk({ requestId: "req-ui-1" })} actor={OWNER} adapter={adapter} now={() => NOW} />);
    });
    act(() => q("photo-read-defer")!.click());
    expect(text(q("photo-read-deferred-note"))).toContain("No files read");
    expect(adapter.stats.readCount).toBe(0);

    act(() => q("photo-read-reopen")!.click());
    expect(q("photo-read-confirm-step1")).not.toBeNull();

    await act(async () => {
      q("photo-read-decline")!.click();
    });
    expect(text(q("photo-read-settled-declined"))).toContain("0 files read");
    expect(adapter.stats.readCount).toBe(0);
    expect(adapter.stats.previewCount).toBe(0);

    // 2. Fresh ask -> two-step confirm executes 1 scoped read and ends access immediately.
    await act(async () => {
      root.render(<PhotoReadCard ask={makeAsk({ requestId: "req-ui-2" })} actor={OWNER} adapter={adapter} now={() => NOW} />);
    });
    act(() => q("photo-read-confirm-step1")!.click());
    await act(async () => {
      q("photo-read-confirm-step2")!.click();
    });
    expect(text(q("photo-read-settled-ok"))).toContain("1 photo read completed");
    expect(text(q("photo-read-settled-ok"))).toContain("Access ended");
    expect(text(q("photo-read-settled-ok"))).toContain("2 photo(s)");
    expect(adapter.stats.readCount).toBe(1);
    expect(adapter.stats.previewCount).toBe(0);
  });
});
