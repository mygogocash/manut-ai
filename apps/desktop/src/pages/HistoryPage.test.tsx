// @vitest-environment jsdom
// HistoryPage leaving rows: 150ms inert fade in place, quick double removes, undo mid-fade, scope reset, cap, and reduced motion (M1).
import { act, StrictMode, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { LEAVE_MS } from "../ui/leave";
import {
  HistoryView,
  MAX_LEAVING_HISTORY_ROWS,
  useLeavingHistoryRows,
  type HistoryDayView,
  type HistoryRowView,
} from "./HistoryPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (id: string, title: string, onOpen: () => void = () => {}): HistoryRowView => ({
  key: `kami:${id}`,
  rowKey: `thread:kami:${id}`,
  bot: "kami",
  title,
  who: "Kami",
  status: "idle",
  time: "09:10",
  open: onOpen,
});

function Harness({ days, scope }: { days: HistoryDayView[]; scope: string }) {
  const paneRef = useRef<HTMLDivElement>(null);
  const leaving = useLeavingHistoryRows(days, scope, paneRef);
  return (
    <HistoryView
      days={days}
      query=""
      hasThreads={days.some((d) => d.rows.length > 0)}
      onQuery={() => {}}
      paneRef={paneRef}
      flipScope={scope}
      leaving={leaving}
    />
  );
}

describe("HistoryPage leaving rows", () => {
  let host: HTMLDivElement;
  let root: Root;

  const liveRows = () => [...host.querySelectorAll<HTMLButtonElement>('[data-testid="history-row"]')];
  const leavingRows = () => [...host.querySelectorAll<HTMLElement>('[data-testid="history-row-leaving"]')];

  beforeEach(() => {
    vi.useFakeTimers();
    setLang("en");
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    document.documentElement.style.setProperty("--move-fade-out", "150ms");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.documentElement.style.removeProperty("--move-fade-out");
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps two quickly removed rows fading inert in place for 150ms while live rows update immediately and clicks on ghosts do nothing", () => {
    const openA = vi.fn();
    const openB = vi.fn();
    const openC = vi.fn();
    const a = row("t1", "Late parcels", openA);
    const b = row("t2", "Spring teaser", openB);
    const c = row("t3", "Check books", openC);

    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [a, b, c] }]} scope="shop1|0||all" />));
    expect(liveRows()).toHaveLength(3);
    expect(leavingRows()).toHaveLength(0);

    // Remove first row: live list drops to 2 immediately, leaving ghost fades inert out of layout.
    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [b, c] }]} scope="shop1|0||all" />));
    expect(liveRows().map((el) => el.textContent)).toEqual([expect.stringContaining("Spring teaser"), expect.stringContaining("Check books")]);
    expect(leavingRows()).toHaveLength(1);
    const ghostA = leavingRows()[0];
    expect(ghostA.dataset.leavingKey).toBe("kami:t1");
    expect(ghostA.hasAttribute("data-leaving")).toBe(true);
    expect(ghostA.hasAttribute("inert")).toBe(true);
    expect(ghostA.getAttribute("aria-hidden")).toBe("true");
    expect(ghostA.style.position).toBe("absolute");
    expect(ghostA.style.pointerEvents).toBe("none");
    expect(ghostA.getAttribute("style")).toContain("animation: var(--anim-leave)");

    // Clicking the fading row does nothing.
    act(() => ghostA.click());
    expect(openA).not.toHaveBeenCalled();

    // Quick second remove 50ms later takes a different row (b); both ghosts fade concurrently.
    act(() => {
      vi.advanceTimersByTime(50);
    });
    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [c] }]} scope="shop1|0||all" />));
    expect(liveRows()).toHaveLength(1);
    expect(leavingRows().map((el) => el.dataset.leavingKey)).toEqual(["kami:t1", "kami:t2"]);

    // 100ms later, ghost A finishes and leaves; ghost B stays for its remaining 50ms.
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(leavingRows().map((el) => el.dataset.leavingKey)).toEqual(["kami:t2"]);

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(leavingRows()).toHaveLength(0);
  });

  it("drops the leaving ghost immediately when Undo restores the row mid-fade", () => {
    const a = row("t1", "Late parcels");
    const b = row("t2", "Spring teaser");

    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [a, b] }]} scope="shop1|0||all" />));
    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [b] }]} scope="shop1|0||all" />));
    expect(leavingRows().map((el) => el.dataset.leavingKey)).toEqual(["kami:t1"]);

    // Undo within 60ms: ghost disappears immediately and row A is back in slot 0.
    act(() => {
      vi.advanceTimersByTime(60);
    });
    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [a, b] }]} scope="shop1|0||all" />));
    expect(leavingRows()).toHaveLength(0);
    expect(liveRows().map((el) => el.textContent)).toEqual([expect.stringContaining("Late parcels"), expect.stringContaining("Spring teaser")]);

    // Stale leave timer must not affect anything after Undo.
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS * 2);
    });
    expect(liveRows()).toHaveLength(2);
    expect(leavingRows()).toHaveLength(0);
  });

  it("clears leaving ghosts immediately on search, filter, or workspace switch", () => {
    const a = row("t1", "Late parcels");
    const b = row("t2", "Spring teaser");

    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [a, b] }]} scope="shop1|0||all" />));
    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [b] }]} scope="shop1|0||all" />));
    expect(leavingRows()).toHaveLength(1);

    // Switching workspace (or search/filter scope) clears all ghosts immediately.
    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [b] }]} scope="shop2|0||all" />));
    expect(leavingRows()).toHaveLength(0);
  });

  it("caps simultaneous leaving ghosts at MAX_LEAVING_HISTORY_ROWS (limit plus one)", () => {
    const many = Array.from({ length: MAX_LEAVING_HISTORY_ROWS + 1 }, (_, i) => row(`t${i}`, `Chat ${i}`));
    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: many }]} scope="shop1|0||all" />));
    act(() => root.render(<Harness days={[]} scope="shop1|0||all" />));
    expect(leavingRows()).toHaveLength(MAX_LEAVING_HISTORY_ROWS);

    act(() => {
      vi.advanceTimersByTime(LEAVE_MS);
    });
    expect(leavingRows()).toHaveLength(0);
  });

  it("keeps leaving row timers clean and bounded under React StrictMode", () => {
    const many = Array.from({ length: MAX_LEAVING_HISTORY_ROWS + 2 }, (_, i) => row(`s${i}`, `Strict ${i}`));
    act(() =>
      root.render(
        <StrictMode>
          <Harness days={[{ key: "today", label: "Today", date: null, rows: many }]} scope="shop1|0||all" />
        </StrictMode>,
      ),
    );
    act(() =>
      root.render(
        <StrictMode>
          <Harness days={[]} scope="shop1|0||all" />
        </StrictMode>,
      ),
    );
    expect(leavingRows()).toHaveLength(MAX_LEAVING_HISTORY_ROWS);

    act(() => {
      vi.advanceTimersByTime(LEAVE_MS);
    });
    expect(leavingRows()).toHaveLength(0);
  });

  it("removes rows immediately with no leaving ghost under prefers-reduced-motion: reduce", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    const a = row("t1", "Late parcels");
    const b = row("t2", "Spring teaser");

    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [a, b] }]} scope="shop1|0||all" />));
    act(() => root.render(<Harness days={[{ key: "today", label: "Today", date: null, rows: [b] }]} scope="shop1|0||all" />));
    expect(liveRows()).toHaveLength(1);
    expect(leavingRows()).toHaveLength(0);
  });
});
