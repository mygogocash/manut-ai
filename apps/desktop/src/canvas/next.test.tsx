// @vitest-environment jsdom
// What a job offers after it failed, stopped part-way or was cancelled, and Something was wrong's quick picks (item 237o): the
// rules in next.ts and jobActions.ts, and the job canvas mounted with them, for what only a press can show: a second press
// while the first is on its way sends nothing, a lost answer is said as unknown and pressed again as the same press, and a
// pick fills the box's words and leaves them the owner's to change.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { Job, JobStage } from "../runtime/mission";
import { MockHost, MockRuntime } from "../runtime/mock";
import { getStore } from "../state/store";
import { pickWords } from "../pages/jobActions";
import { JobCanvas } from "./JobCanvas";
import { jobOffers, noOfferLine } from "./next";
import { resetStopQueue } from "./stopQueue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOOT = new Date(2026, 10, 22, 10, 0).getTime() / 1000;

async function demoJob(id: string): Promise<Job> {
  const rt = new MockRuntime(new MockHost({ now: () => BOOT }));
  await rt.connect();
  return rt.request("jobs.get", { job: id });
}

describe("the offers by the job's state", () => {
  const ALL = ["retry", "skip", "restart"] as const;
  const of = (stage: JobStage, next: Job["next"] = [...ALL], redo?: boolean) => ({ stage, next, redo });

  it("offers Try this step again and Skip when failed, Try this step again when partly done, Start it again when cancelled", () => {
    expect(jobOffers(of("failed"))).toEqual(["retry", "skip"]);
    expect(jobOffers(of("partly"))).toEqual(["retry"]);
    expect(jobOffers(of("cancelled"))).toEqual(["restart"]);
  });

  it("offers nothing while a job goes on or once it is done, whatever the runtime lists", () => {
    for (const stage of ["proposed", "approved", "working", "paused", "sent", "checked", "drafted"] as const) {
      expect(jobOffers(of(stage))).toEqual([]);
      expect(noOfferLine(of(stage))).toBeNull();
    }
  });

  it("offers nothing for an unconfirmed job and warns the person to check before trying again (item 360b)", () => {
    expect(jobOffers(of("unconfirmed"))).toEqual([]);
    expect(noOfferLine(of("unconfirmed", []))).toBe("canvas.next.unconfirmed");
    expect(noOfferLine({ stage: "unconfirmed" })).toBe("canvas.next.unconfirmed");
    expect(noOfferLine({ stage: "unconfirmed", redo: true })).toBe("canvas.next.unconfirmed");
  });

  it("offers only what the runtime has a road for, and says so when it has none rather than draw a button", () => {
    expect(jobOffers(of("failed", ["skip"]))).toEqual(["skip"]);
    expect(noOfferLine(of("failed", ["skip"]))).toBeNull();
    // a runtime that has the road and lists nothing left (a step already skipped) is not "not here yet"
    expect(jobOffers(of("partly", []))).toEqual([]);
    expect(noOfferLine(of("partly", []))).toBeNull();
    expect(jobOffers({ stage: "failed" })).toEqual([]);
    expect(noOfferLine({ stage: "failed" })).toBe("job.next.none");
    // where Do it again with a note is there, the line points to it as the real way to run the job again
    expect(noOfferLine({ stage: "cancelled", redo: true })).toBe("job.next.noneRedo");
  });
});

describe("Something was wrong's quick picks", () => {
  beforeEach(() => setLang("en"));

  it("fills an empty box with the pick's words", () => {
    expect(pickWords("", "tone")).toBe("The tone was not right.");
    expect(pickWords("  ", "facts")).toBe("Some of the facts were wrong.");
    expect(pickWords("", "notThis")).toBe("This should not have been done.");
  });

  it("swaps one pick's words for another's, but keeps what the owner typed and adds the pick after it", () => {
    expect(pickWords("The tone was not right.", "facts")).toBe("Some of the facts were wrong.");
    expect(pickWords("The price was for last year", "facts")).toBe("The price was for last year\nSome of the facts were wrong.");
    // a pick already in the words changes nothing
    expect(pickWords("The price was off.\nSome of the facts were wrong.", "facts")).toBe("The price was off.\nSome of the facts were wrong.");
  });
});

describe("the job canvas, mounted, with its offers", () => {
  let host: HTMLElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });

  beforeEach(() => {
    setLang("en");
    resetStopQueue();
    getStore().dispatch({ type: "conn", status: "open" });
    host = document.createElement("aside");
    host.dataset.testid = "canvas";
    host.tabIndex = -1;
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    resetStopQueue();
    getStore().actions.closeCanvas();
    vi.restoreAllMocks();
  });

  async function mount(job: Job) {
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} />));
    await settle();
  }

  it("draws Try this step again and Skip on a failed job, and only Start it again on a cancelled one", async () => {
    await mount(await demoJob("deposit-reminder"));
    // each button holds its busy words hidden beside its own, so its name is read from the start of its text
    expect(q("job-next-retry")?.textContent).toMatch(/^Try this step again/);
    expect(q("job-next-skip")?.textContent).toMatch(/^Skip/);
    expect(q("job-next-restart")).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    await mount({ ...(await demoJob("weekend-replies")), stage: "cancelled", next: ["restart"] });
    expect(q("job-next-restart")?.textContent).toMatch(/^Start it again/);
    expect(q("job-next-retry")).toBeNull();
    expect(q("job-next-skip")).toBeNull();
  });

  it("says a step cannot be tried again yet where the runtime has no road, with no button that pretends", async () => {
    const { next: _none, ...failed } = await demoJob("deposit-reminder");
    await mount(failed);
    expect(q("job-next-retry")).toBeNull();
    expect(q("job-next-none")?.textContent).toBe("This step can't be tried again from here yet.");
  });

  it("warns to check first and draws no retry buttons when the job's outcome is unconfirmed", async () => {
    await mount({ ...(await demoJob("deposit-reminder")), stage: "unconfirmed", next: [] });
    expect(q("job-next-retry")).toBeNull();
    expect(q("job-next-skip")).toBeNull();
    expect(q("job-next-restart")).toBeNull();
    expect(q("job-next-none")?.textContent).toBe("We could not confirm whether this went out. Check before you try it again.");
  });

  it("sends a press once: a second press while the first is on its way does nothing", async () => {
    const failed = await demoJob("deposit-reminder");
    await mount(failed);
    let answer: (r: { job: string; already: boolean }) => void = () => {};
    const next = vi.spyOn(getStore().actions, "missionNext").mockImplementation(() => new Promise((done) => (answer = done)));
    act(() => q("job-next-retry")!.click());
    act(() => q("job-next-retry")!.click());
    act(() => q("job-next-skip")!.click());
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(failed.id, "retry", expect.any(String), failed.at);
    expect(q("job-next-retry")!.getAttribute("aria-busy")).toBe("true");
    answer({ job: failed.id, already: false });
    await settle();
    expect(q("job-next-status")!.textContent).toBe("Trying that step again. If it sends anything, it asks you first, and the question appears in Needs you.");
    expect(document.activeElement).toBe(q("job-next-status"));
  });

  it("says a lost answer is unknown, and pressing again is the same press, while a refusal makes the next press a new one", async () => {
    const failed = await demoJob("deposit-reminder");
    await mount(failed);
    const next = vi
      .spyOn(getStore().actions, "missionNext")
      .mockRejectedValueOnce({ code: "disconnected", message: "bridge connection lost" })
      .mockRejectedValueOnce({ code: "moved", message: "This job changed since you opened it." })
      .mockResolvedValue({ job: failed.id, already: false });
    act(() => q("job-next-retry")!.click());
    await settle();
    expect(q("job-next-error")!.textContent).toContain("We couldn't confirm whether this started");
    act(() => q("job-next-retry")!.click());
    await settle();
    expect(next.mock.calls[1][2]).toBe(next.mock.calls[0][2]);
    expect(q("job-next-error")!.textContent).toBe("We couldn't start this (This job changed since you opened it.). This attempt did not start. Check the job, then try again.");
    act(() => q("job-next-retry")!.click());
    await settle();
    expect(next.mock.calls[2][2]).not.toBe(next.mock.calls[1][2]);
    expect(q("job-next-error")).toBeNull();
  });

  it("offers See the new run once Start it again made one", async () => {
    const stopped: Job = { ...(await demoJob("weekend-replies")), stage: "cancelled", next: ["restart"] };
    // the canvas reads the store's actions as it mounts, so the spy is in place first
    const open = vi.spyOn(getStore().actions, "openJob").mockImplementation(() => {});
    await mount(stopped);
    vi.spyOn(getStore().actions, "missionNext").mockResolvedValue({ job: "weekend-replies-run-9", already: false });
    act(() => q("job-next-restart")!.click());
    await settle();
    expect(q("job-next-status")!.textContent).toContain("Started again as a new run. This run is kept as it was.");
    act(() => q("job-next-open")!.click());
    expect(open).toHaveBeenCalledWith("weekend-replies-run-9");
  });

  it("drops an answer that lands after another job is shown", async () => {
    const failed = await demoJob("deposit-reminder");
    await mount(failed);
    let answer: (r: { job: string; already: boolean }) => void = () => {};
    vi.spyOn(getStore().actions, "missionNext").mockImplementation(() => new Promise((done) => (answer = done)));
    act(() => q("job-next-retry")!.click());
    const other = await demoJob("late-parcels");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(other);
    // the same canvas, shown another job (as a workspace switch or a reused pane would), so only the guard can drop the answer
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: other.id }} />));
    await settle();
    answer({ job: failed.id, already: false });
    await settle();
    expect(q("canvas-title")!.textContent).toBe(other.title);
    expect(q("job-next-status")?.textContent ?? "").toBe("");
  });

  it("fills Something was wrong's words from a pick, and the owner can still change them", async () => {
    await mount(await demoJob("deposit-reminder"));
    act(() => q("job-wrong")!.click());
    const picks = [...q("job-wrong-picks")!.querySelectorAll("button")].map((b) => b.textContent);
    expect(picks).toEqual(["The tone", "Wrong facts", "Shouldn't have done it"]);
    act(() => q("job-wrong-pick-facts")!.click());
    const box = q("job-wrong-text") as HTMLTextAreaElement;
    expect(box.value).toBe("Some of the facts were wrong.");
    expect(box.disabled).toBe(false);
    expect(document.activeElement).toBe(box);
    expect((q("job-wrong-send") as HTMLButtonElement).disabled).toBe(false);
  });
});
