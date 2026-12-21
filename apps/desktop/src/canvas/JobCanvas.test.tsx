// The job canvas (item 325; it was the job page until the redesign), drawn with react-dom/server as smoke.test.tsx draws the
// first screen. The view is drawn from the job the runtime gives it, and the jobs here are the demo runtime's own, started at 10:00 so the canvas's timeline ("Proposed
// 09:10 · You approved 09:14 · Sent 09:14 · Checked 09:20") comes out of its real data.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import type { Job } from "../runtime/mission";
import { MockHost, MockRuntime } from "../runtime/mock";
import { LOADING, type Load } from "../pages/load";
import { JobView, jobQuestion, REDO_IDLE, settledRedo, type JobViewProps, type StopProps } from "./JobCanvas";
import { REPLAY_START, routineFormFor, WRONG_START, type WrongUi } from "../pages/jobActions";
import { ROUTINES_START } from "../pages/routines";
import { withoutTags } from "../withoutTags";

const BOOT = new Date(2026, 10, 22, 10, 0).getTime() / 1000;
const NOW = BOOT * 1000;

async function demoJob(id: string): Promise<Job> {
  const rt = new MockRuntime(new MockHost({ now: () => BOOT }));
  await rt.connect();
  return rt.request("jobs.get", { job: id });
}

const words = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
/** What follows the opening tag that carries `testid`. */
const after = (html: string, testid: string) => html.slice(html.indexOf(`data-testid="${testid}"`)).replace(/^[^>]*>/, "");
const noop = () => {};
/** The opening tag of the element that carries `testid`, whatever order its attributes come in. */
const tagOf = (html: string, testid: string) => html.match(new RegExp(`<[a-z0-9]+[^>]*data-testid="${testid}"[^>]*>`))?.[0] ?? "";

function draw(over: Partial<JobViewProps> & { load: Load<Job> }) {
  setLang("en");
  return renderToString(
    <JobView
      kind="job"
      onKind={noop}
      who="Nam"
      nowMs={NOW}
      onClose={noop}
      onNeeds={noop}
      onPauseAll={noop}
      openStep={null}
      onStep={noop}
      allSteps={false}
      onAllSteps={noop}
      onCopyDraft={noop}
      copyDraft="idle"
      hood
      onHood={noop}
      panel={null}
      onPanel={noop}
      wrong={WRONG_START}
      onWrong={noop}
      onTell={noop}
      onRemember={noop}
      routine={ROUTINES_START}
      onRoutine={noop}
      onAddRoutine={noop}
      routineAdded={false}
      replay={REPLAY_START}
      onReplay={noop}
      onOpenReplay={noop}
      onAsk={async () => true}
      onCopy={noop}
      copy="idle"
      {...over}
    />,
  );
}

afterEach(() => setLang("en"));

describe("the job view while it waits and when it cannot be shown", () => {
  it("says it is loading, in a status the canvas announces, with its close button", () => {
    const html = draw({ load: LOADING });
    expect(html).toContain('data-testid="page-job"');
    expect(html).toMatch(/role="status"[^>]*data-testid="job-loading"|data-testid="job-loading"[^>]*role="status"/);
    expect(words(html)).toContain("Loading the job");
    expect(html).toContain('data-testid="canvas-close"');
    expect(html).not.toContain('data-testid="job-timeline"');
  });

  it("says why when the runtime cannot show a job: its own words, not a made-up job", () => {
    const html = draw({ load: { kind: "unavailable", code: "not_yet", message: "Not yet: Connected mode cannot show this for now. It comes in a later version." } });
    expect(html).toMatch(/role="alert"[^>]*data-testid="job-unavailable"|data-testid="job-unavailable"[^>]*role="alert"/);
    const text = words(html);
    expect(text).toContain("This job cannot be shown");
    expect(text).toContain("Not yet: Connected mode cannot show this for now. It comes in a later version.");
    expect(html).toContain('data-testid="canvas-close"');
    expect(html).not.toContain('data-testid="job-timeline"');
    expect(html).not.toContain('data-testid="job-hood"');
  });
});

describe("a job that is done: the owner's side", () => {
  it("opens with the job's title and the owner's goal, who does it, and the timeline", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    expect(html).toMatch(/<h2[^>]*>Replies about overdue invoices<\/h2>/);
    expect(words(html)).toContain("Nam");
    expect(words(html)).toContain("Reply to clients whose invoices are overdue.");
    expect(words(after(html, "job-timeline"))).toMatch(/^ *Proposed 09:10 You approved 09:14 Sent 09:14 Checked 09:20/);
    // the last step is the one coloured for where the job stands
    expect(html).toMatch(/<span class="tag ok">Checked 09:20<\/span>/);
    expect(html).toMatch(/<span class="tag">Proposed 09:10<\/span>/);
  });

  it("says what happened, and who it went to with how each message stands", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    const text = words(html);
    expect(text).toContain("Nam found 3 clients whose invoices were more than 2 weeks overdue");
    expect(text).toContain("All three were delivered and two have been read.");
    expect(text).toMatch(/Sent to 3 people/);
    expect(text).toMatch(/P Ploy Read M Mint Read T Tee Delivered/);
    expect(html).toMatch(/<span class="tag ok">Read<\/span>/);
    expect(html).toMatch(/<span class="tag">Delivered<\/span>/);
  });

  it("shows what it cost in baht from integer satang, and how long it took", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    const text = words(html);
    expect(text).toMatch(/Cost ฿1\.20/);
    expect(text).toMatch(/Took 40 seconds/);
    expect(html).not.toMatch(/฿1\.2\b(?!0)/);
  });

  it("offers the three actions: Something was wrong, Do this whenever invoices are overdue, and Ask about this job", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    expect(html).toMatch(/<button[^>]*data-testid="job-wrong"[^>]*>Something was wrong<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="job-again"[^>]*>Do this whenever invoices are overdue<\/button>/);
    // the chat's own box (item 306), named for the job, with the chat's Send: not a second form with its own input and button
    expect(html).toContain('data-testid="job-ask-box"');
    expect(html).toMatch(/<textarea[^>]*placeholder="Ask about this job"/);
    expect(html).toMatch(/<button[^>]*class="send"[^>]*data-testid="send"/);
    expect(html).not.toContain('id="job-follow"');
    expect(html).not.toContain('data-testid="job-ask-send"');
  });

  it("shows why the last question did not go, under the box that keeps its words", async () => {
    const value = await demoJob("late-parcels");
    expect(draw({ load: { kind: "ready", value } })).not.toContain('data-testid="job-ask-error"');
    const html = draw({ load: { kind: "ready", value }, askError: "Not yet: Connected mode only reads for now." });
    expect(html).toMatch(/role="alert"[^>]*data-testid="job-ask-error"[^>]*>Not sent · Not yet: Connected mode only reads for now\./);
  });

  it("puts the question to the member who did the job, in the owner's language, naming the job", async () => {
    expect(jobQuestion("Replies about overdue invoices", "Why Tuesday?")).toBe("About “Replies about overdue invoices”: Why Tuesday?");
    expect(jobQuestion("Replies about overdue invoices", "  Why Tuesday?  ")).toBe("About “Replies about overdue invoices”: Why Tuesday?");
    setLang("zh");
    expect(jobQuestion("给晚到包裹的回复", "为什么是周二？")).toContain("给晚到包裹的回复");
  });

  it("opens no panel until one is pressed, and says which one is open", async () => {
    const value = await demoJob("late-parcels");
    const shut = draw({ load: { kind: "ready", value } });
    expect(shut).not.toContain('data-testid="job-wrong-panel"');
    expect(shut).not.toContain('data-testid="job-again-panel"');
    expect(shut).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-testid="job-wrong"/);
    expect(draw({ load: { kind: "ready", value }, panel: "wrong" })).toMatch(/<button[^>]*aria-expanded="true"[^>]*data-testid="job-wrong"/);
  });
});

describe("Something was wrong", () => {
  const open = (wrong: Partial<WrongUi>) => async () => draw({ load: { kind: "ready", value: await demoJob("late-parcels") }, panel: "wrong", wrong: { ...WRONG_START, ...wrong } });

  it("asks what was wrong, says the words go to the member with the job and teach nothing on their own, and sends only with words", async () => {
    const html = await open({})();
    expect(html).toMatch(/<label[^>]*for="job-wrong-text"[^>]*>What was wrong\?<\/label>/);
    expect(words(html)).toContain("Your words go to Nam with this job. The team learns nothing from them unless you say so.");
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""[^>]*data-testid="job-wrong-send"[^>]*>Tell Nam<\/button>/);
    expect(await open({ text: "Tuesday was wrong" })()).toMatch(/<button type="submit"(?![^>]*disabled)[^>]*data-testid="job-wrong-send"/);
    // nothing is offered for the team before the member has the words
    expect(html).not.toContain('data-testid="job-remember-offer"');
  });

  it("once the member has the words, offers them to the team in words the owner can change, with Not now beside Remember", async () => {
    const html = await open({ text: "Tuesday was wrong", sent: "Tuesday was wrong", keep: "Late parcels arrive on Wednesday" })();
    expect(html).toMatch(/role="status"[^>]*data-testid="job-wrong-sent"[^>]*>Nam has your words, with this job\./);
    expect(html).toContain('data-testid="job-remember-offer"');
    expect(html).toMatch(/<input[^>]*data-testid="job-remember-text"[^>]*value="Late parcels arrive on Wednesday"/);
    expect(words(html)).toContain("Should the team remember this from now on?");
    expect(words(html)).toContain("Nothing is kept unless you press Remember");
    expect(html).toMatch(/data-testid="job-remember"[^>]*>Remember<\/button>/);
    expect(html).toMatch(/data-testid="job-remember-no"[^>]*>Not now<\/button>/);
    expect(html).not.toContain('data-testid="job-wrong-text"');
  });

  it("says it was remembered, and offers nothing more after Not now", async () => {
    expect(words(await open({ sent: "x", keep: "x", kept: "remembered" })())).toContain("Remembered. You can correct or forget it in Customize.");
    const declined = await open({ sent: "x", keep: "x", kept: "declined" })();
    expect(declined).not.toContain('data-testid="job-remember-offer"');
    expect(declined).not.toContain('data-testid="job-remembered"');
  });

  it("shows why a step did not go, keeping the owner's words", async () => {
    const html = await open({ text: "Tuesday was wrong", error: "This is already known." })();
    expect(html).toMatch(/role="alert"[^>]*data-testid="job-wrong-error"[^>]*>This is already known\./);
    expect(html).toContain("Tuesday was wrong");
  });
});

describe("Do this whenever", () => {
  it("is Customize's own New routine form, filled in from the job, saying the press starts nothing and a reply asks first", async () => {
    const value = await demoJob("late-parcels");
    const html = draw({ load: { kind: "ready", value }, panel: "again", routine: { ...ROUTINES_START, form: routineFormFor(value) } });
    expect(html).toContain('data-testid="job-again-panel"');
    expect(html).toContain('data-testid="routine-form"');
    expect(html).toContain('value="When invoices are overdue: Reply to clients whose invoices are overdue."');
    expect(html).toMatch(/<option value="reply" selected="">/);
    expect(html).toContain('data-testid="routine-asks"');
    expect(words(html)).toContain("Pressing here starts nothing: it runs at the time you choose, and anything that replies or sends asks you first.");
    expect(html).toContain('data-testid="routine-add"');
  });

  it("says a routine was added, and shows a refusal in the runtime's words", async () => {
    const value = await demoJob("late-parcels");
    expect(words(draw({ load: { kind: "ready", value }, routineAdded: true }))).toContain("Added to your routines.");
    expect(draw({ load: { kind: "ready", value }, routine: { ...ROUTINES_START, error: "Not yet: Connected mode cannot." } })).toMatch(/role="alert"[^>]*data-testid="job-again-error"[^>]*>Not yet: Connected mode cannot\./);
  });
});

describe("Replay as a test", () => {
  it("says it sends nothing, holds still while on its way, then offers the test run, or says why not", async () => {
    const value = await demoJob("late-parcels");
    expect(tagOf(draw({ load: { kind: "ready", value } }), "job-replay")).toContain('title="Does the job again as drafts. Nothing is sent to anyone."');
    // busy, the kit's button stays in reach and refuses the press itself, saying so
    expect(tagOf(draw({ load: { kind: "ready", value }, replay: { busy: true, made: null, error: null } }), "job-replay")).toContain('aria-disabled="true"');
    // a finished job also offers it in the canvas's header, beside Something was wrong
    expect(tagOf(draw({ load: { kind: "ready", value } }), "canvas-replay")).toContain("<button");
    const made = draw({ load: { kind: "ready", value }, replay: { busy: false, made: { id: "late-parcels-test-1", title: "Test run" }, error: null } });
    expect(words(made)).toContain("A test run is ready. It wrote drafts and sent nothing.");
    expect(made).toMatch(/data-testid="job-replay-open"[^>]*>Open the test run<\/button>/);
    expect(draw({ load: { kind: "ready", value }, replay: { busy: false, made: null, error: "Paused." } })).toMatch(/role="alert"[^>]*data-testid="job-replay-error"[^>]*>Paused\./);
  });
});

describe("a job's depth for developers", () => {
  it("is under the hood, for developers, with what it is", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    const text = words(html);
    expect(html).toMatch(/aria-label="Under the hood"/);
    expect(text).toContain("Under the hood");
    expect(text).toContain("For developers");
    expect(text).toContain("The same job, step by step: every tool call, model and cost.");
    expect(html).toMatch(/<button[^>]*aria-expanded="true"[^>]*data-testid="job-hood"[^>]*>Close the hood<\/button>/);
  });

  it("is one row per step with its tool, what it found, how long it took and its cost, and a total", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    expect(html.split('data-testid="job-trace-row"').length - 1).toBe(6);
    const text = words(html);
    expect(text).toMatch(/invoices\.list overdue > 14 days, 3 found 0\.8 s/);
    expect(text).toMatch(/calendar\.check × 3 new due day: Friday 1\.9 s/);
    expect(text).toMatch(/draft_reply claude-sonnet-5-5, 1,412 tokens 31 s ฿0\.98/);
    expect(text).toMatch(/approval\.wait allow once, by you 4 min/);
    expect(text).toMatch(/email\.send × 3 3 accepted 1\.1 s/);
    expect(text).toMatch(/verify\.delivery 3 of 3 delivered 5\.0 s ฿0\.22 pass/);
    expect(text).toMatch(/Total 1,964 tokens ฿1\.20/);
    // the top of the page and the total under the hood are the same figure
    expect(text).toMatch(/Cost ฿1\.20/);
  });

  it("copies the trace and offers a replay as a test, and says how the copy went", async () => {
    const value = await demoJob("late-parcels");
    const html = draw({ load: { kind: "ready", value } });
    expect(html).toMatch(/<button[^>]*data-testid="job-copy"[^>]*>Copy trace<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="job-replay"[^>]*>Replay as a test<\/button>/);
    expect(words(draw({ load: { kind: "ready", value }, copy: "done" }))).toContain("Copied");
    expect(draw({ load: { kind: "ready", value }, copy: "failed" })).toMatch(/role="alert"[^>]*>Could not copy/);
    expect(words(html)).not.toContain("Copied");
  });

  it("can be closed, leaving the owner's side alone", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") }, hood: false });
    expect(html).not.toContain('aria-label="Under the hood"');
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-testid="job-hood"[^>]*>Open the hood<\/button>/);
    expect(words(html)).toContain("Reply to clients whose invoices are overdue.");
  });
});

describe("a job that is still going, and ones that sent nothing", () => {
  it("says Working with no time, shows what has not gone out yet as waiting, and leaves out how long it took", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") } });
    const text = words(html);
    expect(html).toMatch(/<span class="tag run">Working<\/span>/);
    expect(text).toContain("Going to 3 people");
    expect(html).toMatch(/<span class="tag">Waiting<\/span>/);
    expect(text).not.toContain("Took");
    expect(text).toMatch(/Cost ฿0\.45/);
  });

  it("leaves out Sent to when it wrote to nobody, and still offers Turn into routine on an eligible finished job without a repeat rule", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("daily-summary") }, who: "Ton" });
    const text = words(html);
    expect(text).not.toContain("Sent to");
    expect(text).not.toContain("Going to");
    expect(html).toMatch(/<button[^>]*data-testid="job-again"[^>]*>Turn into routine<\/button>/);
    expect(html).toContain('data-testid="job-wrong"');
    expect(text).toContain("It went only to you.");
  });

  it("says a proposal waits for the owner, leaves out Turn into routine, and names the day when the job began on another day", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("teaser-post") }, who: "Pim" });
    expect(html).toMatch(/<span class="tag warn">Proposed \d\d:\d\d<\/span>/);
    expect(html).not.toContain('data-testid="job-again"');
    expect(words(html)).toContain("Yesterday");
  });
});

describe("Stop on a job that is running", () => {
  const stop = (over: Partial<StopProps> = {}): StopProps => ({ onStop: noop, stopping: false, note: null, error: null, ...over });

  it("shows a failed Stop and Pause everyone even when the job cannot be shown, but not while a retry is armed", () => {
    const load = { kind: "unavailable", code: "not_found", message: "gone" } as const;
    const failed = draw({ load, stop: stop({ error: "down" }) });
    expect(failed).toContain('data-testid="job-stop-error"');
    expect(failed).toContain('data-testid="canvas-pause-all"');
    const retrying = draw({ load, stop: stop({ error: "down", retrying: true }) });
    expect(retrying).not.toContain('data-testid="job-stop-error"');
    expect(draw({ load })).not.toContain('data-testid="job-stop-error"');
  });

  it("draws Stop beside the job's actions while it works, for an owner, and nothing for a job that is done", async () => {
    const running = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") }, stop: stop() });
    expect(tagOf(running, "job-stop")).toMatch(/^<button/);
    expect(words(after(running, "job-stop"))).toMatch(/^ *Stop /);
    expect(tagOf(running, "job-stop")).not.toContain("disabled");
    const done = draw({ load: { kind: "ready", value: await demoJob("late-parcels") }, stop: stop() });
    expect(done).not.toContain('data-testid="job-stop"');
  });

  it("draws no Stop where the page is given none (a shop the person only helps at), even for a running job", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") } });
    expect(html).not.toContain('data-testid="job-stop"');
  });

  it("says Stopping… and holds the button until the runtime answers", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") }, stop: stop({ stopping: true }) });
    expect(tagOf(html, "job-stop")).toContain('aria-busy="true"');
    expect(tagOf(html, "job-stop")).toContain('aria-disabled="true"');
    expect(words(html)).toContain("Stopping…");
  });

  it("says Stopped by you once it stopped, and It had already stopped when the job had, on the cancelled job the read shows", async () => {
    const job = await demoJob("weekend-replies");
    const cancelled = { ...job, stage: "cancelled" as const };
    const stopped = draw({ load: { kind: "ready", value: cancelled }, stop: stop({ note: "stopped" }) });
    expect(words(after(stopped, "job-stop-note"))).toMatch(/^Stopped by you/);
    expect(stopped).not.toContain('data-testid="job-stop"');
    expect(words(after(draw({ load: { kind: "ready", value: cancelled }, stop: stop({ note: "already" }) }), "job-stop-note"))).toMatch(/^It had already stopped/);
  });

  it("shows the runtime's own words in an alert when the stop did not go, and keeps Stop for another try", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") }, stop: stop({ error: "No reply from the API. Checking whether it stopped." }) });
    expect(tagOf(html, "job-stop-status")).toContain('role="status"');
    expect(tagOf(html, "job-stop-error")).not.toContain('role="alert"');
    // The polite region is mounted empty before any error, so a later error is announced; the banner sits inside it.
    const quiet = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") }, stop: stop() });
    expect(quiet).toMatch(/data-testid="job-stop-status"[^>]*><\/div>/);
    // On the unavailable frame the Stop error is also a polite status, so only the unavailable message is an alert.
    const off = draw({ load: { kind: "unavailable", code: "not_found", message: "Gone." }, stop: stop({ error: "No reply." }) });
    expect(tagOf(off, "job-stop-status")).toContain('role="status"');
    expect(off).toMatch(/data-testid="job-stop-status"[^>]*><div[^>]*data-testid="job-stop-error"/);
    // and with no error the unavailable frame also keeps the empty region mounted
    expect(draw({ load: { kind: "unavailable", code: "not_found", message: "Gone." } })).toMatch(/data-testid="job-stop-status"[^>]*><\/div>/);
    expect((off.match(/role="alert"/g) ?? []).length).toBe(1);
    expect(words(after(html, "job-stop-error"))).toMatch(/^ *Couldn't stop it\. No reply from the API/);
    // and Pause everyone is offered, on the Team page, for a job that will not stop
    expect(html).toContain('data-testid="canvas-pause-all"');
    expect(html).toContain('data-testid="job-stop"');
  });
});

describe("Do it again with a note (item 238g)", () => {
  it("is offered only on a job whose view says so: never on Practice's demo jobs", async () => {
    const value = await demoJob("late-parcels");
    expect(draw({ load: { kind: "ready", value }, redo: REDO_IDLE })).not.toContain('data-testid="job-redo"');
    const html = draw({ load: { kind: "ready", value: { ...value, redo: true } }, redo: REDO_IDLE });
    expect(html).toMatch(/<button[^>]*data-testid="job-redo"[^>]*>Do it again<\/button>/);
    expect(html).not.toContain('data-testid="job-redo-note"');
  });

  it("opens a note box that sends once there are words, and cannot be sent again while the member works", async () => {
    const value = { ...(await demoJob("late-parcels")), redo: true };
    const empty = draw({ load: { kind: "ready", value }, redo: { ...REDO_IDLE, open: true } });
    expect(empty).toMatch(/<input[^>]*placeholder="What should be different\?"[^>]*data-testid="job-redo-note"/);
    expect(empty).toMatch(/<button type="submit"[^>]*disabled=""[^>]*data-testid="job-redo-send"/);
    expect(draw({ load: { kind: "ready", value }, redo: { open: true, note: "Shorter", state: "idle" } }))
      .toMatch(/<button type="submit"(?![^>]*disabled)[^>]*data-testid="job-redo-send"/);
    const going = draw({ load: { kind: "ready", value }, redo: { open: true, note: "Shorter", state: "going" } });
    expect(going).toMatch(/<button type="submit"[^>]*disabled=""[^>]*data-testid="job-redo-send"/);
    expect(going).toMatch(/<input[^>]*disabled=""[^>]*data-testid="job-redo-note"/);
    expect(words(after(going, "job-redo-going"))).toContain("Asking Nam to do it again…");
  });

  it("says when the new draft is in, and why a redo did not go, keeping the note", async () => {
    const value = { ...(await demoJob("late-parcels")), redo: true };
    expect(words(after(draw({ load: { kind: "ready", value }, redo: { ...REDO_IDLE, state: "done" } }), "job-redo-done")))
      .toContain("Nam did it again. The new draft is above.");
    const failed = draw({ load: { kind: "ready", value }, redo: { open: true, note: "Shorter", state: "failed", message: "Stop the job first." } });
    expect(failed).toContain('value="Shorter"');
    expect(failed).toMatch(/role="alert"[^>]*data-testid="job-redo-error"[^>]*>Stop the job first\./);
  });
});

describe("a redo that settles after the page moved to another job", () => {
  it("is applied to the job it was sent for and dropped for any other", () => {
    const failed = { open: true, note: "Shorter", state: "failed" as const, message: "Ton could not do it" };
    expect(settledRedo(REDO_IDLE, "job-a", "job-a", failed)).toBe(failed);
    const current = { open: true, note: "", state: "idle" as const };
    expect(settledRedo(current, "job-a", "job-b", failed)).toBe(current);
  });
});

describe("what a press does", () => {
  /** Every element of the tree the view returns that carries `testid`, reading through the components it names to their
   *  children, as CustomizePage.test.tsx reads its forms' handlers. */
  function byTestId(node: ReactNode, testid: string): ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap((n) => byTestId(n, testid));
    if (!isValidElement(node)) return [];
    const props = node.props as Record<string, unknown>;
    // the kit's Button takes its test id as `testId`
    const own = props["data-testid"] === testid || props.testId === testid ? [node as ReactElement<Record<string, unknown>>] : [];
    return [...own, ...byTestId(props.children as ReactNode, testid), ...byTestId(props.acts as ReactNode, testid)];
  }

  it("opens the panel and nothing more: no correction is told, nothing remembered, no routine added and nothing replayed", async () => {
    setLang("en");
    const value = await demoJob("late-parcels");
    const onPanel = vi.fn();
    const others = { onTell: vi.fn(), onRemember: vi.fn(), onAddRoutine: vi.fn(), onReplay: vi.fn(), onRoutine: vi.fn() };
    const props: JobViewProps = {
      load: { kind: "ready", value }, kind: "job", onKind: noop, who: "Nam", nowMs: NOW, onClose: noop, onNeeds: noop, onPauseAll: noop,
      openStep: null, onStep: noop, allSteps: false, onAllSteps: noop, onCopyDraft: noop, copyDraft: "idle", hood: true, onHood: noop, panel: null, onPanel,
      wrong: WRONG_START, onWrong: noop, routine: ROUTINES_START, routineAdded: false, replay: REPLAY_START, onOpenReplay: noop,
      onAsk: async () => true, onCopy: noop, copy: "idle", ...others,
    };
    const tree = JobView(props);
    for (const [testid, panel] of [["job-again", "again"], ["job-wrong", "wrong"]] as const) {
      const [button] = byTestId(tree, testid);
      (button.props.onClick as () => void)();
      expect(onPanel).toHaveBeenLastCalledWith(panel);
    }
    // pressed again, an open panel closes
    const [openWrong] = byTestId(JobView({ ...props, panel: "wrong" }), "job-wrong");
    (openWrong.props.onClick as () => void)();
    expect(onPanel).toHaveBeenLastCalledWith(null);
    for (const [name, fn] of Object.entries(others)) expect(fn, name).not.toHaveBeenCalled();
  });
});

describe("the canvas's header (item 325)", () => {
  it("says where the job stands in a tag: Working with Stop while it works, Done with the controls that follow once it ended", async () => {
    const stop: StopProps = { onStop: noop, stopping: false, note: null, error: null };
    const running = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") }, stop });
    expect(tagOf(running, "canvas-tag")).toContain('data-tone="work"');
    expect(words(after(running, "canvas-tag"))).toMatch(/^ *Working/);
    // while it works there is nothing to do again or replay yet
    expect(running).not.toContain('data-testid="canvas-replay"');
    const done = draw({ load: { kind: "ready", value: { ...(await demoJob("late-parcels")), redo: true } }, redo: REDO_IDLE, stop });
    expect(tagOf(done, "canvas-tag")).toContain('data-tone="ok"');
    expect(words(after(done, "canvas-tag"))).toMatch(/^ *Done/);
    for (const id of ["job-redo", "job-wrong", "canvas-replay"]) expect(done, id).toContain(`data-testid="${id}"`);
    expect(done).not.toContain('data-testid="job-stop"');
  });

  it("says Waiting for you for a job that waits on the owner, and Stopped for one that was stopped", async () => {
    const waiting = draw({ load: { kind: "ready", value: await demoJob("teaser-post") }, who: "Pim" });
    expect(words(after(waiting, "canvas-tag"))).toMatch(/^ *Waiting for you/);
    const stopped = draw({ load: { kind: "ready", value: { ...(await demoJob("weekend-replies")), stage: "cancelled" } } });
    expect(words(after(stopped, "canvas-tag"))).toMatch(/^ *Stopped/);
  });

  it("is closed by its own button, named Close", async () => {
    const onClose = vi.fn();
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") }, onClose });
    expect(tagOf(html, "canvas-close")).toContain('aria-label="Close"');
  });
});

describe("the job's steps on the canvas", () => {
  it("is an ordered list in which each step reads its state first, done ticked and the one under way current", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") } });
    expect(html).toContain('<ol class="cv-steps" data-testid="canvas-steps">');
    const states = [...html.matchAll(/data-state="([a-z]+)" data-testid="canvas-step"/g)].map((m) => m[1]);
    expect(states).toEqual(["done", "done", "current"]);
    expect(words(html)).toContain("Done: 3 clients asked about project dates");
    expect(words(html)).toContain("Now: 1 of 3 accepted");
    // the step under way is announced politely, and nothing else is
    expect(words(after(html, "canvas-live"))).toMatch(/^Now: 1 of 3 accepted/);
    expect(tagOf(html, "canvas-live")).toContain('aria-live="polite"');
  });

  it("opens a step in place to say how long it took and what it cost, and says which one is open", async () => {
    const value = await demoJob("late-parcels");
    const shut = draw({ load: { kind: "ready", value } });
    expect(shut).not.toContain('data-testid="canvas-step-more"');
    const open = draw({ load: { kind: "ready", value }, openStep: 2 });
    expect(words(after(open, "canvas-step-more"))).toMatch(/^Took 31 s · Cost ฿0\.98/);
    expect(open.match(/aria-expanded="true"[^>]*class="cv-steph"|class="cv-steph"[^>]*aria-expanded="true"/g)).toHaveLength(1);
  });

  it("says Getting started… for a job with no steps yet, and keeps an empty list for nothing", async () => {
    const html = draw({ load: { kind: "ready", value: { ...(await demoJob("weekend-replies")), trace: [] } } });
    expect(words(after(html, "canvas-starting"))).toMatch(/^Getting started…/);
    expect(html).not.toContain('data-testid="canvas-steps"');
  });

  it("says a step under way for 30 seconds is slow, without alarm", async () => {
    const job = await demoJob("weekend-replies");
    const slow = { ...job, trace: job.trace.map((s) => (s.result === "running" ? { ...s, ms: 45_000 } : s)) };
    expect(words(after(draw({ load: { kind: "ready", value: slow } }), "canvas-slow"))).toMatch(/^Taking longer than usual\./);
    expect(draw({ load: { kind: "ready", value: job } })).not.toContain('data-testid="canvas-slow"');
  });

  it("strikes the step a stop cut short, red for a failed one with its reason", async () => {
    const job = await demoJob("weekend-replies");
    const stopped = draw({ load: { kind: "ready", value: { ...job, stage: "cancelled" } } });
    expect(stopped).toContain('data-state="stopped"');
    expect(words(stopped)).toContain("Stopped: 1 of 3 accepted");
    const failed = { ...job, stage: "failed" as const, trace: [{ ...job.trace[0], found: "failed: budget", result: "fail" as const }] };
    expect(words(draw({ load: { kind: "ready", value: failed } }))).toContain("Failed: failed: budget");
  });

  it("folds a long job's finished steps into a count with Show", async () => {
    const job = await demoJob("weekend-replies");
    const many = { ...job, trace: [...Array.from({ length: 14 }, (_, i) => ({ ...job.trace[0], found: `step ${i}` })), job.trace[2]] };
    const html = draw({ load: { kind: "ready", value: many } });
    expect(words(html)).toContain("14 steps done Show");
    expect(html.split('data-testid="canvas-step"').length - 1).toBe(1);
    expect(draw({ load: { kind: "ready", value: many }, allSteps: true }).split('data-testid="canvas-step"').length - 1).toBe(15);
  });

  it("ends a job that waits on the owner with that wait, pointing to the request in Needs you and never answering it here", async () => {
    const onNeeds = vi.fn();
    const html = draw({ load: { kind: "ready", value: await demoJob("teaser-post") }, who: "Pim", onNeeds });
    expect(html).toContain('data-state="waiting"');
    expect(words(html)).toContain("Waiting for you: Waiting for your yes");
    expect(words(after(html, "canvas-needs"))).toContain("The request is in Needs you. Nothing goes out until you answer it.");
    expect(words(after(html, "canvas-open-needs"))).toMatch(/^ *Open the request/);
  });

  it("says it is offline and will catch up, and keeps the job as it was read", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") }, offline: true });
    expect(words(after(html, "canvas-offline"))).toMatch(/^Offline\. Nam keeps working; this view will catch up\./);
    expect(html).toContain('data-testid="canvas-steps"');
    expect(draw({ load: { kind: "ready", value: await demoJob("weekend-replies") } })).not.toContain('data-testid="canvas-offline"');
  });
});

describe("a draft on the canvas", () => {
  it("leads with the words the member wrote, at reading size, with Copy, and says nothing goes out from here", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("teaser-post") }, kind: "draft", who: "Pim" });
    expect(words(after(html, "canvas-draft"))).toMatch(/^ *The spring portfolio is almost here\. Join the list to see it first/);
    expect(words(html)).toContain("Pim's draft");
    expect(words(after(html, "canvas-draft-note"))).toMatch(/^Nothing goes out from here\. Anything Pim sends or posts asks you first\./);
    expect(html).toContain('data-testid="canvas-copy-draft"');
    // the post waits for the owner's yes, which is answered in Needs you, not here: no Post or Send button of the canvas's own
    expect(html).toContain('data-testid="canvas-open-needs"');
    expect(words(html)).not.toMatch(/\bPost\b|\bSend\b/);
    // the steps are a press away, and the draft view draws none of them, nor the routine to keep or the developers' depth
    expect(html).toContain('data-testid="canvas-see-steps"');
    expect(html).not.toContain('data-testid="canvas-steps"');
    expect(html).not.toContain('data-testid="job-hood"');
    expect(html).not.toContain('data-testid="job-hoodpanel"');
    const lateDraft = draw({ load: { kind: "ready", value: { ...(await demoJob("late-parcels")), draft: "x" } }, kind: "draft" });
    expect(lateDraft).not.toContain('data-testid="job-again"');
  });

  it("says when it was copied or why it could not be, and when a job wrote no draft", async () => {
    const value = await demoJob("teaser-post");
    expect(words(after(draw({ load: { kind: "ready", value }, kind: "draft", copyDraft: "done" }), "canvas-copy-draft"))).toMatch(/^ *Copied/);
    expect(words(after(draw({ load: { kind: "ready", value }, kind: "draft", copyDraft: "failed" }), "canvas-copy-failed"))).toMatch(/^Select the text to copy/);
    const none = draw({ load: { kind: "ready", value: await demoJob("late-parcels") }, kind: "draft" });
    expect(words(after(none, "canvas-no-draft"))).toMatch(/^This job has no draft\./);
    expect(none).not.toContain('data-testid="canvas-copy-draft"');
  });

  it("keeps a single line break inside a paragraph, as Copy gives it, and parts paragraphs at a blank line", async () => {
    const value = { ...(await demoJob("teaser-post")), draft: "Sale today\nfrom 10:00\n\nSee you" };
    const html = after(draw({ load: { kind: "ready", value }, kind: "draft" }), "canvas-draft");
    expect(html).toMatch(/^<p>Sale today\nfrom 10:00<\/p><p>See you<\/p>/);
    // the stylesheet draws that break as a break, not as a space
    const css = readFileSync(new URL("./canvas.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.cv-draft p \{\s*white-space: pre-wrap;/);
  });

  it("offers Read the draft on the steps of a job that wrote one, and not on one that did not", async () => {
    expect(draw({ load: { kind: "ready", value: await demoJob("teaser-post") } })).toContain('data-testid="canvas-see-draft"');
    expect(draw({ load: { kind: "ready", value: await demoJob("late-parcels") } })).not.toContain('data-testid="canvas-see-draft"');
  });
});

describe("the canvas's remaining features (item 325b)", () => {
  it("renders planned upcoming steps hollow with dashed rules and Next screen-reader state", async () => {
    const job = { ...(await demoJob("weekend-replies")), plannedSteps: ["Send follow-up", "Verify delivery"] };
    const html = draw({ load: { kind: "ready", value: job } });
    expect(html).toContain('data-state="planned"');
    expect(html).toContain('class="cv-steph cv-step-planned"');
    expect(words(html)).toContain("Next: Send follow-up");
    expect(words(html)).toContain("Next: Verify delivery");
    const css = readFileSync(new URL("./canvas.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.cv-step\[data-state="planned"\]\s*\{[^}]*border-style:\s*dashed/);
    expect(css).toMatch(/\.cv-step\[data-state="planned"\]\s+\.cv-mark\s*\{[^}]*background:\s*transparent/);
  });

  it("renders the Replay step-by-step scrubber with step names in aria-valuetext and optional saw snapshot", async () => {
    const base = await demoJob("late-parcels");
    const value: Job = {
      ...base,
      trace: base.trace.map((step, i) => (i === 1 ? { ...step, saw: "Checked 3 client calendars for Friday." } : step)),
    };
    const html = draw({ load: { kind: "ready", value }, scrubber: 1, onScrubber: noop });
    expect(html).toContain('data-testid="canvas-scrubber"');
    expect(words(after(html, "canvas-scrubber-note"))).toMatch(/^Replay changes nothing\./);
    expect(words(after(html, "canvas-scrubber-count"))).toMatch(/^Step 2 of 6/);
    const slider = tagOf(html, "canvas-scrubber-slider");
    expect(slider).toContain('type="range"');
    expect(slider).toContain('aria-valuemin="1"');
    expect(slider).toContain('aria-valuemax="6"');
    expect(slider).toContain('aria-valuenow="2"');
    expect(slider).toContain('aria-valuetext="Step 2 of 6: new due day: Friday"');
    expect(words(after(html, "canvas-scrubber-saw"))).toMatch(/^Checked 3 client calendars for Friday\./);
    expect(html).toContain('data-scrub="current"');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('data-scrub="after"');
  });

  it("renders queued offline Stop, Trying again retrying banner, and Esc twice prompt", async () => {
    const working = await demoJob("weekend-replies");
    const queued = draw({
      load: { kind: "ready", value: working },
      offline: true,
      stop: { onStop: noop, stopping: false, note: null, error: null, queued: true, onUnqueue: noop },
    });
    expect(words(after(queued, "job-stop-queued"))).toMatch(/^ *Stop is kept and will be sent the moment you're back\./);
    expect(tagOf(queued, "job-stop")).toContain("disabled");
    expect(queued).toContain('data-testid="canvas-stop-unqueue"');

    const retrying = draw({
      load: { kind: "ready", value: working },
      stop: { onStop: noop, stopping: false, note: null, error: "old error hidden while retrying", retrying: true },
    });
    expect(words(after(retrying, "job-stop-retrying"))).toMatch(/^Couldn't stop it\. Trying again…/);
    expect(retrying).not.toContain('data-testid="job-stop-error"');

    const armed = draw({
      load: { kind: "ready", value: working },
      stop: { onStop: noop, stopping: false, note: null, error: null, escArmed: true },
    });
    expect(words(after(armed, "canvas-esc-stop"))).toMatch(/^Press Esc again to stop\./);
  });
});
