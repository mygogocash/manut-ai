// Component and 4-locale rendering tests for LaneOverlapPanelView (UX E06, #1120).
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang, type Lang } from "../i18n";
import { compareLaneOverlaps } from "./laneOverlap";
import { LaneOverlapPanelView } from "./LaneOverlapPanel";

afterEach(() => setLang("en"));

describe("LaneOverlapPanelView (UX E06, #1120)", () => {
  const report = compareLaneOverlaps(
    [
      {
        id: "l1",
        title: "Rename cart helper",
        branch: "kit/rename-cart",
        repoRoot: "/code/alpha",
        base: "main",
        status: "checked",
        paths: [{ path: "src/cart.ts", from: "src/oldCart.ts", kind: "update" }],
      },
      {
        id: "l2",
        title: "Fix cart total",
        branch: "kit/fix-cart",
        repoRoot: "/code/alpha",
        base: "main",
        status: "working",
        paths: [{ path: "src/oldCart.ts", kind: "update" }],
      },
      {
        id: "l3",
        title: "Unscanned lane",
        branch: "kit/unscanned",
        repoRoot: "/code/alpha",
        base: "main",
        status: "not_run",
        paths: null,
      },
    ],
    { repoRoot: "/code/alpha" },
  );

  it("renders advisory-only labels, shared rename paths, suggested inspection order, and unknown lanes in all 4 locales", () => {
    for (const lang of ["en", "ja", "ko", "zh"] as Lang[]) {
      setLang(lang);
      const html = renderToString(
        createElement(LaneOverlapPanelView, {
          report,
          open: true,
          onToggle: vi.fn(),
          onOpenLane: vi.fn(),
        }),
      );
      expect(html, lang).toContain('data-testid="lane-overlap-panel"');
      expect(html, lang).toContain('data-advisory="true"');
      expect(html, lang).toContain('data-proven-conflict="false"');
      expect(html, lang).toContain('data-testid="lane-overlap-rename"');
      expect(html, lang).toContain('data-testid="lane-overlap-order"');
      expect(html, lang).toContain('data-testid="lane-overlap-unknown"');
      expect(html, lang).toContain("src/oldCart.ts");
    }
  });

  it("renders nothing when there are neither overlaps nor unknown lanes", () => {
    const empty = compareLaneOverlaps(
      [
        { id: "a", title: "A", branch: "kit/a", repoRoot: "/code/alpha", base: "main", status: "checked", paths: [{ path: "src/a.ts" }] },
        { id: "b", title: "B", branch: "kit/b", repoRoot: "/code/alpha", base: "main", status: "checked", paths: [{ path: "src/b.ts" }] },
      ],
      { repoRoot: "/code/alpha" },
    );
    const html = renderToString(
      createElement(LaneOverlapPanelView, {
        report: empty,
        open: true,
        onToggle: vi.fn(),
        onOpenLane: vi.fn(),
      }),
    );
    expect(html).toBe("");
  });
});
