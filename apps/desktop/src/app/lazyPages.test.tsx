// @vitest-environment jsdom
// Guards Perf Plan #9 (route-level lazy pages for the desktop): verifies that secondary pages and Settings stay
// dynamically imported with no accidental static imports from startup callers, that extracted pure metadata stays in
// sync with its source tables, and that Suspense fallbacks and SettingsWindow focus handoff work cleanly on first open.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, lazy, Suspense, useEffect, type ComponentType } from "react";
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
import { PageFallback } from "./PageFallback";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SRC = join(__dirname, "..");
const readSrc = (rel: string) => readFileSync(join(SRC, rel), "utf8");

describe("route-level lazy desktop pages (Perf Plan #9)", () => {
  it("keeps secondary pages and CanvasHost behind lazy() in App.tsx with no static imports", () => {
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
      const escaped = path.replace(/[./]/g, "\\$&");
      expect(app, `static import of ${path}`).not.toMatch(new RegExp(`^import\\s+[^\\n]*from\\s+["']${escaped}["']`, "m"));
      expect(app, `lazy import of ${path}`).toMatch(new RegExp(`lazy\\(\\(\\)\\s*=>\\s*import\\(["']${escaped}["']\\)`));
    }
  });

  it("excludes Settings.slot.tsx from features.ts eager glob and loads it lazily in SettingsView.tsx", () => {
    const features = readSrc("features.ts");
    const settingsView = readSrc("app/SettingsView.tsx");
    expect(features).toContain("!./settings/Settings.slot.tsx");
    expect(settingsView).toMatch(/lazy\(\(\)\s*=>\s*import\(["']\.\.\/settings\/Settings\.slot["']\)\)/);
    expect(settingsView).not.toMatch(/^import\s+[^\n]*from\s+["']\.\.\/settings\/Settings\.slot["']/m);
  });

  it("keeps startup callers from statically importing lazy page modules", () => {
    expect(readSrc("palette/Palette.tsx")).not.toMatch(/from\s+["']\.\.\/pages\/(PeoplePane|ConsentPane)["']/);
    expect(readSrc("palette/registry.ts")).not.toMatch(/from\s+["']\.\.\/settings\/pages["']/);
    expect(readSrc("pages/ChatCards.tsx")).not.toMatch(/from\s+["']\.\/(Automations|Plugins)["']/);
    expect(readSrc("chat/box/Bring.tsx")).not.toMatch(/from\s+["']\.\.\/\.\.\/pages\/HistoryPage["']/);
    expect(readSrc("palette/chats.ts")).not.toMatch(/from\s+["']\.\.\/pages\/HistoryPage["']/);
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

  describe("Suspense fallback and lazy focus handoff", () => {
    let host: HTMLElement;
    let root: Root;

    beforeEach(() => {
      setLang("en");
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
        for (let i = 0; i < 6; i++) await Promise.resolve();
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

    it("keeps SettingsWindow Escape working while loading and moves focus to the selected tab once lazy Settings mounts", async () => {
      let resolveSettings!: (mod: { default: ComponentType }) => void;
      const LazyBody = lazy(() => new Promise<{ default: ComponentType }>((r) => (resolveSettings = r)));
      const onClose = vi.fn();

      act(() => {
        root.render(
          <SettingsWindow onClose={onClose}>
            <Suspense fallback={<PageFallback testId="settings-loading" />}>
              <LazyBody />
            </Suspense>
          </SettingsWindow>,
        );
      });

      const win = host.querySelector<HTMLElement>('[data-testid="settings-window"]')!;
      expect(host.querySelector('[data-testid="settings-loading"]')?.getAttribute("role")).toBe("status");
      expect(document.activeElement).toBe(win);

      // Mount a lazy Settings body using the same post-lazy-mount selected-tab focus handoff as Settings.slot.tsx.
      function FakeSettings() {
        useEffect(() => {
          const dialog = document.querySelector<HTMLElement>('[data-testid="settings-window"]');
          if (dialog && document.activeElement === dialog) {
            dialog.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
          }
        }, []);
        return (
          <div role="tablist">
            <button type="button" role="tab" aria-selected="true" data-testid="settings-nav-general">
              General
            </button>
          </div>
        );
      }

      resolveSettings({ default: FakeSettings });
      await settle();

      const tab = host.querySelector<HTMLElement>('[data-testid="settings-nav-general"]')!;
      expect(document.activeElement).toBe(tab);

      // Escape still closes SettingsWindow cleanly.
      act(() => {
        tab.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
