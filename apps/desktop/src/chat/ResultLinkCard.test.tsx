// Tests for reopening a draft, artifact, or build from its originating conversation (UX X01, #1125).
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { LANGS, setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { historyResultLinks } from "../pages/history";
import {
  buildRevisionDraft,
  clearResultLinks,
  MAX_RESULT_LINK_SHOPS,
  MAX_RESULT_LINKS_PER_SHOP,
  MAX_REVISION_DRAFT_CHARS,
  openResultGuard,
  readResultLinks,
  rememberResultLinks,
  resolveResultLink,
  resultLinkFromJob,
} from "./resultLink";
import { ResultLinkCard } from "./ResultLinkCard";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW_SEC = Math.floor(Date.parse("2026-12-22T10:00:00Z") / 1000);
const NOW_MS = NOW_SEC * 1000;

let activeRoot: Root | null = null;
let activeHost: HTMLDivElement | null = null;

function mount(node: React.ReactElement): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  activeRoot = root;
  activeHost = host;
  return host;
}

function unmountActive(): void {
  if (activeRoot) {
    const r = activeRoot;
    activeRoot = null;
    act(() => r.unmount());
  }
  if (activeHost) {
    activeHost.remove();
    activeHost = null;
  }
}

function byTestId(host: HTMLElement, id: string): HTMLElement | null {
  return host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

function makeJob(over: Partial<JobRow> = {}): JobRow {
  return {
    id: "job-draft-1",
    title: "12.12 Promo Post",
    bot: "pim",
    stage: "drafted",
    at: NOW_SEC - 120,
    rev: 1,
    ...over,
  };
}

afterEach(() => {
  unmountActive();
  clearResultLinks();
  setLang("en");
});

describe("resultLink model and safety invariants (UX X01, #1125)", () => {
  it("opens the matching saved version read-only without publishing, recreating, or sending", () => {
    const rec = resultLinkFromJob(makeJob(), "shop-a", "Pim", {
      savedVersionId: "rev-1",
      latestVersionId: "rev-1",
    });
    const resolved = resolveResultLink(rec, {
      shopId: "shop-a",
      authorized: true,
      resultExists: true,
      historyPresent: true,
    });
    expect(resolved.availability).toBe("available");
    expect(resolved.nextAction).toBe("reopen");
    const guard = openResultGuard(resolved);
    expect(guard).toEqual({
      allowed: true,
      reason: "ok",
      targetId: "job-draft-1",
      versionId: "rev-1",
      publishes: false,
      recreates: false,
      sends: false,
    });
  });

  it("handles later edits, missing results, missing history, and revoked access explicitly", () => {
    const base = resultLinkFromJob(makeJob(), "shop-a", "Pim", {
      savedVersionId: "rev-1",
      latestVersionId: "rev-2",
      versions: [
        { versionId: "rev-1", label: "rev-1", at: NOW_SEC - 120, summary: "Original draft", saved: true, current: false },
        { versionId: "rev-2", label: "rev-2", at: NOW_SEC - 30, summary: "Edited headline", saved: false, current: true },
      ],
    });

    const edited = resolveResultLink(base, {
      shopId: "shop-a",
      authorized: true,
      resultExists: true,
      historyPresent: true,
    });
    expect(edited.availability).toBe("edited_later");
    expect(edited.nextAction).toBe("compare");
    expect(edited.canCompare).toBe(true);
    expect(openResultGuard(edited).versionId).toBe("rev-1");

    const missing = resolveResultLink(base, {
      shopId: "shop-a",
      authorized: true,
      resultExists: false,
      historyPresent: true,
    });
    expect(missing.availability).toBe("missing");
    expect(missing.canOpen).toBe(false);
    expect(openResultGuard(missing).allowed).toBe(false);
    expect(openResultGuard(missing).recreates).toBe(false);

    const noHistory = resolveResultLink(base, {
      shopId: "shop-a",
      authorized: true,
      resultExists: true,
      historyPresent: false,
    });
    expect(noHistory.availability).toBe("history_missing");
    expect(noHistory.canOpen).toBe(true);

    // Revoked access or workspace mismatch blocks opening and revision requests completely.
    const revoked = resolveResultLink(base, {
      shopId: "shop-a",
      authorized: false,
      resultExists: true,
      historyPresent: true,
    });
    expect(revoked.availability).toBe("revoked");
    expect(revoked.canOpen).toBe(false);
    expect(revoked.canRequestRevision).toBe(false);
    expect(openResultGuard(revoked).reason).toBe("revoked");

    const wrongShop = resolveResultLink(base, {
      shopId: "shop-b",
      authorized: true,
      resultExists: true,
      historyPresent: true,
    });
    expect(wrongShop.availability).toBe("revoked");
    expect(wrongShop.canOpen).toBe(false);
  });

  it("persists lightweight metadata across reload (no private body copy) and clears on deliberate sign-out", () => {
    const rec = resultLinkFromJob(makeJob({ title: "Campaign sk-1234567890abcdef1234567890abcdef" }), "shop-a", "Pim");
    expect(rec.title).not.toContain("sk-1234567890abcdef");
    rememberResultLinks("shop-a", [rec]);
    const raw = sessionStorage.getItem("manut.resultLinks.v1") ?? "";
    expect(raw).toContain("job-draft-1");
    expect(raw).not.toContain("sk-1234567890abcdef");

    // Hydrates cleanly per shop and isolates other shops.
    expect(readResultLinks("shop-a")).toHaveLength(1);
    expect(readResultLinks("shop-b")).toHaveLength(0);

    // Sign-out wipes both memory and sessionStorage.
    raiseDraftGen();
    announceDraftGen();
    expect(readResultLinks("shop-a")).toEqual([]);
    expect(sessionStorage.getItem("manut.resultLinks.v1")).toBeNull();
  });

  it("enforces MAX_RESULT_LINK_SHOPS + 1 and MAX_RESULT_LINKS_PER_SHOP + 1 bounds and masks revision drafts", () => {
    for (let i = 0; i < MAX_RESULT_LINK_SHOPS + 1; i += 1) {
      const shop = `ws-${i}`;
      rememberResultLinks(shop, [resultLinkFromJob(makeJob({ id: `j-${i}` }), shop, "Pim")]);
    }
    expect(readResultLinks("ws-0")).toEqual([]);
    expect(readResultLinks(`ws-${MAX_RESULT_LINK_SHOPS}`)).toHaveLength(1);

    clearResultLinks();
    const many = Array.from({ length: MAX_RESULT_LINKS_PER_SHOP + 1 }, (_, i) =>
      resultLinkFromJob(makeJob({ id: `item-${i}`, at: NOW_SEC + i }), "shop-cap", "Pim"),
    );
    rememberResultLinks("shop-cap", many);
    const kept = readResultLinks("shop-cap");
    expect(kept).toHaveLength(MAX_RESULT_LINKS_PER_SHOP);
    expect(kept.some((r) => r.id === "item-0")).toBe(false);
    expect(kept.some((r) => r.id === `item-${MAX_RESULT_LINKS_PER_SHOP}`)).toBe(true);

    const draft = buildRevisionDraft(
      resultLinkFromJob(makeJob({ title: "Menu draft" }), "shop-cap", "Pim"),
      `Use key sk-secret1234567890abcdef1234567890 ${"ก".repeat(MAX_REVISION_DRAFT_CHARS)}`,
    );
    expect(draft.length).toBeLessThanOrEqual(MAX_REVISION_DRAFT_CHARS);
    expect(draft).not.toContain("sk-secret1234567890");
  });

  it("derives version drift and missing results via historyResultLinks", () => {
    const saved = resultLinkFromJob(makeJob({ id: "j-edited", rev: 1, title: "Draft v1" }), "shop-a", "Pim");
    const gone = resultLinkFromJob(makeJob({ id: "j-missing", rev: 1, title: "Deleted draft" }), "shop-a", "Pim");
    const list = historyResultLinks({
      shopId: "shop-a",
      authorized: true,
      jobs: [makeJob({ id: "j-edited", rev: 2, title: "Draft v2" })],
      remembered: [saved, gone],
      existingChatKeys: new Set(["pim"]),
      nameOf: () => "Pim",
    });
    const editedItem = list.find((x) => x.record.id === "j-edited");
    const missingItem = list.find((x) => x.record.id === "j-missing");
    expect(editedItem?.availability).toBe("edited_later");
    expect(editedItem?.canCompare).toBe(true);
    expect(missingItem?.availability).toBe("missing");
    expect(missingItem?.canOpen).toBe(false);
  });
});

describe("ResultLinkCard UI (UX X01, #1125)", () => {
  it("renders owner, time, status, next action, version comparison, revision request, and external-action honesty", () => {
    const onOpen = vi.fn();
    const onRequestRevision = vi.fn();
    const onOpenActivity = vi.fn();
    const record = resultLinkFromJob(makeJob({ stage: "sent" }), "shop-a", "Nam", {
      savedVersionId: "rev-1",
      latestVersionId: "rev-2",
      versions: [
        { versionId: "rev-1", label: "rev-1", at: NOW_SEC - 120, summary: "First draft", saved: true, current: false },
        { versionId: "rev-2", label: "rev-2", at: NOW_SEC - 30, summary: "Updated copy", saved: false, current: true },
      ],
    });
    const resolved = resolveResultLink(record, {
      shopId: "shop-a",
      authorized: true,
      resultExists: true,
      historyPresent: true,
    });

    const host = mount(
      createElement(ResultLinkCard, {
        resolved,
        nowMs: NOW_MS,
        onOpen,
        onRequestRevision,
        onOpenActivity,
      }),
    );

    expect(byTestId(host, "result-link-title")?.textContent).toBe("12.12 Promo Post");
    expect(byTestId(host, "result-link-meta")?.textContent).toContain("Nam");
    expect(byTestId(host, "result-link-edited")).not.toBeNull();
    expect(byTestId(host, "result-link-external-note")).not.toBeNull();

    act(() => byTestId(host, "result-link-open")?.click());
    expect(onOpen).toHaveBeenCalledWith("job-draft-1", "rev-1");

    act(() => byTestId(host, "result-link-compare")?.click());
    expect(byTestId(host, "result-link-versions")).not.toBeNull();
    act(() => byTestId(host, "result-ver-open-rev-2")?.click());
    expect(onOpen).toHaveBeenCalledWith("job-draft-1", "rev-2");

    act(() => byTestId(host, "result-link-revise")?.click());
    expect(onRequestRevision).toHaveBeenCalledTimes(1);

    act(() => byTestId(host, "result-link-activity")?.click());
    expect(onOpenActivity).toHaveBeenCalledTimes(1);
  });

  it("hides open/revise on revoked access and renders cleanly across all four locales", () => {
    const rec = resultLinkFromJob(makeJob(), "shop-a", "Pim");
    const revoked = resolveResultLink(rec, {
      shopId: "shop-a",
      authorized: false,
      resultExists: true,
      historyPresent: true,
    });
    for (const lang of LANGS) {
      setLang(lang);
      const host = mount(createElement(ResultLinkCard, { resolved: revoked, nowMs: NOW_MS, onOpen: () => {} }));
      expect(byTestId(host, "result-link-revoked")).not.toBeNull();
      expect(byTestId(host, "result-link-open")).toBeNull();
      expect(byTestId(host, "result-link-revise")).toBeNull();
      unmountActive();
    }
  });
});
