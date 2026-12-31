// @vitest-environment jsdom
// Crashed preview explanation banner, Reload recovery, secret-masked Try fixing, accessible draft preservation,
// strict iframe sandbox preservation, and 5-locale parity across Developer and Owner preview panes.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { PageFrame } from "./designFrame";
import { buildPreviewFixPrompt, LanePaneView } from "./LanePane";
import { LanePreviewView, type LanePreviewProps } from "./LanePreview";
import { OwnerPreviewPaneView, type OwnerPreviewPaneViewProps } from "./OwnerPreviewPane";
import {
  captureAccessibleFormDrafts,
  inspectFrameCrash,
  restoreAccessibleFormDrafts,
} from "./previewCrash";
import { FRAME_SANDBOX } from "./previewFrame";
import { exitRun, linesRun, NOT_STARTED, startedRun, startingRun, type PreviewRun } from "./previewRun";
import type { PreviewRecord } from "./previewStore";
import { emptyLane, laneTests } from "./lane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function buildFormDoc(
  title: string,
  values: { customer: string; note: string; pin: string },
): Document {
  const doc = document.implementation.createHTMLDocument(title);
  const form = doc.createElement("form");
  const customer = doc.createElement("input");
  customer.name = "customer";
  customer.value = values.customer;
  const note = doc.createElement("textarea");
  note.name = "note";
  note.value = values.note;
  const pin = doc.createElement("input");
  pin.name = "pin";
  pin.type = "password";
  pin.value = values.pin;
  form.append(customer, note, pin);
  doc.body.append(form);
  return doc;
}

describe("previewCrash pure helpers", () => {
  it("treats cross-origin SecurityError as healthy (never weakens sandbox) and flags blank same-origin documents", () => {
    const crossOrigin = {} as HTMLIFrameElement;
    Object.defineProperty(crossOrigin, "contentDocument", {
      get() {
        throw new DOMException("Blocked a frame with origin", "SecurityError");
      },
    });
    expect(inspectFrameCrash(crossOrigin, URL)).toBeNull();

    const blankDoc = document.implementation.createHTMLDocument("");
    const blankFrame = { contentDocument: blankDoc } as unknown as HTMLIFrameElement;
    expect(inspectFrameCrash(blankFrame, URL)).toBe("blank");

    const loadedDoc = document.implementation.createHTMLDocument("App");
    const rootDiv = loadedDoc.createElement("div");
    rootDiv.id = "root";
    const h1 = loadedDoc.createElement("h1");
    h1.textContent = "Ready";
    rootDiv.append(h1);
    loadedDoc.body.append(rootDiv);
    const healthyFrame = { contentDocument: loadedDoc } as unknown as HTMLIFrameElement;
    expect(inspectFrameCrash(healthyFrame, URL)).toBeNull();
  });

  it("captures and restores non-password accessible form drafts while skipping passwords, revealed secret fields, masking tokens, using null-proto storage, and skipping cross-origin frames", () => {
    const crossOrigin = {} as HTMLIFrameElement;
    Object.defineProperty(crossOrigin, "contentDocument", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    expect(captureAccessibleFormDrafts(crossOrigin)).toBeNull();

    const doc = buildFormDoc("Form", {
      customer: "Suda",
      note: `Deliver tomorrow key ${FAKE_KEY}`,
      pin: "super-secret-pin",
    });
    // Add revealed password / secret / token / OTP text inputs (type="text") that MUST be excluded.
    const form = doc.querySelector("form")!;
    for (const [name, val] of [
      ["user_password", "my-revealed-pass"],
      ["api_key", "key-value"],
      ["otp_code", "123456"],
      ["card_cvv", "999"],
    ] as const) {
      const inp = doc.createElement("input");
      inp.type = "text";
      inp.name = name;
      inp.value = val;
      form.append(inp);
    }
    const frame = { contentDocument: doc } as unknown as HTMLIFrameElement;
    const saved = captureAccessibleFormDrafts(frame);
    expect(saved).not.toBeNull();
    expect(Object.getPrototypeOf(saved)).toBeNull();
    expect(saved!.customer).toBe("Suda");
    expect(saved!.note).toContain("Deliver tomorrow");
    expect(saved!.note).not.toContain(FAKE_KEY);
    expect(saved).not.toHaveProperty("pin");
    expect(saved).not.toHaveProperty("user_password");
    expect(saved).not.toHaveProperty("api_key");
    expect(saved).not.toHaveProperty("otp_code");
    expect(saved).not.toHaveProperty("card_cvv");

    // Simulate reload with empty inputs
    const freshDoc = buildFormDoc("Form", {
      customer: "",
      note: "",
      pin: "",
    });
    const freshFrame = { contentDocument: freshDoc } as unknown as HTMLIFrameElement;
    expect(restoreAccessibleFormDrafts(freshFrame, saved)).toBe(true);
    expect(freshDoc.querySelector<HTMLInputElement>('input[name="customer"]')!.value).toBe("Suda");
    expect(freshDoc.querySelector<HTMLTextAreaElement>('textarea[name="note"]')!.value).not.toContain(FAKE_KEY);
    expect(freshDoc.querySelector<HTMLInputElement>('input[name="pin"]')!.value).toBe("");
  });
});

describe("crashed preview banners, Reload, Try fixing, and sandbox preservation", () => {
  it("shows an explicit crash explanation banner with Reload on PageFrame when frameCrash is set, without weakening sandbox", () => {
    const onReload = vi.fn();
    const html = renderToStaticMarkup(
      createElement(PageFrame, {
        src: URL,
        reloads: 0,
        here: HERE,
        frameCrash: "load_error",
        onReload,
      }),
    );
    expect(html).toContain('data-testid="lane-preview-crash-banner"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="lane-preview-crash-reload"');
    expect(html).toContain(`sandbox="${FRAME_SANDBOX}"`);
    expect(html).toContain('referrerPolicy="no-referrer"');
  });

  it("shows a crash banner on LanePreviewView when the dev server exits unexpectedly and preserves Try fixing with secret masking", () => {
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
    expect(html).toContain('data-testid="lane-preview-try-fix"');
    expect(html).toContain('data-testid="lane-preview-start"');
    expect(html).not.toContain('data-testid="lane-preview-crash-reload"');
    expect(html).not.toContain(FAKE_KEY);

    // Frame crash also produces a secret-masked Try fixing prompt
    const framePrompt = buildPreviewFixPrompt(runningRecord(), "blank");
    expect(framePrompt).not.toBeNull();
    expect(framePrompt!).toContain("preview");
  });

  it("triggers crash banner on iframe error event in live DOM and Reload clears/reloads", () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);
    const onFrameCrash = vi.fn();
    const onReload = vi.fn();

    act(() => {
      root.render(
        createElement(LanePreviewView, {
          ...lanePreviewProps({
            frameCrash: null,
            onFrameCrash,
            onReload,
          }),
        }),
      );
    });
    const iframe = div.querySelector<HTMLIFrameElement>('[data-testid="lane-preview-frame"]')!;
    expect(iframe.getAttribute("sandbox")).toBe(FRAME_SANDBOX);
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");

    act(() => {
      iframe.dispatchEvent(new Event("error"));
    });
    expect(onFrameCrash).toHaveBeenCalledWith("load_error");

    act(() => {
      root.render(
        createElement(LanePreviewView, {
          ...lanePreviewProps({
            frameCrash: "load_error",
            onFrameCrash,
            onReload,
          }),
        }),
      );
    });
    const reloadBtn = div.querySelector<HTMLButtonElement>('[data-testid="lane-preview-crash-reload"]')!;
    expect(reloadBtn).not.toBeNull();
    act(() => reloadBtn.click());
    expect(onReload).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it("shows a plain owner crash banner in OwnerPreviewPaneView for both frame crash and server exit with zero developer clutter", () => {
    const frameCrashHtml = renderToStaticMarkup(
      createElement(OwnerPreviewPaneView, ownerPreviewProps({ frameCrash: "blank" })),
    );
    expect(frameCrashHtml).toContain('data-testid="owner-preview-crash-banner"');
    expect(frameCrashHtml).toContain('data-testid="owner-preview-crash-reload"');
    expect(frameCrashHtml).toContain(`sandbox="${FRAME_SANDBOX}"`);
    expect(frameCrashHtml).toContain('referrerPolicy="no-referrer"');

    const exitedHtml = renderToStaticMarkup(
      createElement(OwnerPreviewPaneView, ownerPreviewProps({ record: crashedServerRecord() })),
    );
    expect(exitedHtml).toContain('data-testid="owner-preview-crash-banner"');
    expect(exitedHtml).toContain('data-testid="owner-preview-start"');
    expect(exitedHtml).not.toContain('data-testid="owner-preview-crash-reload"');
    expect(exitedHtml).not.toContain("exit 1");
    expect(exitedHtml).not.toContain(FAKE_KEY);
    expect(exitedHtml).not.toContain("pnpm");
  });

  it("renders crash banners cleanly across all 5 locales with zero Thai particles, zero em-dashes, and zero raw slots", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const devHtml = renderToStaticMarkup(
        createElement(LanePreviewView, lanePreviewProps({ frameCrash: "load_error" })),
      );
      const ownerHtml = renderToStaticMarkup(
        createElement(OwnerPreviewPaneView, ownerPreviewProps({ frameCrash: "blank" })),
      );
      for (const html of [devHtml, ownerHtml]) {
        expect(html, lang).not.toMatch(/\{\w+\}/);
        expect(html, lang).not.toContain("\u2014");
        if (lang === "th") {
          expect(html).not.toMatch(/(ค่ะ|คะ|ครับ)/);
        }
      }
      expect(t("lane.preview.crashTitle"), lang).toBeTruthy();
      expect(t("lane.preview.crashBody"), lang).toBeTruthy();
      // Server-exited copy names the exact real button shown in each language (Start again / Try again).
      expect(t("lane.preview.crashExited"), lang).toContain(t("lane.preview.startAgain"));
      expect(t("lane.owner.previewCrashExited"), lang).toContain(t("lane.owner.previewTryAgain"));
    }
  });
});
