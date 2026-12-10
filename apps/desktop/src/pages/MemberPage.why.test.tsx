// @vitest-environment jsdom
// Where a member's page reads why it needs a look (MemberPage.tsx, memberWhy.ts; item 359): the steps of its newest job, when that one
// failed, read only while the member needs a look and only from a list of jobs read while it did. A refusal, a late answer and another
// member's page leave the page saying what its tile says.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import type { MemberStatus } from "./team";
import type { TeamLine } from "./teamLine";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const missionJobs = vi.fn();
const missionJob = vi.fn();
const shown = { current: "s" as string | null, switching: null as string | null };
vi.mock("../state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/store")>()),
  getStore: () => ({ actions: { missionJobs, missionJob, openJob: vi.fn() }, getState: () => ({ shops: shown }) }),
}));

// the face is drawn from the real store, which this test does not start
vi.mock("../ui", async (importOriginal) => ({ ...(await importOriginal<typeof import("../ui")>()), Avatar: () => null }));

const { MemberPage } = await import("./MemberPage");

let host: HTMLDivElement;
let root: Root;
const flush = () => act(async () => {});
const job = (id: string, stage: JobRow["stage"], at: number, bot = "nam"): JobRow => ({ id, title: `Job ${id}`, bot, stage, at });
const failedStep = (found: string) => ({ trace: [{ found: "Opened the order", result: "pass" }, { found, result: "fail" }] });
const stuck: TeamLine = { kind: "stuck", reason: "" };
const draw = (status: MemberStatus, over: { name?: string; shop?: string | null; line?: TeamLine | null } = {}) =>
  act(async () =>
    root.render(
      <MemberPage
        shop={over.shop === undefined ? "s" : over.shop}
        switching={false}
        row={{ name: over.name ?? "nam", displayName: "Nam", role: "Customer replies", status }}
        line={over.line === undefined ? stuck : over.line}
        onBack={() => {}}
        onMessage={() => {}}
      />,
    ),
  );
const why = () => host.querySelector('[data-testid="member-why"]')?.textContent ?? null;
const said = () => host.querySelector(".mem-said")?.textContent ?? null;

beforeEach(() => {
  setLang("en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  missionJobs.mockReset();
  missionJob.mockReset();
  shown.current = "s";
  shown.switching = null;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("why a member needs a look, on its page", () => {
  it("reads the steps of its newest job, when that one failed, and says why", async () => {
    missionJobs.mockResolvedValue({ jobs: [job("old", "checked", 5), job("new", "failed", 9)] });
    missionJob.mockResolvedValue(failedStep("Not sent: no number"));
    await draw("stuck");
    await flush();
    expect(missionJob).toHaveBeenCalledTimes(1);
    expect(missionJob).toHaveBeenCalledWith("new");
    expect(why()).toBe("Why: Not sent: no number");
    // under what its tile says, in the same polite region
    expect(said()).toBe("The last job stopped part way.Why: Not sent: no number");
  });

  it("reads nothing for a member that does not need a look", async () => {
    missionJobs.mockResolvedValue({ jobs: [job("new", "failed", 9)] });
    for (const status of ["idle", "working", "needs", "paused"] as const) {
      missionJob.mockReset();
      await draw(status, { line: null });
      await flush();
      expect(missionJob, status).not.toHaveBeenCalled();
      expect(why(), status).toBeNull();
    }
  });

  it("reads nothing when its newest job did not fail: an older failure is not why it needs a look now", async () => {
    missionJobs.mockResolvedValue({ jobs: [job("old", "failed", 5), job("new", "checked", 9)] });
    await draw("stuck");
    await flush();
    expect(missionJob).not.toHaveBeenCalled();
    expect(why()).toBeNull();
    expect(said()).toBe("The last job stopped part way.");
  });

  it("reads nothing while the jobs themselves could not be read, and says what its tile says", async () => {
    missionJobs.mockRejectedValue(new Error("offline"));
    await draw("stuck");
    await flush();
    expect(missionJob).not.toHaveBeenCalled();
    expect(said()).toBe("The last job stopped part way.");
    expect(host.querySelector('[data-testid="member-jobs-failed"]')).not.toBeNull();
  });

  it("takes nothing back when the job could not be read: the words its tile says stay, and no reason is made up", async () => {
    missionJobs.mockResolvedValue({ jobs: [job("new", "failed", 9)] });
    missionJob.mockRejectedValue(new Error("offline"));
    await draw("stuck");
    await flush();
    expect(missionJob).toHaveBeenCalledTimes(1);
    expect(why()).toBeNull();
    expect(said()).toBe("The last job stopped part way.");
  });

  it("says nothing of a job none of whose steps failed", async () => {
    missionJobs.mockResolvedValue({ jobs: [job("new", "failed", 9)] });
    missionJob.mockResolvedValue({ trace: [{ found: "Opened the order", result: "pass" }] });
    await draw("stuck");
    await flush();
    expect(why()).toBeNull();
  });

  it("does not ask why from a list of jobs read before the member stopped, and asks once the list is read again", async () => {
    missionJobs.mockResolvedValueOnce({ jobs: [job("a", "failed", 3)] });
    await draw("working", { line: null });
    await flush();
    let release!: (v: { jobs: JobRow[] }) => void;
    missionJobs.mockReturnValueOnce(new Promise((r) => (release = r)));
    missionJob.mockResolvedValue(failedStep("Not sent: no number"));
    await draw("stuck");
    await flush();
    // the list on the page is from before the member stopped: its newest failure may be an older one's
    expect(missionJob).not.toHaveBeenCalled();
    expect(why()).toBeNull();
    release({ jobs: [job("a", "failed", 3), job("b", "failed", 8)] });
    await flush();
    expect(missionJob).toHaveBeenCalledTimes(1);
    expect(missionJob).toHaveBeenCalledWith("b");
    expect(why()).toBe("Why: Not sent: no number");
  });

  it("draws nothing of what another member's page was reading, when the answer lands after the page has changed", async () => {
    let release!: (v: unknown) => void;
    missionJobs.mockResolvedValue({ jobs: [job("a", "failed", 9, "nam")] });
    missionJob.mockReturnValueOnce(new Promise((r) => (release = r)));
    await draw("stuck", { name: "nam" });
    await flush();
    expect(missionJob).toHaveBeenCalledWith("a");
    // another member's page opens before the answer for the first lands
    missionJobs.mockResolvedValue({ jobs: [job("k", "checked", 9, "kit")] });
    await draw("stuck", { name: "kit" });
    await flush();
    release(failedStep("Not sent: no number"));
    await flush();
    expect(why()).toBeNull();
  });

  it("draws nothing of what was read for another workspace", async () => {
    let release!: (v: unknown) => void;
    missionJobs.mockResolvedValue({ jobs: [job("a", "failed", 9)] });
    missionJob.mockReturnValueOnce(new Promise((r) => (release = r)));
    await draw("stuck");
    await flush();
    // another workspace is shown by the time the answer lands
    shown.current = "other";
    release(failedStep("Not sent: no number"));
    await flush();
    expect(why()).toBeNull();
  });

  it("drops the read when the page is left: nothing is drawn into a page that is gone", async () => {
    let release!: (v: unknown) => void;
    missionJobs.mockResolvedValue({ jobs: [job("a", "failed", 9)] });
    missionJob.mockReturnValueOnce(new Promise((r) => (release = r)));
    await draw("stuck");
    await flush();
    await act(async () => root.render(<div data-testid="elsewhere" />));
    release(failedStep("Not sent: no number"));
    await flush();
    expect(host.querySelector('[data-testid="member-why"]')).toBeNull();
    expect(host.querySelector('[data-testid="elsewhere"]')).not.toBeNull();
  });
});
