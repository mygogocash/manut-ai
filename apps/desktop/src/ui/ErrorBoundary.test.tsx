// @vitest-environment jsdom
// A part of the page whose drawing threw shows its fallback (custom or the U10 shared StateCrash surface) in place of
// the whole window going blank, keeps the error masked for Report a problem, and recovers cleanly on Reopen or resetKey.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { clearErrors, recentErrors } from "../report/errors";
import { ErrorBoundary } from "./ErrorBoundary";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAKE_KEY = ["sk", "ant", "api03", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");

function Boom({ explode, secret }: { explode: boolean; secret?: string }) {
  if (explode) throw new Error(secret ?? "boom");
  return <div data-testid="healthy-child">recovered view</div>;
}

describe("ErrorBoundary", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    clearErrors();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("draws its part until it throws, then the custom fallback with the error, and the part again after Try again", () => {
    const b = new ErrorBoundary({ children: "the part", source: "chat", fallback: (e, retry) => ({ shown: `failed: ${e.message}`, retry }) as never });
    expect(b.render()).toBe("the part");
    b.state = ErrorBoundary.getDerivedStateFromError(new Error("boom"));
    const shown = b.render() as unknown as { shown: string; retry: () => void };
    expect(shown.shown).toBe("failed: boom");
    // Try again clears the error, so React draws the part once more.
    let next: unknown = null;
    b.setState = ((s: unknown) => (next = s));
    shown.retry();
    expect(next).toEqual({ error: null });
    // Something thrown that is not an Error still shows.
    expect(ErrorBoundary.getDerivedStateFromError("plain").error?.message).toBe("plain");
  });

  it("keeps what threw for Report a problem, masked, under the part's source", () => {
    const b = new ErrorBoundary({ children: null, source: "chat", fallback: () => null });
    b.componentDidCatch(new Error(`bad field near ${FAKE_KEY}`), { componentStack: "" });
    const kept = recentErrors()[0];
    expect(kept.source).toBe("chat");
    expect(kept.text).toContain("bad field near");
    expect(kept.text).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("renders StateCrash by default with masked details, supports report, and recovers on Reopen", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = true;
    const onReset = vi.fn();
    const onReport = vi.fn();

    function MutableBoom() {
      if (shouldThrow) throw new Error(`token leak ${FAKE_KEY}`);
      return <div data-testid="healthy-child">recovered view</div>;
    }

    act(() => {
      root.render(
        <ErrorBoundary source="page" surface="full" onReset={onReset} onReport={onReport} testId="root-crash">
          <MutableBoom />
        </ErrorBoundary>,
      );
    });

    const crash = host.querySelector('[data-testid="root-crash"]');
    expect(crash).not.toBeNull();
    expect(crash?.getAttribute("role")).toBe("alert");
    expect(crash?.getAttribute("data-surface")).toBe("full");
    expect(crash?.textContent).toContain("This page could not open");
    expect(crash?.textContent).toContain("Your work is saved. Nothing was sent.");

    // Secret text is masked both in the error journal and inside the collapsed crash details.
    const details = host.querySelector('[data-testid="root-crash-details-code"]');
    expect(details?.textContent).toContain("token leak");
    expect(details?.textContent).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(recentErrors()[0]?.text).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");

    // Report action fires cleanly without clearing the crash view.
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="root-crash-report"]')?.click();
    });
    expect(onReport).toHaveBeenCalledTimes(1);

    // Clicking Reopen calls onReset and renders the recovered children once the underlying error clears.
    shouldThrow = false;
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="root-crash-retry"]')?.click();
    });
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="root-crash"]')).toBeNull();
    expect(host.querySelector('[data-testid="healthy-child"]')?.textContent).toBe("recovered view");
  });

  it("recovers automatically when resetKey changes after a crash", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    act(() => {
      root.render(
        <ErrorBoundary resetKey="route-a" testId="route-crash">
          <Boom explode />
        </ErrorBoundary>,
      );
    });
    expect(host.querySelector('[data-testid="route-crash"]')).not.toBeNull();

    act(() => {
      root.render(
        <ErrorBoundary resetKey="route-b" testId="route-crash">
          <Boom explode={false} />
        </ErrorBoundary>,
      );
    });
    expect(host.querySelector('[data-testid="route-crash"]')).toBeNull();
    expect(host.querySelector('[data-testid="healthy-child"]')?.textContent).toBe("recovered view");
  });
});
