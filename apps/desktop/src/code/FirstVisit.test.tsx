// Like the empty-page specs, these draw the real page and press the pure view's buttons. Every host and bridge method of
// the stand-in is recorded, so a preference cannot accidentally become a launch, a sign-in, a send or an agent-file write.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KIT_LEVELS, kitDecide, newConnection } from "@manut/member-grants";
import { CodePage } from "../pages/CodePage";
import { Toggle } from "../pages/kit";
import { forgetIndex, hasLine, pageWhole, rowShown, searchSettings } from "../settings/search/find";
import { clearSettingsQuery, scopeTo, setSettingsQuery } from "../settings/search/state";
import { CodePreferences, CodeChoiceView, ShowCodeRow } from "./FirstVisit";
import { advanceCodeVisit, chooseCodeAgent, chooseCodeLevel, chooseCodeProject, CODE_PREFS_KEY, CODE_VISIT_KEY, codePreferences, readVisitProviders, resetCodeVisit, visitAgents, VISIT_STEPS } from "./codeVisitState";
import { CODE_VIEW_KEY, codeView, resetCodeView, setCodeView, type CodeView } from "./codeView";
import { RECENT_KEY } from "../sessions/agents";
import { emptyProject, KIT_KEY, projectOf, kitProjects, resetKitProjects } from "./project";
import { getCodeProject, setCodeProject, shownProject } from "./codeProject";
import { setLang, t } from "../i18n";
import { planName } from "../settings/accounts/rules";
import { statusLine, type ProviderView } from "../settings/providers/model";
import type { SessionHost } from "../sessions/host";
import { getSessions } from "../sessions/sessions";
import type { AccountHost } from "../settings/accounts/native";
import type { AccountGroup } from "../lib/protocol";
import { withoutTags } from "../withoutTags";

const ROOT = "/home/you/project";
let saved: Map<string, string>;
let written: string[];
beforeEach(() => {
  saved = new Map();
  written = [];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); written.push(key); },
  });
  resetCodeVisit();
  resetCodeView();
  resetKitProjects();
  setCodeProject(null);
  setLang("en");
});
afterEach(() => { vi.unstubAllGlobals(); resetCodeVisit(); resetCodeView(); resetKitProjects(); });

const provider = (id: string, patch: Partial<ProviderView> = {}): ProviderView => ({
  id, label: id, kind: "builtin", mode: "chat", off: false, name: "", found: `/bin/${id}`, path: "", path_ok: true,
  home_var: null, home: "", args: [], env: [], takes_path: true, takes_args: false, takes_vars: false, version: true,
  signin: true, chat: id, terminal: id, ...patch,
});
const providers = [provider("claude", { label: "Claude Code" }), provider("codex"), provider("pi"), provider("omo")];
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...elements(el.props.action as ReactNode), ...elements(el.props.children as ReactNode)];
}
const choiceProps = (over: Partial<Parameters<typeof CodeChoiceView>[0]> = {}): Parameters<typeof CodeChoiceView>[0] => ({
  step: "dial", project: ROOT, projects: [ROOT], agent: null, providers: { views: visitAgents(providers), signins: {} },
  failed: false, level: projectOf(kitProjects(), ROOT).level, view: "owner", canNew: true, canBring: true,
  onProject: chooseCodeProject, onFolder: vi.fn(), onNew: vi.fn(), onAgent: (id) => chooseCodeAgent(id, providers),
  onBring: vi.fn(), onLevel: (level) => chooseCodeLevel(ROOT, level), onView: setCodeView, onRetry: vi.fn(), ...over,
});
const press = (p: Parameters<typeof CodeChoiceView>[0], id: string) => {
  const button = elements(CodeChoiceView(p)).find((e) => e.props["data-testid"] === id || e.props.testId === id)!;
  (button.props.onClick as () => void)();
};

it("offers the start choice card (Make a page or Open a repository) instead of the build box on the first Code visit", () => {
  const html = renderToString(<CodePage />);
  expect(html).toContain('data-testid="code-first-visit"');
  expect(html).toContain('data-step="start"');
  expect(html).toContain('data-testid="code-visit-entry-page"');
  expect(html).toContain('data-testid="code-visit-entry-repo"');
  expect(html).not.toContain('data-testid="next-step"');
});

/** The cards in the order they are asked: start entry first (UX G06 #1114), then project, agent, dial and view (item 251a). */
const ORDER = ["start", "project", "agent", "dial", "view"] as const;

describe("the visit", () => {
  it("asks one thing at a time, in order; Next or Skip advances and the last step ends it for good", async () => {
    for (const step of ORDER) {
      expect(codePreferences().stage).toBe(step);
      const html = renderToString(<CodePreferences visit />);
      expect(html).toContain(`data-step="${step}"`);
      for (const other of ORDER.filter((s) => s !== step)) expect(html).not.toContain(`data-testid="code-choice-${other}"`);
      expect(html).toContain("You can change this later in Settings");
      expect(html).toContain('data-testid="code-visit-skip"');
      expect(html).toContain('data-testid="code-visit-skip-all"');
      advanceCodeVisit();
      resetCodeVisit();
    }
    expect(codePreferences().stage).toBe("done");
    expect(renderToString(<CodePreferences visit />)).toBe("");
    // the visit over, the page is the Code room: in the Simple view its loading cards while this Mac says which coding agents it has
    // (item 328), then the box that starts a lane
    const after = renderToString(<CodePage />);
    expect(after).not.toContain("code-first-visit");
    expect(after).toContain('data-testid="room-loading"');
    await getSessions().loadAgents();
    expect(renderToString(<CodePage />)).toContain('data-testid="next-step"');
    expect(saved.get(CODE_VISIT_KEY)).toBe("done");
  });

  it.each([0, 1, 2, 3, 4])("Skip all at step %s survives a quit, and repeated advances never reopen it", (n) => {
    for (let i = 0; i < n; i++) advanceCodeVisit();
    advanceCodeVisit(true);
    resetCodeVisit();
    expect(codePreferences().stage).toBe("done");
    advanceCodeVisit();
    expect(codePreferences().stage).toBe("done");
    expect(written.every((k) => k === CODE_VISIT_KEY)).toBe(true);
  });

  it("Settings keeps the three choices as cards, and the fourth as its row, without reopening the visit or showing the start entry", () => {
    advanceCodeVisit(true);
    const html = renderToString(<CodePreferences />);
    for (const step of ["project", "agent", "dial"]) expect(html).toContain(`data-testid="code-choice-${step}"`);
    // neither the start entry card nor the view card appears beside the row in Settings
    expect(html).not.toContain('data-testid="code-choice-start"');
    expect(html).not.toContain('data-testid="code-choice-view"');
    expect(html).toContain('data-testid="code-view-row"');
    expect(html).toContain("Show the code");
    expect(html).not.toContain('data-testid="code-visit-next"');
    expect(codePreferences().stage).toBe("done");
  });

  it("keeps preferences separate from the stage, and refuses unsafe saved agents", () => {
    chooseCodeProject(ROOT);
    chooseCodeAgent("codex", providers);
    advanceCodeVisit(true);
    resetCodeVisit();
    expect(codePreferences()).toEqual({ stage: "done", project: ROOT, agent: "codex" });
    for (const agent of ["pi", "omo"]) {
      saved.set(CODE_PREFS_KEY, JSON.stringify({ agent }));
      resetCodeVisit();
      expect(codePreferences().agent).toBeNull();
    }
  });

  it("the Code page and side menu share the preferred project after a restart, until the page picks another", () => {
    chooseCodeProject(ROOT);
    resetCodeVisit();
    expect(getCodeProject()).toBe(ROOT);
    expect(shownProject(["/home/you/other", ROOT], getCodeProject())).toBe(ROOT);
    setCodeProject("/home/you/other");
    expect(getCodeProject()).toBe("/home/you/other");
    setCodeProject(null);
    expect(getCodeProject()).toBe(ROOT);
  });

  it("tolerates a broken record and unavailable storage, keeping Skip all for this run", () => {
    saved.set(CODE_VISIT_KEY, "unknown");
    saved.set(CODE_PREFS_KEY, "{");
    expect(codePreferences()).toEqual({ stage: "start", project: null, agent: null });
    vi.stubGlobal("localStorage", { getItem: () => { throw Error("denied"); }, setItem: () => { throw Error("full"); } });
    resetCodeVisit();
    advanceCodeVisit(true);
    expect(codePreferences().stage).toBe("done");
  });
});

describe("the start choice card: Make a page or Open a repository (UX G06 #1114)", () => {
  it("shows Make a page and Open a repository with destination project, machine and Ask explanation before detailed setup", () => {
    const pageHtml = renderToString(<CodeChoiceView {...choiceProps({ step: "start", project: "", projects: [], entry: "page", machine: "This Mac", simple: true })} />);
    expect(pageHtml).toContain('data-testid="code-choice-start"');
    expect(pageHtml).toContain('role="radiogroup"');
    expect(pageHtml).toMatch(/role="radio"[^>]*aria-checked="true"[^>]*data-testid="code-visit-entry-page"/);
    expect(pageHtml).toMatch(/role="radio"[^>]*aria-checked="false"[^>]*data-testid="code-visit-entry-repo"/);
    expect(pageHtml).toContain('data-testid="code-visit-destination"');
    expect(pageHtml).toContain('data-testid="code-visit-machine"');
    expect(pageHtml).toContain("This Mac");
    expect(pageHtml).toContain(t("codevisit.destWorkspace"));
    expect(pageHtml).toContain(t("codevisit.permissionsSummary"));
    expect(pageHtml).toContain('data-testid="code-visit-scope-toggle"');
    expect(pageHtml.toLowerCase()).not.toContain("scratch");

    const repoHtml = renderToString(<CodeChoiceView {...choiceProps({ step: "start", project: ROOT, projects: [ROOT], entry: "repo", machine: "This Mac" })} />);
    expect(repoHtml).toMatch(/role="radio"[^>]*aria-checked="true"[^>]*data-testid="code-visit-entry-repo"/);
    expect(repoHtml).toContain("project");
    expect(repoHtml).toContain("This Mac");
  });

  it("shows an unavailable location banner and a way to change it, without writing or launching anything", () => {
    const onFolder = vi.fn();
    const html = renderToString(<CodeChoiceView {...choiceProps({ step: "start", project: ROOT, projects: [ROOT], entry: "page", machine: "This Mac", locationUnavailable: true, unavailableKind: "gone", onFolder })} />);
    expect(html).toContain('data-testid="code-visit-location-unavailable"');
    expect(html).toContain('data-testid="code-visit-change-location"');
    expect(written).toEqual([]);
    press(choiceProps({ step: "start", project: ROOT, projects: [ROOT], entry: "page", machine: "This Mac", locationUnavailable: true, unavailableKind: "gone", onFolder }), "code-visit-change-location");
    expect(onFolder).toHaveBeenCalledOnce();
    expect(written).toEqual([]);
  });

  it("selecting Make a page or Open a repository writes nothing and preserves the saved view for a returning engineer", () => {
    saved.set(RECENT_KEY, JSON.stringify([{ agent: "claude", cwd: ROOT, at: 1 }]));
    const html = renderToString(<CodePreferences visit />);
    expect(html).toContain('data-step="start"');
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
    const writesAfterFirstRead = [...written];
    const onEntry = vi.fn();
    press(choiceProps({ step: "start", entry: "repo", onEntry }), "code-visit-entry-page");
    expect(onEntry).toHaveBeenCalledWith("page");
    expect(written).toEqual(writesAfterFirstRead);
    expect(codeView()).toBe("developer");
  });

  it("has all new start-code strings translated in ja, ko and zh with no em-dashes", () => {
    const keys = [
      "codevisit.start", "codevisit.startHint", "codevisit.entryPage", "codevisit.entryPageHint",
      "codevisit.entryRepo", "codevisit.entryRepoHint", "codevisit.destHeading", "codevisit.permissionsSummary",
      "codevisit.scopeToggle", "codevisit.advancedSetup", "codevisit.startPageAction", "codevisit.startRepoAction",
      "sessions.simpleScratch", "sessions.simpleScratchExplain", "sessions.locationUnavailable", "sessions.changeLocation",
    ] as const;
    const emDash = "\u2014";
    for (const lang of ["ja", "ko", "zh"] as const) {
      for (const k of keys) {
        expect(t(k, undefined, lang), `${lang} ${k}`).not.toBe(t(k, undefined, "en"));
        expect(t(k, undefined, lang), `${lang} ${k}`).not.toContain(emDash);
      }
    }
    for (const k of keys) expect(t(k, undefined, "en"), `en ${k}`).not.toContain(emDash);
  });
});

/** The words of a drawn page, as a person reads them. */
const said = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("the fourth card: what to see of Kit's work (item 251a)", () => {
  it("comes fourth and last, straight after the dial", () => {
    expect([...VISIT_STEPS]).toEqual([...ORDER]);
    expect(VISIT_STEPS.indexOf("view")).toBe(VISIT_STEPS.indexOf("dial") + 1);
    expect(VISIT_STEPS.at(-1)).toBe("view");
  });

  it("asks the question with its two answers, marks the view held, and says the one promise beside them", () => {
    for (const [view, owner, developer] of [["owner", "true", "false"], ["developer", "false", "true"]] as const) {
      const html = renderToString(<CodeChoiceView {...choiceProps({ step: "view", view })} />);
      expect(html).toContain('data-testid="code-choice-view"');
      for (const key of ["codevisit.view", "codevisit.viewHint", "codevisit.viewOwner", "codevisit.viewDeveloper", "codevisit.later"] as const) expect(said(html)).toContain(t(key));
      expect(said(html)).toContain("Kit asks before anything public, costly or irreversible, whichever you choose.");
      expect(html).toMatch(new RegExp(`aria-pressed="${owner}"[^>]*data-testid="code-visit-view-owner"`));
      expect(html).toMatch(new RegExp(`aria-pressed="${developer}"[^>]*data-testid="code-visit-view-developer"`));
    }
  });

  it("keeps the view that is pressed, writes only that key, and moves the visit nowhere", () => {
    press(choiceProps({ step: "view" }), "code-visit-view-developer");
    expect(codeView()).toBe("developer");
    expect(written).toEqual([CODE_VIEW_KEY]);
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
    press(choiceProps({ step: "view", view: "developer" }), "code-visit-view-owner");
    expect(codeView()).toBe("owner");
    expect(codePreferences().stage).toBe("start");
    expect(saved.has(CODE_VISIT_KEY)).toBe(false);
  });

  it("is the card whose Next says Done, start offers the entry action, and the three setup steps say Next", () => {
    for (const step of ORDER) {
      const html = renderToString(<CodePreferences visit />);
      // the words follow the kit button's own attributes (its class comes after the test id)
      const next = /data-testid="code-visit-next"[^>]*>([^<]*)</.exec(html)?.[1];
      expect(next, step).toBe(step === "start" ? t("codevisit.startPageAction") : step === "view" ? "Done" : "Next");
      // the card's one action is the kit's primary button, and the two ways past it are the kit's quiet ones
      expect(html, step).toMatch(/<button[^>]*data-testid="code-visit-next"[^>]*class="k-btn k-primary"/);
      for (const id of ["code-visit-skip", "code-visit-skip-all"]) expect(html, `${step} ${id}`).toMatch(new RegExp(`<button[^>]*data-testid="${id}"[^>]*class="k-btn k-quiet"`));
      expect(html, step).not.toMatch(/class="btn"/);
      advanceCodeVisit();
      resetCodeVisit();
    }
  });

  it("is where a visit kept at the dial goes on to, and a visit kept at the card resumes at it", () => {
    saved.set(CODE_VISIT_KEY, "dial");
    expect(codePreferences().stage).toBe("dial");
    advanceCodeVisit();
    expect(codePreferences().stage).toBe("view");
    resetCodeVisit();
    expect(codePreferences().stage).toBe("view");
    const html = renderToString(<CodePreferences visit />);
    expect(html).toContain('data-step="view"');
    expect(html).toContain('data-testid="code-choice-view"');
    advanceCodeVisit();
    resetCodeVisit();
    expect(codePreferences().stage).toBe("done");
    expect(saved.get(CODE_VISIT_KEY)).toBe("done");
  });

  it("is never asked of a person whose visit is finished: the choice is in Settings", () => {
    saved.set(CODE_VISIT_KEY, "done");
    expect(renderToString(<CodePreferences visit />)).toBe("");
    expect(renderToString(<CodePage />)).not.toContain("code-choice-view");
  });

  it("is left by Skip all from the card too, with the view as it was", () => {
    saved.set(CODE_VISIT_KEY, "view");
    renderToString(<CodePreferences visit />);
    expect(saved.get(CODE_VIEW_KEY)).toBe("owner");
    written.length = 0;
    advanceCodeVisit(true);
    expect(codePreferences().stage).toBe("done");
    expect(written).toEqual([CODE_VISIT_KEY]);
    expect(codeView()).toBe("owner");
  });

  it("is reached with the view already decided at the first card, before the project, the agent and the level that are asked there can show a new person to be a developer", () => {
    renderToString(<CodePreferences visit />);
    expect(saved.get(CODE_VIEW_KEY)).toBe("owner");
    chooseCodeProject(ROOT);
    chooseCodeAgent("codex", providers);
    chooseCodeLevel(ROOT, "edits_alone");
    resetCodeView();
    expect(codeView()).toBe("owner");
  });

  it("shows a person who used Code before the developer's view pressed, decided at the first card as well", () => {
    saved.set(RECENT_KEY, JSON.stringify([{ agent: "claude", cwd: ROOT, at: 1 }]));
    renderToString(<CodePreferences visit />);
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
    saved.set(CODE_VISIT_KEY, "view");
    resetCodeVisit();
    expect(renderToString(<CodePreferences visit />)).toMatch(/aria-pressed="true"[^>]*data-testid="code-visit-view-developer"/);
  });

  it("is decided at Settings' first draw too, when the person never met the visit", () => {
    saved.set(CODE_VISIT_KEY, "done");
    renderToString(<CodePreferences />);
    expect(saved.get(CODE_VIEW_KEY)).toBe("owner");
  });
});

describe("the row Show the code in Settings (item 251a)", () => {
  const toggleOf = (view: CodeView) => {
    const onView = vi.fn();
    return { onView, toggle: elements(ShowCodeRow({ view, onView })).find((e) => e.type === Toggle)! };
  };

  it("is off for the owner's view and on for the developer's, with its name and its note", () => {
    const off = renderToString(<ShowCodeRow view="owner" onView={vi.fn()} />);
    const on = renderToString(<ShowCodeRow view="developer" onView={vi.fn()} />);
    expect(off).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-label="Show the code"/);
    expect(on).toMatch(/role="switch"[^>]*aria-checked="true"[^>]*aria-label="Show the code"/);
    expect(off).toContain("<b>Show the code</b>");
    expect(said(off)).toContain(t("codevisit.showCodeHint"));
    expect(off).toContain('data-testid="code-view-toggle"');
  });

  it("a press of the switch asks for the other view, and nothing else", () => {
    const owner = toggleOf("owner");
    (owner.toggle.props.onChange as (on: boolean) => void)(true);
    expect(owner.onView.mock.calls).toEqual([["developer"]]);
    const developer = toggleOf("developer");
    (developer.toggle.props.onChange as (on: boolean) => void)(false);
    expect(developer.onView.mock.calls).toEqual([["owner"]]);
  });

  it("is on the Settings page after its cards, wired to the one choice, and is not on the visit", () => {
    saved.set(RECENT_KEY, JSON.stringify([{ agent: "claude", cwd: ROOT, at: 1 }]));
    const settings = renderToString(<CodePreferences />);
    expect(settings).toMatch(/aria-checked="true"[^>]*aria-label="Show the code"/);
    expect(settings.indexOf('data-testid="code-choice-dial"')).toBeLessThan(settings.indexOf('data-testid="code-view-row"'));
    setCodeView("owner");
    expect(renderToString(<CodePreferences />)).toMatch(/aria-checked="false"[^>]*aria-label="Show the code"/);
    expect(renderToString(<CodePreferences visit />)).not.toContain("code-view-row");
  });

  it("makes Settings' Code page a page of Settings (`st-page`), so that a search for its row hides the cards, and leaves the visit's layout as it was", () => {
    expect(renderToString(<CodePreferences />)).toContain('class="code-preferences st-page"');
    const visit = renderToString(<CodePreferences visit />);
    expect(visit).toContain('class="code-preferences"');
    expect(visit).not.toContain("st-page");
  });

  describe("and Settings' search", () => {
    afterEach(() => { clearSettingsQuery(); scopeTo(null); forgetIndex(); });

    it("finds it by its name, by its note and by its page's name, and counts it once on the Code page", () => {
      for (const query of ["show the code", "kit's note", "never what Kit may do", "code show"]) {
        expect(searchSettings(query).counts.code, query).toBe(1);
        expect(searchSettings(query).pages, query).toContain("code");
        expect(rowShown("code", t("codevisit.showCode"), query), query).toBe(true);
      }
      expect(hasLine("code", t("codevisit.showCode"))).toBe(true);
    });

    it("holds it back for a query that its words do not hold, and shows it whole when only the page's name is typed", () => {
      expect(rowShown("code", t("codevisit.showCode"), "volume")).toBe(false);
      expect(rowShown("code", t("codevisit.showCode"), t("codevisit.settings"))).toBe(true);
      // a word only a card says finds the page as a whole, which then shows the row beside its cards
      expect(pageWhole("code", t("codevisit.agentHint").split(" ").slice(0, 3).join(" "))).toBe(true);
    });

    it("draws it with its words marked while a search is on, and nothing of it when the query is not its", () => {
      scopeTo("code");
      setSettingsQuery("show the code");
      const found = renderToString(<ShowCodeRow view="owner" onView={vi.fn()} />);
      expect(found).toContain('data-find-row=""');
      expect(found).toContain('<mark class="st-mark">Show the code</mark>');
      setSettingsQuery("volume");
      expect(renderToString(<ShowCodeRow view="owner" onView={vi.fn()} />)).not.toContain("st-row");
    });

    it.each([["ja", "コードを表示"], ["ko", "코드 보기"], ["zh", "显示代码"]] as const)("finds it by its own words in %s", (lang, name) => {
      setLang(lang);
      expect(t("codevisit.showCode")).toBe(name);
      expect(searchSettings(name).counts.code).toBe(1);
      expect(rowShown("code", name, name)).toBe(true);
      setLang("en");
    });
  });
});

describe("the safety boundary", () => {
  it("reads Providers' active sign-in and records every host and bridge call; pressing choices writes preferences only", async () => {
    const calls: string[] = [];
    const record = <T extends object>(name: string, methods: T): T => new Proxy(methods, {
      get(target, key) {
        if (typeof key !== "string") return undefined;
        return (...args: unknown[]) => {
          calls.push(`${name}.${key}`);
          const fn = (target as Record<string, (...a: unknown[]) => unknown>)[key];
          if (!fn) throw Error(`Unexpected capability: ${name}.${key}`);
          return fn(...args);
        };
      },
    });
    const groups = [{ cli: "claude", active: "work", accounts: [{ id: "work" }] }, { cli: "codex", active: "default", accounts: [{ id: "default" }] }] as AccountGroup[];
    const host = record("host", {
      providers: async () => providers,
      providerSignin: async () => null,
    }) satisfies Pick<SessionHost, "providers" | "providerSignin">;
    const accounts = record("accounts", {
      status: async (cli: unknown, account: unknown) => {
        expect(account).toBe(cli === "claude" ? "work" : "default");
        return { logged_in: cli === "claude", email: null, plan: null, method: null };
      },
    }) satisfies Pick<AccountHost, "status">;
    // A browser's account list comes through the bridge. Even that read is recorded.
    const bridge = record("bridge", { request: async () => ({ groups }) });
    const data = await readVisitProviders(host, { status: accounts.status }, async () => (await bridge.request()).groups);
    expect(calls).toEqual(["host.providers", "bridge.request", "accounts.status", "accounts.status"]);
    calls.length = 0;
    const p = choiceProps({ step: "agent", providers: data });
    press(p, "code-visit-agent-codex");
    chooseCodeProject(ROOT);
    press(choiceProps(), "code-visit-level-edits_alone");
    advanceCodeVisit();
    expect(calls).toEqual([]);
    expect([...new Set(written)].sort()).toEqual([CODE_PREFS_KEY, CODE_VISIT_KEY, KIT_KEY].sort());
    expect(codePreferences()).toMatchObject({ project: ROOT, agent: "codex" });
    expect(projectOf(kitProjects(), ROOT).level).toBe("edits_alone");
    expect(getCodeProject()).toBe(ROOT);
  });

  it("never offers or accepts pi or OmO, even when installed, signed in or mislabeled as chats", () => {
    expect(visitAgents(providers).map((v) => v.id)).toEqual(["claude", "codex"]);
    const html = renderToString(<CodeChoiceView {...choiceProps({ step: "agent" })} />);
    expect(html).not.toContain("code-visit-agent-pi");
    expect(html).not.toContain("code-visit-agent-omo");
    for (const id of ["pi", "omo", "unknown"]) chooseCodeAgent(id, providers);
    expect(codePreferences().agent).toBeNull();
    expect(written).toEqual([]);
  });

  it("starts the dial at Asks every time, makes no write on rendering or skipping, and changes only on a press", () => {
    expect(emptyProject().level).toBe("asks_every_time");
    const p = choiceProps();
    const buttons = elements(CodeChoiceView(p)).filter((e) => {
      const id = e.props["data-testid"];
      return typeof id === "string" && id.startsWith("code-visit-level-");
    });
    expect(buttons.map((e) => e.props["aria-pressed"])).toEqual([true, false, false, false]);
    expect(renderToString(<CodeChoiceView {...p} />)).toContain("Going live always asks, at every level.");
    advanceCodeVisit(true);
    expect(written).toEqual([CODE_VISIT_KEY]);
    expect(kitProjects()).toEqual({});
    press(p, "code-visit-level-everything_in_project");
    expect(projectOf(kitProjects(), ROOT).level).toBe("everything_in_project");
    expect(written).toEqual([CODE_VISIT_KEY, KIT_KEY]);
  });

  it("with no project, shows the safe default and explains why a level cannot be changed", () => {
    const html = renderToString(<CodeChoiceView {...choiceProps({ project: "", projects: [], level: emptyProject().level })} />);
    expect(html.match(/disabled=""/g)).toHaveLength(4);
    expect(html).toContain(t("codevisit.needsProject"));
    chooseCodeLevel("", "everything_in_project");
    expect(written).toEqual([]);
  });

  it("all dial levels still ask before going live, including with a kept rule", () => {
    for (const level of KIT_LEVELS) {
      chooseCodeLevel(ROOT, level);
      expect(kitDecide({ action: "live", outside: false, alwaysAllowed: true }, projectOf(kitProjects(), ROOT).level, newConnection(0, 0), 1)).toMatchObject({ answer: "ask", mayAlwaysAllow: false });
    }
  });
});

describe("provider states and words", () => {
  it("uses Providers' own status line for signed in, signed out, off, missing and unreadable paths", () => {
    const views = [provider("claude"), provider("codex"), provider("opencode", { off: true }), provider("gemini", { found: null }), provider("grok", { path: "/gone", path_ok: false })];
    const signins = { claude: { logged_in: true, email: "person@example.test", plan: "pro" }, codex: { logged_in: false } };
    const html = renderToString(<CodeChoiceView {...choiceProps({ step: "agent", providers: { views, signins } })} />);
    for (const v of views) expect(html).toContain(statusLine(v, signins[v.id as keyof typeof signins], planName).text);
  });

  it("reads no versions and performs no login or account switch; a failed status remains unknown", async () => {
    const status = vi.fn(async () => { throw Error("unavailable"); });
    const data = await readVisitProviders({ providers: async () => [provider("codex"), provider("cursor-agent")], providerSignin: async () => ({ logged_in: false }) }, { list: async () => [{ cli: "codex", active: "default", accounts: [{ id: "default" }] }] as AccountGroup[], status }, async () => { throw Error("bridge must not be used"); });
    expect(data.signins).toEqual({ "cursor-agent": { logged_in: false } });
    expect(status).toHaveBeenCalledOnce();
  });

  it("Grok uses the active account's sign-in before the provider's default account, just as Providers does", async () => {
    const fallback = vi.fn(async () => ({ logged_in: true }));
    const status = vi.fn(async () => ({ logged_in: false, email: null, plan: null, method: null }));
    const data = await readVisitProviders({ providers: async () => [provider("grok")], providerSignin: fallback }, {
      list: async () => [{ cli: "grok", active: "work", accounts: [{ id: "default" }, { id: "work" }] }] as AccountGroup[], status,
    }, async () => []);
    expect(status).toHaveBeenCalledWith("grok", "work");
    expect(data.signins.grok?.logged_in).toBe(false);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("preserves an existing explicit project level when the visit is drawn or skipped", () => {
    chooseCodeLevel(ROOT, "edits_alone");
    const before = saved.get(KIT_KEY);
    renderToString(<CodeChoiceView {...choiceProps()} />);
    advanceCodeVisit(true);
    expect(saved.get(KIT_KEY)).toBe(before);
  });

  it("does not ask for a CLIProxyAPI-only account's status, as Providers does not", async () => {
    const status = vi.fn();
    const data = await readVisitProviders({ providers: async () => [provider("claude")] }, {
      list: async () => [{ cli: "claude", active: "cpa:1", accounts: [{ id: "cpa:1", source: "cpa" }] }] as AccountGroup[], status,
    }, async () => []);
    expect(data.signins).toEqual({});
    expect(status).not.toHaveBeenCalled();
  });

  it("propagates a failed provider list for the retry state and draws loading, empty and error states in place", async () => {
    await expect(readVisitProviders({ providers: async () => { throw Error("failed"); } }, { status: vi.fn() }, async () => [])).rejects.toThrow("failed");
    expect(renderToString(<CodeChoiceView {...choiceProps({ step: "agent", providers: null })} />)).toContain(t("ss.lookingAgents"));
    expect(renderToString(<CodeChoiceView {...choiceProps({ step: "agent", providers: null, failed: true })} />)).toContain(t("codevisit.loadFailed"));
    expect(renderToString(<CodeChoiceView {...choiceProps({ step: "agent", providers: { views: [], signins: {} } })} />)).toContain(t("codevisit.noAgents"));
  });

  it("has the cards' words in every language, including the Chinese spec's Settings and composer surface", () => {
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(renderToString(<CodeChoiceView {...choiceProps()} />)).toContain(t("codevisit.later"));
      expect(t("codevisit.project")).not.toBe("codevisit.project");
    }
  });

  it("has the fourth card's and the row's words in every language, each in its own and none an em-dash", () => {
    const keys = ["codevisit.view", "codevisit.viewHint", "codevisit.viewOwner", "codevisit.viewDeveloper", "codevisit.showCode", "codevisit.showCodeHint"] as const;
    // The dash is spelled as an escape so that this file, which looks for one, holds none itself.
    const emDash = "—";
    const english = keys.map((k) => t(k, undefined, "en"));
    for (const lang of ["ja", "ko", "zh"] as const) {
      keys.forEach((k, i) => {
        expect(t(k, undefined, lang), `${lang} ${k}`).not.toBe(english[i]);
        expect(t(k, undefined, lang), `${lang} ${k}`).not.toContain(emDash);
      });
      // the pane's own names stay as the lane's pane writes them: Diff is English everywhere, and Kit is never translated
      expect(t("codevisit.viewHint", undefined, lang)).toContain("Diff");
      expect(t("codevisit.viewHint", undefined, lang)).toContain("Kit");
    }
    for (const k of keys) expect(t(k, undefined, "en")).not.toContain(emDash);
  });
});

describe("the first visit's buttons (item 307)", () => {
  it("has one primary, Next or Done, with the two Skips beside it as quiet buttons", () => {
    resetCodeVisit();
    const html = renderToString(<CodePreferences visit />);
    // The footer is the kit's Button now (the card-by-card test above checks each step), so this one holds the rule that
    // item 307 set: a card has exactly one primary, and it is Next, with both Skips quiet and placed before it.
    expect(html.match(/k-primary/g) ?? []).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*data-testid="code-visit-next"[^>]*class="k-btn k-primary"/);
    for (const id of ["code-visit-skip-all", "code-visit-skip"]) {
      expect(html, id).toMatch(new RegExp(`<button[^>]*data-testid="${id}"[^>]*class="k-btn k-quiet"`));
      expect(html.indexOf(`data-testid="${id}"`), id).toBeLessThan(html.indexOf('data-testid="code-visit-next"'));
    }
  });
});
