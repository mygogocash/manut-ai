// @vitest-environment jsdom
// Tests for Library canvas picture cards and "Find something" unified search box (item 381c),
// plus semantic token hygiene for libraryCards.css and sellersU12.css.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang, t } from "../i18n";
import type { MadeItem } from "../runtime/made";
import type { Store } from "../state/store";
import { cardPreviewOf, filterMade, type MadeState } from "./made";
import { MadeView, type MadeViewProps } from "./MadeList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const app = vi.hoisted(() => ({ store: null as Store | null }));
vi.mock("../state/store", async (original) => {
  const actual = await original<typeof import("../state/store")>();
  return {
    ...actual,
    getStore: () => app.store ?? actual.getStore(),
    useStore: () => {
      const st = app.store ?? actual.getStore();
      return useSyncExternalStore(st.subscribe, st.getSnapshot, st.getSnapshot);
    },
  };
});

const { createStore } = await import("../state/store");
const { MockHost } = await import("../runtime/mock/host");
const { MockRuntime } = await import("../runtime/mock");
const { ArtifactsPage } = await import("./ArtifactsPage");

const NOW = Date.UTC(2026, 11, 29, 5);
const makeItem = (id: string, kind: MadeItem["kind"], who: string, title: string, body: MadeItem["body"]): MadeItem => ({
  id,
  kind,
  who,
  title,
  at: NOW / 1000 - 120,
  status: "done",
  body,
  chat: null,
});

const SAMPLE_ITEMS: MadeItem[] = [
  makeItem("p1", "post", "pim", "Weekend ceramic launch", { format: "text", text: "New glazed mugs arrive Saturday." }),
  makeItem("s1", "sheet", "ton", "Wholesale price sheet", {
    format: "rows",
    rows: [
      ["Item", "Price (฿)"],
      ["Ceramic Mug", "฿240.00"],
      ["Linen Tote", "฿320.00"],
    ],
  }),
  makeItem("g1", "page", "kit", "Order form markup", {
    format: "html",
    text: '<script>window.__xss=1</script><img src=x onerror="window.__xss=2"><h1>Catalog</h1>',
  }),
  makeItem("f1", "file", "nam", "Shipping rules note", { format: "text", text: "Flat shipping ฿45.00 nationwide." }),
];

describe("cardPreviewOf and filterMade (item 381c)", () => {
  it("builds inert previews for post, sheet, page, file, and empty bodies without executing HTML", () => {
    const post = cardPreviewOf(SAMPLE_ITEMS[0]);
    expect(post.kind).toBe("post");
    expect(post.headline).toContain("New glazed mugs");

    const sheet = cardPreviewOf(SAMPLE_ITEMS[1]);
    expect(sheet.tableRows).toHaveLength(3);
    expect(sheet.metric).toBe("฿240.00");

    const page = cardPreviewOf(SAMPLE_ITEMS[2]);
    expect(page.kind).toBe("page");
    expect(page.lines[0]).toContain("<script>");

    const empty = cardPreviewOf(makeItem("e1", "file", "nam", "Pending note", null));
    expect(empty.lines).toEqual([]);
    expect(empty.tableRows).toEqual([]);
    expect(empty.headline).toBe("Pending note");
  });

  it("renders HTML item previews strictly as escaped inert text with zero img or script elements", () => {
    const ready: MadeState = {
      kind: "ready",
      shop: "ws-a",
      items: [SAMPLE_ITEMS[2]],
      next: null,
      missing: [],
      older: false,
      more: "idle",
      capped: false,
    };
    const noop = () => {};
    const props: MadeViewProps = {
      state: ready,
      chip: "all",
      who: null,
      team: ["kit"],
      open: null,
      nowMs: NOW,
      copied: false,
      note: null,
      canShare: true,
      nameOf: (b) => b,
      onChip: noop,
      onWho: noop,
      onShowAll: noop,
      onOpen: noop,
      onRetry: noop,
      onMore: noop,
      onChat: noop,
      onCopy: noop,
      onShare: noop,
      onAsk: noop,
    };
    const html = renderToString(<MadeView {...props} />);
    expect(html).toContain('data-layout="cards"');
    expect(html).toContain('data-testid="made-card-pic"');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img ");
    expect(html).toContain("&lt;script&gt;");
  });

  it("masks secrets across titles, text bodies, and sheet cells BEFORE clipping so partial tokens never leak", () => {
    // Assemble synthetic token at runtime so static secret scanners never flag test source.
    const synthToken = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
    const titleItem = makeItem("sec-title", "post", "pim", `Deploy note ${synthToken} trailing`, {
      format: "text",
      text: `Prefix padding text before secret ${synthToken} suffix after`,
    });
    const preview = cardPreviewOf(titleItem);
    expect(preview.headline).not.toContain("A1b2C3d4");
    expect(preview.headline).not.toContain("ghp_");
    expect(preview.lines.join(" ")).not.toContain("A1b2C3d4");
    expect(preview.lines.join(" ")).toContain("••••");

    const sheetItem = makeItem("sec-sheet", "sheet", "ton", "API table", {
      format: "rows",
      rows: [
        ["Key", "Value"],
        ["Token", `prefix ${synthToken}`],
      ],
    });
    const sheetPreview = cardPreviewOf(sheetItem);
    expect(sheetPreview.tableRows.flat().join(" ")).not.toContain("A1b2C3d4");
    expect(sheetPreview.tableRows.flat().join(" ")).toContain("••••");
  });

  it("renders single-column rows tables without duplicating the sole cell", () => {
    const singleCol = makeItem("sc1", "sheet", "ton", "Single col", {
      format: "rows",
      rows: [["OnlyHeader"], ["OnlyValue"]],
    });
    const ready: MadeState = {
      kind: "ready",
      shop: "ws-a",
      items: [singleCol],
      next: null,
      missing: [],
      older: false,
      more: "idle",
      capped: false,
    };
    const noop = () => {};
    const html = renderToString(
      <MadeView
        state={ready}
        chip="all"
        who={null}
        team={["ton"]}
        open={null}
        nowMs={NOW}
        copied={false}
        note={null}
        canShare
        nameOf={(b) => b}
        onChip={noop}
        onWho={noop}
        onShowAll={noop}
        onOpen={noop}
        onRetry={noop}
        onMore={noop}
        onChat={noop}
        onCopy={noop}
        onShare={noop}
        onAsk={noop}
      />,
    );
    expect(html.split("OnlyValue").length - 1).toBe(1);
  });

  it("filters made items by title, maker display name, kind, text body, and sheet rows", () => {
    const names = (b: string) => ({ pim: "Pim", ton: "Ton", kit: "Kit", nam: "Nam" }[b] ?? b);
    expect(filterMade(SAMPLE_ITEMS, "all", null, "glazed", names).map((i) => i.id)).toEqual(["p1"]);
    expect(filterMade(SAMPLE_ITEMS, "all", null, "LINEN TOTE", names).map((i) => i.id)).toEqual(["s1"]);
    expect(filterMade(SAMPLE_ITEMS, "all", null, "nam", names).map((i) => i.id)).toEqual(["f1"]);
    expect(filterMade(SAMPLE_ITEMS, "sheet", "ton", "price", names).map((i) => i.id)).toEqual(["s1"]);
    expect(filterMade(SAMPLE_ITEMS, "post", "ton", "price", names)).toEqual([]);
  });
});

describe("Library Find something box and card navigation on ArtifactsPage (item 381c)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    setLang("en");
    const s = createStore(new MockRuntime(new MockHost()), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
    });
    await s.actions.init();
    s.actions.madeList = async () => ({
      shop: s.getState().shops.current,
      items: SAMPLE_ITEMS,
      next: null,
      missing: [],
      older: "end",
    });
    app.store = s;
    await act(async () =>
      s.dispatch({
        type: "shops",
        list: [
          { id: "ws-a", name: "Studio A", owner: "Owner", role: "owner" as const },
          { id: "ws-b", name: "Studio B", owner: "Owner", role: "owner" as const },
        ],
        current: "ws-a",
        left: [],
      }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<ArtifactsPage />));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    app.store = null;
  });

  const setInput = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("renders picture cards, filters live via Find something, clears on Escape/Show all, and resets on workspace switch", async () => {
    const list = host.querySelector<HTMLElement>('[data-testid="made-list"]');
    expect(list?.dataset.layout).toBe("cards");
    expect(host.querySelectorAll('[data-testid="made-card-pic"]')).toHaveLength(4);

    const find = host.querySelector<HTMLInputElement>('[data-testid="library-find"]')!;
    expect(find).not.toBeNull();
    expect(find.placeholder).toBe(t("libui.find.placeholder"));

    // Filter to sheet rows text.
    await setInput(find, "Linen Tote");
    expect([...host.querySelectorAll('[data-testid="made-item"]')].map((e) => e.getAttribute("data-id"))).toEqual(["s1"]);

    // Escape while composing or right after WebKit compositionend does NOT clear the search box (IME guard).
    await act(async () => {
      find.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }));
    });
    expect(find.value).toBe("Linen Tote");

    vi.useFakeTimers();
    try {
      await act(async () => {
        find.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        find.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        find.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(find.value).toBe("Linen Tote");

      // Non-composing Escape after the compositionend guard clears the search box.
      vi.advanceTimersByTime(120);
      await act(async () => {
        find.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
    } finally {
      vi.useRealTimers();
    }
    expect(find.value).toBe("");
    expect(host.querySelectorAll('[data-testid="made-item"]')).toHaveLength(4);

    // No-match state offers Show all, which clears the search box as well as chips.
    await setInput(find, "nonexistent-needle");
    expect(host.querySelector('[data-testid="made-nomatch"]')?.textContent).toContain("nonexistent-needle");
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="made-showall"]')!.click();
    });
    expect(find.value).toBe("");
    expect(host.querySelectorAll('[data-testid="made-item"]')).toHaveLength(4);

    // Keyboard ArrowRight / ArrowLeft move focus between picture cards.
    const cards = [...host.querySelectorAll<HTMLElement>('[data-testid="made-item"]')];
    cards[0].focus();
    await act(async () => {
      cards[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(document.activeElement).toBe(cards[1]);
    await act(async () => {
      cards[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(document.activeElement).toBe(cards[0]);

    // Switching workspace resets the search box cleanly.
    await setInput(find, "glazed");
    expect(find.value).toBe("glazed");
    const store = app.store as Store;
    await act(async () =>
      store.dispatch({
        type: "shops",
        list: [
          { id: "ws-a", name: "Studio A", owner: "Owner", role: "owner" as const },
          { id: "ws-b", name: "Studio B", owner: "Owner", role: "owner" as const },
        ],
        current: "ws-b",
        left: [],
      }),
    );
    expect(host.querySelector<HTMLInputElement>('[data-testid="library-find"]')!.value).toBe("");
    // Owner workspace renders both the sellers hub and its linked tabpanel.
    expect(host.querySelector('[data-testid="sellers-hub"]')).not.toBeNull();
    expect(host.querySelector('[role="tabpanel"]')).not.toBeNull();

    // Switching to a helper workspace hides the sellers hub AND omits role="tabpanel" / aria-labelledby (no orphaned tabpanel).
    await act(async () =>
      store.dispatch({
        type: "shops",
        list: [
          { id: "ws-a", name: "Studio A", owner: "Owner", role: "owner" as const },
          { id: "ws-help", name: "Helped Studio", owner: "Boss", role: "helper" as const },
        ],
        current: "ws-help",
        left: [],
      }),
    );
    expect(host.querySelector('[data-testid="sellers-hub"]')).toBeNull();
    expect(host.querySelector('[role="tabpanel"]')).toBeNull();
    expect(host.querySelector('[data-testid="sellers-tabpanel"]')).toBeNull();
  });
});

describe("libraryCards.css and sellersU12.css token hygiene", () => {
  for (const rel of ["./libraryCards.css", "../sellerPayout/sellersU12.css"] as const) {
    it(`${rel} uses semantic radius and type-scale tokens without duplicate reduced-motion overrides, private font, or yes token`, () => {
      const css = readFileSync(join(__dirname, rel), "utf8");
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

      const radii = [...stripped.matchAll(/border-radius\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
      expect(radii.length).toBeGreaterThan(2);
      for (const val of radii) {
        expect(val, `${rel} ${val}`).toMatch(/^(?:0|50%|var\(--rad(?:-[a-z]+)?\))$/);
      }

      const sizes = [...stripped.matchAll(/font-size\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
      expect(sizes.length).toBeGreaterThan(2);
      for (const val of sizes) {
        expect(val, `${rel} ${val}`).toMatch(/^var\(--fs-/);
      }

      expect(stripped).not.toMatch(/\blinear\s*\(/);
      expect(stripped).not.toMatch(/\bcubic-bezier\s*\(/);
      expect(stripped).not.toMatch(/--aui-(?:on-)?yes\b/);
      expect(css).not.toMatch(/manut[\s-]?sans/i);
      expect(stripped).not.toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
      // Dark-first convention (:root default + [data-theme="light"]), never [data-theme="dark"], and Thai-safe line-height >= 1.4.
      expect(stripped).not.toMatch(/\[data-theme\s*=\s*"dark"\]/);
      expect(stripped).toMatch(/\[data-theme\s*=\s*"light"\]/);
      expect(stripped).not.toMatch(/line-height\s*:\s*1\.35?\s*;/);
      if (rel === "./libraryCards.css") {
        expect(stripped).toMatch(/::-webkit-search-cancel-button/);
      }
    });
  }
});
