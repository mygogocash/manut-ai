// @vitest-environment jsdom
// The lane's own window follows the choice of view (item 251b), as markup. The choice is the person's, kept by the main window; this window
// reads it and never writes it. The developer's view has the pane beside the conversation when main published one, as it had before the
// choice existed, and the owner's view is the conversation and its box alone. The real browser is e2e/lane-owner.spec.ts.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CODE_VIEW_KEY } from "../code/viewChoice";
import { DICT, LANGS, setLang } from "../i18n";
import { LaneHost, LaneView, type LaneClient } from "./LaneView";
import { savedCodeView, subscribeSavedCodeView } from "./codeViewRead";
import type { LaneActions, LaneState } from "./laneActions";
import type { PaneActions, PaneState } from "./paneActions";
import { PROTOCOL_VERSION, type Snapshot, type ViewItem } from "./protocol";
import type { ViewState } from "./viewClient";

const idle: LaneState = { text: "", sending: false, stopping: false, returning: false, note: null, answering: [], askNotes: {}, locked: false };
const noActions: LaneActions = {
  getState: () => idle,
  subscribe: () => () => {},
  type() {},
  append: () => false,
  putBack: async () => false,
  send: async () => ({ kind: "unavailable" }),
  stop: async () => ({ kind: "unavailable" }),
  answer: async () => ({ kind: "unavailable" }),
  giveBack: async () => ({ kind: "unavailable" }),
  dispose() {},
};
const paneState: PaneState = { chip: "diff", asking: false, page: null, file: null, note: null };
const pane: PaneActions = {
  getState: () => paneState,
  subscribe: () => () => {},
  choose: async () => ({ kind: "unavailable" }),
  more: async () => ({ kind: "unavailable" }),
  open: async () => ({ kind: "unavailable" }),
  back: async () => ({ kind: "unavailable" }),
  startEdit() {},
  change() {},
  save: async () => ({ kind: "unavailable" }),
  keepEditing() {},
  loadDisk: async () => ({ kind: "unavailable" }),
  closeEdit() {},
  keepDraft() {},
  discard: async () => ({ kind: "unavailable" }),
  flush: async () => true,
  dispose() {},
};
const side = { kind: "pane", pane: "diff", resourceId: "diff:1", offset: 0, hasMore: false, text: "src/a.ts (+1 -1)", frame: null, entries: [] } as const;
const ask: ViewItem = {
  kind: "ask",
  askKind: "approval",
  itemId: "approval-r1",
  requestId: "r1",
  renderReceipt: "receipt-1",
  presentationVersion: 1,
  title: "Run the tests",
  exactAction: "pnpm test",
  options: [
    { id: "deny", label: "Deny" },
    { id: "once", label: "Allow once" },
  ],
  state: "open",
};
const items: ViewItem[] = [{ kind: "text", itemId: "a1", text: "Kit is working" }, ask];

/** The lane as the window draws it for `codeView`, with or without a pane published by main. */
const lane = (codeView: "owner" | "developer", published = true) =>
  renderToStaticMarkup(
    <LaneView view={{ kind: "lane", title: "Fix the cart", draft: "", offset: 0, hasMore: false, items, ...(published ? { side } : {}) }} state={idle} waiting={false} actions={noActions} pane={pane} codeView={codeView} />,
  );
/** What the two views draw alike: the markup with the pane, its class, the read-only view badge and the view's own mark taken away. */
const conversation = (markup: string) =>
  markup
    .replace(/<aside class="second-pane".*<\/aside>/s, "")
    .replace(/<span class="lane-view-ro"[^>]*>[^<]*<\/span>/, "")
    .replace(' with-pane"', '"')
    .replace(/ data-code-view="[a-z]+"/g, "");

afterEach(() => {
  setLang("en");
  vi.unstubAllGlobals();
});

describe("the lane in the window, in each view", () => {
  it("draws the pane beside the conversation in the developer's view, with the board's last line under its chips", () => {
    const markup = lane("developer");
    expect(markup).toContain('class="lane-body with-pane"');
    expect(markup).toContain('data-code-view="developer"');
    expect(markup.match(/data-testid="second-pane"/g)).toHaveLength(1);
    expect(markup.match(/data-testid="second-pane-hint"/g)).toHaveLength(1);
    expect(markup.indexOf("second-chip-files")).toBeLessThan(markup.indexOf("second-pane-hint"));
    expect(markup.indexOf("second-pane-hint")).toBeLessThan(markup.indexOf("second-view-diff"));
  });

  it("draws the conversation and its box alone in the owner's view, though main published a pane", () => {
    const markup = lane("owner");
    expect(markup).toContain('class="lane-body"');
    expect(markup).toContain('data-code-view="owner"');
    for (const gone of ["second-pane", "second-chip-diff", "second-chip-preview", "second-chip-tests", "second-chip-files", "second-pane-hint", "with-pane"]) expect(markup, gone).not.toContain(gone);
    // what the owner has of the lane: its title, Return, the conversation with its ask, and the box
    expect(markup).toContain(">Fix the cart</h1>");
    for (const kept of ["second-return", "second-transcript", "second-ask", "second-ask-once", "second-box", "second-input", "second-send", "second-stop"]) expect(markup.match(new RegExp(`data-testid="${kept}"`, "g")), kept).toHaveLength(1);
  });

  it("changes nothing of the conversation, its ask or its box between the two views", () => {
    expect(conversation(lane("owner"))).toBe(conversation(lane("developer")));
    // the ask's buttons are the same two, in the same order, in both
    for (const view of ["owner", "developer"] as const) expect(lane(view).indexOf("second-ask-deny"), view).toBeLessThan(lane(view).indexOf("second-ask-once"));
  });

  it("draws no pane in the developer's view either while main publishes none", () => {
    const markup = lane("developer", false);
    expect(markup).not.toContain("second-pane");
    expect(markup).not.toContain("with-pane");
    expect(conversation(markup)).toBe(conversation(lane("owner", false)));
  });

  it("moves focus to the composer when following a switch from Developer to Simple unmounts the focused pane (UX G05 #1113)", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const snapshot = { kind: "lane" as const, title: "Fix the cart", draft: "", offset: 0, hasMore: false, items, side };
    try {
      act(() => root.render(<LaneView view={snapshot} state={idle} waiting={false} actions={noActions} pane={pane} codeView="developer" />));
      const paneControl = host.querySelector<HTMLButtonElement>('[data-testid="second-chip-diff"]')!;
      expect(paneControl).not.toBeNull();
      act(() => paneControl.focus());
      expect(document.activeElement).toBe(paneControl);

      act(() => root.render(<LaneView view={snapshot} state={idle} waiting={false} actions={noActions} pane={pane} codeView="owner" />));
      expect(host.querySelector('[data-testid="second-pane"]')).toBeNull();
      expect(document.activeElement?.id).toBe("second-box-field");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});

describe("the choice as the window reads it", () => {
  const stored = (value: string | null) =>
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === CODE_VIEW_KEY ? value : null),
    });
  /** Storage that refuses every read, as a profile with its storage blocked does. */
  const storageThatThrows = () =>
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
    });

  it("is the person's choice when it is one of the two views", () => {
    stored("developer");
    expect(savedCodeView()).toBe("developer");
    stored("owner");
    expect(savedCodeView()).toBe("owner");
  });

  it("is the owner's view, which draws less, when there is no choice, a choice that is neither view, or no storage to read", () => {
    stored(null);
    expect(savedCodeView()).toBe("owner");
    stored("admin");
    expect(savedCodeView()).toBe("owner");
    storageThatThrows();
    expect(savedCodeView()).toBe("owner");
    vi.stubGlobal("localStorage", undefined);
    expect(savedCodeView()).toBe("owner");
  });

  it("follows a change made in main through the storage event and a return to the front, and lets go of both", () => {
    const on = new Map<string, () => void>();
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: () => void) => on.set(type, fn),
      removeEventListener: (type: string, fn: () => void) => {
        if (on.get(type) === fn) on.delete(type);
      },
    });
    const changed = vi.fn();
    const off = subscribeSavedCodeView(changed);
    expect([...on.keys()].sort()).toEqual(["focus", "storage"]);
    on.get("storage")?.();
    on.get("focus")?.();
    expect(changed).toHaveBeenCalledTimes(2);
    off();
    expect(on.size).toBe(0);
  });
});

describe("the window's host draws the view that is stored", () => {
  const lanePage = (): Snapshot => ({
    kind: "snapshot",
    identity: { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2, target: { kind: "lane", laneId: "lane-1" }, sequence: 1 },
    view: { kind: "lane", title: "Fix the cart", draft: "", offset: 0, hasMore: false, items, side },
  });
  const client: LaneClient = {
    getSnapshot: (): ViewState => ({ snapshot: lanePage(), ready: true, reason: null }),
    subscribe: () => () => {},
    send: async () => ({ ok: false, reason: "not_available" }),
    resync: async () => {},
  };
  const host = (value: string | null) => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => (key === CODE_VIEW_KEY ? value : null) });
    return renderToStaticMarkup(<LaneHost client={client} bridge={{ receipt: async () => ({ ok: false, reason: "not_available" }) }} stale={false} />);
  };

  beforeEach(() => setLang("en"));

  it("draws the pane for a stored developer's view and the conversation alone for an owner's or for none", () => {
    expect(host("developer")).toContain('data-testid="second-pane"');
    for (const value of ["owner", null, "unknown"]) {
      const markup = host(value);
      expect(markup, String(value)).not.toContain('data-testid="second-pane"');
      expect(markup, String(value)).toContain('data-testid="second-transcript"');
    }
  });

  it("says its line in each language, in the developer's view only", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const text = DICT[lang]["lane.pane.viewHint"];
      expect(host("developer"), lang).toContain(text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;"));
      expect(host("owner"), lang).not.toContain("second-pane-hint");
    }
  });

  it("shows a read-only view indicator with no interactive view switch in any language (UX G05 #1113)", () => {
    const writes: string[] = [];
    for (const lang of LANGS) {
      setLang(lang);
      for (const view of ["owner", "developer"] as const) {
        vi.stubGlobal("localStorage", {
          getItem: (key: string) => (key === CODE_VIEW_KEY ? view : null),
          setItem: (key: string) => void writes.push(key),
        });
        const markup = renderToStaticMarkup(<LaneHost client={client} bridge={{ receipt: async () => ({ ok: false, reason: "not_available" }) }} stale={false} />);
        const word = DICT[lang][view === "developer" ? "room.view.developer" : "room.view.simple"];
        const tip = DICT[lang]["lane.viewSwitch.detachedTip"].replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
        expect(markup, `${lang} ${view}`).toContain(`data-testid="second-code-view" data-code-view="${view}" title="${tip}">${word}</span>`);
        // Detached windows never offer an interactive view switch or write the preference.
        expect(markup, `${lang} ${view}`).not.toContain("code-view-switch");
        expect(markup, `${lang} ${view}`).not.toContain("lane-view-overflow");
        expect(markup, `${lang} ${view}`).not.toContain('role="radiogroup"');
      }
    }
    expect(writes).toEqual([]);
  });
});
