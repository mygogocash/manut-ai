// Item 272c: an ask a workflow's step made counts as harmless only when Kit's dial lets it go alone and Kit's reader, read again with
// nothing beside the lane counted as inside and no git setting known, says it only reads inside the lane. Every other ask counts, as
// every ask did in item 272. These read each ask through Kit's real reader and dial, never a stand-in.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dialVerdict, resetKitAsks } from "../code/kitAsks";
import { allowFolder, resetKitProjects, updateKitProjects } from "../code/project";
import type { EventOf } from "../lib/protocol";
import type { ChatEvent } from "../sessions/host";
import { harmlessAsk, type AskLane } from "./askVerdict";

const DEV = "/w/shop-site";
const LANE = "/w/.manut/lanes/shop-site/nightly-tests";
const lane: AskLane = { chat: "agent:s1", root: LANE, project: DEV, home: "/w" };

beforeEach(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
  };
  resetKitProjects();
  resetKitAsks();
});
afterEach(() => {
  resetKitProjects();
  resetKitAsks();
});

/** An ask as the shell sends one from a coding lane: its words for the person, and what the agent asked to do (`tool`). */
const ask = (tool: unknown, over: Record<string, unknown> = {}): ChatEvent => ({ event: "approval.request", request_id: "r1", title: "Allow this?", command: "", cwd: LANE, choices: ["deny", "once", "session"], tool, ...over });
const readFile = (...paths: string[]) => ask({ kind: "read", name: "Read", paths, cwd: LANE });
const run = (line: string, over: Record<string, unknown> = {}) => ask({ kind: "command", name: "Bash", line, cwd: LANE }, { title: "Run this command?", command: line, ...over });
const harmless = (ev: ChatEvent) => harmlessAsk(ev, lane);

describe("an ask that only reads inside the lane (item 272c)", () => {
  it("is harmless as a file read inside the lane's own folder, by a relative or a full path", () => {
    expect(harmless(readFile("src/app.ts"))).toBe(true);
    expect(harmless(readFile(`${LANE}/src/app.ts`, "README.md"))).toBe(true);
    expect(harmless(ask({ kind: "read", name: "Grep", paths: ["src"], cwd: LANE }))).toBe(true);
  });

  it("is harmless as a shell command Kit reads as one that only reads, inside the lane", () => {
    for (const line of ["cat src/app.ts", "rg -n TODO src", "ls", "head -n 20 README.md", "cd src && cat app.ts"]) expect(harmless(run(line)), line).toBe(true);
  });

  it("is never a check, though Kit's dial lets one go alone: tests, type checks and linters run the project's own code", () => {
    for (const line of ["pnpm test", "pnpm vitest run", "pnpm exec tsc --noEmit", "cargo test", "pytest", "pnpm lint"]) {
      // the dial would let it go: what keeps it counted is that it runs code, not the dial
      expect(dialVerdict(run(line) as unknown as EventOf<"approval.request">, { chat: lane.chat, root: LANE, project: DEV, home: "/w", careful: true }), line).toBe("allow");
      expect(harmless(run(line)), line).toBe(false);
    }
  });

  it("is never a step that changes, deletes, installs, saves, sends or goes live", () => {
    for (const kind of ["edit", "write", "delete"]) expect(harmless(ask({ kind, name: "Edit", paths: ["src/app.ts"], cwd: LANE })), kind).toBe(false);
    const lines = [
      "touch src/new.ts",
      "cat src/app.ts > src/copy.ts",
      "sed -i '' s/a/b/ src/app.ts",
      "rm src/app.ts",
      "mkdir -p src/qr",
      "pnpm add qrcode",
      "pnpm install",
      "pnpm build",
      "git add -A",
      "git commit -m wip",
      "git push",
      "gh pr create --fill",
      "curl https://example.com",
      "npm publish",
      "./scripts/deploy.sh",
    ];
    for (const line of lines) expect(harmless(run(line)), line).toBe(false);
  });

  it("is never a read outside the lane's own folder: the developer's own folder, another folder, the home folder, or one the person let Kit read", () => {
    expect(harmless(readFile(`${DEV}/src/app.ts`))).toBe(false);
    expect(harmless(readFile("/etc/hosts"))).toBe(false);
    expect(harmless(readFile("../other-lane/src/app.ts"))).toBe(false);
    expect(harmless(readFile("~/notes.txt"))).toBe(false);
    expect(harmless(run("cat /etc/hosts"))).toBe(false);
    expect(harmless(run(`cat ${DEV}/src/app.ts`))).toBe(false);
    updateKitProjects((p) => allowFolder(p, DEV, "/w/docs"));
    // the dial lets Kit read a folder the person allowed; a read there is still outside the lane
    expect(dialVerdict(readFile("/w/docs/guide.md") as unknown as EventOf<"approval.request">, { chat: lane.chat, root: LANE, project: DEV, home: "/w", careful: true })).toBe("allow");
    expect(harmless(readFile("/w/docs/guide.md"))).toBe(false);
  });

  it("is never a shell command while the project lets Kit read a folder beside it, since the shell may have gone there; a file read names its own paths", () => {
    expect(harmless(run("cat src/app.ts"))).toBe(true);
    updateKitProjects((p) => allowFolder(p, DEV, "/w/docs"));
    expect(harmless(run("cat src/app.ts"))).toBe(false);
    expect(harmless(readFile("src/app.ts"))).toBe(true);
  });

  it("is never a file that looks like it holds keys, nor git's own settings", () => {
    expect(harmless(readFile(".env"))).toBe(false);
    expect(harmless(run("cat .env"))).toBe(false);
    expect(harmless(readFile("deploy/id_ed25519"))).toBe(false);
    expect(harmless(readFile(".git/config"))).toBe(false);
    expect(harmless(run("cat .git/config"))).toBe(false);
  });

  it("is never a git step whose meaning the person's git settings decide", () => {
    for (const line of ["git status", "git diff", "git log -p", "git show HEAD"]) expect(harmless(run(line)), line).toBe(false);
  });

  it("is never an ask that is not a file read or a shell command, or that the shell did not read whole", () => {
    const bad: unknown[] = [
      // an MCP server's tool, a web fetch, a computer use step and a kind this build does not know
      { kind: "other", name: "mcp__slack__post_message", server: "slack" },
      { kind: "fetch", name: "WebFetch" },
      { kind: "other", name: "computer", computer: { act: "click", app: "Mail" } },
      { kind: "search", name: "Search", paths: ["src"], cwd: LANE },
      // not an object, or no kind
      "Read",
      ["read"],
      null,
      { name: "Read", paths: ["src/app.ts"], cwd: LANE },
      // a read with no paths, paths that are not a list of text, or a relative path with no folder to read it from
      { kind: "read", name: "Read", cwd: LANE },
      { kind: "read", name: "Read", paths: "src/app.ts", cwd: LANE },
      { kind: "read", name: "Read", paths: [], cwd: LANE },
      { kind: "read", name: "Read", paths: ["src/app.ts", 7], cwd: LANE },
      { kind: "read", name: "Read", paths: ["src/app.ts"] },
      // a command with no line, one too long for the dial (only the card's copy), or an empty one
      { kind: "command", name: "Bash", cwd: LANE },
      { kind: "command", name: "Bash", shownLine: "cat src/app.ts", cwd: LANE },
      { kind: "command", name: "Bash", line: "", cwd: LANE },
    ];
    for (const tool of bad) expect(harmless(ask(tool)), JSON.stringify(tool)).toBe(false);
    // an ask with no `tool`, read only by its words: the dial reads such words, but they are not the agent's own message
    expect(harmless({ event: "approval.request", request_id: "r1", title: "Allow Read?", command: "src/app.ts", cwd: LANE, choices: ["deny", "once", "session"] })).toBe(false);
    expect(harmless({ event: "approval.request", request_id: "r1", title: "Run this command?", command: "cat src/app.ts", cwd: LANE, choices: ["deny", "once", "session"] })).toBe(false);
  });

  it("is never an ask that is not live, whole and current", () => {
    const over: Record<string, unknown>[] = [
      { replay: true },
      { outdated: true },
      { plan: "1. Read the file" },
      { kind: "money" },
      { kind: "public_post" },
      { request_id: undefined },
      { request_id: "" },
      { request_id: 7 },
      { choices: undefined },
      { choices: "once" },
      { choices: ["once", 1] },
      // with no Allow once to give, the dial leaves it to the person
      { choices: ["deny", "session"] },
      { title: undefined },
      { command: undefined },
      { cwd: 7 },
      { event: "clarify.request" },
    ];
    for (const o of over) expect(harmless({ ...readFile("src/app.ts"), ...o }), JSON.stringify(o)).toBe(false);
    // the same ask with none of these is harmless, so each one above is what counted it
    expect(harmless(readFile("src/app.ts"))).toBe(true);
    expect(harmless({ ...readFile("src/app.ts"), outdated: false })).toBe(true);
  });

  it("counts an ask whose reading throws", () => {
    const tool = {
      get kind() {
        return "read";
      },
      get paths(): string[] {
        throw new Error("a shape nobody expected");
      },
    };
    expect(harmless(ask(tool))).toBe(false);
  });
});
