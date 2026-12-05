// The job view, drawn with react-dom/server as smoke.test.tsx draws the first screen. The view is drawn from the job the
// runtime gives it, and the jobs here are the demo runtime's own, started at 10:00 so the canvas's timeline ("Proposed
// 09:10 · You approved 09:14 · Sent 09:14 · Checked 09:20") comes out of its real data.
import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import type { Job } from "../runtime/mission";
import { MockHost, MockRuntime } from "../runtime/mock";
import { LOADING, type Load } from "./load";
import { JobView, jobQuestion, REDO_IDLE, settledRedo, type JobViewProps, type StopProps } from "./JobPage";
import { REPLAY_START, routineFormFor, WRONG_START, type WrongUi } from "./jobActions";
import { ROUTINES_START } from "./routines";

const BOOT = new Date(2026, 10, 22, 10, 0).getTime() / 1000;
const NOW = BOOT * 1000;

async function demoJob(id: string): Promise<Job> {
  const rt = new MockRuntime(new MockHost({ now: () => BOOT }));
  await rt.connect();
  return rt.request("jobs.get", { job: id });
}

const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
/** What follows the opening tag that carries `testid`. */
const after = (html: string, testid: string) => html.slice(html.indexOf(`data-testid="${testid}"`)).replace(/^[^>]*>/, "");
const noop = () => {};

function draw(over: Partial<JobViewProps> & { load: Load<Job> }) {
  setLang("en");
  return renderToString(
    <JobView
      who="Nam"
      nowMs={NOW}
      onBack={noop}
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
      ask=""
      onAsk={noop}
      onSubmitAsk={noop}
      onCopy={noop}
      copy="idle"
      {...over}
    />,
  );
}

afterEach(() => setLang("en"));

describe("the job view while it waits and when it cannot be shown", () => {
  it("says it is loading, in a status the page announces, with a way back", () => {
    const html = draw({ load: LOADING });
    expect(html).toContain('data-testid="page-job"');
    expect(html).toMatch(/role="status"[^>]*data-testid="job-loading"|data-testid="job-loading"[^>]*role="status"/);
    expect(words(html)).toContain("Loading the job");
    expect(html).toContain('data-testid="page-back"');
    expect(html).not.toContain('data-testid="job-timeline"');
  });

  it("says why when the runtime cannot show a job: its own words, not a made-up job", () => {
    const html = draw({ load: { kind: "unavailable", code: "not_yet", message: "Not yet: Connected mode cannot show this for now. It comes in a later version." } });
    expect(html).toMatch(/role="alert"[^>]*data-testid="job-unavailable"|data-testid="job-unavailable"[^>]*role="alert"/);
    const text = words(html);
    expect(text).toContain("This job cannot be shown");
    expect(text).toContain("Not yet: Connected mode cannot show this for now. It comes in a later version.");
    expect(html).toContain('data-testid="page-back"');
    expect(html).not.toContain('data-testid="job-timeline"');
    expect(html).not.toContain('data-testid="job-hood"');
  });
});

describe("a job that is done: the owner's side", () => {
  it("opens with the job's title and the owner's goal, who does it, and the timeline", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    expect(html).toMatch(/<h1[^>]*>Replies about late parcels<\/h1>/);
    expect(words(html)).toContain("Nam");
    expect(words(html)).toContain("Reply to customers whose parcels are late.");
    expect(words(after(html, "job-timeline"))).toMatch(/^ *Proposed 09:10 You approved 09:14 Sent 09:14 Checked 09:20/);
    // the last step is the one coloured for where the job stands
    expect(html).toMatch(/<span class="tag ok">Checked 09:20<\/span>/);
    expect(html).toMatch(/<span class="tag">Proposed 09:10<\/span>/);
  });

  it("says what happened, and who it went to with how each message stands", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    const text = words(html);
    expect(text).toContain("Nam found 3 customers whose parcels were more than 2 days late");
    expect(text).toContain("All three were delivered and two have been read.");
    expect(text).toMatch(/Sent to 3 customers/);
    expect(text).toMatch(/P Khun Ploy Read M Khun Mint Read T Khun Tee Delivered/);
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

  it("offers the three actions: Something was wrong, Do this whenever parcels are late, and Ask about this job", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("late-parcels") } });
    expect(html).toMatch(/<button[^>]*data-testid="job-wrong"[^>]*>Something was wrong<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="job-again"[^>]*>Do this whenever parcels are late<\/button>/);
    expect(html).toMatch(/<label[^>]*for="job-follow"[^>]*>Ask about this job<\/label>/);
    expect(html).toMatch(/<input[^>]*id="job-follow"[^>]*placeholder="Ask about this job"[^>]*data-testid="job-ask"/);
    expect(html).toMatch(/<button type="submit"[^>]*aria-label="Send"[^>]*disabled=""[^>]*data-testid="job-ask-send"/);
  });

  it("lets the question be sent once there are words to send, and keeps the words with why the last one did not go", async () => {
    const value = await demoJob("late-parcels");
    expect(draw({ load: { kind: "ready", value }, ask: "Why Tuesday?" })).toMatch(/<button type="submit"[^>]*aria-label="Send"(?![^>]*disabled)[^>]*data-testid="job-ask-send"/);
    const html = draw({ load: { kind: "ready", value }, ask: "Why Tuesday?", askError: "Not yet: Connected mode only reads for now." });
    expect(html).toContain('value="Why Tuesday?"');
    expect(html).toMatch(/role="alert"[^>]*data-testid="job-ask-error"[^>]*>Not sent · Not yet: Connected mode only reads for now\./);
  });

  it("puts the question to the member who did the job, in the owner's language, naming the job", async () => {
    expect(jobQuestion("Replies about late parcels", "Why Tuesday?")).toBe("About “Replies about late parcels”: Why Tuesday?");
    expect(jobQuestion("Replies about late parcels", "  Why Tuesday?  ")).toBe("About “Replies about late parcels”: Why Tuesday?");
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
    expect(html).toContain('value="When parcels are late: Reply to customers whose parcels are late."');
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
    expect(draw({ load: { kind: "ready", value } })).toMatch(/<button[^>]*title="Does the job again as drafts\. Nothing is sent to anyone\."[^>]*data-testid="job-replay"/);
    expect(draw({ load: { kind: "ready", value }, replay: { busy: true, made: null, error: null } })).toMatch(/<button[^>]*disabled=""[^>]*data-testid="job-replay"/);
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
    expect(text).toMatch(/shopee\.list_orders late > 2 days, 3 found 0\.8 s/);
    expect(text).toMatch(/carrier\.track × 3 new arrival: Tuesday 1\.9 s/);
    expect(text).toMatch(/draft_reply demo-standard, 1,412 tokens 31 s ฿0\.98/);
    expect(text).toMatch(/approval\.wait allow once, by you 4 min/);
    expect(text).toMatch(/line\.send × 3 3 accepted 1\.1 s/);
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
    expect(words(html)).toContain("Reply to customers whose parcels are late.");
  });
});

describe("a job that is still going, and ones that sent nothing", () => {
  it("says Working with no time, shows what has not gone out yet as waiting, and leaves out how long it took", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") } });
    const text = words(html);
    expect(html).toMatch(/<span class="tag run">Working<\/span>/);
    expect(text).toContain("Going to 3 customers");
    expect(html).toMatch(/<span class="tag">Waiting<\/span>/);
    expect(text).not.toContain("Took");
    expect(text).toMatch(/Cost ฿0\.45/);
  });

  it("leaves out Sent to when it wrote to nobody, and Do this whenever when there is no rule to keep", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("daily-summary") }, who: "Ton" });
    const text = words(html);
    expect(text).not.toContain("Sent to");
    expect(text).not.toContain("Going to");
    expect(html).not.toContain('data-testid="job-again"');
    expect(html).toContain('data-testid="job-wrong"');
    expect(text).toContain("It went only to you.");
  });

  it("says a proposal waits for the owner, and names the day when the job began on another day", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("teaser-post") }, who: "Pim" });
    expect(html).toMatch(/<span class="tag warn">Proposed \d\d:\d\d<\/span>/);
    expect(words(html)).toContain("Yesterday");
  });
});

describe("Stop on a job that is running", () => {
  const stop = (over: Partial<StopProps> = {}): StopProps => ({ onStop: noop, stopping: false, note: null, error: null, ...over });

  it("draws Stop beside the job's actions while it works, for an owner, and nothing for a job that is done", async () => {
    const running = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") }, stop: stop() });
    expect(running).toMatch(/<button[^>]*data-testid="job-stop"[^>]*>Stop<\/button>/);
    expect(running).not.toMatch(/data-testid="job-stop"[^>]*disabled|disabled[^>]*data-testid="job-stop"/);
    const done = draw({ load: { kind: "ready", value: await demoJob("late-parcels") }, stop: stop() });
    expect(done).not.toContain('data-testid="job-stop"');
  });

  it("draws no Stop where the page is given none (a shop the person only helps at), even for a running job", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") } });
    expect(html).not.toContain('data-testid="job-stop"');
  });

  it("says Stopping… and holds the button until the runtime answers", async () => {
    const html = draw({ load: { kind: "ready", value: await demoJob("weekend-replies") }, stop: stop({ stopping: true }) });
    expect(html).toMatch(/data-testid="job-stop"[^>]*disabled|disabled[^>]*data-testid="job-stop"/);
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
    expect(html).toMatch(/role="alert"[^>]*data-testid="job-stop-error"|data-testid="job-stop-error"[^>]*role="alert"/);
    expect(words(after(html, "job-stop-error"))).toMatch(/^No reply from the API/);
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
    const own = props["data-testid"] === testid ? [node as ReactElement<Record<string, unknown>>] : [];
    return [...own, ...byTestId(props.children as ReactNode, testid), ...byTestId(props.acts as ReactNode, testid)];
  }

  it("opens the panel and nothing more: no correction is told, nothing remembered, no routine added and nothing replayed", async () => {
    setLang("en");
    const value = await demoJob("late-parcels");
    const onPanel = vi.fn();
    const others = { onTell: vi.fn(), onRemember: vi.fn(), onAddRoutine: vi.fn(), onReplay: vi.fn(), onRoutine: vi.fn() };
    const props: JobViewProps = {
      load: { kind: "ready", value }, who: "Nam", nowMs: NOW, onBack: noop, hood: true, onHood: noop, panel: null, onPanel,
      wrong: WRONG_START, onWrong: noop, routine: ROUTINES_START, routineAdded: false, replay: REPLAY_START, onOpenReplay: noop,
      ask: "", onAsk: noop, onSubmitAsk: noop, onCopy: noop, copy: "idle", ...others,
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
