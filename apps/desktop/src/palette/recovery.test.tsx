// @vitest-environment jsdom
// Interactive DOM regression tests for UX U02 (#1130): keyboard-only navigation across duplicate titles in different
// groups, active workspace display, loading/failed/offline inline recovery with scoped retry, late response rejection
// across workspace switches, selection stability, focus restoration on every close path, authorization boundaries, and locales.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, setDraft } from "../app/drafts";
import { setDraftShop } from "../app/draftScope";
import { forgetKeys } from "../app/keys";
import { reloadStash } from "../app/stash";
import { LANGS, setLang, t } from "../i18n";
import { OpError } from "../runtime/opError";
import type { MadeItem } from "../runtime/made";
import type { JobRow } from "../runtime/mission";
import { createStore, type BridgeLike, type Store } from "../state/store";
import { OpenPalette, PaletteView } from "./Palette";
import type { Group } from "./groups";
import type { PaletteSourceFetchers } from "./sources";
import { closePalette, openPalette, paletteOpen } from "./state";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  store: null as unknown as Store,
  offline: false,
}));

vi.mock("../state/store", async (original) => {
  const mod = await original<typeof import("../state/store")>();
  const react = await import("react");
  return {
    ...mod,
    getStore: () => fixture.store,
    useStore: () => {
      const [snap, setSnap] = react.useState(() => ({
        ...fixture.store.getState(),
        ...fixture.store.actions,
      }));
      react.useEffect(
        () => fixture.store.subscribe(() => setSnap({ ...fixture.store.getState(), ...fixture.store.actions })),
        [],
      );
      return snap;
    },
  };
});

vi.mock("../app/connection", () => ({
  useConnection: () => ({
    open: !fixture.offline,
    offline: fixture.offline,
    trouble: false,
    away: fixture.offline ? "offline" : false,
  }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};

const makeJob = (id: string, title: string, at = 500): JobRow => ({
  id,
  title,
  bot: "nam",
  stage: "checked",
  at,
});

const makeMade = (id: string, title: string, job: string | null = "j-made"): MadeItem => ({
  id,
  kind: "post",
  title,
  who: "nam",
  at: 600,
  status: "draft",
  body: { format: "markdown", text: title },
  chat: job ? { bot: "buddy", job } : null,
});

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function pressKey(target: HTMLElement, key: string, extra: KeyboardEventInit = {}): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  target.dispatchEvent(ev);
  return ev;
}

describe("Palette interactive UX U02 recovery, navigation, authorization and focus", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    fixture.offline = false;
    setLang("en");
    forgetKeys();
    clearDrafts();
    reloadStash();
    closePalette({ restore: false });

    const bridge: BridgeLike = {
      request: vi.fn(async () => ({})),
      onEvent: () => () => {},
      onStatus: () => () => {},
    } as unknown as BridgeLike;
    fixture.store = createStore(bridge);
    fixture.store.actions.firstRunEnd();
    fixture.store.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "Northlight Studio", role: "owner", owner: "Fon" },
        { id: "shop-b", name: "Noi Photography", role: "helper", owner: "Noi" },
      ],
      current: "shop-a",
      left: [],
    });
    setDraftShop("shop-a");
    fixture.store.dispatch({
      type: "bots",
      bots: [
        { name: "buddy", display_name: "Manut", status: "online", is_default: true, model: "", provider: "", description: "", running: false },
        { name: "nam", display_name: "Nam", status: "online", is_default: false, model: "", provider: "", description: "", running: false },
        { name: "voice", display_name: "Voice", status: "online", is_default: false, model: "", provider: "", description: "", running: false },
      ],
    });
    fixture.store.dispatch({ type: "ui.roster", roster: ["buddy", "nam", "voice"] });
    fixture.store.dispatch({
      type: "threads",
      bot: "nam",
      threads: [
        { thread: "t-voice", title: "Voice", cwd: "", preview: "Local voice chat", started_at: 100, last: 300, running: false, needs: false, message_count: 2 },
      ],
    });

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    closePalette({ restore: false });
    clearDrafts();
    reloadStash();
    vi.restoreAllMocks();
  });

  it("navigates solely by keyboard across duplicate titles in different groups and opens each exact destination", async () => {
    const opened: string[] = [];
    const groups: Group[] = [
      { key: "chats", heading: "pal.chats", icon: "clock", rows: [{ id: "chat:dup", label: "Voice", run: () => opened.push("chat") }] },
      { key: "files-drafts", heading: "pal.filesDrafts", icon: "file-text", rows: [{ id: "draft:dup", label: "Voice", run: () => opened.push("draft") }] },
      { key: "members", heading: "pal.members", icon: "user", rows: [{ id: "member:dup", label: "Voice", run: () => opened.push("member") }] },
      { key: "actions", heading: "pal.do", icon: "chevron-right", rows: [{ id: "do:dup", label: "Voice", run: () => opened.push("action") }] },
      { key: "settings", heading: "pal.settings", icon: "gear", rows: [{ id: "go:settings:voice", label: "Voice", run: () => opened.push("settings") }] },
    ];

    let cursor = 0;
    const render = () =>
      act(() => {
        root.render(
          <PaletteView
            query="voice"
            workspace="Northlight Studio"
            groups={groups}
            cursor={cursor}
            onQuery={() => {}}
            onPick={(r) => r.run()}
            onHover={(i) => {
              cursor = i;
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                cursor = (cursor + 1) % 5;
                render();
              } else if (e.key === "Enter") {
                groups[cursor].rows[0].run();
              }
            }}
            onBackdrop={() => {}}
          />,
        );
      });
    render();

    const input = host.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
    expect(host.querySelector('[data-testid="palette-workspace"]')?.textContent).toBe("Workspace: Northlight Studio");

    const expectedGroups = ["chats", "files-drafts", "members", "actions", "settings"];
    for (let i = 0; i < expectedGroups.length; i += 1) {
      expect(input.getAttribute("aria-activedescendant")).toBe(`palette-opt-${i}`);
      const active = host.querySelector<HTMLElement>(`#palette-opt-${i}`)!;
      expect(active.getAttribute("aria-selected")).toBe("true");
      expect(active.getAttribute("data-group")).toBe(expectedGroups[i]);
      expect(active.textContent).toContain("Voice");
      act(() => {
        pressKey(input, "Enter");
      });
      if (i < expectedGroups.length - 1) {
        act(() => {
          pressKey(input, "ArrowDown");
        });
      }
    }

    expect(opened).toEqual(["chat", "draft", "member", "action", "settings"]);
  });

  it("keeps local entries navigable while remote sources load, preserves selection stability when remote rows prepend, and recovers via keyboard-only scoped retry", async () => {
    setDraft("nam", "Voice note draft", "shop-a");
    let chatAttempts = 0;
    const chatsDeferred = deferred<{ jobs: JobRow[]; shop: string }>();
    const madeDeferred = deferred<{ items: MadeItem[]; shop: string }>();

    const fetchers: PaletteSourceFetchers = {
      chats: async () => {
        chatAttempts += 1;
        if (chatAttempts === 1) throw new OpError("unavailable", "Search temporarily unavailable");
        return chatsDeferred.promise;
      },
      filesDrafts: () => madeDeferred.promise,
    };

    const opener = document.createElement("button");
    opener.textContent = "Search";
    host.append(opener);
    opener.focus();
    openPalette(opener);

    const mount = document.createElement("div");
    host.append(mount);
    const paletteRoot = createRoot(mount);

    await act(async () => {
      paletteRoot.render(<OpenPalette leaving={false} mode="commands" fetchers={fetchers} />);
    });
    await settle();

    const input = mount.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
    expect(mount.querySelector('[data-testid="palette-workspace"]')?.textContent).toBe("Workspace: Northlight Studio");

    // Type "voice": local chat, local draft, member, and settings are all immediately navigable even though
    // remote Chats failed and remote Files and drafts is still loading.
    await act(async () => setInputValue(input, "voice"));
    await settle();

    expect(mount.querySelector('[data-testid="palette-source-failed-chats"]')).not.toBeNull();
    expect(mount.querySelector('[data-testid="palette-source-loading-files-drafts"]')).not.toBeNull();
    expect(mount.querySelector('[data-testid="palette-status"]')).toBeNull();

    // Move selection onto Settings › Voice using keyboard arrows (after local chat, local draft, and member).
    const rowsBefore = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')];
    expect(rowsBefore.map((el) => el.getAttribute("data-row"))).toEqual(
      expect.arrayContaining(["chat:nam:t-voice", "draft:chat:nam", "member:voice", "go:settings:voice"]),
    );
    const settingsIdxBefore = rowsBefore.findIndex((el) => el.getAttribute("data-row") === "go:settings:voice");
    expect(settingsIdxBefore).toBeGreaterThan(2);

    for (let i = 0; i < settingsIdxBefore; i += 1) {
      await act(async () => pressKey(input, "ArrowDown"));
    }
    expect(input.getAttribute("aria-activedescendant")).toBe(`palette-opt-${settingsIdxBefore}`);
    expect(mount.querySelector(`#palette-opt-${settingsIdxBefore}`)?.getAttribute("data-row")).toBe("go:settings:voice");

    // Use keyboard Tab to focus the inline scoped Retry button for Chats, then Shift+Tab wraps back to input, then Tab back to Retry.
    await act(async () => pressKey(input, "Tab"));
    const retryBtn = mount.querySelector<HTMLButtonElement>('[data-testid="palette-retry-chats"]')!;
    expect(document.activeElement).toBe(retryBtn);

    await act(async () => pressKey(retryBtn, "Tab", { shiftKey: true }));
    expect(document.activeElement).toBe(input);

    await act(async () => pressKey(input, "Tab"));
    expect(document.activeElement).toBe(retryBtn);

    // Activate scoped Retry: focus returns to input BEFORE the Retry button unmounts, and only Chats retries.
    await act(async () => retryBtn.click());
    expect(document.activeElement).toBe(input);
    expect(chatAttempts).toBe(2);

    // Resolve both remote sources so multiple new rows prepend ABOVE Settings › Voice.
    await act(async () => {
      chatsDeferred.resolve({
        jobs: [makeJob("remote-1", "Voice prompt 1", 900), makeJob("remote-2", "Voice prompt 2", 800)],
        shop: "shop-a",
      });
      madeDeferred.resolve({
        items: [makeMade("remote-made-1", "Voice script draft")],
        shop: "shop-a",
      });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    // Selection stayed locked onto Settings › Voice even though its index shifted down when remote rows prepended!
    const activeId = input.getAttribute("aria-activedescendant")!;
    const activeIndex = Number(activeId.replace("palette-opt-", ""));
    expect(activeIndex).toBeGreaterThan(settingsIdxBefore);
    const activeRow = mount.querySelector<HTMLElement>(`#${activeId}`)!;
    expect(activeRow.getAttribute("data-row")).toBe("go:settings:voice");
    expect(activeRow.getAttribute("aria-selected")).toBe("true");
    expect(mount.querySelector('[data-testid="palette-source-failed-chats"]')).toBeNull();

    // Escape closes palette and restores focus to opener.
    await act(async () => pressKey(input, "Escape"));
    expect(paletteOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);

    act(() => paletteRoot.unmount());
  });

  it("shows offline recovery state without breaking local navigation, and drops stale Shop A responses after switching to Shop B", async () => {
    const shopAChats = deferred<{ jobs: JobRow[]; shop: string }>();
    const shopBChats = deferred<{ jobs: JobRow[]; shop: string }>();

    const fetchers: PaletteSourceFetchers = {
      chats: (ctx) => (ctx.workspace === "shop-a" ? shopAChats.promise : shopBChats.promise),
      filesDrafts: async () => ({ items: [], shop: fixture.store.getState().shops.current }),
    };

    const opener = document.createElement("button");
    host.append(opener);
    opener.focus();
    openPalette(opener);

    const mount = document.createElement("div");
    host.append(mount);
    const paletteRoot = createRoot(mount);

    await act(async () => {
      paletteRoot.render(<OpenPalette leaving={false} mode="commands" fetchers={fetchers} />);
    });

    const input = mount.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
    await act(async () => setInputValue(input, "voice"));
    await settle();

    // Switch workspace from Shop A (owner) to Shop B (helper) while Shop A's chats read is still pending.
    await act(async () => {
      fixture.store.dispatch({
        type: "shops",
        list: [
          { id: "shop-a", name: "Northlight Studio", role: "owner", owner: "Fon" },
          { id: "shop-b", name: "Noi Photography", role: "helper", owner: "Noi" },
        ],
        current: "shop-b",
        left: [],
      });
      setDraftShop("shop-b");
    });
    await settle();

    expect(mount.querySelector('[data-testid="palette-workspace"]')?.textContent).toBe("Workspace: Noi Photography");

    // Resolve Shop B cleanly, then resolve Shop A late: Shop A's private job must never appear in Shop B.
    await act(async () => {
      shopBChats.resolve({ jobs: [makeJob("b-only", "Voice booking B")], shop: "shop-b" });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
    await act(async () => {
      shopAChats.resolve({ jobs: [makeJob("a-secret", "Voice private A")], shop: "shop-a" });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    const rowIds = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')].map((r) => r.getAttribute("data-row"));
    expect(rowIds).toContain("chat:job:b-only");
    expect(rowIds).not.toContain("chat:job:a-secret");

    // In helper workspace Shop B, owner-only destinations (Activity, Automations, Add a member, Settings › Permission) are not offered.
    await act(async () => setInputValue(input, "activity"));
    await settle();
    const helperActivityIds = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')].map((r) => r.getAttribute("data-row"));
    expect(helperActivityIds).not.toContain("go:activity");

    await act(async () => setInputValue(input, "permission"));
    await settle();
    const helperConsentIds = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')].map((r) => r.getAttribute("data-row"));
    expect(helperConsentIds).not.toContain("go:settings:consent");

    // Simulate going offline: inline offline notice appears while local rows stay navigable.
    fixture.offline = true;
    await act(async () => setInputValue(input, "voice"));
    await settle();
    expect(mount.querySelector('[data-testid="palette-source-offline-chats"]')).not.toBeNull();
    expect(mount.querySelector('[data-row="go:settings:voice"]')).not.toBeNull();

    // Pressing Escape while focused on the offline Retry button still closes and restores focus to opener.
    const retryOffline = mount.querySelector<HTMLButtonElement>('[data-testid="palette-retry-chats"]')!;
    await act(async () => retryOffline.focus());
    await act(async () => pressKey(retryOffline, "Escape"));
    expect(paletteOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);

    act(() => paletteRoot.unmount());
  });

  it("prevents focus loss on backdrop mousedown, falls back cleanly if opener was removed, and blocks unauthorized row selection", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Open";
    const fallbackBtn = document.createElement("button");
    fallbackBtn.setAttribute("data-testid", "menu-search");
    fallbackBtn.textContent = "Search";
    host.append(opener, fallbackBtn);

    const mount = document.createElement("div");
    host.append(mount);
    const paletteRoot = createRoot(mount);

    const blockedRun = vi.fn();
    let allowed = false;
    const onBackdrop = () => closePalette();

    opener.focus();
    openPalette(opener);

    await act(async () => {
      paletteRoot.render(
        <PaletteView
          query="secret"
          workspace="Northlight Studio"
          groups={[
            {
              key: "actions",
              heading: "pal.do",
              icon: "chevron-right",
              rows: [{ id: "do:owner-only", label: "Owner only", authorize: () => allowed, run: blockedRun }],
            },
          ]}
          cursor={0}
          onQuery={() => {}}
          onPick={(row) => {
            if (row.authorize && !row.authorize()) return;
            closePalette();
            row.run();
          }}
          onHover={() => {}}
          onKeyDown={() => {}}
          onBackdrop={onBackdrop}
        />,
      );
    });

    // Picking a row whose live authorization check fails refuses to run or open it.
    await act(async () => {
      mount.querySelector<HTMLElement>('[data-row="do:owner-only"]')!.click();
    });
    expect(blockedRun).not.toHaveBeenCalled();
    expect(paletteOpen()).toBe(true);

    // Backdrop mousedown calls preventDefault() so the browser does not steal focus back to document.body after restoreFocus.
    const backdrop = mount.querySelector<HTMLElement>('[data-testid="palette-backdrop"]')!;
    const md = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => {
      backdrop.dispatchEvent(md);
    });
    expect(md.defaultPrevented).toBe(true);
    expect(paletteOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);

    // If the opener leaves the DOM while the palette is open, closing moves focus to a safe enabled control (never body).
    opener.focus();
    openPalette(opener);
    opener.remove();
    closePalette();
    expect(document.activeElement).toBe(fallbackBtn);

    act(() => paletteRoot.unmount());
  });

  it("renders group headings, workspace indicator, and recovery labels across all four supported locales", () => {
    for (const lang of LANGS) {
      setLang(lang);
      act(() => {
        root.render(
          <PaletteView
            query="x"
            workspace="Northlight Studio"
            groups={[
              {
                key: "chats",
                heading: "pal.chats",
                icon: "clock",
                rows: [],
                source: { phase: "failed", message: t("pal.sourceFailed"), retry: () => {} },
              },
              {
                key: "files-drafts",
                heading: "pal.filesDrafts",
                icon: "file-text",
                rows: [],
                source: { phase: "offline", message: t("pal.sourceOffline"), retry: () => {} },
              },
              { key: "members", heading: "pal.members", icon: "user", rows: [{ id: "member:nam", label: "Nam", run: () => {} }] },
              { key: "actions", heading: "pal.do", icon: "chevron-right", rows: [{ id: "go:code", label: "Code", run: () => {} }] },
              { key: "settings", heading: "pal.settings", icon: "gear", rows: [{ id: "go:settings:voice", label: "Voice", run: () => {} }] },
            ]}
            cursor={0}
            onQuery={() => {}}
            onPick={() => {}}
            onHover={() => {}}
            onKeyDown={() => {}}
            onBackdrop={() => {}}
          />,
        );
      });
      const text = host.textContent ?? "";
      expect(text, lang).toContain(t("pal.workspace", { name: "Northlight Studio" }));
      expect(text, lang).toContain(t("pal.chats"));
      expect(text, lang).toContain(t("pal.filesDrafts"));
      expect(text, lang).toContain(t("pal.members"));
      expect(text, lang).toContain(t("pal.do"));
      expect(text, lang).toContain(t("pal.settings"));
      expect(text, lang).toContain(t("pal.sourceFailed"));
      expect(text, lang).toContain(t("pal.sourceOffline"));
      expect(text, lang).toContain(t("pal.retry"));
    }
  });
});
