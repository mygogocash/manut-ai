// Guards for Perf Plan #10 (apps/web shared chunk split and ops/words split by view):
// - keeps `signInEn` in sync with `joinStrings("en")` so `/app/` reads only English sign-in copy without pulling the
//   other four join-page locale tables;
// - verifies `apps/web/src/ops/words/` stays acyclic and every view module is re-exported cleanly by `ops/words.ts`;
// - verifies `builtFilesIn` + `swRoute` cover multi-chunk `app/index.html` preloads without caching `/` or `/ops` chunks.
import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import mobileUiPkg from "../../../packages/mobile-ui/package.json";
import { MacTabBoundary } from "../src/app/OwnerApp";
import { builtFilesIn, swRoute } from "../src/app/swRules";
import { joinStrings } from "../src/join/strings";
import * as opsWords from "../src/ops/words";
import { signInEn, type SignInStrings } from "../src/signin/strings.en";

const WORD_MODULES = import.meta.glob("../src/ops/words/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const ORIGIN = "https://manut.example";

describe("Perf #10: web chunking and ops/words split invariants", () => {
  it("keeps signInEn identical to joinStrings('en') across every SignInStrings key", () => {
    const en = joinStrings("en");
    const keys = Object.keys(signInEn) as (keyof SignInStrings)[];
    expect(keys.length).toBeGreaterThanOrEqual(20);
    for (const key of keys) {
      expect(en[key], key).toBe(signInEn[key]);
    }
  });

  it("splits ops/words into acyclic view modules with every export re-exported through ops/words.ts", () => {
    const entries = Object.entries(WORD_MODULES).sort(([a], [b]) => a.localeCompare(b));
    expect(entries.length).toBeGreaterThanOrEqual(15);

    const graph = new Map<string, string[]>();
    for (const [path, src] of entries) {
      const stem = path.split("/").pop()!.slice(0, -3);
      const deps = [...src.matchAll(/from\s+["']\.\/([^"']+)["']/g)].map((m) => m[1]!);
      graph.set(stem, deps);
      // No view module may import the barrel back.
      expect(src).not.toMatch(/from\s+["']\.\.\/words["']/);
    }

    const visited = new Set<string>();
    const active = new Set<string>();
    function walk(node: string, trail: string[]): void {
      visited.add(node);
      active.add(node);
      for (const next of graph.get(node) ?? []) {
        expect(active.has(next), `cycle: ${[...trail, next].join(" -> ")}`).toBe(false);
        if (!visited.has(next)) walk(next, [...trail, next]);
      }
      active.delete(node);
    }
    for (const node of graph.keys()) {
      if (!visited.has(node)) walk(node, [node]);
    }

    // Spot-check every view's primary symbol still resolves from the barrel for backward compatibility.
    for (const name of [
      "isAuthError",
      "errorText",
      "shopDataWords",
      "gateWords",
      "auditWords",
      "modelSpendWords",
      "ownerLineWords",
      "newShopWords",
      "questionsWords",
      "peopleWords",
      "memoryWords",
      "draftsWords",
      "connectionsWords",
      "routinesWords",
      "makeRoutineWords",
      "shopsWords",
      "switchesWords",
      "switchesErrorText",
      "lineConnectWords",
    ]) {
      expect(Object.hasOwn(opsWords, name), name).toBe(true);
    }
  });

  it("caches every named split chunk preloaded by app/index.html while keeping / and /ops on network", () => {
    const html =
      '<script type="module" crossorigin src="/assets/app-abc123.js"></script>' +
      '<link rel="modulepreload" crossorigin href="/assets/react-vendor-def456.js">' +
      '<link rel="modulepreload" crossorigin href="/assets/web-shared-ghi789.js">' +
      '<link rel="modulepreload" crossorigin href="/assets/machine-client-jkl012.js">' +
      '<link rel="modulepreload" crossorigin href="/assets/OwnerApp-mno345.js">' +
      '<link rel="stylesheet" crossorigin href="/assets/web-shared-pqr678.css">';
    const files = builtFilesIn(html);
    expect(files).toEqual([
      "/assets/app-abc123.js",
      "/assets/react-vendor-def456.js",
      "/assets/web-shared-ghi789.js",
      "/assets/machine-client-jkl012.js",
      "/assets/OwnerApp-mno345.js",
      "/assets/web-shared-pqr678.css",
    ]);
    for (const path of files) {
      expect(swRoute({ url: `${ORIGIN}${path}`, method: "GET", mode: "cors" }, ORIGIN)).toBe("file");
    }
    expect(swRoute({ url: `${ORIGIN}/ops`, method: "GET", mode: "navigate" }, ORIGIN)).toBe("network");
    expect(swRoute({ url: `${ORIGIN}/approve/tok`, method: "GET", mode: "navigate" }, ORIGIN)).toBe("network");
  });

  it("declares ./src/shell/index.ts in @manut/mobile-ui sideEffects so frame.css is never dropped under VITE_MOBILE_SHELL=1", () => {
    expect(mobileUiPkg.sideEffects).toContain("**/*.css");
    expect(mobileUiPkg.sideEffects).toContain("./src/shell/index.ts");
  });

  it("isolates a failed lazy MacTab chunk inside MacTabBoundary and recovers on Retry", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = true;
    let retries = 0;
    function FlakyTab() {
      if (shouldThrow) throw new Error("chunk failed");
      return createElement("div", { "data-testid": "mac-tab-loaded" }, "Your Mac ready");
    }
    try {
      render(
        createElement(MacTabBoundary, {
          title: "Could not open",
          body: "Try again.",
          retryLabel: "Retry",
          onRetry: () => {
            retries += 1;
          },
          children: createElement(FlakyTab),
        }),
      );
      expect(screen.getByText("Could not open")).toBeTruthy();
      shouldThrow = false;
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(retries).toBe(1);
      expect(screen.getByTestId("mac-tab-loaded")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it("reloads the page on Retry after a failed chunk fetch, since the browser caches that failure", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let reloads = 0;
    let retries = 0;
    function GoneTab(): never {
      throw new TypeError("Failed to fetch dynamically imported module: /assets/MacTab-abc.js");
    }
    try {
      render(
        createElement(MacTabBoundary, {
          title: "Could not open",
          body: "Try again.",
          retryLabel: "Retry",
          onRetry: () => {
            retries += 1;
          },
          reload: () => {
            reloads += 1;
          },
          children: createElement(GoneTab),
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(reloads).toBe(1);
      expect(retries).toBe(0);
      expect(screen.getByText("Could not open")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it("moves focus to a stable control before Retry removes its own button", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = true;
    function FlakyTab() {
      if (shouldThrow) throw new Error("chunk failed");
      return createElement("div", null, "Your Mac ready");
    }
    try {
      render(
        createElement(
          "div",
          null,
          createElement("a", { href: "#mac", "data-testid": "mac-link" }, "Your Mac"),
          createElement(MacTabBoundary, {
            title: "Could not open",
            body: "Try again.",
            retryLabel: "Retry",
            focusTarget: () => screen.getByTestId("mac-link"),
            children: createElement(FlakyTab),
          }),
        ),
      );
      const retry = screen.getByRole("button", { name: "Retry" });
      retry.focus();
      expect(document.activeElement).toBe(retry);
      shouldThrow = false;
      fireEvent.click(retry);
      expect(document.activeElement).toBe(screen.getByTestId("mac-link"));
    } finally {
      spy.mockRestore();
    }
  });

  it("restores focus to focusTarget when a later render failure unmounts the focused child", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = false;
    function FragileTab() {
      if (shouldThrow) throw new Error("later render failed");
      return createElement("button", { type: "button", "data-testid": "inner-control" }, "Inside tab");
    }
    const tree = (step: number) =>
      createElement(
        "div",
        null,
        createElement("a", { href: "#mac", "data-testid": "mac-link" }, "Your Mac"),
        createElement(MacTabBoundary, {
          key: "boundary",
          title: "Could not open",
          body: "Try again.",
          retryLabel: "Retry",
          focusTarget: () => screen.getByTestId("mac-link"),
          children: createElement(FragileTab, { key: step }),
        }),
      );
    try {
      const { rerender } = render(tree(1));
      const inner = screen.getByTestId("inner-control");
      inner.focus();
      expect(document.activeElement).toBe(inner);
      shouldThrow = true;
      rerender(tree(2));
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByTestId("mac-link"));
    } finally {
      spy.mockRestore();
    }
  });
});
