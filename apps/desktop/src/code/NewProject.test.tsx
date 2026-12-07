// New project on the Code page (item 100b, part 2): each step drawn, the folder's refusals in words, and Make it on GitHub too only
// through the ask: the shell's plan shown whole, private unless chosen, settled once through approval-core before the shell hears a
// Yes. The folder rules and the plan itself are the shell's, with their tests in src-tauri/src/new_project.rs and review.rs.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import { askRepo, cannotStop, expandHome, nameFor, NewProjectView, projectWhy, tildeOf, type NewProjectViewProps, type NewStep } from "./NewProject";
import { answerReviewAsk, resetReviewAsks } from "./reviewAsk";
import type { NewProjectMade, RepoAsk } from "./source";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};
const HOME = "/home/you";
const MADE: NewProjectMade = { folder: "/home/you/code/shop-site", name: "shop-site", existed: false };
const ASK: RepoAsk = { id: "a".repeat(32), kind: "repo", repo: "shop-site", folder: MADE.folder, visibility: "private", remote: "origin", plan: "gh repo create shop-site --private --source /home/you/code/shop-site --remote origin" };

function draw(step: NewStep, over: Partial<NewProjectViewProps> = {}) {
  return renderToString(
    <NewProjectView step={step} home={HOME} onPath={noop} onChoose={noop} onMake={noop} onFromGithub={noop} onFromFolder={noop} onUrl={noop} onClone={noop} canClone onGithub={noop} onName={noop} onPublic={noop} onAsk={noop} onYes={noop} onNo={noop} onChange={noop} onClose={noop} onOpenUrl={noop} {...over} />,
  );
}

afterEach(() => {
  setLang("en");
  resetReviewAsks();
});

describe("the steps", () => {
  it("the folder: a path from the home folder, Choose, and Make the project", () => {
    const html = draw({ at: "form", path: "~/code/shop-site", busy: false, why: null });
    expect(html).toContain('value="~/code/shop-site"');
    expect(words(html)).toContain(t("proj.choose"));
    expect(words(html)).toContain(t("proj.make"));
    // the home folder itself is not a project
    expect(draw({ at: "form", path: "~/", busy: false, why: null })).toMatch(/<button[^>]*disabled=""[^>]*data-testid="np-make"/);
  });

  it("the folder step offers an existing project from GitHub only where the host can clone", () => {
    const form: NewStep = { at: "form", path: "~/", busy: false, why: null };
    expect(draw(form)).toContain('data-testid="np-from-github"');
    expect(draw(form, { canClone: false })).not.toContain('data-testid="np-from-github"');
  });

  it("the clone step: the address, the folder, Clone the project only for an address GitHub could own, and the running clone says so", () => {
    const step: NewStep = { at: "clone", url: "a/shop-site", path: "~/shop-site", own: false, busy: false, why: null };
    const html = draw(step);
    expect(html).toContain('value="a/shop-site"');
    expect(words(html)).toContain(t("proj.clone"));
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="np-clone-go"/);
    expect(draw({ ...step, url: "https://evil.example/a/b" })).toMatch(/<button[^>]*disabled=""[^>]*data-testid="np-clone-go"/);
    expect(words(draw({ ...step, busy: true }))).toContain(t("proj.cloning", { name: "shop-site", secs: 0 }));
    expect(draw({ ...step, busy: true })).toContain('role="status"');
    expect(words(draw({ at: "cloned", made: { ...MADE, name: "shop-site" } }))).toContain(t("proj.cloned", { name: "shop-site" }));
  });

  it("while a clone runs the address and the folder cannot be edited, so the words name the clone that is running", () => {
    const step: NewStep = { at: "clone", url: "a/shop-site", path: "~/shop-site", own: false, busy: true, why: null };
    const html = draw(step);
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*data-testid="np-clone-url"/);
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*data-testid="np-path"/);
    expect(draw({ ...step, busy: false })).not.toMatch(/<input[^>]*disabled=""[^>]*data-testid="np-clone-url"/);
  });

  it("renders git's streamed percentage progress bar instead of elapsed seconds once progress arrives (item 258b)", () => {
    const step: NewStep = {
      at: "clone",
      url: "a/shop-site",
      path: "~/shop-site",
      own: false,
      busy: true,
      progress: { stage: "receiving", percent: 67 },
      why: null,
    };
    const html = draw(step);
    const expected = t("proj.cloningStage", { name: "shop-site", stage: t("proj.stage.receiving"), percent: 67 });
    expect(words(html)).toContain(expected);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="67"');
    expect(html).toContain(`aria-valuetext="${expected}"`);
    expect(html).toContain('data-stage="receiving"');
    expect(html).toContain("width:67%");
    // Streamed percentage ticks use progressbar semantics instead of queueing live-region status updates.
    expect(html).not.toContain('role="status"');
  });

  it("draws the GitHub repository picker in ready, filtered, empty, signed-out, missing-gh, and failed states (item 258b)", () => {
    const base: NewStep = { at: "clone", url: "fon/web-store", path: "~/web-store", own: false, busy: false, why: null };
    const ready = draw(base, {
      repoPicker: {
        kind: "loaded",
        list: {
          state: "ready",
          repos: [
            { fullName: "fon/web-store", owner: "fon", name: "web-store", description: "Storefront", private: true, updatedAt: "" },
            { fullName: "fon/api", owner: "fon", name: "api", description: "Backend", private: false, updatedAt: "" },
          ],
          error: "",
        },
      },
    });
    expect(ready).toContain('data-testid="np-repos-filter"');
    expect(ready).toContain('data-repo="fon/web-store"');
    expect(ready).toContain('aria-pressed="true"');
    expect(ready).toContain('data-repo="fon/api"');
    expect(words(ready)).toContain(t("proj.reposPrivate"));
    expect(words(ready)).toContain(t("proj.reposPublic"));

    const noMatch = draw(base, {
      repoFilter: "does-not-exist",
      repoPicker: {
        kind: "loaded",
        list: {
          state: "ready",
          repos: [{ fullName: "fon/web-store", owner: "fon", name: "web-store", description: "", private: true, updatedAt: "" }],
          error: "",
        },
      },
    });
    expect(noMatch).toContain('data-testid="np-repos-nomatch"');
    expect(noMatch).toContain('role="status" aria-live="polite"');

    const loading = draw(base, { repoPicker: { kind: "loading" } });
    expect(loading).toContain('role="status" aria-live="polite"');
    expect(loading).toContain('data-testid="np-repos-loading"');

    const empty = draw(base, { repoPicker: { kind: "loaded", list: { state: "ready", repos: [], error: "" } } });
    expect(empty).toContain('role="status" aria-live="polite"');
    expect(empty).toContain('data-testid="np-repos-empty"');

    const signedOut = draw(base, { repoPicker: { kind: "loaded", list: { state: "not_signed_in", repos: [], error: "" } } });
    expect(signedOut).toContain('role="status" aria-live="polite"');
    expect(words(signedOut)).toContain(t("proj.reposNotSignedIn"));

    const missing = draw(base, { repoPicker: { kind: "loaded", list: { state: "not_installed", repos: [], error: "" } } });
    expect(missing).toContain('role="status" aria-live="polite"');
    expect(words(missing)).toContain(t("proj.reposNotInstalled"));

    const failed = draw(base, {
      repoPicker: {
        kind: "loaded",
        list: { state: "failed", repos: [], error: "HTTP 502 ghp_abcdefghijklmnopqrstuvwxyz0123456789" },
      },
      onRetryRepos: noop,
    });
    expect(failed).toContain('role="status" aria-live="polite"');
    expect(failed).toContain('data-testid="np-repos-retry"');
    expect(failed).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("a clone's refusal is said in words, and git's own line is masked", () => {
    expect(projectWhy("not_github")).toBe(t("proj.why.not_github"));
    expect(projectWhy("clone_failed:fatal: repository not found")).toBe(t("proj.why.clone_failed", { error: "fatal: repository not found" }));
    expect(projectWhy("clone_failed:fatal: unable to access https://x:ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/a/b")).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("what was made, with Make it on GitHub too beside it and no ask yet", () => {
    const html = draw({ at: "made", made: MADE });
    expect(words(html)).toContain(t("proj.made", { name: "shop-site" }));
    expect(html).toContain('data-testid="np-github"');
    expect(html).not.toContain('data-testid="np-ask"');
    expect(words(draw({ at: "made", made: { ...MADE, existed: true } }))).toContain(t("proj.madeExisted", { name: "shop-site" }));
  });

  it("GitHub's step is private unless the person picks public, each said plainly", () => {
    const html = draw({ at: "repo", made: MADE, name: "shop-site", isPublic: false, busy: false, why: null });
    expect(html).toMatch(/<input [^>]*data-testid="np-private"[^>]*checked=""/);
    expect(html).not.toMatch(/<input [^>]*data-testid="np-public"[^>]*checked=""/);
    expect(words(html)).toContain(t("proj.private"));
    expect(words(html)).toContain(t("proj.public"));
  });

  it("the ask shows the exact command whole, who can see it, and that nothing is pushed", () => {
    const html = draw({ at: "ask", made: MADE, ask: ASK, busy: false, why: null });
    expect(html).toContain(`<pre class="rv-text" data-testid="np-plan">${ASK.plan}</pre>`);
    expect(words(html)).toContain(t("proj.ask.h", { name: "shop-site" }));
    expect(words(html)).toContain(t("proj.private"));
    expect(words(html)).toContain("~/code/shop-site");
    expect(words(html)).toContain(t("proj.ask.never"));
    for (const id of ["np-yes", "np-no", "np-change"]) expect(html).toContain(`data-testid="${id}"`);
    const pub = draw({ at: "ask", made: MADE, ask: { ...ASK, visibility: "public", plan: ASK.plan.replace("--private", "--public") }, busy: false, why: null });
    expect(words(pub)).toContain(t("proj.public"));
    expect(pub).toContain("--public");
  });

  it("holds the Yes while the ask runs: the kit's busy button takes no second press, so one ask settles once", () => {
    const tag = (html: string, id: string) => html.match(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`))![0];
    const idle = draw({ at: "ask", made: MADE, ask: ASK, busy: false, why: null });
    // the Yes is the kit's primary button; idle it can be pressed
    expect(tag(idle, "np-yes")).toMatch(/class="k-btn k-primary"/);
    expect(tag(idle, "np-yes")).not.toMatch(/aria-busy|aria-disabled|disabled/);
    const running = draw({ at: "ask", made: MADE, ask: ASK, busy: true, why: null });
    expect(tag(running, "np-yes")).toMatch(/aria-busy="true"/);
    expect(tag(running, "np-yes")).toMatch(/aria-disabled="true"/);
    // the No and the way back are switched off while it runs. That the kit's busy button refuses the press itself is packages/ui-kit's test.
    expect(tag(running, "np-no")).toMatch(/disabled=""/);
  });

  it("what a Yes did, and a failure in the CLI's own words, masked", () => {
    const made = draw({ at: "done", made: MADE, done: { outcome: "created", pushed: false, url: "https://github.com/you/shop-site", number: 0, step: "", error: "" } });
    expect(words(made)).toContain(t("proj.created", { repo: "you/shop-site" }));
    const failed = draw({ at: "done", made: MADE, done: { outcome: "failed", pushed: false, url: "", number: 0, step: "create", error: "name already exists ghp_abcdefghijklmnopqrstuvwxyz0123456789" } });
    expect(words(failed)).toContain("name already exists");
    expect(failed).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(words(draw({ at: "done", made: MADE, done: { outcome: "failed", pushed: false, url: "", number: 0, step: "check", error: "changed" } }))).toContain(t("proj.check"));
  });
});

// The Code page's switch of views takes the panel away (the Simple view draws no New project), and the page holds the switch while the panel
// cannot safely go (CodePage.tsx; CodeRabbit on #476). That is when GitHub's ask is opening, since the request's id is known only when the
// shell has answered and a panel closed before then has nothing to take back, and when an answer to the ask is settling, since a Yes runs
// `gh repo create` once and its result is shown in this panel and nowhere else. The folder made on this Mac only is not held: it writes only
// here, and the page lists the project whichever view is up.
describe("when the panel cannot safely go", () => {
  const FORM = { at: "form", path: "~/code/shop-site", busy: false, why: null } as const;
  const REPO = { at: "repo", made: MADE, name: "shop-site", isPublic: false, busy: false, why: null } as const;
  const WAITING = { at: "ask", made: MADE, ask: ASK, busy: false, why: null } as const;
  const DONE = { outcome: "created", pushed: false, url: "https://github.com/you/shop-site", number: 0, step: "", error: "" } as const;

  it("is so while GitHub's ask is opening and while an answer to it settles, and at no other step", () => {
    const steps: [string, NewStep, boolean][] = [
      ["closed", { at: "closed" }, false],
      ["the folder, waiting for the person", FORM, false],
      ["the folder, being made on this Mac", { ...FORM, busy: true }, false],
      ["what was made", { at: "made", made: MADE }, false],
      ["GitHub's step, waiting for the person", REPO, false],
      ["GitHub's step, the ask opening", { ...REPO, busy: true }, true],
      ["the ask, waiting for the person's answer", WAITING, false],
      ["the ask, an answer settling", { ...WAITING, busy: true }, true],
      ["what a Yes did", { at: "done", made: MADE, done: DONE }, false],
      ["what a Yes did, when it failed", { at: "done", made: MADE, done: { ...DONE, outcome: "failed", step: "create", error: "no" } }, false],
    ];
    // an ask waiting for the person is not held: its id is kept, and closing the panel withdraws it on both sides (NewProject's `drop`)
    for (const [name, step, held] of steps) expect(cannotStop(step), name).toBe(held);
  });

  // Closing the panel is how the hold would end early, so GitHub's step's Cancel waits while the ask opens, as the No beside a working Yes does.
  // The top bar's New project button waits too, on the page's say-so, which only the browser spec can show: it needs the panel's effect to have run.
  it("holds GitHub's step's Cancel while the ask is opening, and the folder's Cancel never", () => {
    const cancel = (html: string) => html.match(/<button[^>]*data-testid="np-cancel"[^>]*>/)![0];
    expect(cancel(draw(REPO))).not.toMatch(/disabled/);
    expect(cancel(draw({ ...REPO, busy: true }))).toMatch(/disabled=""/);
    // nothing in the folder's step reaches GitHub
    expect(cancel(draw({ ...FORM, busy: true }))).not.toMatch(/disabled/);
  });
});

describe("the folder's refusals", () => {
  it("each code has words, in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const code of ["bad_path", "outside_home", "not_empty", "not_a_folder", "link", "bad_repo_name", "has_origin", "not_a_repository", "not_signed_in", "not_installed"]) {
        expect(projectWhy(code), `${lang} ${code}`).not.toBe(code);
      }
      expect(projectWhy("init_failed:fatal: cannot mkdir")).toContain("fatal: cannot mkdir");
    }
  });
});

describe("Make it on GitHub too is only ever the ask", () => {
  it("the shell's ask is opened in approval-core and a Yes reaches the shell once, by its id alone", async () => {
    const repoAsk = vi.fn(async () => ASK);
    const reviewSettle = vi.fn(async () => ({ outcome: "created" as const, pushed: false, url: "https://github.com/you/shop-site", number: 0, step: "", error: "" }));
    const got = await askRepo({ repoAsk }, MADE.folder, "  shop-site ", false);
    expect(got).toBe(ASK);
    expect(repoAsk).toHaveBeenCalledWith(MADE.folder, "shop-site", false);
    // asking made nothing: only the answer reaches the shell
    expect(reviewSettle).not.toHaveBeenCalled();
    const yes = await answerReviewAsk({ reviewSettle }, ASK.id, true);
    expect(yes).toEqual({ ok: true, done: expect.objectContaining({ outcome: "created" }) });
    expect(reviewSettle.mock.calls).toEqual([[ASK.id, true]]);
    // a second answer is refused by approval-core and the shell hears nothing
    const again = await answerReviewAsk({ reviewSettle }, ASK.id, true);
    expect(again.ok).toBe(false);
    expect(reviewSettle).toHaveBeenCalledTimes(1);
  });

  it("a shell that refuses the ask opens nothing", async () => {
    const reviewSettle = vi.fn();
    await expect(askRepo({ repoAsk: async () => Promise.reject(new Error("not_signed_in")) }, MADE.folder, "x", false)).rejects.toThrow("not_signed_in");
    await expect(askRepo({}, MADE.folder, "x", false)).rejects.toThrow("no_shell");
    expect((await answerReviewAsk({ reviewSettle }, ASK.id, true)).ok).toBe(false);
    expect(reviewSettle).not.toHaveBeenCalled();
  });
});

describe("paths and names", () => {
  it("reads ~ as the home folder and shows the home folder as ~", () => {
    expect(expandHome("~/code/site", HOME)).toBe("/home/you/code/site");
    expect(expandHome(" /srv/x ", HOME)).toBe("/srv/x");
    expect(expandHome("~/x", null)).toBe("~/x");
    expect(tildeOf("/home/you/code/site", HOME)).toBe("~/code/site");
    expect(tildeOf("/home/yours/site", HOME)).toBe("/home/yours/site");
  });

  it("GitHub's name starts as the folder's when GitHub takes it", () => {
    expect(nameFor(MADE)).toBe("shop-site");
    expect(nameFor({ ...MADE, name: "café" })).toBe("");
    expect(nameFor({ ...MADE, name: "my site" })).toBe("");
  });
});
