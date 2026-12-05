// The one-press sign-in on a session that ended not signed in (item 260b): offered for Claude Code and Codex only, asking the
// shell once, and reading nothing from it but a yes or no. The shell's own side (fixed arguments, closed streams, the time
// limit) is agent_signin.rs's tests'.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { OnePressSignIn, pressSignIn, signInSaid } from "./OnePressSignIn";

afterEach(() => setLang("en"));

const html = (agent: string, host: { agentSignIn?: (a: string, acc?: string) => Promise<boolean> }) =>
  renderToString(createElement(OnePressSignIn, { host, agent, account: "work", label: agent }));

describe("the Sign in button", () => {
  it("is offered for Claude Code and Codex only, and only where the shell can start it", () => {
    const host = { agentSignIn: vi.fn(async () => true) };
    for (const agent of ["claude", "codex"]) expect(html(agent, host)).toContain('data-testid="session-signin-press"');
    for (const agent of ["opencode", "omp", "dsh", "grok", "cursor-agent", "my-own"]) expect(html(agent, host), agent).toBe("");
    // a browser with no app: no button at all
    expect(html("claude", {})).toBe("");
    // drawing it starts nothing
    expect(host.agentSignIn).not.toHaveBeenCalled();
  });

  it("asks the shell once with the session's agent and account, and only its yes or no decides what follows", async () => {
    const agentSignIn = vi.fn(async () => true);
    expect(await pressSignIn({ agentSignIn }, "claude", "work")).toBe("done");
    expect(agentSignIn).toHaveBeenCalledExactlyOnceWith("claude", "work");
    expect(await pressSignIn({ agentSignIn: async () => false }, "codex")).toBe("not");
    // anything but a plain true is not a sign-in: an answer that carried text is never shown or trusted
    expect(await pressSignIn({ agentSignIn: async () => "sk-SECRET" as unknown as boolean }, "codex")).toBe("not");
    expect(await pressSignIn({ agentSignIn: async () => Promise.reject(new Error("sk-SECRET")) }, "codex")).toBe("failed");
    // an agent the shell does not sign in is never asked
    const never = vi.fn(async () => true);
    expect(await pressSignIn({ agentSignIn: never }, "opencode")).toBe("failed");
    expect(never).not.toHaveBeenCalled();
  });

  it("is keyed by session and account where SessionView draws it, so one session's done never shows on another", () => {
    // The component keeps its phase in state; React reuses it for the next session unless the key differs.
    const src = readFileSync(new URL("./SessionView.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/<OnePressSignIn key=\{`\$\{rec\.id\}:\$\{rec\.account \?\? ""\}`\}/);
  });

  it("says what happened in words of its own, never the shell's", () => {
    expect(signInSaid("idle", "Codex")).toBe("");
    expect(signInSaid("waiting", "Codex")).toBe("Finish signing in to Codex in your browser. Manut AI waits up to 5 minutes.");
    expect(signInSaid("done", "Codex")).toBe("Codex is signed in. Press Restart to carry on.");
    expect(signInSaid("failed", "Codex")).not.toContain("SECRET");
  });

  it("is worded in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const key of ["ss.signin.press", "ss.signin.waiting"] as const) expect(t(key), `${lang} ${key}`).not.toBe(key);
      for (const phase of ["waiting", "done", "not", "failed"] as const) expect(signInSaid(phase, "Codex"), `${lang} ${phase}`).toContain("Codex");
    }
  });
});
