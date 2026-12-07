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

  it("reads the layout when the question's thread opens, not when it was sent (CodeRabbit on #615)", async () => {
    const job = await demoJob("late-parcels");
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(job);
    const thread = vi.spyOn(getStore().actions, "newThreadWith");
    for (const [before, after] of [[false, true], [true, false]] as const) {
      let open: (id: string | null) => void = () => {};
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
        open("t1");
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
    let open: (id: string | null) => void = () => {};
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
      open("t1");
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(getStore().getSnapshot().ui.canvas).not.toBeNull();
    thread.mockReset();
  });

  it("keeps the correction form and its focus when a routine save settles after Something was wrong was reopened", async () => {
    let finish: (v: unknown) => void = () => {};
    vi.spyOn(getStore().actions, "routineCreate").mockImplementation(() => new Promise((yes) => (finish = yes)) as never);
    await sentWrong(await demoJob("late-parcels"));
    act(() => q("job-remember-no")!.click());
    act(() => q("job-again")!.click());
    act(() => q("routine-add")!.click());
    // the routine is still being saved when the owner opens Something was wrong again
    act(() => q("job-wrong")!.click());
    q("job-wrong-text")!.focus();
    await act(async () => {
      finish({ routine: { id: "rt-1", name: "x" } });
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(q("job-wrong-text")).not.toBeNull();
    expect(document.activeElement).toBe(q("job-wrong-text"));
  });

  it("moves no focus when the canvas that saved a routine is gone before the save settles", async () => {
    let finish: (v: unknown) => void = () => {};
    const create = vi.spyOn(getStore().actions, "routineCreate").mockImplementation(() => new Promise((yes) => (finish = yes)) as never);
    refresh();
    await mount(await demoJob("late-parcels"));
    act(() => q("job-again")!.click());
    act(() => q("routine-add")!.click());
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
});
