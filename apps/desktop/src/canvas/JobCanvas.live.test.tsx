// @vitest-environment jsdom
// The job canvas mounted (item 325; CodeRabbit on #527), for what a string render cannot show: where the focus goes when Something
// was wrong or Do it again closes, and a re-read already on its way when Stop is pressed, which must not put back the job as it
// was before the stop.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { Job } from "../runtime/mission";
import { MockHost, MockRuntime } from "../runtime/mock";
import { getStore } from "../state/store";
import { JobCanvas } from "./JobCanvas";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOOT = new Date(2026, 10, 22, 10, 0).getTime() / 1000;

async function demoJob(id: string): Promise<Job> {
  const rt = new MockRuntime(new MockHost({ now: () => BOOT }));
  await rt.connect();
  return rt.request("jobs.get", { job: id });
}

describe("the job canvas, mounted", () => {
  let host: HTMLElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const press = (key: string, at: Element) =>
    act(() => {
      at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  /** Lets the reads the canvas started settle. */
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

  beforeEach(() => {
    setLang("en");
    // the canvas's own box, as CanvasPane draws it
    host = document.createElement("aside");
    host.dataset.testid = "canvas";
    host.tabIndex = -1;
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function mount(job: Job) {
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} />));
    await settle();
  }

  it("gives the focus back to Something was wrong when its form closes with Esc, so the next Esc still reaches the canvas", async () => {
    await mount(await demoJob("late-parcels"));
    act(() => q("job-wrong")!.click());
    const field = q("job-wrong-text")!;
    field.focus();
    press("Escape", field);
    expect(q("job-wrong-panel")).toBeNull();
    expect(document.activeElement).toBe(q("job-wrong"));
  });

  it("gives the focus back to Do it again when its note is cancelled", async () => {
    await mount({ ...(await demoJob("late-parcels")), redo: true });
    act(() => q("job-redo")!.click());
    const note = q("job-redo-note")!;
    note.focus();
    act(() => q("job-redo-cancel")!.click());
    expect(q("job-redo-note")).toBeNull();
    expect(document.activeElement).toBe(q("job-redo"));
    // and Esc in the note does the same
    act(() => q("job-redo")!.click());
    q("job-redo-note")!.focus();
    press("Escape", q("job-redo-note")!);
    expect(q("job-redo-note")).toBeNull();
    expect(document.activeElement).toBe(q("job-redo"));
  });

  it("drops a re-read that was on its way when Stop was pressed, so the stopped job is not shown as working again", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    expect(working.stage).toBe("working");
    const stopped: Job = { ...working, stage: "cancelled" };
    // the first read shows the job working; the next, the re-read every 5 seconds, hangs until the test lets it land; the read
    // after the stop shows it stopped
    let landOld: (j: Job) => void = () => {};
    const reads = vi
      .spyOn(getStore().actions, "missionJob")
      .mockResolvedValueOnce(working)
      .mockImplementationOnce(() => new Promise<Job>((done) => (landOld = done)))
      .mockResolvedValue(stopped);
    vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    expect(q("canvas-tag")!.textContent).toBe("Working");

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(reads).toHaveBeenCalledTimes(2);
    act(() => q("job-stop")!.click());
    await settle();
    expect(q("canvas-tag")!.textContent).toBe("Stopped");
    // the old re-read lands last, with the job as it was before the stop
    landOld(working);
    await settle();
    expect(q("canvas-tag")!.textContent).toBe("Stopped");
  });
});
