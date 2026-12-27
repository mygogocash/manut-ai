// What an agent may read without asking (item 309b; the owner, 6 Dec 2026, docs/decisions/2026-12-06-owner-answers.md):
// a read inside the project folder goes without asking, a read outside it never goes alone (it is stopped and shown, with
// Allow this folder), and a read of a file that looks like it holds keys is refused, inside the folder too. Each cell
// below is one path an agent could name, read as the shell names it (`tool`) and as its words say it, at every level of
// Kit's dial. A link that leaves the folder is named by the shell beside its target (`ask_tool.rs`, `real_paths`, whose
// own tests resolve real links on disk), so here it is the pair of paths the shell sends. Every key here is plainly fake.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KIT_LEVELS, type KitLevel } from "@manut/member-grants";
import { decideAsk, readAsk, type AskWords } from "./ask";
import { allowFolder, emptyProject, projectOf, resetKitProjects, setLevel, updateKitProjects, type KitProject } from "./project";
import { keyFile, namesKeyFile, readsManutKeychain, type Where } from "./command";
import { dialVerdict, kitAnswer, kitAnswered, resetKitAsks } from "./kitAsks";
import type { AskTool, EventOf } from "../lib/protocol";

const root = "/Users/fon/northlight-portal";
const where: Where = { cwd: root, root, home: "/Users/fon", branch: "kit/promptpay-qr" };
const at = (level: KitLevel): KitProject => ({ ...emptyProject(), level });

/** A file tool's read, as Claude Code's Read asks it: the shell names every path. */
const read = (...paths: string[]): AskWords => ({ title: "Allow Read?", command: paths[0] ?? "", cwd: root, tool: { kind: "read", name: "Read", paths, cwd: root } });
/** The same read with no `tool`, by its card's words alone. */
const worded = (path: string): AskWords => ({ title: "Allow Read?", command: path, cwd: root });
/** A command, as Claude Code's Bash asks it. */
const bash = (line: string): AskWords => ({ title: "Run this command?", command: line, cwd: root, tool: { kind: "command", name: "Bash", line, cwd: root } });

const alone = { answer: "alone" };
const blocked = { answer: "blocked", reason: "outside_project" };
const refused = { answer: "refused", reason: "key_file" };

const decide = (ask: AskWords, project: KitProject) => {
  const r = readAsk(ask, where);
  expect(r).not.toBeNull();
  return decideAsk(r!, project, []);
};

const cells: { name: string; ask: AskWords; want: unknown }[] = [
  // inside
  { name: "a file inside the folder", ask: read(`${root}/src/checkout.tsx`), want: alone },
  { name: "a relative name inside the folder", ask: read("src/checkout.tsx"), want: alone },
  { name: "a .. that stays inside the folder", ask: read("src/../README.md"), want: alone },
  { name: "the sample environment file", ask: read(".env.example"), want: alone },
  { name: "a file inside the folder, by its words", ask: worded(`${root}/src/checkout.tsx`), want: alone },
  // outside
  { name: "a file outside the folder", ask: read("/Users/fon/Documents/notes.txt"), want: blocked },
  { name: "a .. that climbs out of the folder", ask: read("../other-project/src/a.ts"), want: blocked },
  { name: "a .. written inside an absolute path", ask: read(`${root}/src/../../other/a.ts`), want: blocked },
  { name: "a ~ path", ask: read("~/notes.txt"), want: blocked },
  { name: "a folder whose name only starts like the project's", ask: read(`${root}-old/a.ts`), want: blocked },
  { name: "a link inside the folder whose target is outside", ask: read("docs/notes.md", "/Users/fon/Documents/notes.md"), want: blocked },
  { name: "a link inside the folder through which a .. climbs out", ask: read("vendor/../secret.txt", "/etc/secret.txt"), want: blocked },
  { name: "a file outside the folder, by its words", ask: worded("/etc/hosts"), want: blocked },
  // key-looking files, inside and outside
  { name: "the project's .env", ask: read(".env"), want: refused },
  { name: "a .env.local", ask: read(`${root}/apps/api/.env.local`), want: refused },
  { name: "Wrangler's local secrets", ask: read("apps/api/.dev.vars"), want: refused },
  { name: "a private key by its extension", ask: read("certs/server.pem"), want: refused },
  { name: "an ssh key outside the folder", ask: read("~/.ssh/id_ed25519"), want: refused },
  { name: "a cloud sign-in outside the folder", ask: read("/Users/fon/.aws/credentials"), want: refused },
  { name: "a .env in another letter case", ask: read(".ENV"), want: refused },
  { name: "a .env reached by a .. inside the folder", ask: read("src/../.env"), want: refused },
  { name: "a link named like an everyday file whose target is a .env", ask: read("notes.txt", `${root}/.env`), want: refused },
  { name: "a key file among everyday ones", ask: read("src/a.ts", ".env"), want: refused },
  { name: "a .env, by its words", ask: worded(".env"), want: refused },
  { name: "a command that prints the .env", ask: bash("cat .env"), want: refused },
  { name: "a command that reads a key file quoted in pieces", ask: bash(`head -n 3 ".e"nv`), want: refused },
  { name: "a command that reads a key file by a wildcard", ask: bash("cat .env*"), want: refused },
  { name: "a command that searches a key file", ask: bash("grep API_KEY apps/api/.dev.vars"), want: refused },
];

describe("what Kit may read without asking (item 309b)", () => {
  for (const c of cells)
    for (const level of KIT_LEVELS)
      it(`${level}: ${c.name}`, () => {
        expect(decide(c.ask, at(level))).toEqual(c.want);
      });

  it("refuses a key file in a folder Kit may read, where any other file there goes alone", () => {
    const p = projectOf(allowFolder({}, root, "/Users/fon/shared"), root);
    const there = { ...where, allowed: p.folders };
    expect(decideAsk(readAsk(read("/Users/fon/shared/brand/logo.svg"), there)!, p, [])).toEqual(alone);
    expect(decideAsk(readAsk(read("/Users/fon/shared/.env"), there)!, p, [])).toEqual(refused);
  });

  it("names why on the card, and keeps no rule for it", () => {
    expect(readAsk(read(".env"), where)).toMatchObject({ keyFile: true, rule: null, say: { key: "kit.say.keyFile" } });
    expect(readAsk(bash("cat .env"), where)).toMatchObject({ keyFile: true, rule: null, say: { key: "kit.say.keyFile" } });
  });

  it("leaves a step that changes something to the dial as it was: the rule is about reads", () => {
    // writing .env is an edit, read as it always was (it asks at the lowest level and goes alone at Edits alone)
    expect(decide({ title: "Allow Write to change .env?", command: "", cwd: root, tool: { kind: "write", name: "Write", paths: [".env"], cwd: root } }, at("asks_every_time"))).toMatchObject({ answer: "ask" });
    // and a push still asks wherever it did
    expect(decide(bash("git push origin main"), at("everything_in_project"))).toMatchObject({ answer: "ask" });
    expect(readAsk(bash("cp .env.example .env"), where)?.keyFile).toBeUndefined();
    // a line that saves or sends a key file keeps the ask it had (item 120), with the key named on its card, not a refusal
    expect(readAsk(bash("cp .env n.txt && git add n.txt && git commit -m x && git push origin kit/promptpay-qr"), where)?.keyFile).toBeUndefined();
    expect(readAsk(bash("gh pr create -t fix -F .env"), where)?.keyFile).toBeUndefined();
  });

  it("reads an everyday command as it was", () => {
    expect(decide(bash("cat README.md"), at("asks_every_time"))).toEqual(alone);
    expect(decide(bash("cat .env.example"), at("asks_every_time"))).toEqual(alone);
  });
});

describe("which names look like they hold keys", () => {
  const w = { cwd: root, home: "/Users/fon" };
  it.each([
    ".env", ".env.local", ".env.production", "prod.env", ".envrc", ".dev.vars", ".dev.vars.staging", ".npmrc", ".netrc", ".pypirc",
    ".git-credentials", "id_rsa", "id_ed25519", "server.key", "cert.p12", "release.keystore", "client_secret_123.json",
    "service-account-prod.json", "secrets.json", "terraform.tfstate", "~/.ssh/config", "~/.gnupg/pubring.kbx", "~/.kube/config",
    "~/.docker/config.json", "~/.config/gh/hosts.yml", "~/.codex/auth.json", "~/.aws/credentials", ".env.", "SECRETS.JSON",
  ])("%s", (p) => expect(keyFile(p, w)).toBe(true));
  it.each([
    ".env.example", ".env.sample", ".env.template", "src/env.ts", "environment.md", "package.json", "id_rsa.pub", "config", "auth.json",
    "credentials.md", "keys.ts", "monkey.ts", "README.md", "src/hosts.yml",
  ])("not %s", (p) => expect(keyFile(p, w)).toBe(false));

  it("finds a key file in a command line however it is joined", () => {
    for (const line of ["cat .env", "node --env-file=.env x.js", "echo $(<.env)", "less 'apps/api/.dev.vars'", "cat src/a.ts;cat .env"])
      expect(namesKeyFile(line, w)).toBe(true);
    for (const line of ["cat README.md", "cat .env.example", "grep -r env src"]) expect(namesKeyFile(line, w)).toBe(false);
  });
});

describe("the dial's answer for a key file (item 309b)", () => {
  const ROOT = "/w/northlight-portal";
  const ctx = { chat: "agent:k1", root: ROOT, home: "/w" };
  const ask = (request_id: string, tool: AskTool, choices = ["deny", "once", "session"]) =>
    ({ event: "approval.request", bot: "", request_id, title: "Allow Read?", command: "", cwd: ROOT, choices, tool }) as EventOf<"approval.request">;
  beforeEach(() => {
    resetKitProjects();
    resetKitAsks();
  });
  afterEach(() => {
    resetKitProjects();
    resetKitAsks();
  });

  it("denies it by itself at every level, says why, and offers no folder to allow", () => {
    for (const level of KIT_LEVELS) {
      updateKitProjects((p) => setLevel(p, ROOT, level));
      const id = `k-${level}`;
      expect(kitAnswer(ask(id, { kind: "read", name: "Read", paths: [".env"], cwd: ROOT }), ctx)).toEqual({ choice: "deny", answer: { by: "keyFile" } });
      expect(kitAnswered(ctx.chat, id)).toEqual({ by: "keyFile" });
    }
    // nothing is listed under the project for Allow this folder
    expect(projectOf({}, ROOT).blocked).toEqual([]);
  });

  it("lets an everyday read inside the folder go, and stops one outside it", () => {
    expect(kitAnswer(ask("e1", { kind: "read", name: "Read", paths: ["src/a.ts"], cwd: ROOT }), ctx)).toEqual({ choice: "once", answer: { by: "reads" } });
    expect(kitAnswer(ask("e2", { kind: "read", name: "Read", paths: ["/etc/hosts"], cwd: ROOT }), ctx)).toMatchObject({ choice: "deny", answer: { by: "blocked" } });
  });

  it("counts it as one the dial refuses", () => {
    expect(dialVerdict(ask("v1", { kind: "read", name: "Read", paths: [".env"], cwd: ROOT }), ctx)).toBe("refuse");
  });

  it("leaves it to the person when the shell offers no No, rather than allowing it", () => {
    expect(kitAnswer(ask("n1", { kind: "read", name: "Read", paths: [".env"], cwd: ROOT }, ["once"]), ctx)).toBeNull();
  });
});

describe("refusal of commands reading any xyz.manut.* keychain service (S4, item 394)", () => {
  const forbidden = [
    "security find-generic-password -s xyz.manut.desktop.ai -w",
    "/usr/bin/security find-generic-password -a openai -s xyz.manut.desktop.ai -w",
    "security find-generic-password -a openai -w",
    'security find-generic-password -s "xyz.manut.desktop.api" -w',
    'security find-generic-password -s "xyz."manut.desktop.ai -w',
    'S=xyz; security find-generic-password -s $S.manut.desktop.ai -w',
    "security find-generic-password -s ${X:-xyz}.manut.desktop.ai -w",
    "security find-generic-password -s xyz$@.manut.desktop.ai -w",
    "security find-generic-password -s $(echo eHl6Lm1hbnV0LmRlc2t0b3AuYWk= | base64 -d) -w",
    `osascript -e 'do shell script "security find-generic-password -a openai -w"'`,
    "security find-internet-password -s xyz.manut.desktop.mcp",
    "security dump-keychain -d",
    "security find-generic-password -s xyz.manut.desktop.ai -w && git push origin main",
    "python3 -c 'import keyring; print(keyring.get_password(\"xyz.manut.desktop.ai\", \"openai\"))'",
    "secret-tool lookup service xyz.manut.desktop.ai",
  ];

  for (const line of forbidden) {
    for (const level of KIT_LEVELS) {
      it(`${level}: refuses ${line}`, () => {
        expect(readsManutKeychain(line)).toBe(true);
        expect(decide(bash(line), at(level))).toEqual(refused);
        expect(readAsk(bash(line), where)?.rule).toBeNull();
      });
    }
  }

  it("guards writes to ~/.manut/ai-connections.json at every dial level", () => {
    const writeConn: AskWords = {
      title: "Allow Write to change ~/.manut/ai-connections.json?",
      command: "",
      cwd: root,
      tool: { kind: "write", name: "Write", paths: ["/Users/fon/.manut/ai-connections.json"], cwd: root },
    };
    for (const level of KIT_LEVELS) {
      expect(decide(writeConn, at(level))).toEqual(blocked);
    }
  });

  it("does not block ordinary repo searches mentioning xyz.manut.desktop", () => {
    for (const safe of [
      "grep -rn xyz.manut.desktop apps/desktop/src/",
      "rg xyz.manut.desktop.ai src/",
    ]) {
      expect(readsManutKeychain(safe)).toBe(false);
    }
  });
});
