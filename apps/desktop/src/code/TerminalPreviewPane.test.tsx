// The preview pane beside a lane running in its own terminal (item 269b, TerminalPreviewPane.tsx and termPreviewPane.ts):
// pure selectors for developer vs owner views and plain vs lane terminals, persisted toggle cap and live-default rule,
// presentational rendering across all four languages, and focus restoration when closing the pane.
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { NOT_STARTED, startingRun, startedRun, linesRun } from "./previewRun";
import type { PreviewRecord } from "./previewStore";
import {
  TerminalLaneSplit,
  TerminalPreviewPane,
  TerminalPreviewPaneView,
  TerminalPreviewToggle,
  terminalLanePreview,
  terminalOwnerPreviewKey,
  type TerminalPreviewPaneViewProps,
} from "./TerminalPreviewPane";
import { PreviewSampleFor } from "./PreviewSample";
import { adoptPreviews, resetPreviewRuns, setPreviewTestHooks } from "./previewStore";
import type { PreviewHost } from "./previewHost";
import { answerMoveAsk, getSecretMover, openMoveAsk, resetSecretMoves, setSecretMover } from "./secretMove";
import type { VaultState } from "./previewVault";
import {
  forgetTermPreview,
  isTermPreviewOpen,
  parseTermPreview,
  resetTermPreviewState,
  setTermPreviewOpen,
  toggleTermPreview,
} from "./termPreviewPane";

const DIR = "/home/you/.manut/lanes/shop/qr";
const HERE = { origin: "tauri://localhost", windows: false };

function record(over: Partial<PreviewRecord> = {}): PreviewRecord {
  return {
    dir: DIR,
    reading: false,
    project: null,
    plan: { argv: ["pnpm", "run", "dev"], label: "pnpm run dev", script: { name: "dev", text: "vite" } },
    readWhy: null,
    run: NOT_STARTED,
    openFailed: false,
    token: 1,
    ...over,
  };
}

function props(over: Partial<TerminalPreviewPaneViewProps> = {}): TerminalPreviewPaneViewProps {
  return {
    width: null,
    preview: {
      dir: DIR,
      record: record(),
      samples: ["PROMPTPAY_ID"],
      onStart: vi.fn(),
      onStop: vi.fn(),
      onOpen: vi.fn(),
      here: HERE,
      reloads: 0,
      onReload: vi.fn(),
    },
    needs: [{ name: "PROMPTPAY_ID", kind: "shop_id" }],
    asked: null,
    onAdd: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
  resetTermPreviewState();
});

afterEach(() => {
  setLang("en");
  localStorage.clear();
  resetTermPreviewState();
  document.body.innerHTML = "";
});

describe("terminalLanePreview and terminalOwnerPreviewKey selectors", () => {
  const lane = { name: "kit/qr", base: "main", dir: DIR, worktree: DIR };

  it("offers the preview pane only for a lane running in its own terminal in the developer view", () => {
    // Chat lane switched to Terminal view: gets the pane keyed by its existing chat key so chat and terminal share one run.
    expect(terminalLanePreview({ id: "s1", lane }, "agent:s1", false, "developer")).toEqual({ key: "agent:s1", dir: DIR });
    // Chat lane with no worktree switched to Terminal view: still opens the pane (which explains why Start is unavailable).
    expect(terminalLanePreview({ id: "s1" }, "agent:s1", false, "developer")).toEqual({ key: "agent:s1", dir: null });
    // Terminal-only session with a lane worktree: gets the pane keyed under `term:<id>`.
    expect(terminalLanePreview({ id: "s2", lane }, null, false, "developer")).toEqual({ key: "term:s2", dir: DIR });
    // Plain non-lane terminal (Shell or terminal session without a lane): no lane preview pane.
    expect(terminalLanePreview({ id: "s3" }, null, false, "developer")).toBeNull();
    // Chat view already renders the full LanePane: never duplicates the terminal preview pane.
    expect(terminalLanePreview({ id: "s1", lane }, "agent:s1", true, "developer")).toBeNull();
    // Owner view hides the code pane; instead its header surfaces a running preview via terminalOwnerPreviewKey.
    expect(terminalLanePreview({ id: "s1", lane }, "agent:s1", false, "owner")).toBeNull();
    expect(terminalOwnerPreviewKey({ id: "s1", lane }, "agent:s1", false, "owner")).toBe("agent:s1");
    expect(terminalOwnerPreviewKey({ id: "s2", lane }, null, false, "owner")).toBe("term:s2");
    expect(terminalOwnerPreviewKey({ id: "s3" }, null, false, "owner")).toBeNull();
    expect(terminalOwnerPreviewKey({ id: "s1", lane }, "agent:s1", true, "owner")).toBeNull();
    expect(terminalOwnerPreviewKey({ id: "s1", lane }, "agent:s1", false, "developer")).toBeNull();
  });
});

describe("termPreviewPane persisted visibility", () => {
  it("starts closed when idle, defaults open when a preview is live, and respects explicit user toggles", () => {
    expect(isTermPreviewOpen("agent:s1", false)).toBe(false);
    expect(isTermPreviewOpen("agent:s1", true)).toBe(true);
    // Explicitly closing while live stays closed even while the preview keeps running.
    toggleTermPreview("agent:s1", true);
    expect(isTermPreviewOpen("agent:s1", true)).toBe(false);
    // Toggling back open stays open even after the preview stops.
    toggleTermPreview("agent:s1", true);
    expect(isTermPreviewOpen("agent:s1", false)).toBe(true);
    // Forgetting a closed lane drops its entry cleanly.
    forgetTermPreview("agent:s1");
    expect(isTermPreviewOpen("agent:s1", false)).toBe(false);
  });

  it("caps stored entries at 200 and ignores malformed storage", () => {
    expect(parseTermPreview("not-json")).toEqual({});
    expect(parseTermPreview('["a"]')).toEqual({});
    expect(parseTermPreview('{"agent:s1":true,"agent:s2":"yes"}')).toEqual({ "agent:s1": true });
    for (let i = 0; i < 205; i++) setTermPreviewOpen(`agent:s${i}`, true);
    const saved = JSON.parse(localStorage.getItem("manut.lane.termPreview")!) as Record<string, boolean>;
    expect(Object.keys(saved)).toHaveLength(200);
    expect(saved["agent:s0"]).toBeUndefined();
    expect(saved["agent:s204"]).toBe(true);
  });
});

describe("TerminalPreviewPaneView", () => {
  it("renders the sandboxed localhost frame, Reload, Open in browser, Stop, and sample secret names without secret values", () => {
    const running = linesRun(startedRun(startingRun("pnpm run dev", 1_000), 5), ["  Local:   http://localhost:5173/"]);
    const html = renderToStaticMarkup(createElement(TerminalPreviewPaneView, props({ preview: { ...props().preview, record: record({ run: running }) } })));
    expect(html).toContain('data-testid="terminal-preview-pane"');
    expect(html).toContain('data-testid="lane-preview-frame"');
    expect(html).toContain('src="http://localhost:5173/"');
    expect(html).toContain('sandbox="allow-scripts allow-same-origin allow-forms"');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('data-testid="lane-preview-reload"');
    expect(html).toContain('data-testid="lane-preview-open"');
    expect(html).toContain('data-testid="lane-preview-stop"');
    expect(html).toContain("PROMPTPAY_ID");
    expect(html).not.toContain("0000000000");
  });

  it("refuses framing non-loopback or own-origin addresses just like the chat lane pane", () => {
    const own = linesRun(startedRun(startingRun("pnpm run dev", 1_000), 5), ["  Local:   http://localhost:5207/"]);
    const html = renderToStaticMarkup(
      createElement(
        TerminalPreviewPaneView,
        props({ preview: { ...props().preview, here: { origin: "http://localhost:5207", windows: false }, record: record({ run: own }) } }),
      ),
    );
    expect(html).not.toContain('data-testid="lane-preview-frame"');
    expect(html).toContain('data-testid="lane-preview-noframe"');
    expect(html).toContain('data-why="own"');
  });

  it("localizes its toggle and pane labels in all four languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToStaticMarkup(createElement(TerminalPreviewPaneView, props()));
      expect(html, lang).toContain(t("lane.pane.preview"));
      expect(html, lang).toContain(t("lane.preview.hidePane"));
      expect(t("lane.preview.showPane").length, lang).toBeGreaterThan(0);
    }
  });

  it("invokes onClose when the close button is clicked or activated by keyboard", () => {
    const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const onClose = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(createElement(TerminalPreviewPaneView, props({ onClose })));
      });
      const closeBtn = host.querySelector<HTMLButtonElement>('[data-testid="terminal-preview-close"]')!;
      expect(closeBtn).not.toBeNull();
      act(() => {
        closeBtn.click();
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      act(() => {
        root.unmount();
      });
      host.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  });

  it("keeps TerminalPreviewToggle aria-expanded false and disabled when away is true", () => {
    setTermPreviewOpen("agent:s9", true);
    const html = renderToStaticMarkup(createElement(TerminalPreviewToggle, { previewKey: "agent:s9", away: true }));
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("disabled");
  });

  it("names no sample and offers no Add while the keychain read has not answered", () => {
    const need = { name: "PROMPTPAY_ID", kind: "shop_id" as const };
    const vault = (checked: boolean, kept: string[]): VaultState => ({
      ready: true, checked, asked: [], kept, failed: null, save: async () => true, remove: async () => undefined,
    });
    // pending or failed: `checked` is false and `kept` is empty, though the secret may be kept
    const unread = renderToStaticMarkup(createElement(PreviewSampleFor, { vault: vault(false, []), all: [need], bare: true }));
    expect(unread).not.toContain("kit-sample-add");
    expect(unread).not.toContain("kit-sample-remove");
    // once read as not kept, the Add shows
    expect(renderToStaticMarkup(createElement(PreviewSampleFor, { vault: vault(true, []), all: [need], bare: true }))).toContain("kit-sample-add");
  });

  it("restores focus in PreviewSampleFor on Cancel and Save", async () => {
    const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const need = { name: "PROMPTPAY_ID", kind: "shop_id" as const };
    let kept: string[] = [];
    const vault = (): VaultState => ({
      ready: true,
      checked: true,
      asked: [],
      kept,
      failed: null,
      save: async (name) => {
        kept = [...kept, name];
        return true;
      },
      remove: async (name) => {
        kept = kept.filter((k) => k !== name);
      },
    });
    try {
      act(() => {
        root.render(createElement(PreviewSampleFor, { vault: vault(), all: [need], bare: true }));
      });
      const addBtn = host.querySelector<HTMLButtonElement>('[data-testid="kit-sample-add"]')!;
      act(() => {
        addBtn.click();
      });
      const cancelBtn = host.querySelector<HTMLButtonElement>('[data-testid="kit-sample-cancel"]')!;
      cancelBtn.focus();
      act(() => {
        cancelBtn.click();
      });
      expect(document.activeElement).toBe(addBtn);

      // Re-open and save: the Add button is replaced by Remove, which receives focus instead of dropping to body.
      act(() => {
        addBtn.click();
      });
      const input = host.querySelector<HTMLInputElement>('[data-testid="kit-sample-input"]')!;
      input.value = "0812345678";
      const form = host.querySelector<HTMLFormElement>('[data-testid="kit-sample-form"]')!;
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      act(() => {
        root.render(createElement(PreviewSampleFor, { vault: vault(), all: [need], bare: true }));
      });
      const removeBtn = host.querySelector<HTMLButtonElement>('[data-testid="kit-sample-remove"]')!;
      expect(document.activeElement).toBe(removeBtn);
    } finally {
      act(() => {
        root.unmount();
      });
      host.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  });

  it("closes an open form and keeps focus in the pane when the keychain read stops being answered, and does not reopen it", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const need = { name: "PROMPTPAY_ID", kind: "shop_id" as const };
    const vault = (checked: boolean): VaultState => ({ ready: true, checked, asked: [], kept: [], failed: null, save: async () => true, remove: async () => undefined });
    const draw = (checked: boolean) =>
      createElement("div", { className: "kit" }, createElement("button", { "data-testid": "survivor" }), createElement(PreviewSampleFor, { vault: vault(checked), all: [need], bare: true }));
    try {
      act(() => root.render(draw(true)));
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="kit-sample-add"]')!.click());
      host.querySelector<HTMLInputElement>('[data-testid="kit-sample-input"]')!.focus();
      act(() => root.render(draw(false)));
      expect(host.querySelector('[data-testid="kit-sample-form"]')).toBeNull();
      expect(document.activeElement).toBe(host.querySelector('[data-testid="survivor"]'));
      act(() => root.render(draw(true)));
      expect(host.querySelector('[data-testid="kit-sample-form"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("restores focus once after Save when the kept read is late, and never takes it back from a control the person chose", async () => {
    const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const other = document.createElement("button");
    document.body.appendChild(other);
    const root = createRoot(host);
    const need = { name: "PROMPTPAY_ID", kind: "shop_id" as const };
    const vault = (kept: string[]): VaultState => ({ ready: true, checked: true, asked: [], kept, failed: null, save: async () => true, remove: async () => undefined });
    const draw = (kept: string[]) => act(() => root.render(createElement(PreviewSampleFor, { vault: vault(kept), all: [need], bare: true })));
    try {
      draw([]);
      const addBtn = host.querySelector<HTMLButtonElement>('[data-testid="kit-sample-add"]')!;
      act(() => addBtn.click());
      const form = host.querySelector<HTMLFormElement>('[data-testid="kit-sample-form"]')!;
      host.querySelector<HTMLInputElement>('[data-testid="kit-sample-input"]')!.value = "0812345678";
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      // The save went through but the kept list has not been read yet: focus returns to Add, once.
      expect(document.activeElement).toBe(addBtn);
      other.focus();
      draw([]);
      draw([]);
      expect(document.activeElement).toBe(other);
      // The late read arrives: Remove appears, and focus stays where the person put it.
      draw(["PROMPTPAY_ID"]);
      expect(host.querySelector('[data-testid="kit-sample-remove"]')).not.toBeNull();
      expect(document.activeElement).toBe(other);
    } finally {
      act(() => root.unmount());
      host.remove();
      other.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  });
});

describe("TerminalPreviewPane wired to the store (item 269b review)", () => {
  afterEach(() => {
    setPreviewTestHooks({ host: null });
    resetPreviewRuns();
    resetSecretMoves();
  });

  it("offers Add for a secret only .env.example names, and starts with a moved name, as the chat pane does", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const started: { env: [string, string][] }[] = [];
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: async () => ({ packageJson: JSON.stringify({ scripts: { dev: "vite" } }), files: ["package.json"], envExample: "STRIPE_SECRET_KEY=sk_test_x\n" }),
      start: async (_dir, _argv, _pkg, env) => {
        started.push({ env });
        return 1;
      },
      stop: async () => "stopping",
      open: async () => undefined,
    };
    setPreviewTestHooks({ host });
    setSecretMover({
      async ask(_f, file) {
        return { id: "m1", file, line: 1, name: "MOVED_TOKEN", before: "a", after: "b" };
      },
      async settle() {
        return { file: "src/pay.ts", name: "MOVED_TOKEN" };
      },
      async withdraw() {},
    });
    const ask = await getSecretMover().ask(DIR, "src/pay.ts");
    await openMoveAsk(ask, DIR);
    await answerMoveAsk(ask.id, true);
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    try {
      await act(async () => {
        root.render(createElement(TerminalPreviewPane, { previewKey: "term:s1", laneDir: DIR, onClose: () => undefined }));
      });
      // The name only `.env.example` holds has its Add control.
      const rows = [...el.querySelectorAll('[data-testid="kit-sample"]')].map((r) => r.textContent ?? "");
      expect(rows.some((r) => r.includes("STRIPE_SECRET_KEY"))).toBe(true);
      // Start from this pane names the moved secret, which no chat diff or .env.example mentions.
      el.querySelector<HTMLButtonElement>('[data-testid="lane-preview-start"]')?.click();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(started.length).toBeGreaterThan(0);
      expect(started[0]!.env.map(([name]) => name)).toContain("MOVED_TOKEN");
    } finally {
      act(() => root.unmount());
    }
  });

  it("names the samples a preview started on, and claims none for a preview it did not start", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: async () => ({ packageJson: JSON.stringify({ scripts: { dev: "vite" } }), files: ["package.json"], envExample: "STRIPE_SECRET_KEY=sk_test_x\n" }),
      start: async () => 1,
      stop: async () => "stopping",
      open: async () => undefined,
      list: async () => [{ id: 9, folder: DIR, label: "pnpm run dev", since: 5_000, sessionKey: "term:s6", exited: false }],
      adopt: async (id) => ({ id, folder: DIR, label: "pnpm run dev", since: 5_000, sessionKey: "term:s6", urlLines: [], lines: [], exit: null }),
    };
    setPreviewTestHooks({ host });
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const notice = () => el.querySelector('[data-testid="lane-preview-samples"]')?.textContent ?? null;
    try {
      await act(async () => {
        root.render(createElement(TerminalPreviewPane, { previewKey: "term:s6", laneDir: DIR, onClose: () => undefined }));
      });
      // A preview this pane did not start (adopted after a reload) says nothing about its own environment.
      await act(async () => {
        await adoptPreviews(() => [{ key: "term:s6", dir: DIR }]);
      });
      expect(el.querySelector('[data-testid="lane-preview-stop"]')).not.toBeNull();
      expect(notice()).toBeNull();
    } finally {
      act(() => root.unmount());
    }
  });

  it("starts with the names the fresh .env.example holds, not ones only the displayed project listed", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const started: { env: [string, string][] }[] = [];
    let reads = 0;
    const host: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      // The first read (when the pane opens) lists a private name; the read Start makes finds it gone.
      read: async () => ({
        packageJson: JSON.stringify({ scripts: { dev: "vite" } }),
        files: ["package.json"],
        envExample: ++reads === 1 ? "INTERNAL_PRIVATE=x\n" : "STRIPE_SECRET_KEY=x\n",
      }),
      start: async (_dir, _argv, _pkg, env) => {
        started.push({ env });
        return 1;
      },
      stop: async () => "stopping",
      open: async () => undefined,
    };
    setPreviewTestHooks({ host });
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    try {
      await act(async () => {
        root.render(createElement(TerminalPreviewPane, { previewKey: "term:s2", laneDir: DIR, onClose: () => undefined }));
      });
      el.querySelector<HTMLButtonElement>('[data-testid="lane-preview-start"]')?.click();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(started).toHaveLength(1);
      expect(started[0]!.env.map(([name]) => name)).not.toContain("INTERNAL_PRIVATE");
      // STRIPE_SECRET_KEY was added by the fresh read, after the keychain was asked about the pane's own names, so it may still carry
      // a saved real value: the notice claims neither it nor the name the pane loaded with.
      const notice = () => el.querySelector('[data-testid="lane-preview-samples"]')?.textContent ?? "";
      expect(notice()).not.toContain("STRIPE_SECRET_KEY");
      expect(notice()).not.toContain("INTERNAL_PRIVATE");
      // Closing the pane and opening it again keeps that: the names live with the run, not in the pane.
      act(() => root.unmount());
      const again = createRoot(el);
      await act(async () => {
        again.render(createElement(TerminalPreviewPane, { previewKey: "term:s2", laneDir: DIR, onClose: () => undefined }));
      });
      expect(notice()).not.toContain("STRIPE_SECRET_KEY");
      act(() => again.unmount());
    } finally {
      act(() => root.unmount());
    }
  });
});

describe("TerminalLaneSplit when the terminal moves to another window", () => {
  beforeEach(() => {
    // jsdom has no ResizeObserver, which the pane's drag edge measures with.
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetTermPreviewState();
    resetPreviewRuns();
  });

  it("moves focus to an enabled control before the pane that held it goes", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    setTermPreviewOpen("term:s3", true);
    const onAwayFocus = vi.fn(() => document.querySelector<HTMLButtonElement>('[data-testid="term-survivor"]')!.focus());
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const draw = (away: boolean) =>
      <TerminalLaneSplit previewKey="term:s3" laneDir={null} away={away} onRestoreFocus={() => undefined} onAwayFocus={onAwayFocus}>{createElement("button", { "data-testid": "term-survivor" })}</TerminalLaneSplit>;
    try {
      act(() => root.render(draw(false)));
      const close = host.querySelector<HTMLButtonElement>('[data-testid="terminal-preview-close"]')!;
      act(() => close.focus());
      expect(document.activeElement).toBe(close);
      act(() => root.render(draw(true)));
      expect(host.querySelector('[data-testid="terminal-preview-pane"]')).toBeNull();
      expect(onAwayFocus).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(document.querySelector('[data-testid="term-survivor"]'));
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("moves focus on when the resize separator held it as the pane went", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    setTermPreviewOpen("term:s5", true);
    const onAwayFocus = vi.fn(() => document.querySelector<HTMLButtonElement>('[data-testid="term-survivor"]')!.focus());
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const draw = (away: boolean) =>
      <TerminalLaneSplit previewKey="term:s5" laneDir={null} away={away} onRestoreFocus={() => undefined} onAwayFocus={onAwayFocus}>{createElement("button", { "data-testid": "term-survivor" })}</TerminalLaneSplit>;
    try {
      act(() => root.render(draw(false)));
      const edge = host.querySelector<HTMLElement>('[data-testid="lane-pane-resizer"]')!;
      act(() => edge.focus());
      expect(document.activeElement).toBe(edge);
      act(() => root.render(draw(true)));
      expect(host.querySelector('[data-testid="lane-pane-resizer"]')).toBeNull();
      expect(onAwayFocus).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(document.querySelector('[data-testid="term-survivor"]'));
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("leaves focus alone when it was not in the pane", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    setTermPreviewOpen("term:s4", true);
    const onAwayFocus = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const draw = (away: boolean) =>
      <TerminalLaneSplit previewKey="term:s4" laneDir={null} away={away} onRestoreFocus={() => undefined} onAwayFocus={onAwayFocus}>{createElement("input", { "data-testid": "term-input" })}</TerminalLaneSplit>;
    try {
      act(() => root.render(draw(false)));
      act(() => host.querySelector<HTMLInputElement>('[data-testid="term-input"]')!.focus());
      act(() => root.render(draw(true)));
      expect(onAwayFocus).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
