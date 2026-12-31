// @vitest-environment jsdom
// Process-exit preview crash explanation (`run.phase === "ended"`), single polite live region (no duplicate alert),
// secret-masked Try fixing in Developer view, plain Owner view with zero developer clutter, strict iframe sandbox
// preservation on running previews, and 5-locale parity.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { LanePaneView } from "./LanePane";
import { LanePreviewView, type LanePreviewProps } from "./LanePreview";
import { OwnerPreviewPaneView, type OwnerPreviewPaneViewProps } from "./OwnerPreviewPane";
import { FRAME_SANDBOX } from "./previewFrame";
import { exitRun, linesRun, NOT_STARTED, startedRun, startingRun, type PreviewRun } from "./previewRun";
import type { PreviewRecord } from "./previewStore";
import { emptyLane, laneTests } from "./lane";

const DIR = "/home/you/.manut/lanes/northlight/order-form";
const URL = "http://localhost:5173/";
const HERE = { origin: "tauri://localhost", windows: false };
const FAKE_KEY = ["sk", "FAKE0000000000000000TEST"].join("-");
const PACKAGE = JSON.stringify({ scripts: { dev: "vite" } });

function record(over: Partial<PreviewRecord> = {}): PreviewRecord {
  return {
    dir: DIR,
    reading: false,
    project: { packageJson: PACKAGE, files: ["package.json"], envExample: null },
    plan: { argv: ["pnpm", "run", "dev"], label: "pnpm run dev" },
    readWhy: null,
    run: NOT_STARTED,
    openFailed: false,
    token: 1,
    ...over,
  };
}

function runningRecord(): PreviewRecord {
  const run: PreviewRun = linesRun(startedRun(startingRun("pnpm run dev", 1_000), 3), [`Local: ${URL}`]);
  return record({ run });
}

function crashedServerRecord(): PreviewRecord {
  const run: PreviewRun = exitRun(
    linesRun(startedRun(startingRun("pnpm run dev", 1_000), 3), [
      `Error: boom with ${FAKE_KEY}`,
    ]),
    1,
    false,
  );
  return record({ run });
}

function lanePreviewProps(over: Partial<LanePreviewProps> = {}): LanePreviewProps {
  return {
    dir: DIR,
    record: runningRecord(),
    samples: [],
    onStart: vi.fn(),
    onStop: vi.fn(),
    onOpen: vi.fn(),
    here: HERE,
    reloads: 0,
    onReload: vi.fn(),
    ...over,
  };
}

function ownerPreviewProps(over: Partial<OwnerPreviewPaneViewProps> = {}): OwnerPreviewPaneViewProps {
  return {
    title: "Order form",
    dir: DIR,
    record: runningRecord(),
    onStart: vi.fn(),
    onStop: vi.fn(),
    onOpen: vi.fn(),
    here: HERE,
    reloads: 0,
    onReload: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
}

beforeEach(() => setLang("en"));
afterEach(() => {
  setLang("en");
  vi.restoreAllMocks();
});

describe("crashed preview process-exit banners, single live region, Try fixing, and sandbox preservation", () => {
  it("shows a crash explanation on LanePreviewView when the dev server exits unexpectedly, uses one polite live region, and keeps secret-masked Try fixing", () => {
    const rec = crashedServerRecord();
    const onTryFix = vi.fn();
    const html = renderToStaticMarkup(
      createElement(LanePaneView, {
        view: "preview",
        onView: vi.fn(),
        files: [],
        needs: [],
        asked: null,
        onAdd: vi.fn(),
        preview: lanePreviewProps({ record: rec }),
        tests: laneTests(emptyLane()),
        onTryFix,
      }),
    );
    expect(html).toContain('data-testid="lane-preview-crash-banner"');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain('data-testid="lane-preview-try-fix"');
    expect(html).toContain('data-testid="lane-preview-start"');
    expect(html).not.toContain(FAKE_KEY);

    // Running preview iframe keeps strict sandbox and no-referrer policy unchanged.
    const runningHtml = renderToStaticMarkup(createElement(LanePreviewView, lanePreviewProps()));
    expect(runningHtml).toContain(`sandbox="${FRAME_SANDBOX}"`);
    expect(runningHtml).toContain('referrerPolicy="no-referrer"');
  });

  it("shows a plain owner crash explanation in OwnerPreviewPaneView using a single polite live region with zero developer clutter", () => {
    const exitedHtml = renderToStaticMarkup(
      createElement(OwnerPreviewPaneView, ownerPreviewProps({ record: crashedServerRecord() })),
    );
    expect(exitedHtml).toContain('data-testid="owner-preview-crash-banner"');
    expect(exitedHtml).not.toContain('role="alert"');
    expect(exitedHtml).toContain('role="status"');
    expect(exitedHtml).toContain(t("lane.owner.previewEnded"));
    expect(exitedHtml).toContain(t("lane.owner.previewCrashExited"));
    expect(exitedHtml).toContain('data-testid="owner-preview-start"');
    expect(exitedHtml).not.toContain("exit 1");
    expect(exitedHtml).not.toContain(FAKE_KEY);
    expect(exitedHtml).not.toContain("pnpm");

    // Running owner preview iframe keeps strict sandbox and no-referrer policy unchanged.
    const runningHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, ownerPreviewProps()));
    expect(runningHtml).toContain(`sandbox="${FRAME_SANDBOX}"`);
    expect(runningHtml).toContain('referrerPolicy="no-referrer"');
  });

  it("renders process-exit crash copy cleanly across all 5 locales with exact button names, zero Thai particles, zero em-dashes, and zero raw slots", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const devHtml = renderToStaticMarkup(
        createElement(LanePreviewView, lanePreviewProps({ record: crashedServerRecord() })),
      );
      const ownerHtml = renderToStaticMarkup(
        createElement(OwnerPreviewPaneView, ownerPreviewProps({ record: crashedServerRecord() })),
      );
      for (const html of [devHtml, ownerHtml]) {
        expect(html, lang).not.toMatch(/\{\w+\}/);
        expect(html, lang).not.toContain("\u2014");
        expect(html, lang).not.toContain('role="alert"');
        if (lang === "th") {
          expect(html).not.toMatch(/(ค่ะ|คะ|ครับ)/);
        }
      }
      expect(t("lane.preview.crashTitle"), lang).toBeTruthy();
      expect(t("lane.owner.previewCrashTitle"), lang).toBeTruthy();
      // Shared LanePreviewView exited copy names Start again and does not promise Try fixing (unavailable in TerminalPreviewPane).
      expect(t("lane.preview.crashExited"), lang).toContain(t("lane.preview.startAgain"));
      expect(t("lane.preview.crashExited"), lang).not.toContain(t("lane.tryFix"));
      expect(t("lane.owner.previewCrashExited"), lang).toContain(t("lane.owner.previewTryAgain"));
    }
  });
});
