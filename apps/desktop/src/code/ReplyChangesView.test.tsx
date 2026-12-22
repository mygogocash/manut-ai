// Component tests for ReplyChangesView (UX E09, #1123):
// read-only rendering, revision display, explicit coverage-gap notices, secret masking,
// distinct route to the full working-tree diff, error recovery, keyboard Escape, and all four locales.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import { attributeReplyChanges, type ReplyAttribution } from "./replyAttribution";
import { ReplyChangesView, type ReplyChangesViewProps } from "./ReplyChangesView";

const FAKE_KEY = "sk-FAKE0000000000000000TEST";

const diff = (path: string, lines: string[], extra: Partial<DiffFile> = {}): DiffFile => ({
  path,
  kind: "update",
  lines: ["@@ -10,2 +10,3 @@", ...lines],
  added: lines.filter((l) => l.startsWith("+")).length,
  removed: lines.filter((l) => l.startsWith("-")).length,
  ...extra,
});

const SAMPLE_ATTR: ReplyAttribution = attributeReplyChanges(
  {
    replyId: "reply-1",
    turnId: "turn-1",
    label: "Added PromptPay QR to checkout",
    revision: "3f2a1bcd9e0123456789abcdef0123456789abcd",
    files: [diff("src/checkout.tsx", ["-  return <PayByTransfer />;", "+  return <PromptPayQR />;"])],
    unrecordedEditSteps: [],
  },
  {
    currentHead: "3f2a1bcd9e0123456789abcdef0123456789abcd",
  },
);

const draw = (over: Partial<ReplyChangesViewProps> = {}) =>
  renderToStaticMarkup(
    createElement(ReplyChangesView, {
      attribution: SAMPLE_ATTR,
      onOpenFullDiff: () => undefined,
      ...over,
    }),
  );

afterEach(() => setLang("en"));

describe("ReplyChangesView (#1123)", () => {
  it("renders a read-only attributed diff with short revision SHA and a distinct Full working-tree diff route", () => {
    const html = draw();
    expect(html).toContain('data-testid="reply-changes-view"');
    expect(html).toContain('data-readonly="true"');
    expect(html).toContain('data-testid="reply-changes-revision"');
    expect(html).toContain("3f2a1bc");
    expect(html).toContain("Added PromptPay QR to checkout");
    expect(html).toContain('data-testid="reply-diff-view"');
    expect(html).toContain("src/checkout.tsx");
    expect(html).toContain('data-testid="reply-changes-full-diff"');
    expect(html).toContain(DICT.en["replyDiff.fullDiff"]);
    // Read-only invariant: no Viewed checkboxes or editor-open line buttons
    expect(html).not.toContain('data-testid="lane-diff-viewed"');
    expect(html).not.toContain('data-testid="lane-diff-open-line"');
  });

  it("explicitly labels every coverage gap with affected paths and masks secrets in labels and diffs", () => {
    const gapped = attributeReplyChanges(
      {
        replyId: "reply-gaps",
        turnId: "turn-gaps",
        label: `Rotated key ${FAKE_KEY}`,
        revision: "aaaa1111bbbb2222cccc3333dddd4444eeee5555",
        files: [
          diff("src/checkout.tsx", [`+const k = "${FAKE_KEY}";`], { more: 42 }),
          diff("src/omitted.ts", [], { note: "left_out" }),
        ],
        unrecordedEditSteps: ["src/unrecorded.ts"],
      },
      {
        currentHead: "ffff9999eeee8888dddd7777cccc6666bbbb5555",
        laterTurns: [
          {
            replyId: "reply-2",
            turnId: "turn-2",
            files: [diff("src/checkout.tsx", ["+const v = 2;"])],
            unrecordedEditSteps: [],
          },
        ],
        review: {
          uncommitted: { files: [diff("src/checkout.tsx", ["+const manual = true;"])], moreFiles: 0 },
          commits: [{ id: "ffff9999eeee", subject: "Rebased", files: [], moreFiles: 0, unread: false }],
          moreCommits: 0,
        },
      },
    );

    const html = draw({ attribution: gapped });
    expect(html).toContain('data-testid="reply-changes-gaps"');
    expect(html).toContain('data-gap="missing_patch"');
    expect(html).toContain('data-gap="oversized_patch"');
    expect(html).toContain('data-gap="rebased"');
    expect(html).toContain('data-gap="later_agent_edit"');
    expect(html).toContain('data-gap="later_human_edit"');
    expect(html).toContain('data-gap="partial_evidence"');
    expect(html).toContain("src/omitted.ts");
    expect(html).toContain("src/unrecorded.ts");
    expect(html).toContain("src/checkout.tsx");
    expect(html).toContain('data-testid="reply-changes-full-diff"');
    // Secret masking holds across both reply label and diff lines
    expect(html).not.toContain(FAKE_KEY);
    expect(html).toContain("••••");
  });

  it("renders honest empty state when no file changes were recorded and still offers Full working-tree diff", () => {
    const empty = attributeReplyChanges({
      replyId: "reply-empty",
      turnId: "turn-empty",
      label: "Answered question without editing files",
      files: [],
      unrecordedEditSteps: [],
    });
    const html = draw({ attribution: empty });
    expect(html).toContain('data-testid="reply-changes-empty"');
    expect(html).toContain(DICT.en["replyDiff.none"]);
    expect(html).toContain('data-testid="reply-changes-full-diff"');
    expect(html).not.toContain('data-testid="reply-diff-view"');
  });

  it("renders error recovery banner with Try again and Full working-tree diff actions", () => {
    const html = draw({
      attribution: null,
      error: { message: "Could not read recorded changes for this reply.", retry: () => undefined },
    });
    expect(html).toContain('data-testid="reply-changes-error"');
    expect(html).toContain('data-testid="reply-changes-retry"');
    expect(html).toContain('data-testid="reply-changes-full-diff"');
  });

  it("renders all four locales cleanly with no em-dashes and localized full-diff route", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const html = draw();
      expect(html, lang).toContain(DICT[lang]["replyDiff.heading"]);
      expect(html, lang).toContain(DICT[lang]["replyDiff.readOnly"]);
      expect(html, lang).toContain(DICT[lang]["replyDiff.fullDiff"]);
      expect(html, lang).not.toContain("\u2014");
    }
  });

  it("closes back to the full working-tree diff on Escape when not composing and invokes retry/full-diff handlers", async () => {
    vi.resetModules();
    const listeners: Record<string, ((e: unknown) => void)[]> = {};
    vi.doMock("react", async (original) => {
      const react = await original<typeof import("react")>();
      return {
        ...react,
        useEffect: (fn: () => void | (() => void)) => {
          fn();
        },
        useLayoutEffect: () => undefined,
        useRef: <T,>(v: T) => ({ current: v }),
        useState: <T,>(v: T) => [v, vi.fn()],
      };
    });
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        (listeners[type] ??= []).push(fn);
      },
      removeEventListener: vi.fn(),
    };
    try {
      const { ReplyChangesView: Component } = await import("./ReplyChangesView");
      const onOpenFullDiff = vi.fn();
      const onRetry = vi.fn();
      const tree = Component({
        attribution: SAMPLE_ATTR,
        error: { message: "Temporary failure", retry: onRetry },
        onOpenFullDiff,
      });

      const collect = (node: ReactNode): ReactElement<Record<string, unknown>>[] => {
        if (Array.isArray(node)) return node.flatMap(collect);
        if (!isValidElement(node)) return [];
        const el = node as ReactElement<Record<string, unknown>>;
        if (typeof el.type === "function") return collect((el.type as (p: unknown) => ReactNode)(el.props));
        return [el, ...collect(el.props.children as ReactNode)];
      };
      const els = collect(tree);
      const fullBtn = els.find((e) => e.props["data-testid"] === "reply-changes-full-diff");
      const retryBtn = els.find((e) => e.props["data-testid"] === "reply-changes-retry");
      expect(fullBtn).toBeDefined();
      expect(retryBtn).toBeDefined();
      (retryBtn!.props.onClick as () => void)();
      expect(onRetry).toHaveBeenCalledTimes(1);

      // Escape while composing IME text is ignored; plain Escape returns to full working-tree diff
      const onKeyDown = listeners["keydown"]?.[0];
      expect(onKeyDown).toBeTypeOf("function");
      const composingPrevent = vi.fn();
      onKeyDown({ key: "Escape", isComposing: true, ctrlKey: false, metaKey: false, altKey: false, preventDefault: composingPrevent });
      expect(onOpenFullDiff).not.toHaveBeenCalled();

      const preventDefault = vi.fn();
      onKeyDown({ key: "Escape", isComposing: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault });
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(onOpenFullDiff).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      vi.doUnmock("react");
      vi.resetModules();
    }
  });

  it("integrates into PaneDiffView without altering the three Git scopes when no reply is selected", async () => {
    const { PaneDiffView } = await import("./PaneDiff");
    const scopes = {
      scope: "all" as const,
      onScope: () => undefined,
      review: null,
      failed: false,
    };
    const baseProps = {
      whole: { files: [diff("src/checkout.tsx", ["+const x = 1;"])], moreFiles: 0 },
      scopes,
      prefs: { layout: "unified" as const, one: false },
      onPrefs: () => undefined,
      current: { key: null, was: 0 },
      onCurrent: () => undefined,
    };

    const fullHtml = renderToStaticMarkup(createElement(PaneDiffView, baseProps));
    expect(fullHtml).toContain('data-testid="lane-diff-scope"');
    expect(fullHtml).toContain("All changes");
    expect(fullHtml).toContain("Not committed");
    expect(fullHtml).toContain("Commits");
    expect(fullHtml).not.toContain('data-testid="reply-changes-view"');

    const replyHtml = renderToStaticMarkup(
      createElement(PaneDiffView, {
        ...baseProps,
        replyAttribution: SAMPLE_ATTR,
        onClearReply: () => undefined,
      }),
    );
    expect(replyHtml).toContain('data-testid="reply-changes-view"');
    expect(replyHtml).toContain('data-reply-view="true"');
    expect(replyHtml).toContain('data-testid="reply-changes-full-diff"');
  });
});
