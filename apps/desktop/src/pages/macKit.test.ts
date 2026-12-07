// Item 251f: when this Mac has Kit for Home's Make on Connected. Each rule of `macKit` is pinned on its own, with everything else in
// place, so the test of a rule fails when that rule is taken out and not another's: the team listed, the project and the agent
// chosen, the folder not found gone, the agent the Code page's own box offers, and the sign-in the app has read.
import { describe, expect, it } from "vitest";
import type { Account, AccountCli, AccountGroup } from "../lib/protocol";
import type { AgentInfo } from "../sessions/agents";
import { pathKey } from "../sessions/folders";
import type { LoginStatus } from "../settings/accounts/native";
import { macKit, type MacKitSources } from "./macKit";

const PROJECT = "/Users/mali/northlight-portal";

/** The agents a Mac has, as the shell lists them: pi cannot ask before a tool runs (item 139), so the Code page's box never offers it. */
const AGENTS: AgentInfo[] = [
  { id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" },
  { id: "codex", label: "Codex", mode: "chat", path: "/bin/codex" },
  { id: "opencode", label: "OpenCode", mode: "chat", path: "/bin/opencode" },
  { id: "pi", label: "pi", mode: "chat", path: "/bin/pi" },
];

const account = (over: Partial<Account> = {}): Account => ({ id: "default", label: "", email: "", state: "ready", ...over });
const group = (cli: AccountCli, accounts: Account[], active: string | null = "default"): AccountGroup => ({ cli, installed: true, active, accounts });
const status = (logged_in: boolean): LoginStatus => ({ logged_in, email: null, plan: null, method: null });
/** Claude Code's one account, read as signed in. */
const signedIn = { groups: [group("claude", [account()])], status: { "claude:default": status(true) } };

/** Everything in place: the team listed, the project and Claude Code chosen, the agent offered and signed in. */
const src = (over: Partial<MacKitSources> = {}): MacKitSources => ({
  teamListed: true,
  project: PROJECT,
  agent: "claude",
  agents: AGENTS,
  recent: [],
  gone: [],
  accounts: signedIn,
  ...over,
});

describe("Kit on this Mac, for Home's Make on Connected", () => {
  it("is the project and the agent the person chose, named as this Mac names the agent, once every rule below is met", () => {
    expect(macKit(src())).toEqual({ agent: "claude", agentWord: "Claude Code", folder: PROJECT, account: "" });
  });

  it("waits while the team is not listed, so a Kit that is about to be there is never passed over for a lane", () => {
    expect(macKit(src({ teamListed: false }))).toBeNull();
  });

  it("is none until the person has chosen a project, and none until they have chosen an agent", () => {
    expect(macKit(src({ project: null }))).toBeNull();
    expect(macKit(src({ project: "" }))).toBeNull();
    expect(macKit(src({ agent: null }))).toBeNull();
  });

  it("is none once the app has found the project's folder gone, however the path is spelled", () => {
    expect(macKit(src({ gone: [pathKey(PROJECT)] }))).toBeNull();
    // the kept choice has a trailing slash and the run found the folder gone under the plain spelling: still the same folder
    expect(macKit(src({ project: `${PROJECT}/`, gone: [pathKey(PROJECT)] }))).toBeNull();
    // another folder gone is that folder's, not this project's
    expect(macKit(src({ gone: [pathKey("/Users/mali/elsewhere")] }))).not.toBeNull();
  });

  it("is none while the shell has not listed this Mac's agents", () => {
    expect(macKit(src({ agents: null }))).toBeNull();
  });

  it("is none when the agent chosen is not one the Code page's box offers: not installed, turned off, gone, or one that cannot ask first", () => {
    expect(macKit(src({ agents: AGENTS.map((a) => (a.id === "claude" ? { ...a, path: null } : a)) }))).toBeNull();
    expect(macKit(src({ agents: AGENTS.map((a) => (a.id === "claude" ? { ...a, off: true } : a)) }))).toBeNull();
    expect(macKit(src({ agents: AGENTS.filter((a) => a.id !== "claude") }))).toBeNull();
    // pi has no account to read, so only the box's own rule keeps it out
    expect(macKit(src({ agent: "pi", accounts: { groups: [], status: {} } }))).toBeNull();
  });

  it("is none while the agent is read as signed out, by the CLI's own word or by the bridge's state when the CLI could not be asked", () => {
    expect(macKit(src({ accounts: { groups: [group("claude", [account()])], status: { "claude:default": status(false) } } }))).toBeNull();
    expect(macKit(src({ accounts: { groups: [group("claude", [account({ state: "login" })])], status: {} } }))).toBeNull();
  });

  it("waits while this Mac's accounts have not been read, rather than offer Make for a moment and take it away", () => {
    for (const agent of ["claude", "codex"]) expect(macKit(src({ agent, accounts: { groups: null, status: {} } })), agent).toBeNull();
    // read as signed in, it is offered
    expect(macKit(src({ accounts: signedIn }))).not.toBeNull();
  });

  it("offers an agent whose sign-in the app cannot read, as the first visit and the + menu do: unknown is not signed out", () => {
    const read = { groups: [group("claude", [account({ state: "login" })])], status: {} };
    expect(macKit(src({ agent: "opencode", accounts: read }))).toEqual({ agent: "opencode", agentWord: "OpenCode", folder: PROJECT, account: "" });
    // not even a read of the accounts changes that, so it does not wait for one
    expect(macKit(src({ agent: "opencode", accounts: { groups: null, status: {} } }))).not.toBeNull();
  });

  it("reads the sign-in of the account a new session runs as, and names it for the lane as the + menu names it", () => {
    const groups = [group("claude", [account(), account({ id: "work", label: "Work" })], "work")];
    expect(macKit(src({ accounts: { groups, status: { "claude:default": status(false), "claude:work": status(true) } } }))).toMatchObject({ account: "as Work" });
    expect(macKit(src({ accounts: { groups, status: { "claude:default": status(true), "claude:work": status(false) } } }))).toBeNull();
  });
});
