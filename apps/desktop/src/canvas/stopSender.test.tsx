// @vitest-environment jsdom
// The Stops that no open canvas sends (item 383c3a): one asked for from a line in a chat, one kept while the app could not reach its
// runtime, and one that was kept in a canvas that has since been closed. The canvas's own Stops, and its hand-over of one, are in
// JobCanvas.live.test.tsx, which draws this sender beside the canvas as the app does.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import * as link from "../runtime/link";
import { getStore } from "../state/store";
import { STOP_MAX_RETRIES, STOP_RETRY_MS, StopSender, askStop, onStopSettled } from "./stopSender";
import { claimStopFlight, getStopStatus, isStopInFlight, isStopQueued, queueStop, resetStopQueue, setStopStatus, useStopInFlight } from "./stopQueue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const JOB = "worker-task-1";
let host: HTMLElement;
let root: Root;
const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
const conn = (status: "open" | "closed") => act(() => getStore().dispatch({ type: "conn", status }));
const stopWith = (answer: () => Promise<{ job: string; already: boolean }>) => vi.spyOn(getStore().actions, "missionStop").mockImplementation(answer);
const stopped = (already = false) => async () => ({ job: JOB, already });

beforeEach(() => {
  setLang("en");
  resetStopQueue();
  vi.useFakeTimers();
  getStore().dispatch({ type: "conn", status: "open" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<StopSender />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetStopQueue();
  getStore().actions.closeCanvas();
  getStore().dispatch({ type: "shops", list: [], current: null, left: [] });
  getStore().dispatch({ type: "conn", status: "open" });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("sends a Stop once, however often it is pressed while it is on its way, and says how it ended to whoever listens", async () => {
  let answer!: (r: { job: string; already: boolean }) => void;
  const stop = stopWith(() => new Promise((yes) => (answer = yes)));
  const heard = vi.fn();
  const off = onStopSettled(heard);
  act(() => askStop(null, JOB));
  act(() => askStop(null, JOB));
  expect(stop.mock.calls).toEqual([[JOB]]);
  expect(isStopInFlight(null, JOB)).toBe(true);
  answer({ job: JOB, already: false });
  await settle();
  expect(getStopStatus(null, JOB)).toEqual({ kind: "note", note: "stopped" });
  expect(isStopInFlight(null, JOB)).toBe(false);
  expect(heard.mock.calls).toEqual([[null]]);
  off();
  // a listener that left hears nothing more
  stopWith(stopped(true));
  act(() => askStop(null, "worker-task-2"));
  await settle();
  expect(getStopStatus(null, "worker-task-2")).toEqual({ kind: "note", note: "already" });
  expect(heard).toHaveBeenCalledTimes(1);
});

it("keeps a Stop that cannot reach the runtime and sends it once when the connection is back, with no canvas open", async () => {
  const stop = stopWith(stopped());
  conn("closed");
  // what an earlier press left is gone, so a kept Stop never stands beside an old error
  setStopStatus(null, JOB, { kind: "error", message: "No" });
  act(() => askStop(null, JOB));
  act(() => askStop(null, JOB));
  expect(stop).not.toHaveBeenCalled();
  expect(isStopQueued(null, JOB)).toBe(true);
  expect(getStopStatus(null, JOB)).toBeNull();
  conn("open");
  await settle();
  expect(stop.mock.calls).toEqual([[JOB]]);
  conn("closed");
  conn("open");
  await settle();
  expect(stop).toHaveBeenCalledTimes(1);
});

it("keeps a Stop while the server answers with errors and only a kept copy is shown, rather than spend its two tries on a refusal", async () => {
  const stop = stopWith(stopped());
  act(() => root.render(null));
  for (const said of ["showingCacheNow", "useShowingCache"] as const) vi.spyOn(link, said).mockReturnValue(true);
  for (const said of ["linkNow", "useLinkState"] as const) vi.spyOn(link, said).mockReturnValue("unavailable");
  act(() => root.render(<StopSender />));
  act(() => askStop(null, JOB));
  await settle();
  expect(stop).not.toHaveBeenCalled();
  expect(isStopQueued(null, JOB)).toBe(true);
  // the server answers again: the sender, drawn with the hooks that say so, sends what was kept
  act(() => root.render(null));
  for (const said of ["showingCacheNow", "useShowingCache"] as const) vi.mocked(link[said]).mockReturnValue(false);
  for (const said of ["linkNow", "useLinkState"] as const) vi.mocked(link[said]).mockReturnValue("open");
  act(() => root.render(<StopSender />));
  await settle();
  expect(stop.mock.calls).toEqual([[JOB]]);
});

it("tries once more after a moment, then says it could not stop it, and never a third time", async () => {
  const stop = stopWith(async () => Promise.reject(new Error("down")));
  act(() => askStop(null, JOB));
  await settle();
  expect(getStopStatus(null, JOB)).toEqual({ kind: "retrying" });
  await act(async () => void vi.advanceTimersByTime(STOP_RETRY_MS));
  await settle();
  expect(stop).toHaveBeenCalledTimes(1 + STOP_MAX_RETRIES);
  expect(getStopStatus(null, JOB)).toMatchObject({ kind: "error" });
  await act(async () => void vi.advanceTimersByTime(STOP_RETRY_MS * 4));
  expect(stop).toHaveBeenCalledTimes(1 + STOP_MAX_RETRIES);
  // the person's next press is a new Stop with its own two tries
  act(() => askStop(null, JOB));
  await settle();
  expect(stop).toHaveBeenCalledTimes(2 + STOP_MAX_RETRIES);
});

it("a press while the second try is waiting is the same Stop, not another one", async () => {
  const stop = stopWith(async () => Promise.reject(new Error("down")));
  act(() => askStop(null, JOB));
  await settle();
  act(() => askStop(null, JOB));
  await settle();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(getStopStatus(null, JOB)).toEqual({ kind: "retrying" });
});

it("sends nothing while the workspace is being switched, nor for a workspace that is not the one open", async () => {
  const stop = stopWith(stopped());
  act(() => getStore().dispatch({ type: "shops.switching", to: "other" }));
  act(() => askStop(null, JOB));
  await settle();
  expect(isStopQueued(null, JOB)).toBe(false);
  act(() => getStore().dispatch({ type: "shops.switching", to: null }));
  act(() => askStop("other", JOB));
  await settle();
  expect(stop).not.toHaveBeenCalled();
  // nothing the person can no longer see is stopped later either
  expect(isStopQueued("other", JOB)).toBe(false);
});

it("leaves the Stop of the job in the open canvas to that canvas, which sends it itself, and takes it up when the canvas closes", async () => {
  const stop = stopWith(stopped());
  act(() => getStore().actions.openJob(JOB));
  act(() => queueStop(null, JOB));
  await settle();
  expect(stop).not.toHaveBeenCalled();
  act(() => getStore().actions.closeCanvas());
  await settle();
  expect(stop.mock.calls).toEqual([[JOB]]);
});

it("sends no kept Stop for a person who only helps at the workspace", async () => {
  const stop = stopWith(stopped());
  act(() => getStore().dispatch({ type: "shops", list: [{ id: "theirs", name: "Theirs", owner: "Noi", role: "helper" }], current: "theirs", left: [] }));
  act(() => queueStop("theirs", JOB));
  await settle();
  expect(stop).not.toHaveBeenCalled();
  expect(isStopQueued("theirs", JOB)).toBe(true);
});

it("tells a screen that draws a job's Stop when a request for it goes out and when it is answered", async () => {
  const shown: boolean[] = [];
  function Probe() {
    shown.push(useStopInFlight(null, JOB));
    return null;
  }
  act(() => root.render(<Probe />));
  let release: (() => void) | null = null;
  act(() => void (release = claimStopFlight(null, JOB)));
  act(() => release?.());
  expect(shown).toEqual([false, true, false]);
});
