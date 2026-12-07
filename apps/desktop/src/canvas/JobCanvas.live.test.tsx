// @vitest-environment jsdom
// The job canvas mounted (item 325; CodeRabbit on #527), for what a string render cannot show: where the focus goes when Something
// was wrong or Do it again closes, and a re-read already on its way when Stop is pressed, which must not put back the job as it
// was before the stop.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { OFFLINE_AFTER_MS } from "../app/connection";
import type { Job } from "../runtime/mission";
import { MockHost, MockRuntime } from "../runtime/mock";
import { getStore } from "../state/store";
import { CanvasHost } from "./CanvasHost";
import { ESC_STOP_MS, JobCanvas, STOP_RETRY_MS } from "./JobCanvas";
import { isStopQueued, queueStop, resetStopQueue } from "./stopQueue";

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
  const press = (key: string, at: Element, init: KeyboardEventInit = {}) =>
    act(() => {
      at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
    });
  /** Lets the reads the canvas started settle. */
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });

  beforeEach(() => {
    setLang("en");
    resetStopQueue();
    getStore().dispatch({ type: "conn", status: "open" });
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
    resetStopQueue();
    getStore().actions.closeCanvas();
    getStore().dispatch({ type: "conn", status: "open" });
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

  it("drops a refresh that a newer poll has overtaken, so a slow old 'working' never replaces the 'done' that came after it", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    const done: Job = { ...working, stage: "checked" };
    let landOld: (j: Job) => void = () => {};
    // the first read shows the job working; the refresh after a Stop that failed hangs; the poll after it says done
    const reads = vi
      .spyOn(getStore().actions, "missionJob")
      .mockResolvedValueOnce(working)
      .mockImplementationOnce(() => new Promise<Job>((d) => (landOld = d)))
      .mockResolvedValue(done);
    vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("no answer"));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => q("job-stop")!.click());
    await settle();
    expect(reads).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    await settle();
    expect(q("canvas-tag")!.textContent).toBe("Done");
    landOld(working);
    await settle();
    expect(q("canvas-tag")!.textContent).toBe("Done");
  });

  it("closes itself when Open the request goes to Needs you from over the page, and stays open beside it", async () => {
    const job = await demoJob("teaser-post");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);
    for (const covers of [false, true]) {
      getStore().actions.openCanvas({ kind: "draft", job: job.id });
      act(() => root.render(<JobCanvas canvas={{ kind: "draft", job: job.id }} covers={covers} />));
      await settle();
      act(() => q("canvas-open-needs")!.click());
      expect(getStore().getSnapshot().ui.canvas === null).toBe(covers);
      act(() => root.render(null));
    }
  });

  it("starts no second periodic read while one is still on its way, so a slow runtime still updates the canvas", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    const done: Job = { ...working, stage: "checked" };
    let land: (j: Job) => void = () => {};
    const reads = vi
      .spyOn(getStore().actions, "missionJob")
      .mockResolvedValueOnce(working)
      .mockImplementationOnce(() => new Promise<Job>((d) => (land = d)))
      .mockResolvedValue(working);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(reads).toHaveBeenCalledTimes(2);
    // the next tick comes before the answer: it waits for the read on its way
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(reads).toHaveBeenCalledTimes(2);
    land(done);
    await settle();
    expect(q("canvas-tag")!.textContent).toBe("Done");
  });

  /** Types `text` into the field `at` as a person does. */
  const type = (at: HTMLElement, text: string) =>
    act(() => {
      const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(at), "value")!.set!;
      set.call(at, text);
      at.dispatchEvent(new Event("input", { bubbles: true }));
    });
  /** A fresh snapshot, so what was spied on the store's actions is what the canvas calls. */
  const refresh = () => act(() => getStore().dispatch({ type: "error", message: null }));
  /** Something was wrong, written and sent, so the offer to remember is open. */
  async function sentWrong(job: Job) {
    vi.spyOn(getStore().actions, "newThreadWith").mockResolvedValue("t1");
    refresh();
    await mount(job);
    act(() => q("job-wrong")!.click());
    type(q("job-wrong-text")!, "Tuesday was wrong");
    act(() => q("job-wrong-send")!.click());
    await settle();
    expect(q("job-remember-offer")).not.toBeNull();
  }

  it("gives the focus back to the canvas when the offer to remember is declined, by Esc or by Not now", async () => {
    await sentWrong(await demoJob("late-parcels"));
    for (const decline of ["esc", "button"]) {
      const field = q("job-remember-text")!;
      field.focus();
      if (decline === "esc") press("Escape", field);
      else act(() => q("job-remember-no")!.click());
      expect(q("job-remember-offer")).toBeNull();
      expect(document.activeElement).toBe(q("job-wrong"));
      // the next try starts afresh, with the offer again
      act(() => q("job-wrong")!.click());
      act(() => q("job-wrong")!.click());
      type(q("job-wrong-text")!, "Tuesday was wrong again");
      act(() => q("job-wrong-send")!.click());
      await settle();
    }
  });

  it("reads a job again when the connection comes back after a read failed, and not before", async () => {
    const job = await demoJob("late-parcels");
    const read = vi.spyOn(getStore().actions, "missionJob").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(job);
    act(() => getStore().dispatch({ type: "conn", status: "closed" }));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} />));
    await settle();
    expect(q("job-unavailable")).not.toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    act(() => getStore().dispatch({ type: "conn", status: "open" }));
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(q("job-unavailable")).toBeNull();
    // a connection that opens again with the job shown reads nothing more
    act(() => getStore().dispatch({ type: "conn", status: "closed" }));
    act(() => getStore().dispatch({ type: "conn", status: "open" }));
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("closes a covering canvas when its question opens a thread, and keeps it beside the chat or when no thread was made", async () => {
    const job = await demoJob("late-parcels");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);
    const thread = vi.spyOn(getStore().actions, "newThreadWith");
    for (const [covers, made, closes] of [[true, "t1", true], [false, "t1", false], [true, null, false]] as const) {
      thread.mockResolvedValue(made);
      refresh();
      getStore().actions.openCanvas({ kind: "job", job: job.id });
      act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} covers={covers} />));
      await settle();
      const box = host.querySelector("textarea")!;
      type(box, "Why Tuesday?");
      await act(async () => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        for (let i = 0; i < 5; i++) await Promise.resolve();
      });
      expect(thread, String([covers, made])).toHaveBeenCalled();
      expect(getStore().getSnapshot().ui.canvas === null, String([covers, made])).toBe(closes);
      thread.mockClear();
      act(() => root.render(null));
    }
  });

  it("gives the focus back to the canvas when Do this whenever closes with Esc", async () => {
    await mount(await demoJob("late-parcels"));
    act(() => q("job-again")!.click());
    const field = q("routine-form")!.querySelector<HTMLElement>("input, select")!;
    field.focus();
    press("Escape", field);
    expect(q("job-again-panel")).toBeNull();
    expect(document.activeElement).toBe(q("job-again"));
  });

  it("keeps a Stop that failed settling when Something was wrong is reopened meanwhile", async () => {
    const working = await demoJob("weekend-replies");
    let fail: (e: Error) => void = () => {};
    vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((_, no) => (fail = no)));
    await sentWrong(working);
    act(() => q("job-remember-no")!.click());
    act(() => q("job-stop")!.click());
    expect(q("job-stop")!.getAttribute("aria-busy")).toBe("true");
    // the owner reopens Something was wrong before the stop answers: only a correction is dropped
    act(() => q("job-wrong")!.click());
    act(() => q("job-wrong")!.click());
    fail(new Error("no reply"));
    await settle();
    expect(q("job-stop")!.getAttribute("aria-busy")).not.toBe("true");
  });

  it("opens the Replay step-by-step scrubber, steps through the trace without mutating the job, and closes on Esc back to Replay", async () => {
    const job = await demoJob("late-parcels");
    const replaySpy = vi.spyOn(getStore().actions, "missionReplay");
    await mount(job);

    act(() => q("canvas-replay")!.click());
    expect(q("canvas-scrubber")).not.toBeNull();
    expect(document.activeElement).toBe(q("canvas-scrubber-slider"));
    expect(q("canvas-scrubber-count")!.textContent).toBe("Step 1 of 6");
    expect(q("canvas-scrubber-slider")!.getAttribute("aria-valuetext")).toContain("Step 1 of 6:");
    expect(q("canvas-scrubber-prev")!.hasAttribute("disabled")).toBe(true);

    // Next button advances the scrubber and highlights step 2 in the ordered step list.
    act(() => q("canvas-scrubber-next")!.click());
    expect(q("canvas-scrubber-count")!.textContent).toBe("Step 2 of 6");
    const stepItems = host.querySelectorAll<HTMLElement>('[data-testid="canvas-step"]');
    expect(stepItems[1].dataset.scrub).toBe("current");
    expect(stepItems[1].getAttribute("aria-current")).toBe("step");
    expect(stepItems[0].dataset.scrub).toBe("past");
    expect(stepItems[2].dataset.scrub).toBe("after");

    // Clicking a step in the list jumps the scrubber straight to it.
    act(() => stepItems[4].querySelector<HTMLButtonElement>("button")!.click());
    expect(q("canvas-scrubber-count")!.textContent).toBe("Step 5 of 6");

    // Esc inside the scrubber closes it and returns focus to Replay; Replay never called missionReplay.
    q("canvas-scrubber-slider")!.focus();
    press("Escape", q("canvas-scrubber-slider")!);
    expect(q("canvas-scrubber")).toBeNull();
    expect(document.activeElement).toBe(q("canvas-replay"));
    expect(replaySpy).not.toHaveBeenCalled();
  });

  it("shows Trying again after a failed stop, retries once automatically, and offers Pause everyone if the retry also fails", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    const stopped: Job = { ...working, stage: "cancelled" };

    // Case 1: first attempt fails, automatic retry succeeds.
    const stopSpy = vi
      .spyOn(getStore().actions, "missionStop")
      .mockRejectedValueOnce(new Error("temporary blip"))
      .mockResolvedValueOnce({ job: working.id, already: false });
    vi.spyOn(getStore().actions, "missionJob")
      .mockResolvedValueOnce(working)
      .mockResolvedValueOnce(working)
      .mockResolvedValue(stopped);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();

    act(() => q("job-stop")!.click());
    await settle();
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(q("job-stop-retrying")!.textContent).toBe("Couldn't stop it. Trying again…");
    expect(q("job-stop-error")).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(STOP_RETRY_MS);
    });
    await settle();
    expect(stopSpy).toHaveBeenCalledTimes(2);
    expect(q("job-stop-retrying")).toBeNull();
    expect(q("job-stop-note")!.textContent).toBe("Stopped by you");
    expect(q("canvas-tag")!.textContent).toBe("Stopped");

    // Case 2: both initial stop and its one retry fail -> surfaces error and Pause everyone, with no third retry.
    act(() => root.render(null));
    vi.restoreAllMocks();
    const stopFail = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("still down"));
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();

    act(() => q("job-stop")!.click());
    await settle();
    expect(stopFail).toHaveBeenCalledTimes(1);
    expect(q("job-stop-retrying")).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(STOP_RETRY_MS);
    });
    await settle();
    expect(stopFail).toHaveBeenCalledTimes(2);
    expect(q("job-stop-retrying")).toBeNull();
    expect(q("job-stop-error")!.textContent).toContain("Couldn't stop it.");
    expect(q("canvas-pause-all")).not.toBeNull();

    // Waiting longer does not retry a third time automatically.
    await act(async () => {
      vi.advanceTimersByTime(STOP_RETRY_MS * 3);
    });
    await settle();
    expect(stopFail).toHaveBeenCalledTimes(2);
  });

  it("queues Stop while offline, lets the user cancel it, sends once on reconnect, and never flushes another shop's queued stop", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    const stopped: Job = { ...working, stage: "cancelled" };
    const stopSpy = vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });
    vi.spyOn(getStore().actions, "missionJob")
      .mockResolvedValueOnce(working)
      .mockResolvedValue(stopped);

    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();

    // Drop offline past OFFLINE_AFTER_MS so the offline banner and offline Stop queue activate.
    act(() => getStore().dispatch({ type: "conn", status: "closed" }));
    await act(async () => {
      vi.advanceTimersByTime(OFFLINE_AFTER_MS);
    });
    expect(q("canvas-offline")).not.toBeNull();

    // Clicking Stop while offline queues it without calling missionStop.
    act(() => q("job-stop")!.click());
    await settle();
    expect(stopSpy).not.toHaveBeenCalled();
    expect(q("job-stop-queued")!.textContent).toContain("Stop is kept and will be sent the moment you're back.");
    expect(q("job-stop")!.hasAttribute("disabled")).toBe(true);

    // Cancelling the queued stop clears it and restores focus to Stop.
    act(() => q("canvas-stop-unqueue")!.click());
    expect(q("job-stop-queued")).toBeNull();
    expect(document.activeElement).toBe(q("job-stop"));

    // Queue again, plus queue a stop for another workspace so we verify workspace isolation on reconnect.
    queueStop("other-shop", "other-job");
    act(() => q("job-stop")!.click());
    expect(q("job-stop-queued")).not.toBeNull();

    // Reconnecting sends only this workspace's queued stop once, even if the connection flaps again.
    act(() => getStore().dispatch({ type: "conn", status: "open" }));
    await settle();
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(stopSpy).toHaveBeenCalledWith(working.id);
    expect(q("job-stop-note")!.textContent).toBe("Stopped by you");
    act(() => getStore().dispatch({ type: "conn", status: "closed" }));
    act(() => getStore().dispatch({ type: "conn", status: "open" }));
    await settle();
    expect(stopSpy).toHaveBeenCalledTimes(1);
  });

  it("stops a working job on Esc twice, ignores key repeat and disarms after timeout or another key, while closing non-working jobs on one Esc", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    const done = await demoJob("late-parcels");
    const stopSpy = vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });
    vi.spyOn(getStore().actions, "missionJob").mockImplementation(async (jobId) => (jobId === working.id ? working : done));

    const stage = document.createElement("div");
    stage.dataset.testid = "stage";
    document.body.append(stage);
    const stageRoot = createRoot(stage);
    try {
      act(() => {
        getStore().actions.openJob(working.id);
        stageRoot.render(<CanvasHost />);
      });
      await settle();

      const canvas = stage.querySelector<HTMLElement>('[data-testid="canvas"]')!;
      // First Esc arms the prompt without closing the canvas or stopping the job.
      press("Escape", canvas);
      expect(stage.querySelector('[data-testid="canvas-esc-stop"]')?.textContent).toBe("Press Esc again to stop.");
      expect(getStore().getState().ui.canvas).not.toBeNull();
      expect(stopSpy).not.toHaveBeenCalled();

      // Holding Esc (repeat) never triggers Stop.
      press("Escape", canvas, { repeat: true });
      expect(stopSpy).not.toHaveBeenCalled();

      // Any non-Escape key disarms the prompt.
      press("a", canvas);
      expect(stage.querySelector('[data-testid="canvas-esc-stop"]')).toBeNull();

      // Arming and waiting past ESC_STOP_MS disarms automatically without stopping.
      press("Escape", canvas);
      expect(stage.querySelector('[data-testid="canvas-esc-stop"]')).not.toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(ESC_STOP_MS);
      });
      expect(stage.querySelector('[data-testid="canvas-esc-stop"]')).toBeNull();
      expect(stopSpy).not.toHaveBeenCalled();

      // Open Something was wrong on the working job: Esc closes that form first without arming Stop.
      act(() => stage.querySelector<HTMLElement>('[data-testid="job-wrong"]')!.click());
      const wrongField = stage.querySelector<HTMLElement>('[data-testid="job-wrong-text"]')!;
      wrongField.focus();
      press("Escape", wrongField);
      expect(stage.querySelector('[data-testid="job-wrong-panel"]')).toBeNull();
      expect(stage.querySelector('[data-testid="canvas-esc-stop"]')).toBeNull();

      // Two distinct Esc presses within ESC_STOP_MS trigger Stop once.
      press("Escape", canvas);
      expect(stage.querySelector('[data-testid="canvas-esc-stop"]')).not.toBeNull();
      press("Escape", canvas);
      await settle();
      expect(stopSpy).toHaveBeenCalledTimes(1);
      expect(stopSpy).toHaveBeenCalledWith(working.id);
      expect(stage.querySelector('[data-testid="canvas-esc-stop"]')).toBeNull();

      // On a non-working job, the first Esc still closes the canvas immediately.
      act(() => getStore().actions.openJob(done.id));
      await settle();
      const doneCanvas = stage.querySelector<HTMLElement>('[data-testid="canvas"]')!;
      press("Escape", doneCanvas);
      expect(getStore().getState().ui.canvas).toBeNull();
    } finally {
      act(() => stageRoot.unmount());
      stage.remove();
    }
  });

  it("shows WAI-ARIA tabs for two jobs in one chat with the working job first and arrow-key tab switching", async () => {
    const done = await demoJob("late-parcels");
    const working = await demoJob("weekend-replies");
    vi.spyOn(getStore().actions, "missionJobs").mockResolvedValue({
      jobs: [
        { id: done.id, title: done.title, bot: done.bot, stage: done.stage, at: done.at },
        { id: working.id, title: working.title, bot: working.bot, stage: working.stage, at: working.at },
      ],
    });
    vi.spyOn(getStore().actions, "missionJob").mockImplementation(async (jobId) => (jobId === working.id ? working : done));

    const store = getStore();
    // Seed a chat referencing two jobs: finished job first in the chat, working job second.
    act(() => {
      store.dispatch({ type: "ui.page", page: "home" });
      store.dispatch({
        type: "chat.opened",
        bot: "nam",
        now: 2,
        res: {
          session_id: "s-nam",
          running: false,
          model: "",
          provider: "",
          reasoning: "",
          messages: [
            { id: "m1", role: "assistant", text: "Finished invoices", ts: 1, job: { id: done.id, draft: false } },
            { id: "m2", role: "assistant", text: "Working on dates", ts: 2, job: { id: working.id, draft: false } },
          ],
        },
      });
      store.dispatch({ type: "select", bot: "nam" });
      store.actions.openJob(done.id);
    });

    const stage = document.createElement("div");
    stage.dataset.testid = "stage";
    document.body.append(stage);
    const stageRoot = createRoot(stage);
    try {
      act(() => stageRoot.render(<CanvasHost />));
      await settle();

      const tablist = stage.querySelector<HTMLElement>('[data-testid="canvas-tabs"]')!;
      expect(tablist.getAttribute("role")).toBe("tablist");
      const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      expect(tabs).toHaveLength(2);
      // Working job sorts first even though the finished job appeared earlier in the chat.
      expect(tabs[0].dataset.testid).toBe(`canvas-tab-${working.id}`);
      expect(tabs[1].dataset.testid).toBe(`canvas-tab-${done.id}`);
      expect(tabs[1].getAttribute("aria-selected")).toBe("true");
      expect(tabs[1].tabIndex).toBe(0);
      expect(tabs[0].tabIndex).toBe(-1);

      // ArrowLeft moves selection and focus from the second tab to the working first tab.
      tabs[1].focus();
      press("ArrowLeft", tabs[1]);
      await settle();
      expect(store.getState().ui.canvas).toEqual({ kind: "job", job: working.id });
      expect(document.activeElement).toBe(tabs[0]);
      expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    } finally {
      act(() => stageRoot.unmount());
      stage.remove();
    }
  });

  it("resets Replay scrubber state when switching to Draft view and reopens Replay cleanly from Draft view", async () => {
    const job: Job = { ...(await demoJob("late-parcels")), draft: "Updated draft reply for Tuesday." };
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);

    const stage = document.createElement("div");
    stage.dataset.testid = "stage";
    document.body.append(stage);
    const stageRoot = createRoot(stage);
    const sq = (testId: string) => stage.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    try {
      act(() => {
        getStore().actions.openJob(job.id);
        stageRoot.render(<CanvasHost />);
      });
      await settle();

      // Open Replay scrubber on Steps view.
      act(() => sq("canvas-replay")!.click());
      expect(sq("canvas-scrubber")).not.toBeNull();
      expect(sq("canvas-replay")!.getAttribute("aria-expanded")).toBe("true");

      // Switching to Draft view closes the scrubber and updates aria-expanded to false.
      act(() => sq("canvas-see-draft")!.click());
      expect(sq("canvas-draft")).not.toBeNull();
      expect(sq("canvas-scrubber")).toBeNull();
      expect(sq("canvas-replay")!.getAttribute("aria-expanded")).toBe("false");

      // Clicking Replay from Draft view switches back to Steps view and opens Replay at step 1.
      act(() => sq("canvas-replay")!.click());
      expect(getStore().getState().ui.canvas).toEqual({ kind: "job", job: job.id });
      expect(sq("canvas-scrubber")).not.toBeNull();
      expect(sq("canvas-scrubber-count")!.textContent).toBe("Step 1 of 6");
      expect(sq("canvas-replay")!.getAttribute("aria-expanded")).toBe("true");

      // Going to Draft and returning via See the steps leaves Replay closed rather than resurrecting stale state.
      act(() => sq("canvas-see-draft")!.click());
      act(() => sq("canvas-see-steps")!.click());
      expect(sq("canvas-scrubber")).toBeNull();
      expect(sq("canvas-replay")!.getAttribute("aria-expanded")).toBe("false");
    } finally {
      act(() => stageRoot.unmount());
      stage.remove();
    }
  });

  it("clears a queued offline stop and hides its banner when a job becomes proposed or paused, and skips flushing non-working tabs", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    const done = await demoJob("late-parcels");
    for (const nextStage of ["proposed", "paused"] as const) {
      resetStopQueue();
      const nonWorking: Job = { ...working, stage: nextStage };
      const stopSpy = vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });
      vi.spyOn(getStore().actions, "missionJob")
        .mockResolvedValueOnce(working)
        .mockResolvedValueOnce(nonWorking)
        .mockResolvedValue(done);

      act(() => getStore().dispatch({ type: "conn", status: "open" }));
      act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
      await settle();

      // Drop offline and queue a Stop while the job is working.
      act(() => getStore().dispatch({ type: "conn", status: "closed" }));
      await act(async () => {
        vi.advanceTimersByTime(OFFLINE_AFTER_MS);
      });
      act(() => q("job-stop")!.click());
      expect(q("job-stop-queued")).not.toBeNull();
      expect(isStopQueued(null, working.id)).toBe(true);

      // The next periodic read shows the job moved to proposed or paused: banner disappears and stop unqueues.
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await settle();
      expect(q("job-stop-queued")).toBeNull();
      expect(isStopQueued(null, working.id)).toBe(false);

      // Reconnecting does not flush missionStop for the non-working job.
      act(() => getStore().dispatch({ type: "conn", status: "open" }));
      await settle();
      expect(stopSpy).not.toHaveBeenCalled();

      act(() => root.render(null));
      vi.restoreAllMocks();
    }

    // CanvasHost also refuses to flush a background queued stop whose tabMeta is already known non-working.
    const pausedJob: Job = { ...working, stage: "paused" };
    const hostStopSpy = vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: pausedJob.id, already: false });
    vi.spyOn(getStore().actions, "missionJobs").mockResolvedValue({
      jobs: [
        { id: pausedJob.id, title: pausedJob.title, bot: pausedJob.bot, stage: "paused", at: pausedJob.at },
        { id: done.id, title: done.title, bot: done.bot, stage: done.stage, at: done.at },
      ],
    });
    vi.spyOn(getStore().actions, "missionJob").mockImplementation(async (jobId) => (jobId === pausedJob.id ? pausedJob : done));
    const store = getStore();
    act(() => {
      store.dispatch({ type: "conn", status: "closed" });
      store.dispatch({
        type: "chat.opened",
        bot: "nam",
        now: 2,
        res: {
          session_id: "s-nam",
          running: false,
          model: "",
          provider: "",
          reasoning: "",
          messages: [
            { id: "m1", role: "assistant", text: "Paused job", ts: 1, job: { id: pausedJob.id, draft: false } },
            { id: "m2", role: "assistant", text: "Done job", ts: 2, job: { id: done.id, draft: false } },
          ],
        },
      });
      store.dispatch({ type: "select", bot: "nam" });
      store.actions.openJob(done.id);
    });
    const stage = document.createElement("div");
    stage.dataset.testid = "stage";
    document.body.append(stage);
    const stageRoot = createRoot(stage);
    try {
      act(() => stageRoot.render(<CanvasHost />));
      await settle();
      // Even if a stop was queued for the paused background tab before reconnect, CanvasHost unqueues it without calling missionStop.
      queueStop(null, pausedJob.id);
      act(() => store.dispatch({ type: "conn", status: "open" }));
      await settle();
      expect(hostStopSpy).not.toHaveBeenCalled();
      expect(isStopQueued(null, pausedJob.id)).toBe(false);
    } finally {
      act(() => stageRoot.unmount());
      stage.remove();
    }
  });
});
