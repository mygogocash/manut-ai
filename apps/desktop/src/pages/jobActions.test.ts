// The job page's three ways to answer "not yet", without a page: what the member reads, the routine form a job fills in, and how
// Something was wrong moves from the owner's words to the offer to remember them, which only the owner can accept.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoutine, mustAskFirst } from "@manut/routine-rules";
import { setLang, t } from "../i18n";
import { MockHost, MockRuntime } from "../runtime/mock";
import { OpError } from "../runtime/mock/host";
import { createStore } from "../state/store";
import { answerGuard, canMakeRoutine, partialOutcomeLine, rememberStep, replayStep, routineDraftFor, tellStep } from "./jobActions";
import { routineCallsFor, routineDo } from "./routines";
import { correctionText, routineFormFor, WRONG_START, wrongReduce, type WrongAction, type WrongUi } from "./jobActions";
import { formParams, formProblem, FORM_START } from "./routines";

const BOOT = Date.UTC(2026, 10, 22, 3, 0) / 1000;

afterEach(() => setLang("en"));

const run = (actions: WrongAction[], from: WrongUi = WRONG_START) => actions.reduce(wrongReduce, from);

describe("what the member reads", () => {
  it("names the job and holds the owner's words, trimmed, in the owner's language", () => {
    expect(correctionText("Replies about overdue invoices", "  Tuesday was wrong  ")).toBe("Something was wrong with “Replies about overdue invoices”: Tuesday was wrong");
    setLang("ja");
    expect(correctionText("遅れた荷物への返信", "火曜日ではない")).toContain("遅れた荷物への返信");
    expect(t("job.wrongAbout", { title: "x", words: "y" }, "zh")).not.toBe(t("job.wrongAbout", { title: "x", words: "y" }, "en"));
  });
});

describe("the routine a job fills in", () => {
  const late = { goal: "Reply to clients whose invoices are overdue.", again: "invoices are overdue", recipients: [{ name: "Ploy", status: "read" as const }] };

  it("is a reply that asks first when the job wrote to customers, named from the rule and the goal, with the form's own timing", () => {
    const f = routineFormFor(late);
    expect(f.name).toBe("When invoices are overdue: Reply to clients whose invoices are overdue.");
    expect(f.action).toBe("reply");
    expect(mustAskFirst(f.action)).toBe(true);
    expect({ when: f.when, at: f.at }).toEqual({ when: FORM_START.when, at: FORM_START.at });
    // the package itself takes what the form would send, and says it asks first
    expect(formProblem(f)).toBeNull();
    const made = createRoutine({ id: "x", ...formParams(f) });
    expect(made.ok && made.routine.asksFirst).toBe(true);
  });

  it("is a draft for the owner when the job wrote to nobody, named by its goal when it has no rule", () => {
    const f = routineFormFor({ goal: "Summarise yesterday's sales.", again: null, recipients: [] });
    expect(f).toMatchObject({ name: "Summarise yesterday's sales.", action: "draft" });
  });

  it("cuts a long name to the package's 80 characters, so the form is never refused for it", () => {
    const f = routineFormFor({ ...late, goal: "ก".repeat(120) });
    expect([...f.name].length).toBeLessThanOrEqual(80);
    expect(formProblem(f)).toBeNull();
  });

  it("never shares the form's start weekdays, so editing one form does not change the next", () => {
    const f = routineFormFor(late);
    f.weekdays.push(3);
    expect(FORM_START.weekdays).toEqual([1]);
  });
});

describe("Something was wrong, step by step", () => {
  it("offers the owner's words to remember only after the member has them, and they can change them first", () => {
    const typed = run([{ type: "text", text: "  Tuesday was wrong " }]);
    expect(typed.sent).toBeNull();
    const sent = run([{ type: "begin" }, { type: "sent" }], typed);
    expect(sent).toMatchObject({ busy: false, sent: "Tuesday was wrong", keep: "Tuesday was wrong", kept: "open" });
    expect(run([{ type: "keep", text: "Parcels arrive on Wednesday" }], sent).keep).toBe("Parcels arrive on Wednesday");
  });

  it("holds still while a request is on its way, and keeps the words through a refusal", () => {
    const busy = run([{ type: "text", text: "Tuesday" }, { type: "begin" }]);
    expect(run([{ type: "text", text: "changed" }, { type: "begin" }], busy)).toBe(busy);
    const failed = run([{ type: "failed", message: "Not sent" }], busy);
    expect(failed).toMatchObject({ busy: false, text: "Tuesday", error: "Not sent", sent: null });
  });

  it("ends the offer with Remember or Not now, after which the words cannot change", () => {
    const sent = run([{ type: "text", text: "x" }, { type: "begin" }, { type: "sent" }]);
    const kept = run([{ type: "begin" }, { type: "remembered" }], sent);
    expect(kept.kept).toBe("remembered");
    expect(run([{ type: "keep", text: "other" }], kept).keep).toBe("x");
    const no = run([{ type: "declined" }], sent);
    expect(no.kept).toBe("declined");
    expect(run([{ type: "keep", text: "other" }], no).keep).toBe("x");
  });

  it("starts afresh on reset", () => {
    expect(run([{ type: "text", text: "x" }, { type: "reset" }])).toEqual(WRONG_START);
  });
});

describe("the steps, against Practice and a runtime that refuses", () => {
  async function demoStore() {
    const store = createStore(new MockRuntime(new MockHost({ now: () => BOOT })), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    store.actions.firstRunEnd();
    return store.actions;
  }

  it("tells the member in a new thread about the job and stays on the page, and keeps nothing for the team by doing so", async () => {
    const asked: [string, string, boolean | undefined][] = [];
    const actions = {
      sendTo: vi.fn(),
      sendAway: vi.fn(),
      newThreadWith: async (bot: string, first: string, away?: boolean) => {
        asked.push([bot, first, away]);
        return { thread: "thread-1", refused: null };
      },
    };
    expect(await tellStep(actions, { bot: "nam", title: "Replies about overdue invoices" }, "Tuesday was wrong", () => "")).toEqual({ type: "sent" });
    expect(asked).toEqual([["nam", "Something was wrong with “Replies about overdue invoices”: Tuesday was wrong", true]]);
    const refused = { ...actions, newThreadWith: async () => null };
    expect(await tellStep(refused, { bot: "nam", title: "x" }, "y", () => "Nam is paused")).toEqual({ type: "failed", message: "Nam is paused" });
    expect(await tellStep(refused, { bot: "nam", title: "x" }, "y", () => "")).toEqual({ type: "failed", message: t("card.notTaken") });
  });

  // Item 383c3c: the words are half the app's own, about a job already done. Read as a request, they could start that job a second time.
  it("sends the correction as it is, never as a request that Manut may give to a member", async () => {
    const newThreadWith = vi.fn(async (..._call: unknown[]) => ({ thread: "thread-1", refused: null }));
    await tellStep({ sendTo: vi.fn(), sendAway: vi.fn(), newThreadWith }, { bot: "buddy", title: "Replies about overdue invoices" }, "Write them again", () => "");
    expect(newThreadWith.mock.calls).toEqual([["buddy", "Something was wrong with “Replies about overdue invoices”: Write them again", true, {}]]);
  });

  // Over the app's own store, which is what says that a message was not taken: nothing else does, and a stand-in could say it another way.
  it("does not call a correction sent when the thread was made but the message was refused", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => BOOT }));
    const store = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    store.actions.firstRunEnd();
    // the team is paused in between: the thread is made, and Nam takes no message by then
    const make = store.actions.newThread;
    store.actions.newThread = async (...a: Parameters<typeof make>) => {
      const made = await make(...a);
      await rt.request("team.pause", {});
      return made;
    };
    const step = await tellStep(store.actions, { bot: "nam", title: "Replies about overdue invoices" }, "Tuesday was wrong", () => store.getState().lastError ?? "");
    expect(store.getState().threads.nam).toHaveLength(1);
    expect(step).toMatchObject({ type: "failed", message: expect.stringMatching(/paused/i) as string });
  });

  it("does not take another request's failure for its own, once the member has the correction", async () => {
    const sent = { sendTo: vi.fn(), sendAway: vi.fn(), newThreadWith: async () => ({ thread: "thread-1", refused: null }) };
    expect(await tellStep(sent, { bot: "nam", title: "x" }, "y", () => "The jobs could not be read")).toEqual({ type: "sent" });
  });

  it("lets a step apply its answer only while the page still wants it", () => {
    const guard = answerGuard();
    const first = guard.ticket();
    expect(first()).toBe(true);
    guard.next();
    expect(first()).toBe(false);
    const second = guard.ticket();
    expect(second()).toBe(true);
    expect(first()).toBe(false);
  });

  it("remembers only the words the owner chose, confirmed as theirs, and says a repeat in the memory page's words", async () => {
    const actions = await demoStore();
    const before = (await actions.memoryList()).facts.length;
    const shop = (await actions.memoryList()).shop;
    expect(await rememberStep(actions, shop, "  Late parcels arrive on Wednesday ")).toEqual({ type: "remembered" });
    const facts = (await actions.memoryList()).facts;
    expect(facts).toHaveLength(before + 1);
    expect(facts.at(-1)).toMatchObject({ text: "Late parcels arrive on Wednesday", status: "confirmed", source: { kind: "owner" } });
    expect(await rememberStep(actions, shop, "Late parcels arrive on Wednesday")).toEqual({ type: "failed", message: t("memory.refuse.already_known") });
  });

  it("makes the routine the job filled in through Customize's own step, asking first for a reply, and runs nothing", async () => {
    const actions = await demoStore();
    const job = await actions.missionJob("late-parcels");
    const jobsBefore = (await actions.missionJobs()).jobs;
    const listed = await actions.routineList();
    const step = await routineDo(routineCallsFor(actions, listed.shop), [], { what: "save", form: routineFormFor(job) });
    expect(step.action).toEqual({ type: "done", what: "save" });
    expect(step.rows).toHaveLength(1);
    expect(step.rows[0]).toMatchObject({ name: "When invoices are overdue: Reply to clients whose invoices are overdue.", asksFirst: true, enabled: true });
    expect((await actions.routineList()).routines).toHaveLength(listed.routines.length + 1);
    // making it started no job: History is as it was
    expect((await actions.missionJobs()).jobs).toEqual(jobsBefore);
  });

  it("replays a job in Practice as a test job, and says a refusal in the runtime's own words", async () => {
    const actions = await demoStore();
    const made = await replayStep(actions, "late-parcels");
    expect(made).toMatchObject({ busy: false, error: null, made: { title: "Test run: Replies about overdue invoices" } });
    expect(await actions.missionJob(made.made!.id)).toMatchObject({ stage: "drafted", recipients: [] });
    const refusing = { missionReplay: () => Promise.reject(new OpError("not_yet", t("rt.notYet"))) };
    expect(await replayStep(refusing, "task-1")).toEqual({ busy: false, made: null, error: t("rt.notYet") });
  });
});

describe("draft routine eligibility and safe prefill (#1126)", () => {
  it("offers Turn into routine ONLY to the workspace owner on sent, checked, or partly jobs", () => {
    const allowed = ["sent", "checked", "partly"] as const;
    const refused = ["proposed", "approved", "working", "paused", "failed", "cancelled", "drafted", "unconfirmed"] as const;
    for (const stage of allowed) {
      expect(canMakeRoutine({ stage }, true), `owner ${stage}`).toBe(true);
      expect(canMakeRoutine({ stage }, false), `helper ${stage}`).toBe(false);
    }
    for (const stage of refused) {
      expect(canMakeRoutine({ stage }, true), `owner ${stage}`).toBe(false);
      expect(canMakeRoutine({ stage }, false), `helper ${stage}`).toBe(false);
    }
    expect(canMakeRoutine(null, true)).toBe(false);
  });

  it("names partial delivery outcome cleanly for partly jobs and returns null for other stages", () => {
    expect(
      partialOutcomeLine({
        stage: "partly",
        recipients: [
          { name: "A", status: "delivered" },
          { name: "B", status: "read" },
          { name: "C", status: "failed" },
        ],
      }),
    ).toContain("2 of 3 went out");
    expect(partialOutcomeLine({ stage: "checked", recipients: [{ name: "A", status: "read" }] })).toBeNull();
  });

  it("masks secrets BEFORE cutting to 80 code points and prefills only reusable fields (no recipients, draft, files, or ids)", () => {
    // Secret starts at char 70 and crosses the 80-character boundary; redacting after cutting would leak half the key.
    const prefix = "a".repeat(70) + " ";
    const secret = "sk-proj-1234567890abcdefghijklmnop";
    const job = {
      id: "job-secret-99",
      goal: `${prefix}${secret}`,
      again: null,
      bot: "nam",
      recipients: [{ name: "Ploy", status: "delivered" as const }],
      draft: "Private draft message to Ploy",
      files: ["invoice.pdf"],
      approvalId: "ap-123",
      allowanceId: "alw-456",
    };
    const draft = routineDraftFor(job, { teamMembers: ["nam", "pim", "ton"], timeZone: "Asia/Bangkok" });
    expect([...draft.name].length).toBeLessThanOrEqual(80);
    expect(draft.name).not.toContain("sk-proj-");
    expect(draft.name).not.toContain("1234567890");
    expect(draft.action).toBe("reply");
    expect(draft.member).toBe("nam");
    expect(draft.timeZone).toBe("Asia/Bangkok");
    // Only reusable fields exist on the draft object.
    expect(Object.keys(draft).sort()).toEqual(["action", "at", "day", "from", "member", "name", "threshold", "timeZone", "to", "weekdays", "when"]);
    expect(JSON.stringify(draft)).not.toContain("Ploy");
    expect(JSON.stringify(draft)).not.toContain("Private draft message");
    expect(JSON.stringify(draft)).not.toContain("invoice.pdf");
    expect(JSON.stringify(draft)).not.toContain("job-secret-99");
    expect(JSON.stringify(draft)).not.toContain("ap-123");
    expect(JSON.stringify(draft)).not.toContain("alw-456");

    // Member is left unset if removed from the team or unable to perform the picked action.
    expect(routineDraftFor(job, { teamMembers: ["pim", "ton"], timeZone: "Asia/Bangkok" }).member).toBe("");
    expect(routineDraftFor({ ...job, bot: "ton" }, { teamMembers: ["nam", "pim", "ton"], timeZone: "Asia/Bangkok" }).member).toBe("");
  });
});
