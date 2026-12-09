// @vitest-environment jsdom
// Where the keyboard goes on a member's page (CodeRabbit on #849): into Back when the page opens over the tile that held the focus, and
// to the jobs heading when Try again is pressed, so neither removal leaves the focus on the page body.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const missionJobs = vi.fn();
vi.mock("../state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/store")>()),
  getStore: () => ({ actions: { missionJobs, openJob: vi.fn() }, getState: () => ({ shops: { current: "s", switching: null } }) }),
}));

// the face is drawn from the real store, which this test does not start
vi.mock("../ui", async (importOriginal) => ({ ...(await importOriginal<typeof import("../ui")>()), Avatar: () => null }));

const { MemberPage } = await import("./MemberPage");

let host: HTMLDivElement;
let root: Root;
const row = { name: "nam", displayName: "Nam", role: "Customer replies", status: "idle" as const };
const flush = () => act(async () => {});
const draw = () => act(async () => root.render(<MemberPage shop="s" switching={false} row={row} onBack={() => {}} onMessage={() => {}} />));

beforeEach(() => {
  setLang("en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  missionJobs.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("focus on a member's page", () => {
  it("lands on Back when the page opens and the tile that held the focus is gone", async () => {
    missionJobs.mockResolvedValue({ jobs: [] });
    await draw();
    await flush();
    expect(document.activeElement?.getAttribute("data-testid")).toBe("member-back");
  });

  it("leaves the focus alone when the person already moved on", async () => {
    missionJobs.mockResolvedValue({ jobs: [] });
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    await draw();
    await flush();
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("hands Try again's focus to the jobs heading, on a retry that succeeds and on one that fails again", async () => {
    missionJobs.mockRejectedValueOnce(new Error("offline"));
    await draw();
    await flush();
    for (const next of [() => missionJobs.mockRejectedValueOnce(new Error("offline")), () => missionJobs.mockResolvedValueOnce({ jobs: [] })]) {
      const retry = host.querySelector<HTMLButtonElement>('[data-testid="member-jobs-retry"]')!;
      retry.focus();
      next();
      await act(async () => retry.click());
      // between the press and the answer the button is gone and the focus is on the heading, not the body
      expect(document.activeElement?.getAttribute("data-testid")).toBe("member-jobs-h");
      await flush();
      expect(document.activeElement?.getAttribute("data-testid")).toBe("member-jobs-h");
    }
    expect(host.querySelector('[data-testid="member-jobs-none"]')).not.toBeNull();
  });
});
