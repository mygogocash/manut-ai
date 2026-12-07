import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(GATE_WORDS.failed);
    // The error itself may quote a path, so it is not shown.
    expect(alert.textContent).not.toContain("dynamically imported");
    fireEvent.click(screen.getByRole("button", { name: GATE_WORDS.retry }));
    await waitFor(() => expect(screen.getByText("mode fake")).toBeTruthy());
    expect(mocks.createPracticeApi).toHaveBeenCalledTimes(2);
  });

  it("drops the answer when the gate was unmounted first", async () => {
    const chunk = deferred<ApiSetup>();
    mocks.createPracticeApi.mockReturnValue(chunk.promise);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { unmount } = render(<ApiGate>{(s) => <p>mode {s.mode}</p>}</ApiGate>);
    unmount();
    chunk.resolve(setup("fake"));
    await Promise.resolve();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
