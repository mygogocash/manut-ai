// Settings › Workflows (item 77b), drawn with react-dom/server: the switch off at first, why Run now cannot be pressed, a workflow's
// time in its zone, a run waiting on the person, the history's lines, a file that is not a workflow, and the words in every language.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import { pinComputerZone } from "../lib/zone";
import { readFolder } from "./file";
import { WORKFLOW_DEFAULTS } from "./settings";
import { askNewSecret, HandedSecrets, HooksOnlySheet, keptOf, moveKey, stopFailedOf, WorkflowsView, type HookNote, type WorkflowsViewProps } from "./WorkflowsPage";
import { runLine, whenWords } from "./words";
import type { RunRec } from "./history";
import type { HookRoad } from "./hooks";
import type { HookMade } from "./runner";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};
const NOW = Date.UTC(2026, 10, 24, 12, 0);
const nightly = { name: "Nightly tests", project: "/Users/nam/code/shop-site", agent: "claude", steps: ["Run the tests.", "Fix them."], schedule: { kind: "daily", at: "02:00" }, timeZone: "Asia/Bangkok" };
const files = readFolder([
  { name: "nightly.json", text: JSON.stringify(nightly) },
  { name: "broken.json", text: JSON.stringify({ ...nightly, name: "Broken", shedule: 1 }) },
  { name: "linked.json", why: "link" },
]);
const shown = (files[0] as { workflow: { digest: string } }).workflow.digest;
/** `nightly.json` allowed as it is drawn. */
const allowed = { "nightly.json": { digest: shown, project: nightly.project, at: 1 } };
const run = (over: Partial<RunRec>): RunRec => ({ id: "r1", file: "nightly.json", name: "Nightly tests", by: "schedule", at: Date.UTC(2026, 10, 23, 19, 0), steps: 2, reached: 2, state: "done", ...over });

function draw(over: Partial<WorkflowsViewProps> = {}) {
  return renderToString(
    <WorkflowsView
      settings={WORKFLOW_DEFAULTS}
      keptText="50"
      folder={{ path: "/Users/nam/.manut/workflows", state: "ok", more: 0 }}
      files={files}
      runs={[]}
      live={{}}
      waiting={[]}
      refused={{}}
      allowed={{}}
      askAgain={false}
      onAskedAgain={noop}
      agents={[{ id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" } as never]}
      now={NOW}
      onOn={noop}
      onKeptText={noop}
      onKeptSave={noop}
      onShowFolder={noop}
      onRunNow={noop}
      onOpenLane={noop}
      onStopAfter={noop}
      onGoOn={noop}
      isBarred={over.isBarred}
      onAllow={noop}
      onDisallow={noop}
      hooks={{}}
      relayHooks="down"
      unreadableHooks={[]}
      origin="https://dev.manut.xyz"
      hookNotes={{}}
      stopFailed={{}}
      onMakeHook={noop}
      onNewHookSecret={noop}
      onHookShown={noop}
      onStripeSecret={noop}
      onStopHook={noop}
      onHookNoteDone={noop}
      onCopy={noop}
      onOpenSharing={noop}
      hooksOnly={false}
      phonesOn={false}
      onHooksOnly={noop}
      onHooksOnlyOff={noop}
      {...over}
    />,
  );
}

afterEach(() => {
  setLang("en");
  pinComputerZone(null);
});

describe("Settings › Workflows", () => {
  it("offers Edit on a workflow that reads, once the page can open the form (item 271b), and on no file that does not read", () => {
    expect(draw()).not.toContain("workflow-edit");
    const html = draw({ onEditWorkflow: noop });
    expect(html.match(/data-testid="workflow-edit"/g)).toHaveLength(1);
    expect(words(html)).toContain("Edit");
    expect(html).toContain('aria-label="Edit workflow: Nightly tests"');
  });

  it("offers Rename and Delete only when the page can do both, and not while a run is going (item 271c)", () => {
    expect(draw()).not.toContain("workflow-rename");
    expect(draw({ onRenameWorkflow: async () => null })).not.toContain("workflow-delete");
    const html = draw({ onRenameWorkflow: async () => null, onDeleteWorkflow: async () => null });
    expect(html.match(/data-testid="workflow-rename"/g)).toHaveLength(1);
    expect(html.match(/data-testid="workflow-delete"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Rename the file of workflow: Nightly tests"');
    expect(html).toContain('aria-label="Delete the file of workflow: Nightly tests"');
    // neither line is open until its button is pressed
    expect(html).not.toContain("workflow-delete-ask");
    expect(html).not.toContain("workflow-rename-form");
    const on = { ...WORKFLOW_DEFAULTS, on: true };
    const running = { "nightly.json": { run: "r1", session: "s1", step: 0, steps: [] as never } };
    const busy = draw({ onRenameWorkflow: async () => null, onDeleteWorkflow: async () => null, settings: on, live: running, allowed });
    expect(busy).toMatch(/disabled=""[^>]*data-testid="workflow-rename"/);
    expect(busy).toMatch(/disabled=""[^>]*data-testid="workflow-delete"/);
  });

  it("says what a delete or a rename did, once the shell said it was done (item 271c)", () => {
    expect(draw()).not.toContain("workflows-note");
    expect(words(draw({ note: t("wfform.renamed", { from: "a.json", to: "b.json" }) }))).toContain("Renamed a.json to b.json. Read its steps and allow it to run again.");
    expect(words(draw({ note: t("wfform.deleted", { file: "a.json" }) }))).toContain("Deleted a.json.");
    // item 271d: what became of the address is said in plain words, and a relay that could not be reached is never hidden
    expect(t(moveKey("wfform.deleted", "none"), { file: "a.json" })).toBe("Deleted a.json.");
    expect(t(moveKey("wfform.deleted", "stopped"), { file: "a.json" })).toContain("request to stop its webhook address was sent");
    expect(t(moveKey("wfform.deleted", "relay_unreached"), { file: "a.json" })).toContain("relay could not be reached");
    expect(t(moveKey("wfform.renamed", "relay_unreached"), { from: "a.json", to: "b.json" })).toContain("relay could not be reached");
    // the pre-confirmation words promise no relay stop, a late stop is said to depend on hooks being on, and a failed save is never "stopped"
    expect(t("wfform.delete.ask", { file: "a.json" })).toContain("at the relay when it can be reached");
    expect(t(moveKey("wfform.deleted", "relay_unreached"), { file: "a.json" })).toContain("only while webhook addresses are on");
    expect(t(moveKey("wfform.deleted", "unsaved"), { file: "a.json" })).toContain("could not save");
    expect(t(moveKey("wfform.renamed", "unsaved"), { from: "a.json", to: "b.json" })).toContain("could not save");
    expect(t(moveKey("wfform.renamed", "stopped"), { from: "a.json", to: "b.json" })).toContain("request to stop the webhook address made for the old name was sent");
  });

  it("has every delete and rename word in every language, and ja, ko and zh are not the English (item 271c)", () => {
    const keys = ["wfform.rename", "wfform.rename.aria", "wfform.rename.label", "wfform.rename.go", "wfform.rename.note", "wfform.rename.same", "wfform.renamed", "wfform.delete", "wfform.delete.aria", "wfform.delete.ask", "wfform.delete.go", "wfform.delete.keep", "wfform.deleted", "wfform.deleted.hookKept", "wfform.renamed.hookKept", "wfform.move.err.changed", "wfform.move.err.missing", "wfform.move.err.unwritable"] as const;
    for (const l of LANGS) {
      setLang(l);
      for (const k of keys) expect(t(k, { name: "A", file: "a.json", from: "a.json", to: "b.json" }), `${l} ${k}`).not.toBe(k);
    }
  });

  it("says a saved edit has to be allowed again (item 271b)", () => {
    expect(words(draw({ savedFile: "nightly.json", savedEdited: true }))).toContain("Saved changes to nightly.json. Read its steps below and allow it to run again.");
    expect(words(draw({ savedFile: "nightly.json" }))).toContain("Saved as nightly.json.");
  });

  it("starts off, says what turning it on does, and Run now cannot be pressed", () => {
    pinComputerZone("Asia/Bangkok");
    const html = draw();
    const text = words(html);
    expect(html).toMatch(/aria-checked="false"[^>]*data-testid="workflows-on"|data-testid="workflows-on"[^>]*aria-checked="false"/);
    expect(text).toContain("on your own agent and your own plan");
    expect(text).toContain("Only while this app is open and the Mac is awake");
    expect(text).toContain("Kit asks before every change in it, whatever the project's dial says");
    expect(html).toMatch(/disabled=""[^>]*data-testid="workflow-run-now"/);
    // the workflow with its agent, project, steps and time, and no next run while off
    expect(text).toContain("Nightly tests");
    expect(text).toContain("Claude Code · shop-site · 2 steps");
    expect(text).toContain("Every day at 02:00");
    expect(text).not.toContain("Next:");
  });

  it("says the next run once on, and names the zone when it is not this computer's", () => {
    pinComputerZone("Europe/London");
    const text = words(draw({ settings: { ...WORKFLOW_DEFAULTS, on: true }, allowed }));
    expect(text).toContain("Every day at 02:00 (Bangkok time) · Next:");
    expect(text).not.toContain("disabled");
  });

  it("lists a file that is not a workflow with its reason, never as a code", () => {
    const text = words(draw());
    expect(text).toContain("broken.json It has a field this app does not know: shedule.");
    expect(text).toContain("linked.json It is a link, so it is not read.");
  });

  it("shows a run waiting on the person, with Open lane and Stop after this step", () => {
    const live = { "nightly.json": { run: "r9", session: "s4", step: 1, steps: [{ kind: "say" as const, text: "a" }, { kind: "say" as const, text: "b" }] } };
    const html = draw({ settings: { ...WORKFLOW_DEFAULTS, on: true }, live, waiting: ["nightly.json"], allowed });
    expect(words(html)).toContain("Waiting for you at step 2 of 2: Kit asks on its card.");
    expect(html).toContain('data-testid="workflow-open-lane"');
    expect(html).toContain('data-testid="workflow-stop-after"');
    expect(html).toMatch(/disabled=""[^>]*data-testid="workflow-run-now"/);
    const stopping = words(draw({ settings: { ...WORKFLOW_DEFAULTS, on: true }, live: { "nightly.json": { ...live["nightly.json"], stopAfter: "person" as const } } }));
    expect(stopping).toContain("Running step 2 of 2");
    expect(stopping).toContain("Stops after this step");
  });

  it("draws the history, newest first, each run with how it ended and why", () => {
    pinComputerZone("Asia/Bangkok");
    const runs = [run({ id: "r3", state: "skipped", reached: 0, why: "closed" }), run({ id: "r2", state: "failed", reached: 1, why: "turn", detail: "2 tests failed" }), run({ id: "r1" })];
    const text = words(draw({ runs }));
    expect(text).toContain("24 Nov, 02:00 · Skipped · The app was not open.");
    expect(text).toContain("Failed · step 1 of 2 · A step failed. 2 tests failed");
    expect(text).toContain("Done · step 2 of 2");
  });

  it("offers Go on from the next step on the newest run that stopped because its step had asked, in every language (item 272b)", () => {
    const asked = run({ id: "r5", state: "stopped", why: "resume_asked", steps: 3, reached: 2, session: "s1", digest: shown, done: 1 });
    const on = { ...WORKFLOW_DEFAULTS, on: true };
    expect(draw({ settings: on, runs: [asked], allowed })).toContain('data-testid="workflow-go-on"');
    // not on an older run, not while Workflows is off, not for another ending
    expect(draw({ settings: on, runs: [run({ id: "r6" }), asked], allowed })).not.toContain('data-testid="workflow-go-on"');
    expect(draw({ runs: [asked], allowed })).not.toContain('data-testid="workflow-go-on"');
    expect(draw({ settings: on, runs: [{ ...asked, why: "person" }], allowed })).not.toContain('data-testid="workflow-go-on"');
    // not for a run of other text than the one allowed now, nor for a run the runner will refuse (barred)
    expect(draw({ settings: on, runs: [{ ...asked, digest: "b".repeat(64) }], allowed })).not.toContain('data-testid="workflow-go-on"');
    expect(draw({ settings: on, runs: [asked], allowed, isBarred: (id) => id === "r5" })).not.toContain('data-testid="workflow-go-on"');
    for (const l of LANGS) {
      setLang(l);
      expect(words(draw({ settings: on, runs: [asked], allowed })), l).toContain(words(t("wf.goOn")));
    }
  });

  it("says why Run now did not start, and what the folder is when it is not there", () => {
    expect(words(draw({ refused: { "nightly.json": "running" } }))).toContain("It is already running.");
    expect(words(draw({ files: [], folder: { path: "/x", state: "missing", more: 0 } }))).toContain("There is no workflows folder yet. Show folder makes it.");
    expect(words(draw({ files: [] }))).toContain(t("wf.none"));
  });

  describe("what the person allows (item 91)", () => {
    const on = { ...WORKFLOW_DEFAULTS, on: true };
    const card = (html: string, file = "nightly.json") => html.slice(html.indexOf(`data-file="${file}"`));
    const runNowDisabled = (html: string) => /disabled=""[^>]*data-testid="workflow-run-now"/.test(card(html));

    it("shows every step's text in full, in order, with the project's whole folder and the agent: nothing cut", () => {
      const long = `Read the failing tests.\nThen ${"fix one at a time and run it again. ".repeat(100).trim()}`;
      const wf = { ...nightly, steps: ["Run the tests.", long, "Push nothing."] };
      const html = draw({ files: readFolder([{ name: "nightly.json", text: JSON.stringify(wf) }]) });
      const steps = [...html.matchAll(/data-testid="workflow-step"[^>]*>([^<]*)</g)].map((m) => m[1]);
      expect(steps).toEqual(["Run the tests.", long, "Push nothing."]);
      expect(html).toMatch(/data-testid="workflow-project"[^>]*>\/Users\/nam\/code\/shop-site</);
      expect(words(card(html))).toContain("Agent Claude Code");
    });

    it("a workflow never allowed says so, opens its steps with Allow under them, and Run now cannot be pressed even while on", () => {
      const html = draw({ settings: on });
      expect(words(card(html))).toContain("Not allowed to run yet. Read its steps under Steps and project, then allow it.");
      expect(card(html)).toMatch(/aria-expanded="true"[^>]*data-testid="workflow-look"/);
      expect(card(html)).not.toMatch(/hidden=""[^>]*data-testid="workflow-steps"/);
      expect(card(html)).toContain('data-testid="workflow-allow"');
      expect(words(card(html))).toContain("Allow this workflow to run");
      expect(runNowDisabled(html)).toBe(true);
    });

    it("a file changed since it was allowed says so in the person's words, offers Allow again, and cannot be run", () => {
      const html = draw({ settings: on, allowed: { "nightly.json": { ...allowed["nightly.json"], digest: "f".repeat(64) } } });
      expect(words(card(html))).toContain("This workflow's file changed. Look at it again.");
      expect(card(html)).toContain('data-testid="workflow-allow"');
      expect(runNowDisabled(html)).toBe(true);
      // an allowance of another file allows nothing here
      expect(runNowDisabled(draw({ settings: on, allowed: { "other.json": allowed["nightly.json"] } }))).toBe(true);
    });

    it("an allowed workflow can be run while on, keeps its steps closed until opened, and offers Stop allowing", () => {
      const html = draw({ settings: on, allowed });
      expect(runNowDisabled(html)).toBe(false);
      expect(card(html)).not.toContain('data-testid="workflow-standing"');
      expect(card(html)).toMatch(/aria-expanded="false"[^>]*data-testid="workflow-look"/);
      expect(card(html)).toMatch(/hidden=""[^>]*data-testid="workflow-steps"/);
      expect(card(html)).toContain('data-testid="workflow-disallow"');
      // the switch is still the master switch
      expect(runNowDisabled(draw({ allowed }))).toBe(true);
    });

    it("says why a run did not start, whichever way it was asked for, without saying the standing twice", () => {
      expect(words(draw({ settings: on, allowed, refused: { "nightly.json": "changed" } }))).toContain("This workflow's file changed. Look at it again.");
      const twice = words(card(draw({ settings: on, refused: { "nightly.json": "not_allowed" } })));
      expect(twice.split("Not allowed to run yet").length - 1).toBe(1);
      expect(twice).not.toContain("It was not allowed to run yet.");
    });

    it("says why its project was refused, at Allow or before a run, and why a run had no lane", () => {
      const said = (why: string) => words(card(draw({ settings: on, refused: { "nightly.json": why as never } })));
      expect(said("too_broad")).toContain("Its project is the home folder, the top of a disk, or a folder that holds the home folder or this app's folder.");
      expect(said("not_repo")).toContain("Its project is not the top folder of a git repository.");
      expect(said("link")).toContain("Its project's path goes through a link");
      expect(said("app_folder")).toContain("Its project is inside this app's own folder");
      expect(said("unchecked")).toContain("Its project folder could not be checked.");
      expect(words(card(draw({ settings: on, allowed, refused: { "nightly.json": "no_lane" } })))).toContain("A lane of its own could not be made in its project, so nothing ran.");
      expect(words(card(draw({ settings: on, allowed, refused: { "nightly.json": "moved" } })))).toContain("Its project folder is not the one you allowed. Look at it again.");
      // item 114: a run by the clock whose project's own git config names a program, said as the automatic pull says it
      expect(words(card(draw({ settings: on, allowed, refused: { "nightly.json": "config" } })))).toContain(
        "Did not run: this project's own git settings name a program for git to run, or another address to fetch from. The app does not run those by itself while nobody is there; press Run now if you trust them.",
      );
    });

    it("never draws a step it could not show as it is: a file with a hidden character is listed with why, with no Allow", () => {
      const hidden = readFolder([{ name: "nightly.json", text: JSON.stringify({ ...nightly, steps: ["Run the tests.\u{E0041}\u{E0042}"] }) }]);
      const html = draw({ settings: on, files: hidden });
      expect(words(html)).toContain("nightly.json It has characters that do not show on screen, such as zero-width or text-direction marks, so it is not read.");
      expect(html).not.toContain('data-testid="workflow-allow"');
      expect(html).not.toContain('data-testid="workflow-step"');
    });

    it("has its words in every language", () => {
      for (const l of LANGS) {
        setLang(l);
        const text = words(draw({ settings: on }));
        for (const k of ["wf.look", "wf.allow", "wf.allow.hint", "wf.stand.not_allowed"] as const) expect(text, `${l} ${k}`).toContain(words(t(k)));
      }
    });
  });

  // Item 235: the shell keeps the allowances now, and what the page kept in its web storage is dropped unread. The person is told
  // once, above the list, why the workflows they allowed are not allowed yet, until they press OK.
  describe("allowances kept by the shell (item 235)", () => {
    const on = { ...WORKFLOW_DEFAULTS, on: true };
    const card = (html: string) => html.slice(html.indexOf('data-file="nightly.json"'));

    it("says once, above the list and naming no workflow, why the workflows allowed before wait to be allowed again", () => {
      const html = draw({ settings: on, askAgain: true });
      const notice = html.slice(html.indexOf('class="wf-again"'), html.indexOf('data-testid="workflow"'));
      expect(words(notice)).toContain(
        "Manut AI now keeps what you allow where only the app itself can write it. The workflows you allowed before are not allowed yet: read each one's steps under Steps and project, then allow it again.",
      );
      expect(notice).toContain('data-testid="workflows-ask-again-ok"');
      expect(notice).toMatch(/role="status"/);
      expect(words(notice)).not.toContain("Nightly tests");
      // above every card, and gone once the person pressed OK
      expect(html.indexOf('data-testid="workflows-ask-again"')).toBeLessThan(html.indexOf('data-testid="workflow"'));
      expect(draw({ settings: on })).not.toContain("workflows-ask-again");
      // each card says it is not allowed yet, as for a workflow never allowed
      expect(words(card(html))).toContain("Not allowed to run yet. Read its steps under Steps and project, then allow it.");
    });

    it("says when the app could not save Allow or Stop allowing, and when a run's project folder was swapped for a link", () => {
      expect(words(card(draw({ settings: on, refused: { "nightly.json": "unkept" } })))).toContain("The app could not save that. Try again.");
      expect(words(card(draw({ settings: on, allowed, refused: { "nightly.json": "swapped" } })))).toContain(
        "Its project folder was replaced by a link while its lane was being made, so nothing ran. Check that the folder is the one you allowed.",
      );
      expect(runLine(run({ state: "skipped", why: "swapped", reached: 0 }))).toContain("Skipped · Its project folder was replaced by a link while its lane was being made");
    });

    it("has its words in every language", () => {
      for (const l of LANGS) {
        setLang(l);
        const text = words(draw({ settings: on, askAgain: true, refused: { "nightly.json": "unkept" } }));
        for (const k of ["wf.again", "wf.again.ok", "wf.refused.unkept"] as const) expect(text, `${l} ${k}`).toContain(words(t(k)));
        expect(words(draw({ settings: on, allowed, refused: { "nightly.json": "swapped" } })), l).toContain(words(t("wf.why.swapped")));
      }
    });
  });

  it("takes 0 to 500 skipped runs", () => {
    expect(keptOf("0")).toBe(0);
    expect(keptOf(" 500 ")).toBe(500);
    for (const bad of ["501", "-1", "2.5", "", "ten"]) expect(keptOf(bad), bad).toBeNull();
    expect(words(draw({ keptText: "900" }))).toContain("Type a whole number from 0 to 500.");
  });

  it("says when a workflow runs, in every language", () => {
    pinComputerZone("Asia/Bangkok");
    const wf = files[0] as unknown as { workflow: object };
    for (const l of LANGS) {
      setLang(l);
      expect(whenWords({ ...wf.workflow, schedule: { kind: "weekly", weekdays: [5, 1], at: "09:00" } } as never, NOW).length, l).toBeGreaterThan(5);
      expect(runLine(run({}))).toContain("02:00");
      expect(words(draw()), l).toContain(t("wf.on.hint"));
    }
    setLang("en");
    pinComputerZone("Asia/Bangkok");
    expect(whenWords({ ...wf.workflow, schedule: { kind: "weekly", weekdays: [5, 1], at: "09:00" } } as never, NOW)).toBe("Every Monday and Friday at 09:00");
    expect(whenWords({ ...wf.workflow, schedule: { kind: "monthly", day: "last", at: "08:00" } } as never, NOW)).toBe("On the last day of each month at 08:00");
    expect(whenWords({ ...wf.workflow, schedule: undefined } as never, NOW)).toBe("Runs when you press Run now");
  });

  describe("a workflow started by a webhook (item 109)", () => {
    const ID = "A".repeat(42) + "w";
    const prHook = { ...nightly, name: "Review new pull requests", webhook: "github.pull_request.opened" };
    const payHook = { ...nightly, name: "Thank a payer", webhook: "stripe.payment_intent.succeeded" };
    const hookFiles = readFolder([
      { name: "pr.json", text: JSON.stringify(prHook) },
      { name: "pay.json", text: JSON.stringify(payHook) },
      { name: "nightly.json", text: JSON.stringify(nightly) },
    ]);
    const digestOf = (file: string) => (hookFiles.find((f) => f.file === file) as { workflow: { digest: string } }).workflow.digest;
    const allowedHooks = {
      "pr.json": { digest: digestOf("pr.json"), project: nightly.project, at: 1 },
      "pay.json": { digest: digestOf("pay.json"), project: nightly.project, at: 1 },
    };
    const card = (html: string, file: string) => html.split('data-testid="workflow"').find((part) => part.includes(`data-file="${file}"`)) ?? "";

    it("says what starts it under Steps and project, and a workflow with no webhook has no address at all", () => {
      const html = draw({ files: hookFiles, allowed: allowedHooks });
      expect(words(card(html, "pr.json"))).toContain("Starts when a pull request opens on GitHub.");
      expect(card(html, "pr.json")).toMatch(/data-testid="workflow-steps"[\s\S]*data-testid="workflow-trigger"/);
      expect(words(card(html, "pay.json"))).toContain("Starts when a payment succeeds on Stripe.");
      expect(card(html, "nightly.json")).not.toContain("workflow-hook");
    });

    it("offers the link for webhooks only while it is down, under a sheet of its own, and says when it is on (item 274)", () => {
      const pr = (over: Partial<WorkflowsViewProps>) => card(draw({ files: hookFiles, allowed: allowedHooks, ...over }), "pr.json");
      // down with neither switch on: both ways are offered, and nothing is turned on by the card's drawing
      const down = pr({});
      expect(down).toContain('data-testid="workflow-hook-only"');
      expect(down).toContain('data-testid="workflow-hook-sharing"');
      expect(down).not.toContain('data-testid="workflow-hook-only-sheet"');
      expect(down).not.toContain('data-testid="workflow-hook-only-on"');
      // on for webhooks only and up: no offer, the line says phones stay out, and it can be turned off from here
      const on = pr({ hooksOnly: true, relayHooks: [] });
      expect(on).not.toContain('data-testid="workflow-hook-only"');
      expect(on).not.toContain('data-testid="workflow-hook-sharing"');
      expect(words(on)).toContain("on for webhooks only. No phone can reach this Mac over it.");
      expect(on).toContain('data-testid="workflow-hook-only-off"');
      expect(on).not.toMatch(/disabled=""[^>]*data-testid="workflow-hook-make"/);
      // on for webhooks only while the link is down: it says it tries again, and offers neither switch again
      const waiting = pr({ hooksOnly: true });
      expect(words(waiting)).toContain("The link for webhooks is not up just now.");
      expect(waiting).not.toContain('data-testid="workflow-hook-only"');
      expect(waiting).not.toContain('data-testid="workflow-hook-sharing"');
    });

    it("does not offer webhooks only while phone sharing is on, since accepting would change nothing (item 274b)", () => {
      const html = card(draw({ files: hookFiles, allowed: allowedHooks, phonesOn: true }), "pr.json");
      expect(html).not.toContain('data-testid="workflow-hook-only"');
      expect(html).toContain('data-testid="workflow-hook-sharing"');
    });

    it("words the webhook-only sheet so it says no phone gets in, and turns on only at its own press (item 274)", () => {
      const sheet = renderToString(<HooksOnlySheet onAccept={noop} onCancel={noop} />);
      expect(words(sheet)).toContain("No phone can reach this Mac over it: none is let in, paired or told anything.");
      expect(sheet).toContain('data-testid="workflow-hook-only-accept"');
      expect(sheet).toContain('data-testid="workflow-hook-only-cancel"');
      for (const l of LANGS) {
        setLang(l);
        expect(words(renderToString(<HooksOnlySheet onAccept={noop} onCancel={noop} />)), l).toContain(t("wf.hook.only.accept"));
      }
      setLang("en");
    });

    it("can be given an address only once it is allowed, while the relay link is up and the server takes addresses", () => {
      const pr = (over: Partial<WorkflowsViewProps>) => card(draw({ files: hookFiles, ...over }), "pr.json");
      expect(words(pr({ allowed: allowedHooks }))).toContain("Turn that link on for webhooks only, or turn on Reach this Mac from your phone in Sharing and access.");
      expect(pr({ allowed: allowedHooks })).toContain('data-testid="workflow-hook-sharing"');
      expect(pr({ allowed: allowedHooks })).toMatch(/disabled=""[^>]*data-testid="workflow-hook-make"/);
      expect(words(pr({ allowed: allowedHooks, relayHooks: null }))).toContain("This app's server does not take webhooks yet.");
      expect(words(pr({ relayHooks: [] }))).toContain("Allow this workflow first.");
      expect(pr({ relayHooks: [] })).toMatch(/disabled=""[^>]*data-testid="workflow-hook-make"/);
      const ready = pr({ allowed: allowedHooks, relayHooks: [] });
      expect(words(ready)).toContain("It checks each delivery with the secret and keeps only its kind, its id and when it came");
      expect(ready).not.toMatch(/disabled=""[^>]*data-testid="workflow-hook-make"/);
      expect(ready).toContain('data-testid="workflow-hook-make"');
    });

    it("shows its address, never a secret it no longer holds, and says when the server lost it", () => {
      const hooks = { [ID]: { file: "pr.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const kept = card(draw({ settings: { ...WORKFLOW_DEFAULTS, on: true }, files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [ID] }), "pr.json");
      expect(words(kept)).toContain(`https://dev.manut.xyz/v1/inbound/hook/${ID}`);
      expect(words(kept)).toContain("Ready. A delivery to this address starts this workflow.");
      expect(kept).toContain('data-testid="workflow-hook-new-secret"');
      expect(kept).toContain('data-testid="workflow-hook-stop"');
      expect(kept).not.toContain("workflow-hook-secret");
      expect(kept).not.toContain('data-testid="workflow-hook-make"');
      const lost = card(draw({ files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [] }), "pr.json");
      expect(words(lost)).toContain("This address no longer works at the server. Stop it and make a new one.");
      expect(lost).toContain('data-hook="lost"');
      // a stopped switch or another computer still lets it be stopped
      expect(card(draw({ files: hookFiles, hooks, relayHooks: "down" }), "pr.json")).toContain('data-testid="workflow-hook-stop"');
      // a file changed since it was allowed is not "Ready": its standing line says why a delivery starts nothing
      const changed = card(draw({ files: hookFiles, allowed: { ...allowedHooks, "pr.json": { ...allowedHooks["pr.json"], digest: "0".repeat(64) } }, hooks, relayHooks: [ID] }), "pr.json");
      expect(words(changed)).not.toContain("Ready.");
      expect(words(changed)).toContain("This workflow's file changed. Look at it again.");
    });

    it("says Ready only while Workflows is on, and says to replace an address made for another webhook than the file names now", () => {
      const hooks = { [ID]: { file: "pr.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const off = card(draw({ files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [ID] }), "pr.json");
      expect(words(off)).not.toContain("Ready.");
      expect(words(off)).toContain("Turn Workflows on to run one.");
      const on = card(draw({ settings: { ...WORKFLOW_DEFAULTS, on: true }, files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [ID] }), "pr.json");
      expect(words(on)).toContain("Ready. A delivery to this address starts this workflow.");
      // pay.json names Stripe's event; an address bound to it for GitHub's starts nothing, and a new secret cannot fix that
      const other = { [ID]: { file: "pay.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const mismatch = card(draw({ settings: { ...WORKFLOW_DEFAULTS, on: true }, files: hookFiles, allowed: allowedHooks, hooks: other, relayHooks: [ID] }), "pay.json");
      expect(words(mismatch)).toContain("This address was made for another webhook than the one this file names now. Stop it and make a new one.");
      expect(mismatch).toContain('data-hook="other"');
      expect(mismatch).not.toContain("workflow-hook-stripe-secret");
      expect(mismatch).not.toContain("workflow-hook-stripe-change");
      expect(mismatch).not.toContain("workflow-hook-new-secret");
      expect(mismatch).toContain('data-testid="workflow-hook-stop"');
    });

    it("shows GitHub's secret once, with where it goes, until Done", () => {
      const hooks = { [ID]: { file: "pr.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const secret = "s3cretMadeForThisTestOnly0123456789abcdefg";
      const html = card(draw({ files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [ID], hookNotes: { "pr.json": { secret } } }), "pr.json");
      expect(words(html)).toContain(secret);
      expect(words(html)).toContain("choose application/json, and pick only Pull requests. The secret is not shown again.");
      expect(html).toContain('data-testid="workflow-hook-done"');
    });

    it("says so, and keeps Stop as the retry, when storage did not keep a manual Stop (CodeRabbit on #750)", () => {
      expect(stopFailedOf("unsaved")).toBe(true);
      for (const done of ["none", "stopped", "relay_unreached"] as const) expect(stopFailedOf(done)).toBe(false);
    });

    it("asks for Stripe's signing secret until the relay keeps it, and says why a press did not work", () => {
      const hooks = { [ID]: { file: "pay.json", event: "stripe.payment_intent.succeeded" as const, at: 1, kept: false } };
      const html = card(draw({ files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [] }), "pay.json");
      expect(html).toMatch(/type="password"[^>]*data-testid="workflow-hook-stripe-secret"/);
      expect(html).toMatch(/disabled=""[^>]*data-testid="workflow-hook-stripe-save"/);
      expect(words(html)).toContain("paste the signing secret Stripe shows");
      for (const [why, said] of [
        ["hook_limit", "This Mac has 20 webhook addresses already."], ["timeout", "No answer came from the server."],
        ["down", "The relay link is not up just now."], ["hook_failed", "The server could not keep the address."],
        ["bad_secret", "A Stripe signing secret starts with whsec_"], ["hooks_off", "does not take webhooks yet"],
        ["binding_save_failed", "This Mac could not keep the address."],
        ["stop_unsaved", "could not save that the address was stopped"],
      ] as const) {
        expect(words(card(draw({ files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [], hookNotes: { "pay.json": { why } } }), "pay.json"))).toContain(said);
      }
    });

    it("asks for a secret again when the server can no longer open the one it has, and says when to try again (item 109b)", () => {
      const on = { ...WORKFLOW_DEFAULTS, on: true };
      const github = { [ID]: { file: "pr.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const gh = card(draw({ settings: on, files: hookFiles, allowed: allowedHooks, hooks: github, relayHooks: [ID], unreadableHooks: [ID] }), "pr.json");
      expect(gh).toContain('data-hook="unreadable"');
      expect(words(gh)).toContain("The server can no longer read this address's secret, so it turns every delivery away. Press New secret");
      expect(words(gh)).not.toContain("Ready.");
      expect(gh).toContain('data-testid="workflow-hook-new-secret"');
      // Stripe shows its endpoint's secret again, so the card asks for it, with no Change button beside the field
      const B = "B".repeat(42) + "g";
      const stripe = { [B]: { file: "pay.json", event: "stripe.payment_intent.succeeded" as const, at: 1, kept: true } };
      const pay = card(draw({ settings: on, files: hookFiles, allowed: allowedHooks, hooks: stripe, relayHooks: [B], unreadableHooks: [B] }), "pay.json");
      expect(pay).toContain('data-hook="unreadable"');
      expect(words(pay)).toContain("Paste the signing secret Stripe shows for this endpoint again.");
      expect(pay).toMatch(/type="password"[^>]*data-testid="workflow-hook-stripe-secret"/);
      expect(pay).not.toContain("workflow-hook-stripe-change");
      // another address's word changes nothing here, and while the link is down the card says that instead
      const fine = card(draw({ settings: on, files: hookFiles, allowed: allowedHooks, hooks: stripe, relayHooks: [B], unreadableHooks: [ID] }), "pay.json");
      expect(fine).toContain('data-hook="kept"');
      expect(fine).not.toContain("workflow-hook-stripe-secret");
      const down = card(draw({ files: hookFiles, allowed: allowedHooks, hooks: stripe, relayHooks: "down", unreadableHooks: [B] }), "pay.json");
      expect(down).not.toContain('data-hook="unreadable"');
      expect(words(down)).not.toContain("can no longer read");
      // the third read of item 109a: past the relay's allowance a refused secret is hook_failed, which says when to try again
      const failed = card(draw({ files: hookFiles, allowed: allowedHooks, hooks: github, relayHooks: [ID], hookNotes: { "pr.json": { why: "hook_failed" } } }), "pr.json");
      expect(words(failed)).toContain("The server could not keep the address. Try again. After many tries in one hour, wait until the next hour begins.");
    });

    it("lists an address whose workflow is gone, so it can still be stopped", () => {
      const hooks = { [ID]: { file: "gone.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const text = words(draw({ files: hookFiles, hooks, relayHooks: [ID] }));
      expect(text).toContain("Webhook addresses with no workflow");
      expect(text).toContain("gone.json");
      expect(draw({ files: hookFiles, hooks })).toContain('data-testid="workflow-hook-orphan-stop"');
    });

    it("says beside an orphan's Stop that storage could not save it, and keeps the button", () => {
      const hooks = { [ID]: { file: "gone.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const html = draw({ files: hookFiles, hooks, relayHooks: [ID], stopFailed: { "gone.json": true } });
      expect(html).toContain('data-testid="workflow-hook-orphan-refused"');
      // a panel note for the same file (a secret update's answer) never hides or replaces the failed Stop's line
      const both = draw({ files: hookFiles, hooks, relayHooks: [ID], stopFailed: { "gone.json": true }, hookNotes: { "gone.json": { why: "hook_failed" } } });
      expect(words(both)).toContain("could not save that the address was stopped");
      expect(words(html)).toContain("could not save that the address was stopped");
      expect(html).toContain('data-testid="workflow-hook-orphan-stop"');
      expect(draw({ files: hookFiles, hooks, relayHooks: [ID] })).not.toContain("workflow-hook-orphan-refused");
    });

    it("says on a readable workflow's card that storage could not save its Stop, beside a secret note, and keeps the button", () => {
      const hooks = { [ID]: { file: "pr.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const base = { settings: { ...WORKFLOW_DEFAULTS, on: true }, files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [ID] };
      const failed = card(draw({ ...base, stopFailed: { "pr.json": true } }), "pr.json");
      expect(failed).toContain('data-testid="workflow-hook-stop-refused"');
      expect(words(failed)).toContain("could not save that the address was stopped");
      expect(failed).toContain('data-testid="workflow-hook-stop"');
      const both = card(draw({ ...base, stopFailed: { "pr.json": true }, hookNotes: { "pr.json": { why: "hook_failed" } } }), "pr.json");
      expect(both).toContain('data-testid="workflow-hook-stop-refused"');
      expect(both).toContain('data-testid="workflow-hook-refused"');
      expect(card(draw(base), "pr.json")).not.toContain("workflow-hook-stop-refused");
    });

    it("says in the history which event started a run, or was kept as skipped", () => {
      pinComputerZone("Asia/Bangkok");
      expect(runLine(run({ by: "webhook", event: "github.pull_request.opened" }))).toContain("A pull request opened · Done · step 2 of 2");
      expect(runLine(run({ by: "webhook", event: "stripe.payment_intent.succeeded", state: "skipped", why: "busy" }))).toContain("A payment succeeded · Skipped · Its last run was still going.");
      expect(runLine(run({ by: "webhook", event: "github.pull_request.opened", state: "skipped", why: "event" }))).toContain("Its file does not start on that webhook now.");
    });

    it("says in the history that a run went on after a restart, and why one did not (item 272)", () => {
      pinComputerZone("Asia/Bangkok");
      expect(runLine(run({ state: "running", reached: 2, resumed: 1 }))).toContain("Running · step 2 of 2 · went on after the app opened again");
      expect(runLine(run({ state: "stopped", why: "resume_asked" }))).toContain("had asked before doing something, so that step was not sent again");
      expect(runLine(run({ state: "stopped", why: "resume_unsure" }))).toContain("whether it finished is not known");
      for (const l of LANGS) {
        setLang(l);
        for (const why of ["resume_asked", "resume_unsure"] as const) expect(runLine(run({ state: "stopped", why, resumed: 1 })), l).not.toMatch(/wf\.(why|resumed)/);
      }
      setLang("en");
    });

    it("has its words in every language", () => {
      const hooks ={ [ID]: { file: "pay.json", event: "stripe.payment_intent.succeeded" as const, at: 1, kept: false } };
      for (const l of LANGS) {
        setLang(l);
        const html = draw({ files: hookFiles, allowed: allowedHooks, hooks, relayHooks: [], hookNotes: { "pay.json": { why: "timeout" } } });
        expect(words(html)).not.toMatch(/wf\.hook\./);
        expect(words(html)).toContain(t("wf.hook.starts.github"));
        const unreadable = draw({ files: hookFiles, allowed: allowedHooks, hooks: { [ID]: { ...hooks[ID], kept: true } }, relayHooks: [ID], unreadableHooks: [ID] });
        expect(words(unreadable)).not.toMatch(/wf\.hook\./);
        expect(words(unreadable)).toContain(t("wf.hook.unreadable.stripe"));
      }
    });
  });

  describe("a new GitHub secret, confirmed only once this page has shown it (items 109b, 109c)", () => {
    const ID = "A".repeat(42) + "w";
    const SECRET = "test-only-shown-secret-0123456789";
    const ASK = "B".repeat(21) + "w";
    /** The page's side of New secret, with the server's answer held until `answer`, and the page closed by `close`. */
    function press() {
      const notes: [string, HookNote | null][] = [];
      const confirmed: [string, string][] = [];
      const reverted: [string, string][] = [];
      const road: HookRoad = {
        keep: async () => "kept",
        drop: () => true,
        confirm: (id, ask) => void confirmed.push([id, ask]),
        revert: (id, ask) => void reverted.push([id, ask]),
      };
      let isOpen = true;
      let answer: (made: HookMade) => void = noop;
      const asked = askNewSecret("pr.json", {
        newHookSecret: () => new Promise<HookMade>((resolve) => (answer = resolve)),
        road,
        open: () => isOpen,
        note: (file, next) => void notes.push([file, next]),
      });
      return { notes, confirmed, reverted, asked, answer: (made: HookMade) => answer(made), close: () => (isOpen = false) };
    }

    it("hands the panel the new secret with the keep that gave it, and confirms nothing as the update that shows it is made (item 109c)", async () => {
      const p = press();
      expect(p.notes).toEqual([["pr.json", { busy: true }]]);
      p.answer({ ok: true, id: ID, secret: SECRET, ask: ASK });
      await p.asked;
      // the panel confirms it from an effect once it has committed it to the screen (`ShownSecret`), not here
      expect(p.notes.at(-1)).toEqual(["pr.json", { secret: SECRET, shown: { id: ID, ask: ASK } }]);
      expect([p.confirmed, p.reverted]).toEqual([[], []]);
    });

    it("reverts the new secret when the person left the page before the answer came, so the address goes back to GitHub's (item 109c)", async () => {
      const p = press();
      p.close();
      p.answer({ ok: true, id: ID, secret: SECRET, ask: ASK });
      await p.asked;
      expect(p.notes).toEqual([["pr.json", { busy: true }]]);
      expect([p.confirmed, p.reverted]).toEqual([[], [[ID, ASK]]]);
    });

    it("finishes nothing for a refusal, and reverts a keep with no secret to show", async () => {
      const refused = press();
      refused.answer({ ok: false, why: "timeout" });
      await refused.asked;
      expect(refused.notes.at(-1)).toEqual(["pr.json", { why: "timeout" }]);
      expect([refused.confirmed, refused.reverted]).toEqual([[], []]);
      const empty = press();
      empty.answer({ ok: true, id: ID, secret: null, ask: ASK });
      await empty.asked;
      expect(empty.notes.at(-1)).toEqual(["pr.json", { why: "hook_failed" }]);
      expect([empty.confirmed, empty.reverted]).toEqual([[], [[ID, ASK]]]);
    });

    it("confirms each keep once however often its panel says it was shown, and reverts those never shown as the page closes (item 109c)", () => {
      const handed = new HandedSecrets();
      const first = { id: ID, ask: ASK };
      const second = { id: ID, ask: "C".repeat(21) + "w" };
      handed.hand(first);
      handed.hand(second);
      // an effect that runs again, or twice under React's strict mode, confirms nothing more
      expect([handed.shown(first), handed.shown(first)]).toEqual([true, false]);
      expect(handed.left()).toEqual([second]);
      expect([handed.left(), handed.shown(second)]).toEqual([[], false]);
    });

    it("shows the secret with the keep beside it, and says nothing to the server while it is only being drawn (item 109c)", () => {
      const said: unknown[] = [];
      const hooks = { [ID]: { file: "nightly.json", event: "github.pull_request.opened" as const, at: 1, kept: true } };
      const withHook = readFolder([{ name: "nightly.json", text: JSON.stringify({ ...nightly, webhook: "github.pull_request.opened" }) }]);
      const digest = (withHook[0] as { workflow: { digest: string } }).workflow.digest;
      const html = draw({
        files: withHook,
        allowed: { "nightly.json": { digest, project: nightly.project, at: 1 } },
        hooks,
        relayHooks: [ID],
        hookNotes: { "nightly.json": { secret: SECRET, shown: { id: ID, ask: ASK } } },
        onHookShown: (shown) => void said.push(shown),
      });
      expect(html).toContain(SECRET);
      // drawing runs no effect: the confirm waits for the panel's commit
      expect(said).toEqual([]);
    });
  });
});

describe("steps that ask, wait or choose, and a level (item 273)", () => {
  const richer = readFolder([
    {
      name: "nightly.json",
      text: JSON.stringify({ ...nightly, level: "edits_alone", steps: ["Run the tests.", { ask: "Fix what fails?" }, { wait: 1 }, { wait: 30 }, { if: "ALL PASS", yes: 6, no: "end" }, "Write a summary."] }),
    },
  ]);
  const wf = (richer[0] as { workflow: { steps: unknown[]; digest: string } }).workflow;
  const ok = { "nightly.json": { digest: wf.digest, project: nightly.project, at: 1 } };

  it("lists every step in words before it is allowed, and the level it names under the project's dial", () => {
    const html = draw({ files: richer });
    const steps = [...html.matchAll(/data-testid="workflow-step" data-kind="(\w+)">([^<]*)</g)].map((m) => [m[1], words(m[2])]);
    expect(steps).toEqual([
      ["say", "Run the tests."],
      ["ask", "Ask you: Fix what fails?"],
      ["wait", "Wait 1 minute."],
      ["wait", "Wait 30 minutes."],
      ["if", 'If the agent\'s last answer says "ALL PASS", go to step 6; otherwise go to the end.'],
      ["say", "Write a summary."],
    ]);
    expect(words(html)).toContain("How much Kit does alone Edits alone · never more than this project's own dial, and with no kept rule");
    // the line under the switch says a file may name a level, and that the project's dial still bounds it
    expect(words(html)).toContain("A workflow's file may name a higher level for its lane, up to Edits and safe commands");
  });

  it("offers Go on and End the run while a run waits at an ask, and says until when a wait lasts", () => {
    const on = { ...WORKFLOW_DEFAULTS, on: true };
    const asking = { "nightly.json": { run: "r9", session: "s4", step: 1, steps: wf.steps as never, waiting: { kind: "ask" as const, at: 0 } } };
    const html = draw({ files: richer, settings: on, live: asking, allowed: ok, onAnswerAsk: noop });
    expect(words(html)).toContain("Step 2 of 6 asks you: Fix what fails?");
    expect(html).toContain('data-testid="workflow-ask-go"');
    expect(html).toContain('data-testid="workflow-ask-end"');
    // a page drawn with no way to answer offers none
    expect(draw({ files: richer, settings: on, live: asking, allowed: ok })).not.toContain('data-testid="workflow-ask-go"');
    pinComputerZone("UTC");
    const waiting = { "nightly.json": { run: "r9", session: "s4", step: 3, steps: wf.steps as never, waiting: { kind: "wait" as const, until: Date.UTC(2026, 10, 24, 14, 30) } } };
    const later = words(draw({ files: richer, settings: on, live: waiting, allowed: ok, onAnswerAsk: noop }));
    expect(later).toContain("Waiting until 14:30, at step 4 of 6");
    expect(later).not.toContain("Go on");
  });

  it("says why a run ended at an ask, and why a file's steps are not read", () => {
    expect(runLine(run({ state: "stopped", why: "asked", reached: 2 }))).toContain("You ended it at one of its questions.");
    const bad = readFolder([
      { name: "a.json", text: JSON.stringify({ ...nightly, steps: [{ ask: "Ready?" }, "Run."] }) },
      { name: "b.json", text: JSON.stringify({ ...nightly, name: "B", steps: ["Run.", { if: "x", yes: 1, no: "end" }] }) },
      { name: "c.json", text: JSON.stringify({ ...nightly, name: "C", steps: ["Run.", { wait: 0 }] }) },
      { name: "d.json", text: JSON.stringify({ ...nightly, name: "D", level: "everything_in_project" }) },
    ]);
    const html = words(draw({ files: bad }));
    expect(html).toContain("Step 1 must be a message to the agent.");
    expect(html).toContain("Step 2 goes to a step that is not after it.");
    expect(html).toContain("Step 2 is not a message, an ask, a wait of 1 to 1,440 minutes, or an if with yes and no.");
    expect(html).toContain("Its level: asks_every_time, edits_alone or edits_and_safe_commands.");
  });

  it("applies the U7 restyle scope and highlights primary Allow and enabled Run now actions", () => {
    const offHtml = draw();
    expect(offHtml).toContain('class="st-page wf-u7"');
    expect(offHtml).toMatch(/class="st-btn wf-primary"[^>]*data-testid="workflow-allow"/);
    expect(offHtml).not.toMatch(/class="st-btn wf-primary"[^>]*data-testid="workflow-run-now"/);

    const readyHtml = draw({ settings: { ...WORKFLOW_DEFAULTS, on: true }, allowed });
    expect(readyHtml).toMatch(/class="st-btn wf-primary"[^>]*data-testid="workflow-run-now"/);
  });
});
