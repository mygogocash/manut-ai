// @vitest-environment jsdom
// Mounted tests for ActivityPage's CSV export zone read (item 360b): using the workspace's time zone from
// `updatesSummary()`, falling back to this computer's zone on error or timeout, and aborting with nothing saved
// if the person switches workspaces while the zone read is still in flight.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { ActivityEvent } from "../runtime/mission";
import { pinComputerZone } from "../lib/zone";
import { ZONE_READ_TIMEOUT_MS } from "./activity";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => {
  const st = {
    shops: { current: "pilot:a" as string | null, switching: null as string | null, list: [] as unknown[] },
    bots: [{ name: "nam", display_name: "Nam", description: "Customer messages" }],
    ui: { shop: { person: "Fon", shop: "Northlight Studio" } },
  };
  const listeners = new Set<() => void>();
  return {
    st,
    listeners,
    events: [] as ActivityEvent[],
    updatesSummary: undefined as unknown as () => Promise<{ shop: string; summary: { timeZone: string; updatedAt: string | null } | null }>,
    savePending: null as Promise<void> | null,
    saved: [] as { name: string; text: string }[],
  };
});

vi.mock("../state/store", () => ({
  selectSidebarBots: (s: typeof h.st) => s.bots,
  useStore: () => {
    const snap = useSyncExternalStore(
      (l) => (h.listeners.add(l), () => h.listeners.delete(l)),
      () => JSON.stringify(h.st),
    );
    return { ...JSON.parse(snap), closeSettings: () => {}, openJob: () => {}, openPage: () => {} };
  },
  getStore: () => ({
    getState: () => h.st,
    actions: {
      missionActivity: async () => ({ events: h.events, keptMonths: null }),
      updatesSummary: () => h.updatesSummary(),
    },
  }),
}));

vi.mock("./saveFile", () => ({
  saveCsv: async (name: string, text: string) => {
    h.saved.push({ name, text });
    if (h.savePending) await h.savePending;
    return "saved" as const;
  },
}));

vi.mock("../ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ui")>()),
  Avatar: () => null,
  PersonFace: () => null,
}));

const { ActivityPage } = await import("./ActivityPage");

const setShop = (current: string) => {
  h.st.shops.current = current;
  for (const l of h.listeners) l();
};

const flush = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });

describe("ActivityPage mounted CSV export zone resolution (item 360b)", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  // Fixed instant: 2026-12-31T17:30:00Z (2027-01-01 00:30 in Asia/Bangkok, 2027-01-01 02:30 in Asia/Tokyo).
  const INSTANT_MS = Date.UTC(2026, 11, 31, 17, 30, 0);

  const local = "America/New_York";
  beforeEach(() => {
    pinComputerZone(local);
    vi.useFakeTimers();
    vi.setSystemTime(INSTANT_MS);
    setLang("en");
    h.st.shops.current = "pilot:a";
    h.saved = [];
    h.savePending = null;
    h.events = [
      {
        id: "t1:a1",
        at: INSTANT_MS / 1000,
        who: "nam",
        kind: "msg",
        title: "Nam sent a reply",
        item: "Order #1",
        job: "t1",
        approval: "You approved it",
        status: "sent",
        where: "LINE Official Account",
        undo: "",
        note: "",
        text: { private: true, body: "Private test message" },
      },
    ];
    h.updatesSummary = async () => ({ shop: "pilot:a", summary: { timeZone: "Asia/Tokyo", updatedAt: "2026-12-20T15:00:00Z" } });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    pinComputerZone("Asia/Bangkok");
    vi.useRealTimers();
  });

  async function openDialog() {
    act(() => root.render(<ActivityPage />));
    await flush();
    act(() => q("act-export")!.click());
    await flush();
  }

  it("uses the workspace's timeZone in the filename, header and Date/Time cells when shop matches", async () => {
    await openDialog();
    act(() => q("act-export-go")!.click());
    await flush();
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0].name).toBe("activity-2027-01.csv");
    const [header, row] = h.saved[0].text.split("\r\n");
    expect(header.split(",").slice(0, 3)).toEqual(["Date", "Time (Asia/Tokyo)", "Time (UTC)"]);
    expect(row.split(",").slice(0, 3)).toEqual(["2027-01-01", "02:30", "2026-12-31T17:30:00Z"]);
  });

  it("uses the computer's clock when Bangkok is the unsaved summary default", async () => {
    h.updatesSummary = async () => ({ shop: "pilot:a", summary: { timeZone: "Asia/Bangkok", updatedAt: null } });
    await openDialog();
    act(() => q("act-export-go")!.click());
    await flush();
    expect(h.saved[0].name).toBe("activity-2026-12.csv");
    expect(h.saved[0].text).toContain(`Time (${local}),Time (UTC)`);
  });

  async function startPrivateExport() {
    let finish!: () => void;
    h.updatesSummary = () => new Promise((resolve) => {
      finish = () => resolve({ shop: "pilot:a", summary: null });
    });
    await openDialog();
    act(() => q("act-export-text")!.click());
    act(() => q("act-export-go")!.click());
    return finish;
  }

  it("cancels a private export before the zone arrives", async () => {
    const finish = await startPrivateExport();
    act(() => q("act-export-cancel")!.click());
    finish();
    await flush();
    expect(h.saved).toHaveLength(0);
  });

  it("drops a private export if the text option is unticked during the read", async () => {
    const finish = await startPrivateExport();
    act(() => q("act-export-text")!.click());
    finish();
    await flush();
    expect(h.saved).toHaveLength(0);
    expect(q("act-export-go")!.getAttribute("aria-busy")).toBe("false");
  });

  it("allows a new export without reusing the cancelled dialog's private text", async () => {
    const finish = await startPrivateExport();
    act(() => q("act-export-cancel")!.click());
    h.updatesSummary = async () => ({ shop: "pilot:a", summary: null });
    act(() => q("act-export")!.click());
    act(() => q("act-export-go")!.click());
    await flush();
    finish();
    await flush();
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0].text).toContain("Order #1");
    expect(h.saved[0].text).not.toContain("Private test message");
  });

  it("marks Download busy and saves once for two presses during the read", async () => {
    const finish = await startPrivateExport();
    const go = q("act-export-go")!;
    expect(go.getAttribute("aria-busy")).toBe("true");
    expect(go.getAttribute("aria-disabled")).toBe("true");
    act(() => go.click());
    finish();
    await flush();
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0].text).toContain("Private test message");
  });

  it("ignores a late native save result while the reopened dialog is preparing another file", async () => {
    let finishSave!: () => void;
    h.savePending = new Promise((resolve) => (finishSave = resolve));
    await openDialog();
    act(() => q("act-export-go")!.click());
    await flush();
    expect(h.saved).toHaveLength(1);
    expect(q("act-export-go")!.getAttribute("aria-busy")).toBe("true");
    act(() => q("act-export-cancel")!.click());
    h.updatesSummary = () => new Promise(() => {});
    act(() => q("act-export")!.click());
    act(() => q("act-export-go")!.click());
    finishSave();
    await flush();
    expect(q("act-export-saved")!.textContent).toBe("");
    expect(q("act-export-go")!.getAttribute("aria-busy")).toBe("true");
  });

  it("falls back to this computer's zone when reading updatesSummary fails", async () => {
    h.updatesSummary = () => Promise.reject(new Error("offline"));
    await openDialog();
    act(() => q("act-export-go")!.click());
    await flush();
    expect(h.saved).toHaveLength(1);
    const [header] = h.saved[0].text.split("\r\n");
    expect(header.split(",").slice(0, 3)).toEqual(["Date", `Time (${local})`, "Time (UTC)"]);
  });

  it("falls back to this computer's zone when reading updatesSummary times out after ZONE_READ_TIMEOUT_MS", async () => {
    h.updatesSummary = () => new Promise(() => {});
    await openDialog();
    act(() => q("act-export-go")!.click());
    await flush();
    expect(h.saved).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ZONE_READ_TIMEOUT_MS);
    });
    await flush();
    expect(h.saved).toHaveLength(1);
    const [header] = h.saved[0].text.split("\r\n");
    expect(header.split(",").slice(0, 3)).toEqual(["Date", `Time (${local})`, "Time (UTC)"]);
  });

  it("aborts and saves nothing if the workspace switches while the zone read is in flight", async () => {
    let resolveZone!: (v: { shop: string; summary: { timeZone: string; updatedAt: string | null } | null }) => void;
    h.updatesSummary = () => new Promise((r) => (resolveZone = r));
    await openDialog();
    act(() => q("act-export-go")!.click());
    await flush();
    // Switch workspaces before the zone read resolves.
    act(() => setShop("pilot:b"));
    await flush();
    resolveZone({ shop: "pilot:a", summary: { timeZone: "Asia/Tokyo", updatedAt: "2026-12-20T15:00:00Z" } });
    await flush();
    expect(h.saved).toHaveLength(0);
  });
});
