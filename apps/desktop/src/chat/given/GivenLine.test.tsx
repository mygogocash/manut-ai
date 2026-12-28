// @vitest-environment jsdom
// The line where a request was given to a member of the team (item 383c3a), as a chat draws it: who was asked, how the work stands now, and
// what the person can do from there. It is drawn by the Timeline over the app's own store, with the jobs and the Stops answered by the test.
// What it says of each stage is given.test.ts's; here it is where that comes from, when it is read again, what a press does, what is said
// aloud, and where the keyboard goes as a button leaves.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { OFFLINE_AFTER_MS } from "../../app/connection";
import { getStoppedFence, isStopQueued, resetStopQueue, setStopStatus } from "../../canvas/stopQueue";
import { STOP_RETRY_MS, StopSender } from "../../canvas/stopSender";
import { setLang } from "../../i18n";
import type { Bot, ChatOpenResult } from "../../lib/protocol";
import { activeSpecialistOrigin, clearAllSpecialistPaths, returnToSource } from "../../pages/specialistPath";
import * as runtime from "../../runtime";
import * as link from "../../runtime/link";
import type { JobRow, JobStage } from "../../runtime/mission";
import { getStore, type Actions } from "../../state/store";
import { Timeline } from "../parts/Timeline";
import { clearJump } from "../parts/jump";
import { GIVEN_REREAD_MS, STARTING_MS, WATCHED_MS } from "./given";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 26, 9, 0);
const S = NOW / 1000;
const CHAT = "fold:buddy:cht-1";
const JOB = "worker-task-1";
const bot = (name: string, display_name: string): Bot => ({ name, display_name, description: "", is_default: name === "buddy", model: "m", provider: "", status: "online", running: false, paused: false });
const TEAM = [bot("buddy", "Manut"), bot("nam", "Nam"), bot("ton", "Ton")];
const manut: Bot = { ...TEAM[0], name: CHAT };

type Row = ChatOpenResult["messages"][number];
const asked = (n: number, text: string): Row => ({ id: `m${n}`, role: "user", text, ts: S - 100 + n });
/** Manut's message `n`, which gave `job` to `member`, `ago` seconds before now. */
const given = (n: number, job = JOB, member = "nam", ago = 30): Row => ({ id: `m${n}`, role: "assistant", text: "", ts: S - ago, job: { id: job, draft: false }, given: { kind: "reply", member } });
const row = (stage: JobStage, over: Partial<JobRow> = {}): JobRow => ({ id: JOB, title: "Replies", bot: "nam", stage, at: S - 19, ...over });

let host: HTMLElement;
let root: Root;
/** The jobs that the runtime lists, or a read of them that the test answers itself. */
let list: () => Promise<{ jobs: JobRow[] }>;
let reads: MockInstance<Actions["missionJobs"]>;
let stop: MockInstance<Actions["missionStop"]>;
const dispatch: ReturnType<typeof getStore>["dispatch"] = (a) => getStore().dispatch(a);
const state = () => getStore().getState();
const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
const pass = async (ms: number) => {
  await act(async () => void vi.advanceTimersByTime(ms));
  await settle();
};
const lists = (...jobs: JobRow[]) => {
  list = async () => ({ jobs });
};
/** The runtime says that a member changed, which is when the list is read again. */
const changes = async () => {
  act(() => dispatch({ type: "bots", bots: [...TEAM] }));
  await settle();
};
const conn = (status: "open" | "closed") => act(() => dispatch({ type: "conn", status }));
const open = (messages: Row[]) => act(() => dispatch({ type: "chat.opened", bot: CHAT, res: { session_id: "cht-1", messages, running: false, model: "m", provider: "", reasoning: "" }, now: NOW }));
const draw = async (shown = true) => {
  act(() =>
    root.render(
      <>
        <StopSender />
        {shown && <Timeline bot={manut} />}
      </>,
    ),
  );
  await settle();
};
/** Opens the chat with one line in it, over the jobs listed so far. */
const start = async (...jobs: JobRow[]) => {
  lists(...jobs);
  open([asked(1, "Reply to the customer who waits"), given(2)]);
  await draw();
};
const el = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const words = (id: string) => el(id)?.textContent ?? null;
const press = async (id: string) => {
  const button = el(id)!;
  button.focus();
  act(() => button.click());
  await settle();
};
/** A control's name as it is read out: its own words, or those of what it says it is named by. */
const nameOf = (id: string) =>
  (el(id)!.getAttribute("aria-labelledby") ?? "")
    .split(" ")
    .map((x) => {
      const at = document.getElementById(x)!.cloneNode(true) as HTMLElement;
      for (const hidden of at.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      return at.textContent;
    })
    .join(" ");
const focused = () => document.activeElement?.getAttribute("data-testid") ?? null;
const heard = () => [...el("answer-said")!.querySelectorAll("p")].map((p) => p.textContent);

beforeEach(() => {
  setLang("en");
  vi.useFakeTimers({ now: NOW });
  resetStopQueue();
  clearAllSpecialistPaths();
  clearJump();
  lists();
  reads = vi.spyOn(getStore().actions, "missionJobs").mockImplementation(() => list());
  stop = vi.spyOn(getStore().actions, "missionStop").mockImplementation(async (job) => ({ job, already: false }));
  dispatch({ type: "conn", status: "open" });
  dispatch({ type: "bots", bots: TEAM });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  // jsdom has none: the test that needs it brings its own
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  resetStopQueue();
  clearAllSpecialistPaths();
  clearJump();
  getStore().actions.closeCanvas();
  dispatch({ type: "ui.page", page: "home" });
  dispatch({ type: "chat.forget", bot: CHAT });
  dispatch({ type: "shops", list: [], current: null, left: [] });
  dispatch({ type: "bots", bots: [] });
  dispatch({ type: "conn", status: "open" });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("who was asked", () => {
  it("is told in the place of an answer, with the member's page a press away and the way back to this line", async () => {
    await start(row("working"));
    expect(words("given-to")).toBe("Manut gave this to Nam");
    const scroller = el("timeline")!;
    scroller.scrollTop = 40;
    await press("given-who");
    expect(state().ui).toMatchObject({ view: "team", memberOpen: { bot: "nam" } });
    expect(activeSpecialistOrigin(null)).toMatchObject({ sourceChat: CHAT, sourceLabel: "Manut", messageId: "m2", jobId: JOB, signedMemberId: "nam", signedMemberName: "Nam", scrollTop: 40 });
  });

  it("is in view and has the keyboard when the person comes back from there, and is left alone when they came another way", async () => {
    const shown: (string | undefined)[] = [];
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      shown.push(this.dataset.row);
    };
    await start(row("working"));
    el("timeline")!.scrollTop = 40;
    await press("given-who");
    await draw(false);
    act(() => returnToSource(activeSpecialistOrigin(null)!, () => {}));
    await draw();
    expect(focused()).toBe("given-who");
    expect(shown).toEqual(["m2"]);
    expect(el("timeline")!.scrollTop).toBe(40);
    (document.activeElement as HTMLElement).blur();
    await draw(false);
    await draw();
    expect(focused()).toBeNull();
    expect(shown).toEqual(["m2"]);
  });

  it("is still named once they are off the team, by the name they are known by", async () => {
    lists();
    open([asked(1, "Post this"), given(2, JOB, "pim"), asked(3, "And this"), given(4, "j4", "constructor")]);
    await draw();
    expect([...host.querySelectorAll('[data-testid="given-to"]')].map((p) => p.textContent)).toEqual(["Manut gave this to Pim", "Manut gave this to constructor"]);
  });
});

describe("how the work stands", () => {
  it("is the job as the runtime lists it, with how long it has gone on, second by second", async () => {
    await start(row("working"));
    expect(words("given-says")).toBe("Nam is working on it");
    expect(words("given-time")).toBe("19s");
    await pass(2_000);
    expect(words("given-time")).toBe("21s");
    expect(nameOf("given-way")).toBe("Watch Nam is working on it");
    expect(nameOf("given-stop")).toBe("Stop Nam is working on it");
  });

  it("goes on to the draft with how long it took, by the same button, which opens the draft beside the chat", async () => {
    await start(row("working"));
    const button = el("given-way");
    button!.focus();
    lists(row("drafted", { at: S, tookSeconds: 40 }));
    await changes();
    expect(words("given-says")).toBe("Nam's draft is ready");
    expect(words("given-time")).toBe("Took 40 seconds");
    expect(el("given-way")).toBe(button);
    expect(focused()).toBe("given-way");
    await press("given-way");
    expect(state().ui.canvas).toMatchObject({ kind: "draft", job: JOB });
  });

  it.each([
    ["working", "Watch"],
    ["checked", "See the steps"],
    ["failed", "See why"],
  ] as const)("opens the job from %s with %s", async (stage, says) => {
    await start(row(stage));
    expect(words("given-way")).toBe(says);
    await press("given-way");
    expect(state().ui.canvas).toMatchObject({ kind: "job", job: JOB });
  });

  it("leads to Needs you for a job that waits for the person", async () => {
    await start(row("proposed"));
    expect(words("given-way")).toBe("Look");
    await press("given-way");
    expect(state().ui).toMatchObject({ view: "needs" });
  });

  it("says no more than who was asked for an old job that is not listed any more", async () => {
    lists();
    open([asked(1, "Reply"), given(2, JOB, "nam", STARTING_MS / 1000 + 1)]);
    await draw();
    expect(words("given-to")).toBe("Manut gave this to Nam");
    expect(el("given-now")).toBeNull();
  });

  it("marks what goes with the canvas while that is open on the job, which has Stop and the steps itself, and not for another job's", async () => {
    await start(row("working"));
    expect(el("given-now")!.dataset.beside).toBeUndefined();
    act(() => getStore().actions.openJob("another"));
    expect(el("given-now")!.dataset.beside).toBeUndefined();
    act(() => getStore().actions.openJob(JOB));
    expect(el("given-now")!.dataset.beside).toBe("true");
    act(() => getStore().actions.closeCanvas());
    expect(el("given-now")!.dataset.beside).toBeUndefined();
  });
});

describe("when nobody can see how the work goes", () => {
  it("says so once the connection has been gone for a moment, and what is so again when it is back", async () => {
    await start(row("working"));
    conn("closed");
    await settle();
    // one retry of the connection is not news
    expect(words("given-says")).toBe("Nam is working on it");
    await pass(OFFLINE_AFTER_MS);
    expect(words("given-says")).toBe("Can't see what Nam is doing right now");
    expect(el("given-time")).toBeNull();
    expect(el("given-way")).not.toBeNull();
    lists(row("drafted"));
    conn("open");
    await settle();
    expect(words("given-says")).toBe("Nam's draft is ready");
  });

  it("says so while the service is in trouble and the app shows what it kept, and asks nothing of it meanwhile", async () => {
    vi.spyOn(link, "useShowingCache").mockReturnValue(true);
    vi.spyOn(link, "useLinkState").mockReturnValue("unavailable");
    await start(row("working"));
    expect(words("given-says")).toBe("Can't see what Nam is doing right now");
    await pass(GIVEN_REREAD_MS * 4);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it("says so when the list could not be read, and asks again until it can", async () => {
    await start(row("working", { at: S - WATCHED_MS / 1000 }));
    list = () => Promise.reject({ code: "internal", message: "down" });
    await changes();
    expect(words("given-says")).toBe("Can't see what Nam is doing right now");
    lists(row("working", { at: S - WATCHED_MS / 1000 }));
    await pass(GIVEN_REREAD_MS);
    expect(words("given-says")).toBe("Nam is working on it");
  });
});

describe("reading again", () => {
  it("happens a few seconds after each answer while a job goes on, never over a read that is still out, and stops once it has ended", async () => {
    await start(row("working"));
    expect(reads).toHaveBeenCalledTimes(1);
    await pass(GIVEN_REREAD_MS - 1);
    expect(reads).toHaveBeenCalledTimes(1);
    let answer!: (r: { jobs: JobRow[] }) => void;
    list = () => new Promise((yes) => (answer = yes));
    await pass(1);
    expect(reads).toHaveBeenCalledTimes(2);
    // this one takes long: nothing overtakes it
    await pass(GIVEN_REREAD_MS * 4);
    expect(reads).toHaveBeenCalledTimes(2);
    lists(row("checked"));
    answer({ jobs: [row("working")] });
    await settle();
    await pass(GIVEN_REREAD_MS);
    expect(reads).toHaveBeenCalledTimes(3);
    expect(words("given-says")).toBe("Nam is done");
    await pass(GIVEN_REREAD_MS * 10);
    expect(reads).toHaveBeenCalledTimes(3);
  });

  it("waits while the connection is gone, and is one read for all the lines of a chat", async () => {
    lists(row("working"), row("working", { id: "j4", bot: "ton" }));
    open([asked(1, "Reply"), given(2), asked(3, "And the prices"), given(4, "j4", "ton")]);
    await draw();
    expect([...host.querySelectorAll('[data-testid="given-says"]')].map((p) => p.textContent)).toEqual(["Nam is working on it", "Ton is working on it"]);
    expect(reads).toHaveBeenCalledTimes(1);
    await pass(GIVEN_REREAD_MS);
    expect(reads).toHaveBeenCalledTimes(2);
    conn("closed");
    await pass(GIVEN_REREAD_MS * 4);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("waits for the first answer, however long that takes", async () => {
    let answer!: (r: { jobs: JobRow[] }) => void;
    list = () => new Promise((yes) => (answer = yes));
    open([asked(1, "Reply"), given(2)]);
    await draw();
    await pass(GIVEN_REREAD_MS * 3);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(words("given-says")).toBe("Getting started…");
    answer({ jobs: [row("checked")] });
    await settle();
    expect(words("given-says")).toBe("Nam is done");
  });

  it("is not done for a chat in which nothing was given out", async () => {
    open([asked(1, "Hello"), { id: "m2", role: "assistant", text: "Hello", ts: S }]);
    await draw();
    await changes();
    await pass(GIVEN_REREAD_MS * 3);
    expect(reads).not.toHaveBeenCalled();
  });
});

describe("Stop", () => {
  it("says that it is on its way, then that it was stopped, with the keyboard on those words, and what the list says of it after", async () => {
    await start(row("working"));
    let answer!: (r: { job: string; already: boolean }) => void;
    stop.mockImplementation(() => new Promise((yes) => (answer = yes)));
    await press("given-stop");
    expect(stop.mock.calls).toEqual([[JOB]]);
    expect(el("given-stop")!.getAttribute("aria-busy")).toBe("true");
    expect(nameOf("given-stop")).toBe("Stopping… Nam is working on it");
    expect(el("given-stop-note")).toBeNull();
    expect(focused()).toBe("given-stop");
    await press("given-stop");
    expect(stop).toHaveBeenCalledTimes(1);
    answer({ job: JOB, already: false });
    await settle();
    expect(words("given-says")).toBe("Stopped");
    expect(el("given-stop")).toBeNull();
    expect(focused()).toBe("given-says");
    // a read that is no newer than the Stop does not bring the work back
    await changes();
    expect(words("given-says")).toBe("Stopped");
    expect(heard()).toEqual([]);
    lists(row("cancelled", { at: S, unsent: true, tookSeconds: 19 }));
    await changes();
    expect(words("given-says")).toBe("Stopped. Nothing was sent");
    expect(heard()).toEqual(["Stopped. Nothing was sent"]);
  });

  it("is believed for the job as it was when it was pressed, and not for one started again since", async () => {
    await start(row("working", { rev: 3 }));
    await press("given-stop");
    expect(getStoppedFence(null, JOB)).toEqual({ at: S - 19, rev: 3 });
    expect(words("given-says")).toBe("Stopped");
    lists(row("working", { at: S, rev: 5 }));
    await changes();
    expect(words("given-says")).toBe("Nam is working on it");
    // looked at anew, with the note of that Stop still held
    await draw(false);
    await draw();
    expect(words("given-says")).toBe("Nam is working on it");
  });

  it("says that it had stopped already when it had, and stays so for a person who left the chat and came back before the list knew", async () => {
    await start(row("working"));
    stop.mockResolvedValue({ job: JOB, already: true });
    await press("given-stop");
    expect(words("given-says")).toBe("It had already stopped");
    await draw(false);
    await draw();
    expect(words("given-says")).toBe("It had already stopped");
  });

  it("is kept while the app is out of reach, says so, and is sent once when it is back", async () => {
    await start(row("working"));
    conn("closed");
    await press("given-stop");
    expect(stop).not.toHaveBeenCalled();
    expect(isStopQueued(null, JOB)).toBe(true);
    expect(words("given-stop-note")).toContain("Stop is kept and will be sent the moment you're back.");
    expect(heard()).toEqual(["Stop is kept and will be sent the moment you're back."]);
    expect(nameOf("given-stop")).toContain("Stop queued");
    expect(el("given-stop")!.getAttribute("aria-disabled")).toBe("true");
    // the button that was pressed keeps the keyboard, and pressing it twice takes nothing back
    expect(focused()).toBe("given-stop");
    await press("given-stop");
    expect(isStopQueued(null, JOB)).toBe(true);
    conn("open");
    await settle();
    expect(stop.mock.calls).toEqual([[JOB]]);
    expect(el("given-stop-note")).toBeNull();
  });

  it("can be taken back while it is kept, which gives the keyboard back to Stop", async () => {
    await start(row("working"));
    conn("closed");
    await press("given-stop");
    expect(nameOf("given-unqueue")).toBe("Cancel Stop is kept and will be sent the moment you're back.");
    await press("given-unqueue");
    expect(isStopQueued(null, JOB)).toBe(false);
    expect(el("given-stop-note")).toBeNull();
    expect(focused()).toBe("given-stop");
    // kept again, it is said again, in the same words
    const before = el("answer-said")!.querySelector("p");
    await press("given-stop");
    expect(heard()).toEqual(["Stop is kept and will be sent the moment you're back."]);
    expect(el("answer-said")!.querySelector("p")).not.toBe(before);
    conn("open");
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("is tried once more by itself, then says that it failed, with Pause everyone", async () => {
    await start(row("working"));
    stop.mockRejectedValue({ code: "internal", message: "No answer" });
    await press("given-stop");
    expect(words("given-stop-note")).toBe("Couldn't stop it. Trying again…");
    expect(el("given-stop")!.getAttribute("aria-busy")).toBe("true");
    await pass(STOP_RETRY_MS);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(words("given-stop-note")).toContain("Couldn't stop it. No answer");
    expect(heard()).toEqual(["Couldn't stop it. No answer"]);
    // it goes on, and Stop can be pressed again
    expect(words("given-says")).toBe("Nam is working on it");
    expect(el("given-stop")!.getAttribute("aria-busy")).toBeNull();
    await press("given-pause-all");
    expect(state().ui).toMatchObject({ view: "team" });
    // the job ended by itself meanwhile: there is nothing left that could not be stopped
    lists(row("drafted"));
    await changes();
    expect(words("given-says")).toBe("Nam's draft is ready");
    expect(el("given-stop-note")).toBeNull();
  });

  it("is not offered to a person who may not stop this team's jobs, who can still watch", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("http");
    dispatch({ type: "shops", list: [{ id: "a", name: "A", owner: "Fon", role: "helper" }], current: "a", left: [] });
    await start(row("working"));
    expect(el("given-way")).not.toBeNull();
    expect(el("given-stop")).toBeNull();
  });

  it("moves no keyboard of a person who is elsewhere when a job ends by itself", async () => {
    await start(row("working"));
    const elsewhere = document.createElement("input");
    document.body.append(elsewhere);
    elsewhere.focus();
    lists(row("checked"));
    await changes();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
    // nor from nowhere: a screen reader's own place on the page is not the page's to know
    lists(row("working"));
    await changes();
    expect(focused()).toBeNull();
    lists(row("checked"));
    await changes();
    expect(focused()).toBeNull();
    // nor from a person who was on Stop and has left it since
    lists(row("working"));
    await changes();
    el("given-stop")!.focus();
    el("given-stop")!.blur();
    lists(row("checked"));
    await changes();
    expect(focused()).toBeNull();
    // the one who is on Stop is told where it went
    lists(row("working"));
    await changes();
    el("given-stop")!.focus();
    lists(row("checked"));
    await changes();
    expect(focused()).toBe("given-says");
  });
});

describe("what is said aloud", () => {
  // Item 383c3c: nobody answers a request in words, so without this a person who listens would hear nothing at all of what they sent.
  it("is whom a request went to, with what the chat could not keep of it, once and as soon as that is known", async () => {
    lists();
    open([asked(1, "Good morning")]);
    await draw();
    act(() => dispatch({ type: "local.user", bot: CHAT, id: "local-1", text: "Reply to Mali", now: NOW }));
    await settle();
    expect(words("answer-said")).toBe("");
    const line = { id: "cht-1/m3", role: "assistant" as const, text: "", ts: S, job: { id: JOB, draft: false }, given: { kind: "reply" as const, member: "nam" } };
    act(() => dispatch({ type: "send.ok", bot: CHAT, id: "local-1", now: NOW, given: { line, note: "My team shows the work." } }));
    await settle();
    expect(heard()).toEqual(["Manut gave this to Nam", "My team shows the work."]);
    // the job is listed a moment later, which is no news beside that
    const said = el("answer-said")!.querySelector("p");
    lists(row("working"));
    await changes();
    expect(el("answer-said")!.querySelector("p")).toBe(said);
    // left and opened again, the chat shows the line and says nothing of it
    await draw(false);
    await draw();
    expect(words("given-to")).toBe("Manut gave this to Nam");
    expect(heard()).toEqual([]);
  });

  it("is what changes while the person is there, all of one moment together, and nothing as the chat opens", async () => {
    lists(row("working"), row("working", { id: "j4", bot: "ton" }));
    open([asked(1, "Reply"), given(2), asked(3, "And the prices"), given(4, "j4", "ton")]);
    await draw();
    expect(words("answer-said")).toBe("");
    lists(row("drafted"), row("failed", { id: "j4", bot: "ton" }));
    await changes();
    expect(heard()).toEqual(["Nam's draft is ready", "Ton couldn't finish this"]);
  });

  it("leaves a kept Stop to the canvas while that is open on the job", async () => {
    await start(row("working"));
    act(() => getStore().actions.openJob(JOB));
    conn("closed");
    act(() => setStopStatus(null, JOB, { kind: "error", message: "No answer" }));
    await settle();
    expect(heard()).toEqual([]);
    expect(words("given-stop-note")).toContain("Couldn't stop it. No answer");
  });
});

describe("two workspaces", () => {
  const shops = (current: string) => dispatch({ type: "shops", list: ["a", "b"].map((id) => ({ id, name: id, owner: "Fon", role: "owner" as const })), current, left: [] });

  it("a Stop answered after the person moved on says nothing of the other workspace's job of the same name", async () => {
    shops("a");
    await start(row("working"));
    let answer!: (r: { job: string; already: boolean }) => void;
    stop.mockImplementation(() => new Promise((yes) => (answer = yes)));
    await press("given-stop");
    act(() => shops("b"));
    open([asked(1, "Reply"), given(2)]);
    await settle();
    expect(words("given-says")).toBe("Nam is working on it");
    expect(el("given-stop")!.getAttribute("aria-busy")).toBeNull();
    answer({ job: JOB, already: false });
    await settle();
    expect(words("given-says")).toBe("Nam is working on it");
    expect(getStoppedFence("b", JOB)).toBeNull();
    // Workspace "a"'s confirmed Stop still records its monotonic stop fence under "a" so returning to "a" cannot resurrect it.
    expect(getStoppedFence("a", JOB)).toEqual({ at: S - 19, rev: null });
  });
});
