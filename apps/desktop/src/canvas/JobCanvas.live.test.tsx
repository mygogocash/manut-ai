// @vitest-environment jsdom
// The job canvas mounted (item 325; CodeRabbit on #527), for what a string render cannot show: where the focus goes when Something
// was wrong or Do it again closes, and a re-read already on its way when Stop is pressed, which must not put back the job as it
// was before the stop.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { OFFLINE_AFTER_MS } from "../app/connection";
import * as link from "../runtime/link";
import type { Job } from "../runtime/mission";
import { MockHost, MockRuntime } from "../runtime/mock";
import { clearUnreadResults, isResultUnread, jobResult } from "../pages/unreadResults";
import { getStore } from "../state/store";
import { CanvasHost as CanvasHostAlone } from "./CanvasHost";
import { ESC_STOP_MS, JobCanvas } from "./JobCanvas";
import { currentStopEpoch, getStopStatus, getStoppedFence, isStopQueued, queueStop, resetStopQueue, takeQueuedStopAttempt } from "./stopQueue";
import { STOP_RETRY_MS, StopSender } from "./stopSender";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOOT = new Date(2026, 10, 22, 10, 0).getTime() / 1000;

/** The canvas as App draws it: beside the sender of the Stops that no open canvas sends (stopSender.ts). */
const CanvasHost = () => (
  <>
    <StopSender />
    <CanvasHostAlone />
  </>
);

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

  it("counts a job as opened once its work is done and it is on screen, also when it finishes there", async () => {
    vi.useFakeTimers();
    clearUnreadResults();
    const unread = (job: string) => isResultUnread(getStore().getState().shops.current ?? "local", jobResult(job));
    await mount(await demoJob("late-parcels"));
    expect([unread("late-parcels"), unread("weekend-replies")]).toEqual([false, true]);
    act(() => root.unmount());
    root = createRoot(host);

    const working = await demoJob("weekend-replies");
    vi.spyOn(getStore().actions, "missionJob")
      .mockResolvedValueOnce(working)
      .mockResolvedValue({ ...working, stage: "drafted" });
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    expect(q("canvas-tag")!.textContent).toBe("Working");
    expect(unread("weekend-replies")).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(unread("weekend-replies")).toBe(false);
  });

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
    vi.spyOn(getStore().actions, "newThreadWith").mockResolvedValue({ thread: "t1", refused: null });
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
      thread.mockResolvedValue(made && { thread: made, refused: null });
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

  // Item 383c3c: the words name a job already done. Read as a request, "write it again" could start that job a second time.
  it("sends a question about a job as it is, never as a request that Manut may give to a member", async () => {
    const job = await demoJob("late-parcels");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);
    const thread = vi.spyOn(getStore().actions, "newThreadWith").mockResolvedValue({ thread: "t1", refused: null });
    refresh();
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} />));
    await settle();
    const box = host.querySelector("textarea")!;
    type(box, "Write it again");
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(thread.mock.calls).toEqual([["nam", `About “${job.title}”: Write it again`, false, {}]]);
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

  it("reads the layout when the question's thread opens, not when it was sent (CodeRabbit on #615)", async () => {
    const job = await demoJob("late-parcels");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);
    const thread = vi.spyOn(getStore().actions, "newThreadWith");
    for (const [before, after] of [[false, true], [true, false]] as const) {
      let open: (made: { thread: string; refused: null }) => void = () => {};
      thread.mockImplementation(() => new Promise((yes) => (open = yes)));
      refresh();
      getStore().actions.openCanvas({ kind: "job", job: job.id });
      act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} covers={before} />));
      await settle();
      type(host.querySelector("textarea")!, "Why Tuesday?");
      act(() => {
        host.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      // the layout moves while the question is on its way
      act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} covers={after} />));
      await act(async () => {
        open({ thread: "t1", refused: null });
        for (let i = 0; i < 5; i++) await Promise.resolve();
      });
      expect(getStore().getSnapshot().ui.canvas === null, String([before, after])).toBe(after);
      thread.mockReset();
      act(() => root.render(null));
    }
  });

  it("does not close the canvas that replaced the one that asked, when the question's thread opens late (CodeRabbit on #726)", async () => {
    const job = await demoJob("late-parcels");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);
    const thread = vi.spyOn(getStore().actions, "newThreadWith");
    let open: (made: { thread: string; refused: null }) => void = () => {};
    thread.mockImplementation(() => new Promise((yes) => (open = yes)));
    refresh();
    getStore().actions.openCanvas({ kind: "job", job: job.id });
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} covers={true} />));
    await settle();
    type(host.querySelector("textarea")!, "Why Tuesday?");
    act(() => {
      host.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    // the asking canvas goes and another opens before the thread does
    act(() => root.render(null));
    getStore().actions.openCanvas({ kind: "job", job: job.id });
    await act(async () => {
      open({ thread: "t1", refused: null });
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(getStore().getSnapshot().ui.canvas).not.toBeNull();
    thread.mockReset();
  });

  it("keeps the correction form and its focus when a routine save settles after Something was wrong was reopened", async () => {
    let finish: (v: unknown) => void = () => {};
    vi.spyOn(getStore().actions, "routineCreate").mockImplementation(() => new Promise((yes) => (finish = yes)) as never);
    getStore().dispatch({ type: "bots", bots: [{ name: "nam", display_name: "Nam", is_default: false, model: "", provider: "", description: "", status: "online", running: false }] });
    await sentWrong(await demoJob("late-parcels"));
    act(() => q("job-remember-no")!.click());
    act(() => q("job-again")!.click());
    act(() => q("routine-draft-save")!.click());
    // the routine is still being saved when the owner opens Something was wrong again
    act(() => q("job-wrong")!.click());
    q("job-wrong-text")!.focus();
    await act(async () => {
      finish({ routine: { id: "rt-1", name: "x" } });
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(q("job-wrong-text")).not.toBeNull();
    expect(document.activeElement).toBe(q("job-wrong-text"));
    getStore().dispatch({ type: "bots", bots: [] });
  });

  it("moves no focus when the canvas that saved a routine is gone before the save settles", async () => {
    let finish: (v: unknown) => void = () => {};
    const create = vi.spyOn(getStore().actions, "routineCreate").mockImplementation(() => new Promise((yes) => (finish = yes)) as never);
    refresh();
    getStore().dispatch({ type: "bots", bots: [{ name: "nam", display_name: "Nam", is_default: false, model: "", provider: "", description: "", status: "online", running: false }] });
    await mount(await demoJob("late-parcels"));
    act(() => q("job-again")!.click());
    act(() => q("routine-draft-save")!.click());
    // the save is really on its way, so the later steps can fail
    expect(create).toHaveBeenCalledTimes(1);
    act(() => root.render(null));
    const elsewhere = document.createElement("textarea");
    document.body.append(elsewhere);
    elsewhere.focus();
    await act(async () => {
      finish({ routine: { id: "rt-1", name: "x" } });
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
    getStore().dispatch({ type: "bots", bots: [] });
  });

  it("shows Paused with everyone only when team-wide pause is active, not when each member is paused individually", async () => {
    const baseBot = { is_default: false, model: "", provider: "", description: "", status: "online" as const, running: false };
    getStore().dispatch({
      type: "bots",
      bots: [
        { ...baseBot, name: "nam", display_name: "Nam", paused: true },
        { ...baseBot, name: "pim", display_name: "Pim", paused: true },
        { ...baseBot, name: "ton", display_name: "Ton", paused: true },
      ],
    });
    await mount(await demoJob("late-parcels"));
    act(() => q("job-again")!.click());
    expect(q("routine-draft-state-paused")).toBeNull();
    expect(q("routine-draft-state-member-paused")).not.toBeNull();

    act(() => {
      getStore().dispatch({
        type: "bots",
        bots: [{ ...baseBot, name: "nam", display_name: "Nam", paused: true, paused_with_everyone: true }],
      });
    });
    expect(q("routine-draft-state-paused")).not.toBeNull();
    act(() => getStore().dispatch({ type: "bots", bots: [] }));
  });

  it("restores focus to the canvas container when role/eligibility loss unmounts the focused draft panel", async () => {
    const prevShops = getStore().getState().shops;
    const baseBot = { is_default: false, model: "", provider: "", description: "", status: "online" as const, running: false };
    try {
      act(() => {
        getStore().dispatch({ type: "bots", bots: [{ ...baseBot, name: "nam", display_name: "Nam" }] });
        getStore().dispatch({
          type: "shops",
          current: "shop-owner",
          list: [{ id: "shop-owner", name: "Northlight Studio", role: "owner", owner: "Fon" }],
          left: [],
        });
      });
      await mount(await demoJob("late-parcels"));
      act(() => q("job-again")!.click());
      const nameInput = q("routine-draft-name") as HTMLInputElement;
      act(() => nameInput.focus());
      expect(document.activeElement).toBe(nameInput);

      // Role changes to helper: both the draft panel and job-again trigger unmount, and focus moves to the stable canvas container.
      act(() => {
        getStore().dispatch({
          type: "shops",
          current: "shop-owner",
          list: [{ id: "shop-owner", name: "Northlight Studio", role: "helper", owner: "Fon" }],
          left: [],
        });
      });
      expect(q("job-again-panel")).toBeNull();
      expect(q("job-again")).toBeNull();
      expect(document.activeElement).toBe(host);
    } finally {
      act(() => {
        getStore().dispatch({ type: "shops", list: prevShops.list, current: prevShops.current, left: prevShops.left });
        getStore().dispatch({ type: "bots", bots: [] });
      });
    }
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

  it("labels the header button as the action it takes: Replay opens the scrubber, Replay as a test runs a draft when there is no trace", async () => {
    const job = await demoJob("late-parcels");
    await mount(job);
    expect(q("canvas-replay")!.textContent).toBe("Replay");
    act(() => root.render(null));
    await mount({ ...job, trace: [] });
    expect(q("canvas-replay")!.textContent).toBe("Replay as a test");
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

    // Clicking Next from step 5 to step 6 moves focus to the slider before disabling Next.
    const nextBtn = q("canvas-scrubber-next")!;
    nextBtn.focus();
    act(() => nextBtn.click());
    expect(q("canvas-scrubber-count")!.textContent).toBe("Step 6 of 6");
    expect(nextBtn.hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe(q("canvas-scrubber-slider"));

    // Clicking Previous from step 2 to step 1 moves focus to the slider before disabling Previous.
    act(() => stepItems[1].querySelector<HTMLButtonElement>("button")!.click());
    expect(q("canvas-scrubber-count")!.textContent).toBe("Step 2 of 6");
    const prevBtn = q("canvas-scrubber-prev")!;
    prevBtn.focus();
    act(() => prevBtn.click());
    expect(q("canvas-scrubber-count")!.textContent).toBe("Step 1 of 6");
    expect(prevBtn.hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe(q("canvas-scrubber-slider"));

    // Esc inside the scrubber closes it and returns focus to Replay; Replay never called missionReplay.
    q("canvas-scrubber-slider")!.focus();
    press("Escape", q("canvas-scrubber-slider")!);
    expect(q("canvas-scrubber")).toBeNull();
    expect(document.activeElement).toBe(q("canvas-replay"));
    expect(replaySpy).not.toHaveBeenCalled();

    // Esc from a trace-step button (outside the scrubber's own handler) also closes Replay first, not the whole canvas.
    act(() => q("canvas-replay")!.click());
    const stepButton = host.querySelector<HTMLElement>('[data-testid="canvas-step"] button')!;
    stepButton.focus();
    press("Escape", stepButton);
    expect(q("canvas-scrubber")).toBeNull();
    expect(document.activeElement).toBe(q("canvas-replay"));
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
    resetStopQueue();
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

    // Clicking Stop while offline moves focus off Stop before disabling it and lands on Cancel once queued.
    q("job-stop")!.focus();
    act(() => q("job-stop")!.click());
    await settle();
    expect(stopSpy).not.toHaveBeenCalled();
    expect(q("job-stop-queued")!.textContent).toContain("Stop is kept and will be sent the moment you're back.");
    expect(q("job-stop")!.hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe(q("canvas-stop-unqueue"));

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
    // The other workspace's Stop is neither sent nor dropped: it waits for its own workspace.
    expect(isStopQueued("other-shop", "other-job")).toBe(true);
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

  it("clears a queued offline stop when a live job becomes proposed or paused, and flushes background queued stops with retry and Pause everyone", async () => {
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

    // Background queued Stop in CanvasHost: does not drop on stale cached tabMeta, retries once on failure, and surfaces
    // Trying again / Couldn't stop it + Pause everyone both while on another tab and when switching back.
    resetStopQueue();
    const pausedJob: Job = { ...working, stage: "paused" };
    const hostStopSpy = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("bridge unreachable"));
    vi.spyOn(getStore().actions, "missionJobs").mockResolvedValue({
      jobs: [
        { id: pausedJob.id, title: pausedJob.title, bot: pausedJob.bot, stage: "paused", at: pausedJob.at },
        { id: done.id, title: done.title, bot: done.bot, stage: done.stage, at: done.at },
      ],
    });
    vi.spyOn(getStore().actions, "missionJob").mockImplementation(async (jobId) => (jobId === pausedJob.id ? working : done));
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
            { id: "m1", role: "assistant", text: "Queued job", ts: 1, job: { id: pausedJob.id, draft: false } },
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
      // Queue Stop for the background tab even though cached tabMeta says paused (job may have resumed while offline).
      act(() => {
        queueStop(null, pausedJob.id);
        store.dispatch({ type: "conn", status: "open" });
      });
      await settle();
      expect(hostStopSpy).toHaveBeenCalledTimes(1);
      expect(hostStopSpy).toHaveBeenCalledWith(pausedJob.id);
      expect(stage.querySelector('[data-testid="canvas-bg-stop-retrying"]')).not.toBeNull();

      // After STOP_RETRY_MS, retry fails -> error + Pause everyone stays visible on the other tab and on the job's own tab.
      await act(async () => {
        vi.advanceTimersByTime(STOP_RETRY_MS);
      });
      await settle();
      expect(hostStopSpy).toHaveBeenCalledTimes(2);
      expect(stage.querySelector('[data-testid="canvas-bg-stop-error"]')).not.toBeNull();
      expect(stage.querySelector('[data-testid="canvas-bg-pause-all"]')).not.toBeNull();

      act(() => store.actions.openJob(pausedJob.id));
      await settle();
      expect(stage.querySelector('[data-testid="job-stop-error"]')).not.toBeNull();
      expect(stage.querySelector('[data-testid="canvas-pause-all"]')).not.toBeNull();
    } finally {
      act(() => stageRoot.unmount());
      stage.remove();
    }
  });

  it("keeps Stop retry alive when post-Stop refresh fails, cancels on unmount guard, and hands off an armed retry across tab switches", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    const done = await demoJob("late-parcels");

    // Case 1: failed post-Stop refresh preserves the ready job and lets the retry finish and surface Pause everyone.
    const stopSpy = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("down"));
    vi.spyOn(getStore().actions, "missionJob")
      .mockResolvedValueOnce(working)
      .mockRejectedValue(new Error("refresh failed"));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();

    act(() => q("job-stop")!.click());
    await settle();
    expect(q("job-unavailable")).toBeNull();
    expect(q("job-stop-retrying")).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(STOP_RETRY_MS);
    });
    await settle();
    expect(stopSpy).toHaveBeenCalledTimes(2);
    expect(q("job-stop-error")).not.toBeNull();
    expect(q("canvas-pause-all")).not.toBeNull();

    // Case 2: unmounting while an in-flight missionStop is pending invalidates guard so late rejection never schedules a retry.
    act(() => root.render(null));
    vi.restoreAllMocks();
    let rejectInFlight!: (e: Error) => void;
    const inflightStop = vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((_, no) => (rejectInFlight = no)));
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => q("job-stop")!.click());
    expect(inflightStop).toHaveBeenCalledTimes(1);
    act(() => root.render(null));
    rejectInFlight(new Error("late failure"));
    await settle();
    await act(async () => {
      vi.advanceTimersByTime(STOP_RETRY_MS * 2);
    });
    await settle();
    expect(inflightStop).toHaveBeenCalledTimes(1);

    // Case 3: switching tabs while an armed retry is waiting hands off the retry to CanvasHost.
    vi.restoreAllMocks();
    resetStopQueue();
    const handoffStop = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("still unreachable"));
    vi.spyOn(getStore().actions, "missionJobs").mockResolvedValue({
      jobs: [
        { id: working.id, title: working.title, bot: working.bot, stage: "working", at: working.at },
        { id: done.id, title: done.title, bot: done.bot, stage: done.stage, at: done.at },
      ],
    });
    vi.spyOn(getStore().actions, "missionJob").mockImplementation(async (jobId) => (jobId === working.id ? working : done));
    const store = getStore();
    act(() => {
      store.dispatch({ type: "conn", status: "open" });
      store.actions.openJob(working.id);
    });
    const stage = document.createElement("div");
    stage.dataset.testid = "stage";
    document.body.append(stage);
    const stageRoot = createRoot(stage);
    try {
      act(() => stageRoot.render(<CanvasHost />));
      await settle();
      act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')!.click());
      await settle();
      expect(handoffStop).toHaveBeenCalledTimes(1);
      // Switch to done job before STOP_RETRY_MS expires -> CanvasHost takes over the pending retry.
      act(() => store.actions.openJob(done.id));
      await settle();
      expect(stage.querySelector('[data-testid="canvas-bg-stop-retrying"]')).not.toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(STOP_RETRY_MS);
      });
      await settle();
      expect(handoffStop).toHaveBeenCalledTimes(2);
      expect(stage.querySelector('[data-testid="canvas-bg-stop-error"]')).not.toBeNull();
    } finally {
      act(() => stageRoot.unmount());
      stage.remove();
    }
  });

  it("refreshes stale background tabMeta from missionJobs, recovers focus when tabs unmount, and keeps NeedsLink with plannedSteps", async () => {
    const working = await demoJob("weekend-replies");
    const done = await demoJob("late-parcels");
    const proposedWithPlan: Job = { ...(await demoJob("teaser-post")), plannedSteps: ["Send post once approved"] };

    // Verify NeedsLink stays rendered when a proposed job also carries upcoming plannedSteps.
    await mount(proposedWithPlan);
    expect(q("canvas-needs")).not.toBeNull();
    act(() => root.render(null));

    const jobsSpy = vi
      .spyOn(getStore().actions, "missionJobs")
      .mockResolvedValueOnce({
        jobs: [
          { id: working.id, title: working.title, bot: working.bot, stage: "working", at: working.at },
          { id: done.id, title: done.title, bot: done.bot, stage: done.stage, at: done.at },
        ],
      })
      .mockResolvedValueOnce({
        jobs: [
          { id: working.id, title: working.title, bot: working.bot, stage: "checked", at: working.at },
          { id: done.id, title: done.title, bot: done.bot, stage: done.stage, at: done.at },
        ],
      });
    vi.spyOn(getStore().actions, "missionJob").mockImplementation(async (jobId) => (jobId === working.id ? working : done));
    const store = getStore();
    act(() => {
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
            { id: "m1", role: "assistant", text: "Job 1", ts: 1, job: { id: working.id, draft: false } },
            { id: "m2", role: "assistant", text: "Job 2", ts: 2, job: { id: done.id, draft: false } },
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
      expect(stage.querySelector<HTMLElement>(`[data-testid="canvas-tab-${working.id}"]`)?.dataset.stage).toBe("working");

      // A third job triggers a fresh missionJobs() read; the fresh checked stage updates the stale working background tab.
      act(() => {
        store.dispatch({
          type: "chat.opened",
          bot: "nam",
          now: 3,
          res: {
            session_id: "s-nam",
            running: false,
            model: "",
            provider: "",
            reasoning: "",
            messages: [
              { id: "m1", role: "assistant", text: "Job 1", ts: 1, job: { id: working.id, draft: false } },
              { id: "m2", role: "assistant", text: "Job 2", ts: 2, job: { id: done.id, draft: false } },
              { id: "m3", role: "assistant", text: "Job 3", ts: 3, job: { id: proposedWithPlan.id, draft: false } },
            ],
          },
        });
      });
      await settle();
      expect(jobsSpy).toHaveBeenCalledTimes(2);
      expect(stage.querySelector<HTMLElement>(`[data-testid="canvas-tab-${working.id}"]`)?.dataset.stage).toBe("checked");

      // Focusing a tab and navigating away from the multi-job chat (flipping showTabs true -> false) returns focus to the canvas pane.
      const tab = stage.querySelector<HTMLButtonElement>(`[data-testid="canvas-tab-${done.id}"]`)!;
      tab.focus();
      expect(document.activeElement).toBe(tab);
      act(() => {
        store.dispatch({ type: "ui.page", page: "home" });
      });
      expect(stage.querySelector('[data-testid="canvas-tabs"]')).toBeNull();
      expect(document.activeElement).toBe(stage.querySelector('[data-testid="canvas"]'));
    } finally {
      act(() => stageRoot.unmount());
      stage.remove();
    }
  });
  // CodeRabbit on #761: a Stop begun in a closed session or a workspace no longer open must neither act nor be lost.
  describe("background Stop across sign-out and a workspace switch", () => {
    const openHost = async () => {
      const working = await demoJob("weekend-replies");
      const done = await demoJob("late-parcels");
      vi.spyOn(getStore().actions, "missionJob").mockImplementation(async (jobId) => (jobId === working.id ? working : done));
      vi.spyOn(getStore().actions, "missionJobs").mockResolvedValue({ jobs: [] });
      act(() => getStore().actions.openJob(done.id));
      const stage = document.createElement("div");
      document.body.append(stage);
      const stageRoot = createRoot(stage);
      act(() => stageRoot.render(<CanvasHost />));
      await settle();
      return { working, done, stage, stageRoot };
    };

    it("sends no retry and shows no banner when the Stop's rejection lands after sign-out", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        let reject!: (e: Error) => void;
        const stop = vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((_, no) => (reject = no)));
        act(() => queueStop(null, working.id));
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
        act(() => resetStopQueue());
        reject(new Error("late"));
        await settle();
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS * 2);
        });
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
        expect(getStopStatus(null, working.id)).toBeNull();
        expect(stage.querySelector('[data-testid="canvas-bg-stop-retrying"]')).toBeNull();
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("queues the Stop for its own workspace, with no stale banner, when the retry fires after a switch", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        const stop = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("down"));
        act(() => queueStop(null, working.id));
        await settle();
        expect(getStopStatus(null, working.id)).toEqual({ kind: "retrying" });
        act(() => getStore().dispatch({ type: "shops", list: [], current: "other", left: [] }));
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS);
        });
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
        expect(getStopStatus(null, working.id)).toBeNull();
        expect(isStopQueued(null, working.id)).toBe(true);
      } finally {
        act(() => getStore().dispatch({ type: "shops", list: [], current: null, left: [] }));
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    // Opens a chat that mentions both jobs, so the canvas shows tabs, with `done` in front.
    const openTabs = (working: Job, done: Job) => {
      const store = getStore();
      act(() => {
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
              { id: "m1", role: "assistant", text: "Job 1", ts: 1, job: { id: working.id, draft: false } },
              { id: "m2", role: "assistant", text: "Job 2", ts: 2, job: { id: done.id, draft: false } },
            ],
          },
        });
        store.dispatch({ type: "select", bot: "nam" });
      });
    };
    const row = (j: Job, stageName: Job["stage"]) => ({ id: j.id, title: j.title, bot: j.bot, stage: stageName, at: j.at });

    it("refreshes the stopped job's tab metadata once a background Stop settles", async () => {
      const { working, done, stage, stageRoot } = await openHost();
      try {
        vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ already: false } as never);
        const jobs = vi.mocked(getStore().actions.missionJobs);
        jobs.mockResolvedValueOnce({ jobs: [row(working, "working"), row(done, done.stage)] });
        openTabs(working, done);
        await settle();
        const tab = () => stage.querySelector<HTMLElement>(`[data-testid="canvas-tab-${working.id}"]`)?.dataset.stage;
        expect(tab()).toBe("working");
        jobs.mockResolvedValue({ jobs: [row(working, "checked"), row(done, done.stage)] });
        act(() => queueStop(null, working.id));
        await settle();
        await settle();
        expect(tab()).toBe("checked");
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("drops a jobs-list answer that started before the one already applied, so a late list never revives a working tab", async () => {
      const { working, done, stage, stageRoot } = await openHost();
      try {
        vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ already: false } as never);
        let late!: (v: { jobs: ReturnType<typeof row>[] }) => void;
        const jobs = vi.mocked(getStore().actions.missionJobs);
        openTabs(working, done);
        await settle();
        // Two Stops make two post-Stop list reads: the first stays pending until after the second has applied.
        let n = 0;
        jobs.mockImplementation(() => (++n === 1 ? new Promise((ok) => (late = ok as typeof late)) : Promise.resolve({ jobs: [row(working, "checked"), row(done, done.stage)] })));
        act(() => queueStop(null, working.id));
        await settle();
        act(() => queueStop(null, "another-job"));
        await settle();
        await settle();
        const tab = () => stage.querySelector<HTMLElement>(`[data-testid="canvas-tab-${working.id}"]`)?.dataset.stage;
        expect(tab()).toBe("checked");
        await act(async () => late({ jobs: [row(working, "working"), row(done, done.stage)] }));
        await settle();
        expect(tab()).toBe("checked");
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("defers a retry that fires while a switch is under way, and resumes at the retry it had reached", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        const stop = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("down"));
        act(() => queueStop(null, working.id));
        await settle();
        expect(getStopStatus(null, working.id)).toEqual({ kind: "retrying" });
        // The runtime already shows the next workspace while `shops.current` still names this one.
        act(() => getStore().dispatch({ type: "shops.switching", to: "next" }));
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS);
        });
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
        expect(getStopStatus(null, working.id)).toBeNull();
        expect(isStopQueued(null, working.id)).toBe(true);
        // Back and connected, the kept Stop is the last attempt: one send, then the final error, never a third request.
        act(() => getStore().dispatch({ type: "shops.switching", to: null }));
        await settle();
        expect(stop).toHaveBeenCalledTimes(2);
        expect(getStopStatus(null, working.id)?.kind).toBe("error");
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS * 2);
        });
        expect(stop).toHaveBeenCalledTimes(2);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("settles a successful background Stop under its own workspace even after the person switched away", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        const stop = vi
          .spyOn(getStore().actions, "missionStop")
          .mockRejectedValueOnce(new Error("blip"))
          .mockImplementationOnce(() => Promise.resolve({ job: working.id, already: false }));
        act(() => queueStop(null, working.id));
        await settle();
        expect(getStopStatus(null, working.id)).toEqual({ kind: "retrying" });
        // Keep the retry's request on its way while the person moves to another workspace.
        let answer!: (v: { job: string; already: boolean }) => void;
        stop.mockReset();
        stop.mockImplementation(() => new Promise((ok) => (answer = ok as typeof answer)));
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS);
        });
        act(() => getStore().dispatch({ type: "shops", list: [], current: "other", left: [] }));
        await act(async () => answer({ job: working.id, already: false }));
        await settle();
        // The first workspace's status is the settled note, not a stuck "Trying again…".
        expect(getStopStatus(null, working.id)).toEqual({ kind: "note", note: "stopped" });
      } finally {
        act(() => getStore().dispatch({ type: "shops", list: [], current: null, left: [] }));
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("announces background Stop banners through one polite status region", async () => {
      vi.useFakeTimers();
      const { working, done, stage, stageRoot } = await openHost();
      try {
        vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("down"));
        act(() => {
          queueStop(null, working.id);
          queueStop(null, "another-job");
        });
        await settle();
        expect(done.id).not.toBe(working.id);
        const live = stage.querySelectorAll('[data-testid="canvas-bg-stop-live"]');
        expect(live).toHaveLength(1);
        expect(live[0].getAttribute("role")).toBe("status");
        expect(live[0].querySelectorAll('[data-testid="canvas-bg-stop-retrying"]').length).toBeGreaterThan(1);
        expect(live[0].querySelectorAll('[role="status"], [role="alert"]')).toHaveLength(0);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    const goOffline = async () => {
      act(() => getStore().dispatch({ type: "conn", status: "closed" }));
      await act(async () => {
        vi.advanceTimersByTime(OFFLINE_AFTER_MS);
      });
    };

    it("records the final error when the last background attempt is rejected after the link dropped, and queues nothing", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        let reject!: (e: Error) => void;
        const stop = vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((_, no) => (reject = no)));
        act(() => queueStop(null, working.id, 1));
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
        await goOffline();
        reject(new Error("dropped"));
        await settle();
        expect(getStopStatus(null, working.id)?.kind).toBe("error");
        expect(isStopQueued(null, working.id)).toBe(false);
        act(() => getStore().dispatch({ type: "conn", status: "open" }));
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("keeps the next attempt, not the failed one, when the first background attempt is rejected after the link dropped", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        let reject!: (e: Error) => void;
        const stop = vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((_, no) => (reject = no)));
        act(() => queueStop(null, working.id));
        await settle();
        await goOffline();
        reject(new Error("dropped"));
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
        expect(takeQueuedStopAttempt(null, working.id)).toBe(1);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("hands a foreground Stop that fails after a tab switch to the host as its retry, then as the final error", async () => {
      vi.useFakeTimers();
      const { working, done, stage, stageRoot } = await openHost();
      try {
        let reject!: (e: Error) => void;
        const stop = vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((_, no) => (reject = no)));
        act(() => getStore().actions.openJob(working.id));
        await settle();
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')!.click());
        expect(stop).toHaveBeenCalledTimes(1);
        act(() => getStore().actions.openJob(done.id));
        await settle();
        stop.mockRejectedValue(new Error("still down"));
        reject(new Error("down"));
        await settle();
        expect(getStopStatus(null, working.id)).toEqual({ kind: "retrying" });
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS);
        });
        await settle();
        expect(stop).toHaveBeenCalledTimes(2);
        expect(getStopStatus(null, working.id)?.kind).toBe("error");
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("shows the final error from a foreground Stop rejected offline on its last attempt, without queueing a third", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        let reject!: (e: Error) => void;
        const stop = vi
          .spyOn(getStore().actions, "missionStop")
          .mockRejectedValueOnce(new Error("blip"))
          .mockImplementationOnce(() => new Promise((_, no) => (reject = no)));
        act(() => getStore().actions.openJob(working.id));
        await settle();
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')!.click());
        await settle();
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS);
        });
        expect(stop).toHaveBeenCalledTimes(2);
        await goOffline();
        reject(new Error("dropped"));
        await settle();
        expect(stage.querySelector('[data-testid="job-stop-error"]')).not.toBeNull();
        expect(isStopQueued(null, working.id)).toBe(false);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("hands the final error to the host when a foreground retry is rejected after a tab switch, with no third request", async () => {
      vi.useFakeTimers();
      const { working, done, stage, stageRoot } = await openHost();
      try {
        let reject!: (e: Error) => void;
        const stop = vi
          .spyOn(getStore().actions, "missionStop")
          .mockRejectedValueOnce(new Error("blip"))
          .mockImplementationOnce(() => new Promise((_, no) => (reject = no)));
        act(() => getStore().actions.openJob(working.id));
        await settle();
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')!.click());
        await settle();
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS);
        });
        // Attempt 1 is out from the mounted canvas; the person leaves before it answers.
        expect(stop).toHaveBeenCalledTimes(2);
        act(() => getStore().actions.openJob(done.id));
        await settle();
        reject(new Error("still down"));
        await settle();
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS * 2);
        });
        expect(getStopStatus(null, working.id)?.kind).toBe("error");
        expect(isStopQueued(null, working.id)).toBe(false);
        expect(stop).toHaveBeenCalledTimes(2);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("keeps a foreground retry queued when the link has closed but is not yet shown offline", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        const stop = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("down"));
        act(() => getStore().actions.openJob(working.id));
        await settle();
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')!.click());
        await settle();
        // `offline` lags a closed bridge by OFFLINE_AFTER_MS, so the timer fires in that gap.
        act(() => getStore().dispatch({ type: "conn", status: "closed" }));
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS);
        });
        expect(stop).toHaveBeenCalledTimes(1);
        expect(takeQueuedStopAttempt(null, working.id)).toBe(1);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("drops a foreground Stop's failure after sign-out: no retry timer, no queue, no request", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        let reject!: (e: Error) => void;
        const stop = vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((_, no) => (reject = no)));
        act(() => getStore().actions.openJob(working.id));
        await settle();
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')!.click());
        act(() => resetStopQueue());
        reject(new Error("down"));
        await settle();
        // Absent at once, not only after the clock moves: a lost epoch check would show "Trying again..." until its timer fired.
        expect(stage.querySelector('[data-testid="job-stop-retrying"]')).toBeNull();
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS * 2);
        });
        expect(stop).toHaveBeenCalledTimes(1);
        expect(isStopQueued(null, working.id)).toBe(false);
        expect(stage.querySelector('[data-testid="job-stop-retrying"]')).toBeNull();
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("sends no foreground Stop while a workspace switch is under way", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        const stop = vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });
        act(() => getStore().actions.openJob(working.id));
        await settle();
        act(() => getStore().dispatch({ type: "shops.switching", to: "next" }));
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')?.click());
        await settle();
        expect(stop).not.toHaveBeenCalled();
        act(() => getStore().dispatch({ type: "shops.switching", to: null }));
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("keeps a foreground retry for its workspace when the timer fires during a switch that refused the job's read, and sends it once the switch ends", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        const stop = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("down"));
        act(() => getStore().actions.openJob(working.id));
        await settle();
        // The read that follows the failed Stop is held, so the switch can begin before it answers and then refuses it.
        let refuse!: (e: unknown) => void;
        vi.spyOn(getStore().actions, "missionJob").mockImplementationOnce(() => new Promise((_, no) => (refuse = no)));
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')!.click());
        await settle();
        act(() => getStore().dispatch({ type: "shops.switching", to: "next" }));
        refuse({ code: "not_found", message: "gone" });
        await settle();
        // The job is no longer drawn, so a retry that checked `working` before the switch would have dropped the Stop.
        expect(stage.querySelector('[data-testid="job-unavailable"]')).not.toBeNull();
        await act(async () => {
          vi.advanceTimersByTime(STOP_RETRY_MS);
        });
        expect(stop).toHaveBeenCalledTimes(1);
        expect(isStopQueued(null, working.id)).toBe(true);
        // The switch ends on the same workspace: the queued Stop is sent without the canvas having to read the job again.
        act(() => getStore().dispatch({ type: "shops.switching", to: null }));
        await settle();
        expect(stop).toHaveBeenCalledTimes(2);
        expect(isStopQueued(null, working.id)).toBe(false);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("sends no second Stop when a job is reopened while the host's request for it is still out", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        let answer!: (r: { job: string; already: boolean }) => void;
        const stop = vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((yes) => (answer = yes)));
        // The host takes the queued Stop for a job that is not the open one and sends it.
        act(() => queueStop(null, working.id));
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
        act(() => getStore().actions.openJob(working.id));
        await settle();
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')?.click());
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
        answer({ job: working.id, already: false });
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("sends no second Stop from the Esc shortcut or the button while the host holds a retry for the job", async () => {
      vi.useFakeTimers();
      const { working, stage, stageRoot } = await openHost();
      try {
        const stop = vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("down"));
        act(() => queueStop(null, working.id));
        await settle();
        expect(getStopStatus(null, working.id)?.kind).toBe("retrying");
        act(() => getStore().actions.openJob(working.id));
        await settle();
        act(() => stage.querySelector<HTMLElement>('[data-testid="job-stop"]')?.click());
        await settle();
        expect(stop).toHaveBeenCalledTimes(1);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });

    it("keeps the same JobCanvas mounted when the chat's tabs disappear", async () => {
      const done = await demoJob("late-parcels");
      const working = await demoJob("weekend-replies");
      vi.spyOn(getStore().actions, "missionJobs").mockResolvedValue({ jobs: [] });
      vi.spyOn(getStore().actions, "missionJob").mockImplementation(async (jobId) => (jobId === working.id ? working : done));
      const store = getStore();
      const chat = (messages: { id: string; role: "assistant"; text: string; ts: number; job: { id: string; draft: boolean } }[]) =>
        store.dispatch({ type: "chat.opened", bot: "nam", now: 2, res: { session_id: "s-nam", running: false, model: "", provider: "", reasoning: "", messages } });
      const ref = (id: string, n: number) => ({ id: `m${n}`, role: "assistant" as const, text: "Job", ts: n, job: { id, draft: false } });
      act(() => {
        store.dispatch({ type: "ui.page", page: "home" });
        chat([ref(done.id, 1), ref(working.id, 2)]);
        store.dispatch({ type: "select", bot: "nam" });
        store.actions.openJob(done.id);
      });
      const stage = document.createElement("div");
      document.body.append(stage);
      const stageRoot = createRoot(stage);
      try {
        act(() => stageRoot.render(<CanvasHost />));
        await settle();
        expect(stage.querySelector('[data-testid="canvas-tabs"]')).not.toBeNull();
        const before = stage.querySelector('[data-testid="canvas-replay"]');
        expect(before).not.toBeNull();
        act(() => store.dispatch({ type: "ui.page", page: "team" }));
        await settle();
        expect(stage.querySelector('[data-testid="canvas-tabs"]')).toBeNull();
        expect(stage.querySelector('[data-testid="canvas-replay"]')).toBe(before);
      } finally {
        act(() => stageRoot.unmount());
        stage.remove();
      }
    });
  });

  it("shows no note and starts no read when a foreground Stop succeeds after sign-out", async () => {
    const working = await demoJob("weekend-replies");
    const read = vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    let answer!: (r: { job: string; already: boolean }) => void;
    vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((yes) => (answer = yes)));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => q("job-stop")!.click());
    act(() => resetStopQueue());
    const reads = read.mock.calls.length;
    answer({ job: working.id, already: false });
    await settle();
    expect(q("job-stop-note")).toBeNull();
    expect(read).toHaveBeenCalledTimes(reads);
  });

  it("starts no read when a foreground Stop is refused after sign-out", async () => {
    const working = await demoJob("weekend-replies");
    const read = vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    let reject!: (e: Error) => void;
    vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((_, no) => (reject = no)));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => q("job-stop")!.click());
    act(() => resetStopQueue());
    const reads = read.mock.calls.length;
    reject(new Error("late"));
    await settle();
    expect(read).toHaveBeenCalledTimes(reads);
  });

  it("queues a first Stop as attempt 0 when the link has closed but is not yet shown offline", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    const stop = vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => getStore().dispatch({ type: "conn", status: "closed" }));
    act(() => q("job-stop")!.click());
    await settle();
    expect(stop).not.toHaveBeenCalled();
    expect(takeQueuedStopAttempt(null, working.id)).toBe(0);
  });

  it("moves focus off Cancel before the reconnect takes the queued Stop away", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => getStore().dispatch({ type: "conn", status: "closed" }));
    await act(async () => {
      vi.advanceTimersByTime(OFFLINE_AFTER_MS);
    });
    q("job-stop")!.focus();
    act(() => q("job-stop")!.click());
    expect(document.activeElement).toBe(q("canvas-stop-unqueue"));
    act(() => getStore().dispatch({ type: "conn", status: "open" }));
    await settle();
    expect(q("canvas-stop-unqueue")).toBeNull();
    expect(document.activeElement?.getAttribute("data-testid")).toBe("canvas");
  });

  it("hands an armed Stop retry to the host only while its session lasts, carrying that session's epoch", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    vi.spyOn(getStore().actions, "missionStop").mockRejectedValue(new Error("blip"));
    const handoff = vi.fn();
    const arm = async () => {
      act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} onHandoffStopRetry={handoff} />));
      await settle();
      act(() => q("job-stop")!.click());
      await settle();
      expect(q("job-stop-retrying")).not.toBeNull();
    };
    await arm();
    const epoch = currentStopEpoch();
    act(() => root.render(null));
    expect(handoff).toHaveBeenCalledWith(null, working.id, epoch);
    handoff.mockClear();
    // A sign-out between arming and unmounting ends that session: nothing is handed on.
    await arm();
    act(() => resetStopQueue());
    act(() => root.render(null));
    expect(handoff).not.toHaveBeenCalled();
  });

  it("reads a job again when the connection returns after a refresh failed behind the draft still on screen", async () => {
    const job = await demoJob("teaser-post");
    const read = vi.spyOn(getStore().actions, "missionJob").mockResolvedValueOnce(job).mockRejectedValueOnce(new Error("offline"));
    act(() => root.render(<JobCanvas canvas={{ kind: "draft", job: job.id }} />));
    await settle();
    act(() => getStore().dispatch({ type: "shops", list: [], current: "recheck-1", left: [] }));
    await settle();
    expect(q("canvas-draftbox")).not.toBeNull();
    const before = read.mock.calls.length;
    read.mockResolvedValue(job);
    act(() => getStore().dispatch({ type: "conn", status: "closed" }));
    act(() => getStore().dispatch({ type: "conn", status: "open" }));
    await settle();
    expect(read.mock.calls.length).toBe(before + 1);
    act(() => getStore().dispatch({ type: "shops", list: [], current: null, left: [] }));
  });

  it("stops drawing a loaded job and its draft when a refresh is refused for good, but keeps it through a transient failure", async () => {
    const job = await demoJob("teaser-post");
    const read = vi.spyOn(getStore().actions, "missionJob").mockResolvedValueOnce(job).mockRejectedValueOnce(new Error("flaky"));
    act(() => root.render(<JobCanvas canvas={{ kind: "draft", job: job.id }} />));
    await settle();
    expect(q("canvas-draftbox")).not.toBeNull();
    // A transient failed refresh (a re-read started by the workspace's answer changing) keeps the job on screen.
    act(() => getStore().dispatch({ type: "shops", list: [], current: "refresh-1", left: [] }));
    await settle();
    expect(q("canvas-draftbox")).not.toBeNull();
    // The next refresh is refused for good (owner access lost): the private draft must go.
    read.mockRejectedValue({ code: "not_found", message: "gone" });
    act(() => getStore().dispatch({ type: "shops", list: [], current: "refresh-2", left: [] }));
    await settle();
    expect(q("job-unavailable")).not.toBeNull();
    expect(q("canvas-draftbox")).toBeNull();
    act(() => getStore().dispatch({ type: "shops", list: [], current: null, left: [] }));
  });

  it("holds queued Stops and queues new/retry Stops while conn.trouble is true, then flushes once server trouble clears", async () => {
    vi.useFakeTimers();
    const working = await demoJob("weekend-replies");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    const stop = vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });

    // Simulate server trouble showing cached data (`conn.open === true`, `conn.offline === false`, `conn.trouble === true`).
    const showing = vi.spyOn(link, "showingCacheNow").mockReturnValue(true);
    const useShowing = vi.spyOn(link, "useShowingCache").mockReturnValue(true);
    const linkNow = vi.spyOn(link, "linkNow").mockReturnValue("unavailable");
    const useLink = vi.spyOn(link, "useLinkState").mockReturnValue("unavailable");

    // 1. A Stop already queued (e.g. from GivenLine) must NOT be prematurely flushed when JobCanvas opens during conn.trouble.
    act(() => queueStop(null, working.id, 0, { at: working.at, rev: working.rev ?? null }));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    expect(stop).not.toHaveBeenCalled();
    expect(isStopQueued(null, working.id)).toBe(true);

    // Once server trouble clears, JobCanvas flushes the queued Stop once.
    showing.mockReturnValue(false);
    useShowing.mockReturnValue(false);
    linkNow.mockReturnValue("open");
    useLink.mockReturnValue("open");
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(isStopQueued(null, working.id)).toBe(false);

    // 2. Pressing Stop inside JobCanvas while conn.trouble is true queues attempt 0 instead of sending against cache.
    resetStopQueue();
    stop.mockClear();
    showing.mockReturnValue(true);
    useShowing.mockReturnValue(true);
    linkNow.mockReturnValue("unavailable");
    useLink.mockReturnValue("unavailable");
    act(() => root.render(null));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => q("job-stop")!.click());
    await settle();
    expect(stop).not.toHaveBeenCalled();
    expect(takeQueuedStopAttempt(null, working.id)).toBe(0);

    // 3. When attempt 0 fails and conn.trouble starts before the retry timer fires, attempt 1 moves to the queue.
    showing.mockReturnValue(false);
    useShowing.mockReturnValue(false);
    linkNow.mockReturnValue("open");
    useLink.mockReturnValue("open");
    stop.mockRejectedValue(new Error("blip"));
    act(() => root.render(null));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => q("job-stop")!.click());
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
    showing.mockReturnValue(true);
    useShowing.mockReturnValue(true);
    linkNow.mockReturnValue("unavailable");
    useLink.mockReturnValue("unavailable");
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await act(async () => {
      vi.advanceTimersByTime(STOP_RETRY_MS);
    });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(takeQueuedStopAttempt(null, working.id)).toBe(1);
  });

  it("records a monotonic stop fence and settled status when a foreground Stop settles after JobCanvas unmounts", async () => {
    const working = await demoJob("weekend-replies");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    let resolveStop!: (r: { job: string; already: boolean }) => void;
    vi.spyOn(getStore().actions, "missionStop").mockImplementation(() => new Promise((yes) => (resolveStop = yes)));
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    act(() => q("job-stop")!.click());
    act(() => root.render(null));
    resolveStop({ job: working.id, already: false });
    await settle();
    expect(getStoppedFence(null, working.id)).toEqual({ at: working.at, rev: working.rev ?? null });
    expect(getStopStatus(null, working.id)).toEqual({ kind: "note", note: "stopped" });
  });
});
