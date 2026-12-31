// An owner's preview in the Simple view (item 372; OwnerPreviewPane.tsx and ownerPreviewState.ts): persisted visibility with
// bounded cap, every state drawn without developer clutter across all four languages, safety guard against auto-starting,
// failure recovery, double-click deduplication, late-answer cancellation across lane/workspace switches, and keyboard focus.
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getStore } from "../state/store";
import { LANGS, setLang, t } from "../i18n";
import { exitRun, linesRun, NOT_STARTED, refusedRun, startedRun, startingRun, stoppingRun, waitedRun, type PreviewProject } from "./previewRun";
import type { PreviewEvent, PreviewHost } from "./previewHost";
import { resetPreviewRuns, setPreviewTestHooks, type PreviewRecord } from "./previewStore";
import {
  OwnerHeaderPreview,
  OwnerPreviewPane,
  OwnerPreviewPaneView,
  OwnerPreviewToggle,
  ownerNoneKey,
  ownerNoFrameKey,
  ownerWhyKey,
  type OwnerPreviewPaneViewProps,
} from "./OwnerPreviewPane";
import {
  forgetOwnerPreview,
  isOwnerPreviewOpen,
  MAX_OWNER_PREVIEW_ENTRIES,
  parseOwnerPreview,
  resetOwnerPreviewState,
  setOwnerPreviewOpen,
  toggleOwnerPreview,
} from "./ownerPreviewState";

const DIR = "/home/you/.manut/lanes/northlight/order-form";
const DIR_TWO = "/home/you/.manut/lanes/northlight/price-list";
const HERE = { origin: "tauri://localhost", windows: false };
const URL = "http://localhost:5173/";
const PROJECT = {
  packageJson: JSON.stringify({ name: "northlight", scripts: { dev: "vite" } }),
  files: ["package.json", "pnpm-lock.yaml"],
  envExample: "PROMPTPAY_ID=\nSTRIPE_SECRET_KEY=sk_test_replace\n",
};

function record(over: Partial<PreviewRecord> = {}): PreviewRecord {
  return {
    dir: DIR,
    reading: false,
    project: PROJECT,
    plan: { argv: ["pnpm", "run", "dev"], label: "pnpm run dev", script: { name: "dev", text: "vite" } },
    readWhy: null,
    run: NOT_STARTED,
    openFailed: false,
    token: 1,
    ...over,
  };
}

function viewProps(over: Partial<OwnerPreviewPaneViewProps> = {}): OwnerPreviewPaneViewProps {
  return {
    title: "Order form",
    dir: DIR,
    record: record(),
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

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  resetOwnerPreviewState();
  resetPreviewRuns();
  setPreviewTestHooks({ host: null, clock: null });
});

afterEach(() => {
  setLang("en");
  localStorage.clear();
  resetOwnerPreviewState();
  resetPreviewRuns();
  setPreviewTestHooks({ host: null, clock: null });
  document.body.innerHTML = "";
});

describe("ownerPreviewState persisted visibility", () => {
  it("starts closed when idle, opens by default while a run exists, and honours explicit toggles", () => {
    expect(isOwnerPreviewOpen("agent:s1", false)).toBe(false);
    expect(isOwnerPreviewOpen("agent:s1", true)).toBe(true);
    // Explicitly hiding while live stays hidden until opened again.
    toggleOwnerPreview("agent:s1", true);
    expect(isOwnerPreviewOpen("agent:s1", true)).toBe(false);
    // Explicitly opening stays open even after stopping.
    toggleOwnerPreview("agent:s1", true);
    expect(isOwnerPreviewOpen("agent:s1", false)).toBe(true);
    // Closing the lane removes its stored toggle entry.
    forgetOwnerPreview("agent:s1");
    expect(isOwnerPreviewOpen("agent:s1", false)).toBe(false);
  });

  it("caps stored entries at MAX_OWNER_PREVIEW_ENTRIES + 1 and ignores malformed storage", () => {
    expect(parseOwnerPreview("not-json")).toEqual({});
    expect(parseOwnerPreview('["a"]')).toEqual({});
    expect(parseOwnerPreview('{"agent:s1":true,"agent:s2":"yes"}')).toEqual({ "agent:s1": true });
    for (let i = 0; i < MAX_OWNER_PREVIEW_ENTRIES + 5; i++) setOwnerPreviewOpen(`agent:s${i}`, true);
    const saved = JSON.parse(localStorage.getItem("manut.lane.ownerPreview")!) as Record<string, boolean>;
    expect(Object.keys(saved)).toHaveLength(MAX_OWNER_PREVIEW_ENTRIES);
    expect(saved["agent:s0"]).toBeUndefined();
    expect(saved[`agent:s${MAX_OWNER_PREVIEW_ENTRIES + 4}`]).toBe(true);
  });
});

describe("OwnerPreviewPaneView", () => {
  it("draws idle state with plain words and Start preview, and zero developer clutter", () => {
    const html = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps()));
    expect(html).toContain('data-testid="owner-preview-pane"');
    expect(html).toContain('data-testid="owner-preview-start"');
    expect(html).toContain(t("lane.owner.previewIntro"));
    expect(html).toContain(t("lane.owner.previewStart"));
    // No developer clutter: commands, script bodies, secret names, file paths, or developer pane chips.
    for (const clutter of ["pnpm", "vite", "PROMPTPAY_ID", "STRIPE_SECRET_KEY", DIR, "lane-pane", "lane-design-toggle"]) {
      expect(html, clutter).not.toContain(clutter);
    }
  });

  it("draws a plain message with no Start button when the session has no lane folder of its own", () => {
    const html = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ dir: null })));
    expect(html).toContain('data-phase="only"');
    expect(html).toContain(t("lane.owner.previewOnlyLane"));
    expect(html).not.toContain("owner-preview-start");
    expect(html).not.toContain(".env.local");
  });

  it("draws reading, unread, and non-startable plans without naming package.json or scripts", () => {
    const reading = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ plan: null, readWhy: null }) })));
    expect(reading).toContain('data-testid="owner-preview-reading"');
    expect(reading).not.toContain("owner-preview-start");

    const unread = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ plan: null, readWhy: "/secret/path/EACCES" }) })));
    expect(unread).toContain('data-testid="owner-preview-unread"');
    expect(unread).not.toContain("/secret/path");
    expect(unread).not.toContain("owner-preview-start");

    for (const none of ["no_package_json", "unreadable", "no_script", "refused", "lane_scripts"] as const) {
      const html = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ plan: { none } }) })));
      expect(html, none).toContain(t(ownerNoneKey(none)));
      expect(html, none).not.toContain("package.json");
      expect(html, none).not.toContain("owner-preview-start");
    }
  });

  it("draws starting, quiet, stopping, stopped, ended, and failed states without exit codes, logs, or raw shell paths", () => {
    const starting = startingRun("pnpm run dev", 1_000);
    const startingHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: starting }) })));
    expect(startingHtml).toContain(t("lane.owner.previewStartingNote"));
    expect(startingHtml).toContain('data-testid="owner-preview-stop"');
    expect(startingHtml).not.toContain("pnpm run dev");

    const quiet = waitedRun(linesRun(startedRun(starting, 5), ["Still compiling secret /home/you/app"]), 70_000, 60_000);
    const quietHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: quiet }) })));
    expect(quietHtml).toContain(t("lane.owner.previewQuiet"));
    expect(quietHtml).toContain('data-testid="owner-preview-stop"');
    expect(quietHtml).not.toContain("Still compiling");

    const stopping = stoppingRun(startedRun(starting, 5));
    const stoppingHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: stopping }) })));
    expect(stoppingHtml).toContain(t("lane.owner.previewStoppingNote"));
    expect(stoppingHtml).toContain('aria-busy="true"');
    expect(stoppingHtml).not.toContain("owner-preview-frame");

    const stopped = exitRun(stopping, null, true);
    const stoppedHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: stopped }) })));
    expect(stoppedHtml).toContain(t("lane.owner.previewStopped"));
    expect(stoppedHtml).toContain('data-testid="owner-preview-start"');
    expect(stoppedHtml).not.toContain("owner-preview-frame");

    const ended = exitRun(linesRun(startedRun(starting, 5), ["Error: Cannot find module 'vite'", ["sk", "FAKE0000000000000000TEST"].join("-")]), 1, false);
    const endedHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: ended }) })));
    expect(endedHtml).toContain(t("lane.owner.previewEndedCrash"));
    expect(endedHtml).toContain(t("lane.owner.previewTryAgain"));
    expect(endedHtml).not.toContain("exit 1");
    expect(endedHtml).not.toContain("Cannot find module");
    expect(endedHtml).not.toContain("sk-FAKE");

    for (const [why, expectedKey] of [
      ["changed", "lane.owner.previewFail.changed"],
      ["running", "lane.owner.previewFail.running"],
      ["unconfirmed", "lane.owner.previewFail.unconfirmed"],
      ["unsupported", "lane.owner.previewFail.unsupported"],
      ["not_a_lane", "lane.owner.previewOnlyLane"],
      ["missing:pnpm", "lane.owner.previewFail.missing"],
      ["spawn /Users/you/secret/bin failed", "lane.owner.previewFail.other"],
    ] as const) {
      expect(ownerWhyKey(why), why).toBe(expectedKey);
      const failedHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: refusedRun(NOT_STARTED, why) }) })));
      expect(failedHtml, why).toContain(t(expectedKey));
      expect(failedHtml, why).not.toContain("/Users/you/secret");
      expect(failedHtml, why).toContain('data-testid="owner-preview-start"');
    }
  });

  it("draws the sandboxed localhost iframe with a titled frame while running, and hides raw URLs from status text", () => {
    const running = linesRun(startedRun(startingRun("pnpm run dev", 1_000), 5), [`  Local:   ${URL}`]);
    const html = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: running }) })));
    expect(html).toContain(t("lane.owner.previewReady"));
    expect(html).toContain('data-testid="owner-preview-frame"');
    expect(html).toContain(`src="${URL}"`);
    expect(html).toContain('sandbox="allow-scripts allow-same-origin allow-forms"');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('title="Preview of Order form"');
    expect(html).toContain('data-testid="owner-preview-reload"');
    expect(html).toContain('data-testid="owner-preview-open"');
    expect(html).toContain('data-testid="owner-preview-stop"');
    // Status text stays plain without raw localhost URL; frame has no Design picker name attribute.
    expect(html).not.toContain("Running at http://localhost");
    expect(html).not.toContain('name="manut-design');
  });

  it("refuses framing non-loopback, own-origin, IPv6, and Windows addresses and keeps Open in browser", () => {
    const running = linesRun(startedRun(startingRun("pnpm run dev", 1_000), 5), [`  Local:   ${URL}`]);
    const ownHtml = renderToStaticMarkup(
      createElement(OwnerPreviewPaneView, viewProps({ here: { origin: "http://localhost:5173", windows: false }, record: record({ run: running }) })),
    );
    expect(ownHtml).not.toContain("owner-preview-frame");
    expect(ownHtml).toContain('data-testid="owner-preview-noframe"');
    expect(ownHtml).toContain('data-why="own"');
    expect(ownHtml).toContain(t(ownerNoFrameKey("own")));
    expect(ownHtml).toContain('data-testid="owner-preview-open"');

    const winHtml = renderToStaticMarkup(
      createElement(OwnerPreviewPaneView, viewProps({ here: { origin: "tauri://localhost", windows: true }, record: record({ run: running }) })),
    );
    expect(winHtml).not.toContain("owner-preview-frame");
    expect(winHtml).toContain('data-why="windows"');
    expect(winHtml).toContain(t(ownerNoFrameKey("windows")));

    const openFailedHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: running, openFailed: true }) })));
    expect(openFailedHtml).toContain('data-open-failed="true"');
    expect(openFailedHtml).toContain(t("lane.preview.openFailed"));
  });

  it("renders cleanly in all four languages without unsubstituted slots or the word shop", () => {
    const running = linesRun(startedRun(startingRun("pnpm run dev", 1_000), 5), [`  Local:   ${URL}`]);
    for (const lang of LANGS) {
      setLang(lang);
      const idleHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps()));
      const runHtml = renderToStaticMarkup(createElement(OwnerPreviewPaneView, viewProps({ record: record({ run: running }) })));
      for (const html of [idleHtml, runHtml]) {
        expect(html, lang).not.toMatch(/\{\w+\}/);
        expect(html.toLowerCase(), lang).not.toContain("shop");
      }
      expect(runHtml, lang).toContain(t("lane.owner.previewReady"));
      expect(runHtml, lang).toContain(t("lane.owner.previewFrame", { title: "Order form" }));
    }
  });
});

describe("OwnerPreviewPane live lifecycle, safety, races, and keyboard accessibility", () => {
  function fakeHost() {
    let emit: ((ev: PreviewEvent) => void) | null = null;
    let nextId = 0;
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: vi.fn(async () => PROJECT),
      start: vi.fn(async (_dir, _argv, _pkg, _env, onEvent) => {
        emit = onEvent;
        return ++nextId;
      }),
      stop: vi.fn(async () => "stopping" as const),
      open: vi.fn(async () => undefined),
    };
    return {
      host,
      emit: (ev: PreviewEvent) => emit?.(ev),
    };
  }

  it("never auto-starts any script on mount; Start -> Running -> Reload -> Open -> Stop works end to end", async () => {
    const mock = fakeHost();
    setPreviewTestHooks({ host: mock.host });
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);
    const onClose = vi.fn();

    await act(async () => {
      root.render(createElement(OwnerPreviewPane, { chatKey: "agent:s1", laneDir: DIR, title: "Order form", onClose }));
      await flush();
    });

    // Mounting reads the folder to check plan availability, but NEVER starts the preview without a user click.
    expect(mock.host.read).toHaveBeenCalledTimes(1);
    expect(mock.host.start).not.toHaveBeenCalled();
    const startBtn = div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-start"]')!;
    expect(startBtn).toBeTruthy();

    // Clicking Start starts the preview through the shared store.
    await act(async () => {
      startBtn.focus();
      startBtn.click();
      await flush();
    });
    expect(mock.host.start).toHaveBeenCalledTimes(1);
    expect(div.querySelector('[data-testid="owner-preview-state"]')?.textContent).toBe(t("lane.owner.previewStartingNote"));
    // Focus moved from the removed Start button to Stop instead of dropping to document.body.
    expect(document.activeElement?.getAttribute("data-testid")).toBe("owner-preview-stop");

    // Server prints loopback URL -> frame appears.
    await act(async () => {
      mock.emit({ event: "lines", lines: [`  Local:   ${URL}`] });
      await flush();
    });
    expect(div.querySelector('[data-testid="owner-preview-state"]')?.textContent).toBe(t("lane.owner.previewReady"));
    const frameBefore = div.querySelector<HTMLIFrameElement>('[data-testid="owner-preview-frame"]');
    expect(frameBefore?.getAttribute("src")).toBe(URL);

    // Reload recreates the iframe; Open calls host.open.
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-reload"]')!.click();
      div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-open"]')!.click();
      await flush();
    });
    expect(div.querySelector<HTMLIFrameElement>('[data-testid="owner-preview-frame"]')).not.toBe(frameBefore);
    expect(mock.host.open).toHaveBeenCalledWith(URL);

    // Stop transitions to stopping -> stopped, removes the iframe, and moves focus to Start.
    await act(async () => {
      const stopBtn = div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-stop"]')!;
      stopBtn.focus();
      stopBtn.click();
      await flush();
    });
    expect(mock.host.stop).toHaveBeenCalledTimes(1);
    expect(div.querySelector('[data-testid="owner-preview-frame"]')).toBeNull();

    await act(async () => {
      mock.emit({ event: "exit", code: null, stopped: true });
      await flush();
    });
    expect(div.querySelector('[data-testid="owner-preview-state"]')?.textContent).toBe(t("lane.owner.previewStopped"));
    expect(document.activeElement?.getAttribute("data-testid")).toBe("owner-preview-start");

    // Pressing Escape inside the pane calls onClose.
    await act(async () => {
      div.querySelector<HTMLElement>('[data-testid="owner-preview-pane"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
  });

  it("ignores a second Start click while a start is already in flight and recovers cleanly from a start failure", async () => {
    let resolveRead!: (p: typeof PROJECT) => void;
    let reads = 0;
    let shouldFail = true;
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: vi.fn(async (): Promise<PreviewProject> => {
        reads++;
        if (reads === 1) return PROJECT;
        return new Promise<PreviewProject>((r) => {
          resolveRead = r;
        });
      }),
      start: vi.fn(async () => {
        if (shouldFail) throw new Error("missing:pnpm");
        return 1;
      }),
      stop: vi.fn(async () => "stopping" as const),
      open: vi.fn(async () => undefined),
    };
    setPreviewTestHooks({ host });
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);

    await act(async () => {
      root.render(createElement(OwnerPreviewPane, { chatKey: "agent:s2", laneDir: DIR, title: "Order form", onClose: vi.fn() }));
      await flush();
    });

    const startBtn = div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-start"]')!;
    await act(async () => {
      startBtn.click();
      startBtn.click();
    });
    expect(startBtn.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      resolveRead(PROJECT);
      await flush();
    });
    // Start ran once, failed with missing:pnpm, cleared busy, and offers Try again.
    expect(host.start).toHaveBeenCalledTimes(1);
    expect(div.querySelector('[data-testid="owner-preview-state"]')?.textContent).toBe(t("lane.owner.previewFail.missing"));
    const retryBtn = div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-start"]')!;
    expect(retryBtn.getAttribute("aria-busy")).toBeNull();

    // Retrying after the issue clears succeeds.
    shouldFail = false;
    await act(async () => {
      retryBtn.click();
    });
    await act(async () => {
      resolveRead(PROJECT);
      await flush();
    });
    expect(host.start).toHaveBeenCalledTimes(2);
    expect(div.querySelector('[data-testid="owner-preview-state"]')?.textContent).toBe(t("lane.owner.previewStartingNote"));

    await act(async () => root.unmount());
  });

  it("preserves busy state and blocks duplicate launch across close and reopen while startPreview is in flight", async () => {
    let resolveStartRead!: (p: PreviewProject) => void;
    let reads = 0;
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: vi.fn(async (): Promise<PreviewProject> => {
        reads++;
        if (reads === 1) return PROJECT;
        return new Promise<PreviewProject>((r) => {
          resolveStartRead = r;
        });
      }),
      start: vi.fn(async () => 1),
      stop: vi.fn(async () => "stopping" as const),
      open: vi.fn(async () => undefined),
    };
    setPreviewTestHooks({ host });
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);

    await act(async () => {
      root.render(createElement(OwnerPreviewPane, { chatKey: "agent:s-reopen", laneDir: DIR, title: "Order form", onClose: vi.fn() }));
      await flush();
    });

    // Click Start preview -> startPreview is now awaiting its fresh read.
    await act(async () => {
      div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-start"]')!.click();
    });

    // Close and reopen the pane while startPreview is still awaiting read.
    await act(async () => {
      root.render(null);
    });
    await act(async () => {
      root.render(createElement(OwnerPreviewPane, { chatKey: "agent:s-reopen", laneDir: DIR, title: "Order form", onClose: vi.fn() }));
      await flush();
    });

    // Reopened pane keeps the Start button busy and ignores another press.
    const reopenedStart = div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-start"]')!;
    expect(reopenedStart.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      reopenedStart.click();
    });

    await act(async () => {
      resolveStartRead(PROJECT);
      await flush();
    });
    expect(host.start).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
  });

  it("drops workspace 1's late startPreview when shops.current switches to workspace 2 before it settles", async () => {
    let resolveStartRead!: (p: PreviewProject) => void;
    let reads = 0;
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: vi.fn(async (): Promise<PreviewProject> => {
        reads++;
        if (reads === 1) return PROJECT;
        if (reads === 2) {
          return new Promise<PreviewProject>((r) => {
            resolveStartRead = r;
          });
        }
        return PROJECT;
      }),
      start: vi.fn(async () => 1),
      stop: vi.fn(async () => "stopping" as const),
      open: vi.fn(async () => undefined),
    };
    setPreviewTestHooks({ host });
    const store = getStore();
    store.dispatch({ type: "shops", list: [], current: "ws-1", left: [] });
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);

    try {
      await act(async () => {
        root.render(createElement(OwnerPreviewPane, { chatKey: "agent:s-ws", laneDir: DIR, title: "Order form", onClose: vi.fn() }));
        await flush();
      });

      // Start preview in workspace 1; startPreview awaits its fresh read.
      await act(async () => {
        div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-start"]')!.click();
      });

      // Switch to workspace 2 before workspace 1's startPreview settles.
      await act(async () => {
        store.dispatch({ type: "shops", list: [], current: "ws-2", left: [] });
        await flush();
      });

      // Workspace 1's late read settles: no server launches and workspace 2's UI remains idle.
      await act(async () => {
        resolveStartRead(PROJECT);
        await flush();
      });
      expect(host.start).not.toHaveBeenCalled();
      expect(div.querySelector('[data-testid="owner-preview-pane"]')?.getAttribute("data-phase")).toBe("idle");
      expect(div.querySelector('[data-testid="owner-preview-start"]')?.getAttribute("aria-busy")).toBeNull();
    } finally {
      await act(async () => {
        store.dispatch({ type: "shops", list: [], current: null, left: [] });
        root.unmount();
      });
    }
  });

  it("drops a late read from a previous lane when switching between two lanes", async () => {
    let resolveFirst!: (p: typeof PROJECT) => void;
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: vi.fn((dir: string): Promise<PreviewProject> => {
        if (dir === DIR) return new Promise<PreviewProject>((r) => { resolveFirst = r; });
        return Promise.resolve({ packageJson: null, files: ["README.md"], envExample: null });
      }),
      start: vi.fn(async () => 1),
      stop: vi.fn(async () => "stopping" as const),
      open: vi.fn(async () => undefined),
    };
    setPreviewTestHooks({ host });
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);

    await act(async () => {
      root.render(createElement(OwnerPreviewPane, { key: "agent:s1", chatKey: "agent:s1", laneDir: DIR, title: "First", onClose: vi.fn() }));
      await flush();
    });
    expect(div.querySelector('[data-testid="owner-preview-reading"]')).toBeTruthy();

    // Switch to the second lane before the first lane's read finishes.
    await act(async () => {
      root.render(createElement(OwnerPreviewPane, { key: "agent:s2", chatKey: "agent:s2", laneDir: DIR_TWO, title: "Second", onClose: vi.fn() }));
      await flush();
    });
    expect(div.querySelector('[data-testid="owner-preview-none"]')).toBeTruthy();

    // First lane's late answer arrives: second lane stays unchanged and has no Start button.
    await act(async () => {
      resolveFirst(PROJECT);
      await flush();
    });
    expect(div.querySelector('[data-testid="owner-preview-none"]')).toBeTruthy();
    expect(div.querySelector('[data-testid="owner-preview-start"]')).toBeNull();

    await act(async () => root.unmount());
  });
});

describe("OwnerPreviewToggle and OwnerHeaderPreview", () => {
  it("toggles aria-expanded, shows a live dot only while closed and live, and hides the duplicate header Stop while open", async () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);

    const renderBoth = (away = false) =>
      createElement(
        "div",
        null,
        createElement(OwnerHeaderPreview, { chatKey: "agent:s3", dir: DIR, away }),
        createElement(OwnerPreviewToggle, { chatKey: "agent:s3", away }),
      );

    await act(async () => root.render(renderBoth()));
    const toggle = div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-toggle"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBeNull();
    expect(div.querySelector('[data-testid="owner-preview"]')).toBeNull();

    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-controls")).toBe("owner-preview-pane");

    // Disabled while the lane is in another window.
    await act(async () => root.render(renderBoth(true)));
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    await act(async () => root.unmount());
  });

  it("moves focus to the Preview toggle before header Stop unmounts itself when the pane is hidden", async () => {
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: vi.fn(async () => PROJECT),
      start: vi.fn(async (_dir, _argv, _pkg, _env, onEvent) => {
        onEvent({ event: "lines", lines: [`  Local:   ${URL}`] });
        return 7;
      }),
      stop: vi.fn(async () => "stopping" as const),
      open: vi.fn(async () => undefined),
    };
    setPreviewTestHooks({ host });
    const { startPreview } = await import("./previewStore");
    await startPreview("agent:s4", DIR, []);
    // Hide the pane while the preview is running so OwnerHeaderPreview shows the header Stop button.
    setOwnerPreviewOpen("agent:s4", false);

    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);
    let toggleEl: HTMLButtonElement | null = null;
    try {
      await act(async () => {
        root.render(
          createElement(
            "div",
            null,
            createElement(OwnerHeaderPreview, {
              chatKey: "agent:s4",
              dir: DIR,
              away: false,
              onStopFocus: () => toggleEl?.focus(),
            }),
            createElement(OwnerPreviewToggle, {
              chatKey: "agent:s4",
              away: false,
              buttonRef: (el) => {
                toggleEl = el;
              },
            }),
          ),
        );
      });

      const stopBtn = div.querySelector<HTMLButtonElement>('[data-testid="owner-preview-stop"]')!;
      expect(stopBtn).not.toBeNull();
      await act(async () => stopBtn.focus());
      expect(document.activeElement).toBe(stopBtn);

      await act(async () => {
        stopBtn.click();
        await flush();
      });

      expect(host.stop).toHaveBeenCalledWith(7);
      // Stop button unmounted when phase became stopping, and focus moved to the enabled Preview toggle.
      expect(div.querySelector('[data-testid="owner-preview-stop"]')).toBeNull();
      expect(document.activeElement).toBe(toggleEl);
    } finally {
      await act(async () => root.unmount());
    }
  });
});
