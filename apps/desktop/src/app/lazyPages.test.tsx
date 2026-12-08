// @vitest-environment jsdom
// Guards Perf Plan #9 (route-level lazy pages for the desktop): verifies that secondary pages and Settings stay
// dynamically imported with no accidental static imports from startup callers, that extracted pure metadata stays in
// sync with its source tables, that RoutineFormView imports its own stylesheet, that LazyBoundary isolates chunk load
// failures with fresh retryable lazy() imports, and that real Settings.slot lazy mount hands off focus safely.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, lazy, Suspense, type ComponentType, type FunctionComponent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { consentOffered as paneConsentOffered } from "../pages/ConsentPane";
import { peopleOffered as panePeopleOffered } from "../pages/PeoplePane";
import { securityOffered as paneSecurityOffered } from "../pages/SecurityPane";
import { consentOffered, peopleOffered, securityOffered } from "../pages/shopOffered";
import * as pageList from "../settings/pageList";
import * as settingsPages from "../settings/pages";
import { SettingsWindow } from "../settings/window/SettingsWindow";
import { getStore } from "../state/store";
import { LazyBoundary, PageFallback, retryableLazy } from "./PageFallback";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SRC = join(__dirname, "..");
const readSrc = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

describe("route-level lazy desktop pages (Perf Plan #9)", () => {
  it("escapes regex metacharacters cleanly in import path checks", () => {
    const pattern = new RegExp(`import\\(["']${escapeRegExp("../pages/A+B")}["']\\)`);
    expect('import("../pages/A+B")').toMatch(pattern);
    expect('import("../pages/AAB")').not.toMatch(pattern);
    expect('import("../pages/AB")').not.toMatch(pattern);
  });

  it("keeps secondary pages and CanvasHost behind retryableLazy() in App.tsx with no static imports", () => {
    const app = readSrc("app/App.tsx");
    const lazyPaths = [
      "../pages/NeedsPage",
      "../pages/TeamPage",
      "../pages/CodePage",
      "../pages/ArtifactsPage",
      "../pages/CustomizePage",
      "../pages/HistoryPage",
      "../pages/Automations",
      "../pages/Plugins",
      "../tasks/TasksPage",
      "../pages/UpdatesPage",
      "../pages/ActivityPage",
      "../canvas/CanvasHost",
    ];
    for (const path of lazyPaths) {
      const escaped = escapeRegExp(path);
      expect(app, `static import of ${path}`).not.toMatch(new RegExp(`^import\\s+[^\\n]*from\\s+["']${escaped}["']`, "m"));
      expect(app, `lazy import of ${path}`).toMatch(new RegExp(`retryableLazy(?:<[^>]+>)?\\(\\(\\)\\s*=>\\s*import\\(["']${escaped}["']\\)`));
    }
  });

  it("excludes Settings.slot.tsx from features.ts eager glob and loads it lazily in SettingsView.tsx", () => {
    const features = readSrc("features.ts");
    const settingsView = readSrc("app/SettingsView.tsx");
    expect(features).toContain("!./settings/Settings.slot.tsx");
    expect(settingsView).toMatch(/retryableLazy\(\(\)\s*=>\s*import\(["']\.\.\/settings\/Settings\.slot["']\)\)/);
    expect(settingsView).not.toMatch(/^import\s+[^\n]*from\s+["']\.\.\/settings\/Settings\.slot["']/m);
  });

  it("keeps startup callers from statically importing lazy page modules and keeps RoutineFormView self-styled", () => {
    expect(readSrc("palette/Palette.tsx")).not.toMatch(/from\s+["']\.\.\/pages\/(PeoplePane|ConsentPane)["']/);
    expect(readSrc("palette/registry.ts")).not.toMatch(/from\s+["']\.\.\/settings\/pages["']/);
    expect(readSrc("pages/ChatCards.tsx")).not.toMatch(/from\s+["']\.\/(Automations|Plugins)["']/);
    expect(readSrc("chat/box/Bring.tsx")).not.toMatch(/from\s+["']\.\.\/\.\.\/pages\/HistoryPage["']/);
    expect(readSrc("palette/chats.ts")).not.toMatch(/from\s+["']\.\.\/pages\/HistoryPage["']/);
    expect(readSrc("pages/RoutineFormView.tsx")).toMatch(/import\s+["']\.\/customize\.css["']/);
  });

  it("keeps settings/pageList.ts metadata identical to settings/pages.ts", () => {
    const strip = (p: settingsPages.Page) => ({
      id: p.id,
      label: p.label,
      icon: p.icon,
      where: p.where,
      ...(p.group ? { group: p.group } : {}),
    });
    expect(pageList.PAGES_META).toEqual(settingsPages.PAGES.map(strip));
    expect(pageList.EVERYDAY_PAGES).toEqual(settingsPages.EVERYDAY_PAGES.map(strip));
    expect(pageList.HOOD_PAGES).toEqual(settingsPages.HOOD_PAGES.map(strip));
    expect(pageList.APP_PAGES).toEqual(settingsPages.APP_PAGES.map(strip));
    expect(pageList.LIST_ICON).toEqual(settingsPages.LIST_ICON);
    for (const p of settingsPages.PAGES) {
      expect(pageList.inHood(p.id), p.id).toBe(settingsPages.inHood(p.id));
    }
  });

  it("keeps shopOffered predicates identical to the Settings pane exports", () => {
    expect(peopleOffered()).toBe(panePeopleOffered());
    for (const row of [null, { role: "owner" as const }, { role: "helper" as const }]) {
      expect(consentOffered(row)).toBe(paneConsentOffered(row));
      expect(securityOffered(row)).toBe(paneSecurityOffered(row));
    }
  });

  describe("Suspense fallback, retryable ErrorBoundary, and real Settings.slot focus handoff", () => {
    let host: HTMLElement;
    let root: Root;

    beforeEach(async () => {
      setLang("en");
      await getStore().actions.init();
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
    });

    afterEach(() => {
      act(() => root.unmount());
      host.remove();
      vi.restoreAllMocks();
    });

    const settle = () =>
      act(async () => {
        for (let i = 0; i < 8; i++) await Promise.resolve();
      });

    it("renders an accessible polite status fallback while a lazy page is pending, then swaps to the page", async () => {
      let resolvePage!: (mod: { default: ComponentType }) => void;
      const LazyDemo = lazy(() => new Promise<{ default: ComponentType }>((r) => (resolvePage = r)));

      act(() => {
        root.render(
          <Suspense fallback={<PageFallback />}>
            <LazyDemo />
          </Suspense>,
        );
      });

      const fallback = host.querySelector<HTMLElement>('[data-testid="page-loading"]');
      expect(fallback).not.toBeNull();
      expect(fallback!.getAttribute("role")).toBe("status");
      expect(fallback!.getAttribute("aria-live")).toBe("polite");
      expect(fallback!.textContent).toBe(t("ui.loading"));

      resolvePage({ default: () => <div data-testid="demo-page">Ready</div> });
      await settle();

      expect(host.querySelector('[data-testid="page-loading"]')).toBeNull();
      expect(host.querySelector('[data-testid="demo-page"]')?.textContent).toBe("Ready");
    });

    it("isolates a failed lazy chunk load inside LazyBoundary and retries with a fresh lazy() promise", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let calls = 0;
      const entry = retryableLazy(async () => {
        calls += 1;
        if (calls === 1) throw new Error("chunk fetch failed");
        return { default: () => <div data-testid="recovered-page">Recovered</div> };
      });

      act(() => {
        root.render(
          <div>
            <nav data-testid="sibling-nav">Still here</nav>
            <LazyBoundary entry={entry} props={{}} routeKey="team" fallback={<PageFallback />} />
          </div>,
        );
      });
      await settle();

      // Sibling navigation stays mounted and Retry triggers a brand-new dynamic import that succeeds.
      expect(host.querySelector('[data-testid="sibling-nav"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="page-failed"]')).not.toBeNull();
      expect(calls).toBe(1);

      act(() => {
        host.querySelector<HTMLButtonElement>('[data-testid="page-failed-retry"]')!.click();
      });
      await settle();

      expect(calls).toBe(2);
      expect(host.querySelector('[data-testid="page-failed"]')).toBeNull();
      expect(host.querySelector('[data-testid="recovered-page"]')?.textContent).toBe("Recovered");

      // A subsequent parent re-render must keep the recovered lazy wrapper without triggering another dynamic import.
      act(() => {
        root.render(
          <div data-tick="2">
            <nav data-testid="sibling-nav">Still here</nav>
            <LazyBoundary entry={entry} props={{}} routeKey="team" fallback={<PageFallback />} />
          </div>,
        );
      });
      await settle();
      expect(calls).toBe(2);
      expect(host.querySelector('[data-testid="recovered-page"]')?.textContent).toBe("Recovered");

      // Navigating away after a chunk failure resets the entry so returning later automatically retries the import.
      let leaveCalls = 0;
      const leaveEntry = retryableLazy(async () => {
        leaveCalls += 1;
        if (leaveCalls === 1) throw new Error("offline");
        return { default: () => <div data-testid="reopened-page">Reopened</div> };
      });
      act(() => {
        root.render(<LazyBoundary entry={leaveEntry} props={{}} routeKey="plugins" fallback={<PageFallback />} />);
      });
      await settle();
      expect(leaveCalls).toBe(1);
      expect(host.querySelector('[data-testid="page-failed"]')).not.toBeNull();

      act(() => {
        root.render(<div data-testid="other-page">Chat</div>);
      });
      act(() => {
        root.render(<LazyBoundary entry={leaveEntry} props={{}} routeKey="plugins" fallback={<PageFallback />} />);
      });
      await settle();
      expect(leaveCalls).toBe(2);
      expect(host.querySelector('[data-testid="reopened-page"]')?.textContent).toBe("Reopened");
    });

    it("replaces a rejected wrapper even when the person left the route before the failure UI mounted", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let calls = 0;
      let rejectFirst!: (e: Error) => void;
      const entry = retryableLazy(() => {
        calls += 1;
        if (calls === 1) return new Promise<{ default: FunctionComponent }>((_, rej) => (rejectFirst = rej));
        return Promise.resolve({ default: () => <div data-testid="back-page">Back</div> });
      });
      act(() => {
        root.render(<LazyBoundary entry={entry} props={{}} routeKey="team" fallback={<PageFallback />} />);
      });
      // Leaves while the import is pending, so no failure UI ever mounts and its cleanup never runs.
      act(() => root.render(<div data-testid="elsewhere">Chat</div>));
      rejectFirst(new Error("offline"));
      await settle();
      act(() => {
        root.render(<LazyBoundary entry={entry} props={{}} routeKey="team" fallback={<PageFallback />} />);
      });
      await settle();
      expect(calls).toBe(2);
      expect(host.querySelector('[data-testid="back-page"]')?.textContent).toBe("Back");
      expect(host.querySelector('[data-testid="page-failed"]')).toBeNull();
    });

    it("keeps focus inside the dialog when Retry removes the focused button, and Escape still closes Settings", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const onClose = vi.fn();
      let calls = 0;
      const entry = retryableLazy(async () => {
        calls += 1;
        if (calls === 1) throw new Error("chunk fetch failed");
        return { default: () => <div data-testid="recovered-page">Recovered</div> };
      });
      act(() => {
        root.render(
          <SettingsWindow onClose={onClose}>
            <LazyBoundary entry={entry} props={{}} routeKey="settings" fallback={null} errorTestId="settings-failed" />
          </SettingsWindow>,
        );
      });
      await settle();
      const retry = host.querySelector<HTMLButtonElement>('[data-testid="settings-failed-retry"]')!;
      retry.focus();
      expect(document.activeElement).toBe(retry);
      act(() => retry.click());
      await settle();
      const win = host.querySelector<HTMLElement>('[data-testid="settings-window"]')!;
      expect(host.querySelector('[data-testid="recovered-page"]')).not.toBeNull();
      expect(win.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(document.body);
      act(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("leaves focus alone on Retry when it was already placed in another control, and parks it in main on a page route", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let calls = 0;
      const entry = retryableLazy(async () => {
        calls += 1;
        if (calls === 1) throw new Error("chunk fetch failed");
        return { default: () => <div data-testid="recovered-page">Recovered</div> };
      });
      act(() => {
        root.render(
          <div>
            <button data-testid="elsewhere-btn">x</button>
            <main tabIndex={-1} data-testid="main">
              <LazyBoundary entry={entry} props={{}} routeKey="team" fallback={null} />
            </main>
          </div>,
        );
      });
      await settle();
      const retry = host.querySelector<HTMLButtonElement>('[data-testid="page-failed-retry"]')!;
      retry.focus();
      act(() => retry.click());
      await settle();
      expect(document.activeElement).toBe(host.querySelector('[data-testid="main"]'));

      // Focus on a control outside the failed view is kept.
      const again = retryableLazy(async () => {
        throw new Error("still down");
      });
      act(() => root.render(<div><button data-testid="elsewhere-btn">x</button><main tabIndex={-1} data-testid="main"><LazyBoundary entry={again} props={{}} routeKey="plugins" fallback={null} /></main></div>));
      await settle();
      const other = host.querySelector<HTMLButtonElement>('[data-testid="elsewhere-btn"]')!;
      other.focus();
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="page-failed-retry"]')!.click());
      expect(document.activeElement).toBe(other);
    });

    it("loads real Settings.slot lazily inside SettingsWindow, moves focus to the selected tab, and never steals focus if already moved", async () => {
      const realMod = await import("../settings/Settings.slot");
      const onClose = vi.fn();

      // Scenario 1: focus stays on settings-window while loading -> real Settings.slot moves focus to selected tab on mount.
      let resolveFirst!: (mod: typeof realMod) => void;
      const LazyFirst = lazy(() => new Promise<typeof realMod>((r) => (resolveFirst = r)));
      act(() => {
        root.render(
          <SettingsWindow onClose={onClose}>
            <Suspense fallback={<PageFallback testId="settings-loading" />}>
              <LazyFirst page="general" onClose={onClose} />
            </Suspense>
          </SettingsWindow>,
        );
      });

      const win = host.querySelector<HTMLElement>('[data-testid="settings-window"]')!;
      expect(host.querySelector('[data-testid="settings-loading"]')?.getAttribute("role")).toBe("status");
      expect(document.activeElement).toBe(win);

      resolveFirst(realMod);
      await settle();

      const tab = host.querySelector<HTMLElement>('[data-testid="settings-nav-general"]')!;
      expect(tab).not.toBeNull();
      expect(document.activeElement).toBe(tab);

      // Escape still closes SettingsWindow cleanly.
      act(() => {
        tab.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);

      // Scenario 2: user moves focus to settings-close while real Settings.slot is still loading -> mount does not steal focus.
      act(() => root.render(null));
      let resolveSecond!: (mod: typeof realMod) => void;
      const LazySecond = lazy(() => new Promise<typeof realMod>((r) => (resolveSecond = r)));
      act(() => {
        root.render(
          <SettingsWindow onClose={onClose}>
            <Suspense fallback={<PageFallback testId="settings-loading" />}>
              <LazySecond page="general" onClose={onClose} />
            </Suspense>
          </SettingsWindow>,
        );
      });

      const closeBtn = host.querySelector<HTMLButtonElement>('[data-testid="settings-close"]')!;
      closeBtn.focus();
      expect(document.activeElement).toBe(closeBtn);

      resolveSecond(realMod);
      await settle();

      expect(host.querySelector('[data-testid="settings-nav-general"]')).not.toBeNull();
      expect(document.activeElement).toBe(closeBtn);
    });
  });
});
