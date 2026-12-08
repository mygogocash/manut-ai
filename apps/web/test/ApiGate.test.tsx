import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiSetup } from "../src/api";

// The gate's two collaborators are stood in for, so each test controls when the practice chunk "arrives" and whether it fails.
const mocks = vi.hoisted(() => ({ liveApiSetup: vi.fn(), createPracticeApi: vi.fn() }));
vi.mock("../src/api/index", () => mocks);

import { ApiGate, GATE_WORDS } from "../src/api/ApiGate";

function setup(mode: "fake" | "live"): ApiSetup {
  return { api: {} as ApiSetup["api"], mode };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mocks.liveApiSetup.mockReset().mockReturnValue(undefined);
  mocks.createPracticeApi.mockReset();
});
afterEach(cleanup);

describe("ApiGate", () => {
  it("draws the pages in the first frame for a live API, and never loads practice", () => {
    mocks.liveApiSetup.mockReturnValue(setup("live"));
    render(<ApiGate>{(s) => <p>mode {s.mode}</p>}</ApiGate>);
    expect(screen.getByText("mode live")).toBeTruthy();
    expect(mocks.createPracticeApi).not.toHaveBeenCalled();
  });

  it("uses a given setup before anything else", () => {
    render(<ApiGate setup={setup("fake")}>{(s) => <p>mode {s.mode}</p>}</ApiGate>);
    expect(screen.getByText("mode fake")).toBeTruthy();
    expect(mocks.liveApiSetup).not.toHaveBeenCalled();
    expect(mocks.createPracticeApi).not.toHaveBeenCalled();
  });

  it("says it is loading while practice's chunk comes, then draws the pages", async () => {
    const chunk = deferred<ApiSetup>();
    mocks.createPracticeApi.mockReturnValue(chunk.promise);
    render(<ApiGate>{(s) => <p>mode {s.mode}</p>}</ApiGate>);
    expect(screen.getByRole("status").textContent).toBe(GATE_WORDS.loading);
    chunk.resolve(setup("fake"));
    await waitFor(() => expect(screen.getByText("mode fake")).toBeTruthy());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows a readable error when the chunk fails, and a retry that loads it", async () => {
    mocks.createPracticeApi.mockRejectedValueOnce(new Error("Failed to fetch dynamically imported module"));
    mocks.createPracticeApi.mockResolvedValueOnce(setup("fake"));
    render(<ApiGate>{(s) => <p>mode {s.mode}</p>}</ApiGate>);
    const status = await screen.findByText(GATE_WORDS.failed);
    // One polite region carries both messages, and the error itself may quote a path, so it is not shown.
    expect(status.getAttribute("role")).toBe("status");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(status.textContent).not.toContain("dynamically imported");
    fireEvent.click(screen.getByRole("button", { name: GATE_WORDS.retry }));
    await waitFor(() => expect(screen.getByText("mode fake")).toBeTruthy());
    expect(mocks.createPracticeApi).toHaveBeenCalledTimes(2);
  });

  it("moves focus off the Retry button before it goes, and keeps it through a second failure", async () => {
    const second = deferred<ApiSetup>();
    mocks.createPracticeApi.mockRejectedValueOnce(new Error("x")).mockReturnValueOnce(second.promise);
    render(<ApiGate>{(s) => <p>mode {s.mode}</p>}</ApiGate>);
    const retry = await screen.findByRole("button", { name: GATE_WORDS.retry });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByText(GATE_WORDS.loading)).toBeTruthy());
    expect(document.activeElement?.tagName).toBe("MAIN");
    second.reject(new Error("y"));
    await screen.findByText(GATE_WORDS.failed);
    expect(document.activeElement?.tagName).toBe("MAIN");
  });

  it("hands focus to the loaded page's main when a retry succeeds while the gate holds focus", async () => {
    const second = deferred<ApiSetup>();
    mocks.createPracticeApi.mockRejectedValueOnce(new Error("x")).mockReturnValueOnce(second.promise);
    // A div root, so the page's `main` is a new element and the gate's focused `main` really is removed.
    render(<ApiGate>{(s) => <div><main data-testid="page">mode {s.mode}</main></div>}</ApiGate>);
    const retry = await screen.findByRole("button", { name: GATE_WORDS.retry });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByText(GATE_WORDS.loading)).toBeTruthy());
    second.resolve(setup("fake"));
    await waitFor(() => expect(screen.getByTestId("page")).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByTestId("page"));
  });

  it("keeps focus on a field the loaded page focused itself when a retry succeeds", async () => {
    const second = deferred<ApiSetup>();
    mocks.createPracticeApi.mockRejectedValueOnce(new Error("x")).mockReturnValueOnce(second.promise);
    render(
      <ApiGate>
        {() => (
          <div>
            <main data-testid="page">
              <input aria-label="email" autoFocus />
            </main>
          </div>
        )}
      </ApiGate>,
    );
    const retry = await screen.findByRole("button", { name: GATE_WORDS.retry });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByText(GATE_WORDS.loading)).toBeTruthy());
    second.resolve(setup("fake"));
    await waitFor(() => expect(screen.getByTestId("page")).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByLabelText("email"));
  });

  it("does not steal focus on success when the person has moved it elsewhere", async () => {
    const chunk = deferred<ApiSetup>();
    mocks.createPracticeApi.mockReturnValue(chunk.promise);
    render(
      <>
        <input aria-label="elsewhere" />
        <ApiGate>{(s) => <div><main data-testid="page">mode {s.mode}</main></div>}</ApiGate>
      </>,
    );
    const input = screen.getByLabelText("elsewhere");
    input.focus();
    chunk.resolve(setup("fake"));
    await waitFor(() => expect(screen.getByTestId("page")).toBeTruthy());
    expect(document.activeElement).toBe(input);
  });

  it("offers a reload once a retry has failed too, since the browser may keep the failed fetch", async () => {
    mocks.createPracticeApi.mockRejectedValue(new Error("cached failure"));
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } });
    try {
      render(<ApiGate>{(s) => <p>mode {s.mode}</p>}</ApiGate>);
      fireEvent.click(await screen.findByRole("button", { name: GATE_WORDS.retry }));
      const again = await screen.findByRole("button", { name: GATE_WORDS.reload });
      expect(screen.queryByRole("button", { name: GATE_WORDS.retry })).toBeNull();
      fireEvent.click(again);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(mocks.createPracticeApi).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });

  it("draws the active attempt's answer when a stale attempt answers last", async () => {
    // StrictMode runs the effect, its cleanup and the effect again, so the first call is the stale attempt.
    const stale = deferred<ApiSetup>();
    const active = deferred<ApiSetup>();
    mocks.createPracticeApi.mockReturnValueOnce(stale.promise).mockReturnValueOnce(active.promise);
    render(
      <StrictMode>
        <ApiGate>{(s) => <p>mode {s.mode}</p>}</ApiGate>
      </StrictMode>,
    );
    expect(mocks.createPracticeApi).toHaveBeenCalledTimes(2);
    active.resolve(setup("fake"));
    await waitFor(() => expect(screen.getByText("mode fake")).toBeTruthy());
    stale.resolve(setup("live"));
    await act(async () => {
      await stale.promise;
    });
    expect(screen.getByText("mode fake")).toBeTruthy();
    expect(screen.queryByText("mode live")).toBeNull();
  });
});
