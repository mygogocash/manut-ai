// Like the empty-page specs, these draw the real page and press the pure view's buttons. Every host and bridge method of
// the stand-in is recorded, so a preference cannot accidentally become a launch, a sign-in, a send or an agent-file write.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KIT_LEVELS, kitDecide, newConnection } from "@manut/member-grants";
import { CodePage } from "../pages/CodePage";
import { CodePreferences, CodeChoiceView } from "./FirstVisit";
import { advanceCodeVisit, chooseCodeAgent, chooseCodeLevel, chooseCodeProject, CODE_PREFS_KEY, CODE_VISIT_KEY, codePreferences, readVisitProviders, resetCodeVisit, visitAgents } from "./codeVisitState";
import { emptyProject, KIT_KEY, projectOf, kitProjects, resetKitProjects } from "./project";
import { getCodeProject, setCodeProject, shownProject } from "./codeProject";
import { setLang, t } from "../i18n";
import { planName } from "../settings/accounts/rules";
import { statusLine, type ProviderView } from "../settings/providers/model";
import type { SessionHost } from "../sessions/host";
import type { AccountHost } from "../settings/accounts/native";
import type { AccountGroup } from "../lib/protocol";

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
  resetKitProjects();
  setCodeProject(null);
  setLang("en");
});
afterEach(() => { vi.unstubAllGlobals(); resetCodeVisit(); resetKitProjects(); });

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
  return [el, ...elements(el.props.children as ReactNode)];
}
const choiceProps = (over: Partial<Parameters<typeof CodeChoiceView>[0]> = {}): Parameters<typeof CodeChoiceView>[0] => ({
  step: "dial", project: ROOT, projects: [ROOT], agent: null, providers: { views: visitAgents(providers), signins: {} },
  failed: false, level: projectOf(kitProjects(), ROOT).level, canNew: true, canBring: true,
  onProject: chooseCodeProject, onFolder: vi.fn(), onNew: vi.fn(), onAgent: (id) => chooseCodeAgent(id, providers),
  onBring: vi.fn(), onLevel: (level) => chooseCodeLevel(ROOT, level), onRetry: vi.fn(), ...over,
});
const press = (p: Parameters<typeof CodeChoiceView>[0], id: string) => {
  const button = elements(CodeChoiceView(p)).find((e) => e.props["data-testid"] === id)!;
  (button.props.onClick as () => void)();
};

it("offers the project card instead of the build box on the first Code visit", () => {
  const html = renderToString(<CodePage />);
  expect(html).toContain('data-testid="code-first-visit"');
  expect(html).toContain('data-step="project"');
  expect(html).not.toContain('data-testid="next-step"');
});

describe("the visit", () => {
  it("asks one thing at a time, in order; Next or Skip advances and the last step ends it for good", () => {
    for (const step of ["project", "agent", "dial"] as const) {
      expect(codePreferences().stage).toBe(step);
      const html = renderToString(<CodePreferences visit />);
      expect(html).toContain(`data-step="${step}"`);
      for (const other of ["project", "agent", "dial"].filter((s) => s !== step)) expect(html).not.toContain(`data-testid="code-choice-${other}"`);
      expect(html).toContain("You can change this later in Settings");
      expect(html).toContain('data-testid="code-visit-skip"');
      expect(html).toContain('data-testid="code-visit-skip-all"');
      advanceCodeVisit();
      resetCodeVisit();
    }
    expect(codePreferences().stage).toBe("done");
    expect(renderToString(<CodePreferences visit />)).toBe("");
    expect(renderToString(<CodePage />)).toContain('data-testid="next-step"');
    expect(saved.get(CODE_VISIT_KEY)).toBe("done");
  });

  it.each([0, 1, 2])("Skip all at step %s survives a quit, and repeated advances never reopen it", (n) => {
    for (let i = 0; i < n; i++) advanceCodeVisit();
    advanceCodeVisit(true);
    resetCodeVisit();
    expect(codePreferences().stage).toBe("done");
    advanceCodeVisit();
    expect(codePreferences().stage).toBe("done");
    expect(written.every((k) => k === CODE_VISIT_KEY)).toBe(true);
  });

  it("Settings keeps all three choices available without reopening the visit", () => {
    advanceCodeVisit(true);
    const html = renderToString(<CodePreferences />);
    for (const step of ["project", "agent", "dial"]) expect(html).toContain(`data-testid="code-choice-${step}"`);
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
    expect(codePreferences()).toEqual({ stage: "project", project: null, agent: null });
    vi.stubGlobal("localStorage", { getItem: () => { throw Error("denied"); }, setItem: () => { throw Error("full"); } });
    resetCodeVisit();
    advanceCodeVisit(true);
    expect(codePreferences().stage).toBe("done");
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
});
