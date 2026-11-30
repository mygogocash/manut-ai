// The steps behind the Move to another machine sheet (item 108i): the machines a project may go to, reading the project, the move itself
// between this Mac (read directly) and a machine the person chose (through its passkey), and the words for every way it stops. This
// Mac's side is the real `MachineMoves` over a shell in memory; the machine's is the desktop's client fixture with a scripted answer.
import { expect, it } from "vitest";
import { answerOption, toBase64Url, type Level } from "@manut/remote-channel";
import { moveDigest, chunkBytes, type Message } from "@manut/machine-client";
import { t } from "../i18n";
import { MachineMoves } from "../remote/moves";
import { ManualClock } from "../remote/testkit/clock";
import { HOME, fakeShell, filled, tree } from "../remote/testkit/moves";
import { THIS_MAC } from "./moveEnds";
import { moveProject, moveTargets, readProject, whyKey } from "./moveRun";
import { HOST, clientFixture } from "./testkit/client";

const MOVE = "11111111-1111-1111-1111-111111111111";
const idOf = async () => "p1";

function local() {
  const trees = new Map([[`${HOME}/shop`, tree()]]);
  const fake = fakeShell(trees);
  const clock = new ManualClock();
  const added: string[] = [];
  const moves = new MachineMoves({ shell: fake.shell, folder: async (p) => (p === "p1" ? `${HOME}/shop` : undefined), timers: clock, now: () => clock.now, diskCritical: async () => false, addProject: (f) => added.push(f) });
  return { fake, moves, trees, added };
}

/** The desktop's client fixture with a machine that serves the three move requests and answers `move_in` as a script. */
async function machine(level: Level = "work", options: { serves?: boolean; refuse?: string } = {}) {
  const s = await clientFixture(level);
  const ask = s.link.request;
  const sent: Message[] = [];
  s.link.request = async (message) => {
    if (message.t === "status" && options.serves !== false) {
      const answer = (await ask(message)) as Message;
      return { ...answer, requests: [...(answer.requests as string[]), "move_list", "move_out", "move_in"] };
    }
    if (message.t === "move_in") {
      sent.push(message);
      const { t, passkey, ...payload } = message;
      if (message.step === "open") {
        if (options.refuse) return { t: "refused", reason: options.refuse };
        if (!passkey) return { t: "challenge", binding: "test-channel", revision: 1, option: await answerOption(JSON.stringify([t, payload])), nonce: toBase64Url(new Uint8Array(32).fill(2)), expiresAt: s.clock.now + 60_000 };
        return { t: "done", move: MOVE };
      }
      return message.step === "finish" ? { t: "done", moved: { name: "copy" } } : { t: "done" };
    }
    return ask(message);
  };
  await s.remote.refreshProjects();
  return { ...s, sent };
}
const steps = (sent: Message[]) => sent.map((m) => String(m.step));

it("offers a project to the machines that are connected, serve the move and give this Mac Work, and to no other", async () => {
  const s = await machine();
  try {
    expect(moveTargets(s.machines)).toEqual([{ id: HOST, name: "Shop Mac" }]);
  } finally { s.machines.dispose(); }
  for (const level of ["answer", "watch"] as Level[]) {
    const low = await machine(level);
    try { expect(moveTargets(low.machines), level).toEqual([]); } finally { low.machines.dispose(); }
  }
  const none = await machine("work", { serves: false });
  try { expect(moveTargets(none.machines)).toEqual([]); } finally { none.machines.dispose(); }
  expect(moveTargets(null)).toEqual([]);
});

it("reads the project through this Mac's own shell, by the id it lists, and passes a refusal on by its code", async () => {
  const l = local();
  const read = await readProject(l.moves, "w1", `${HOME}/shop`, undefined, idOf);
  expect(read).toMatchObject({ ok: true, project: "p1", list: { plan: { name: "shop", current: "feat" } } });
  expect(l.fake.shell.scan).toHaveBeenCalledWith(`${HOME}/shop`, []);
  await readProject(l.moves, "w1", `${HOME}/shop`, ["feat", "extra"], idOf);
  expect(l.fake.shell.scan).toHaveBeenLastCalledWith(`${HOME}/shop`, ["feat", "extra"]);
  // a folder this machine does not list is not read
  expect(await readProject(l.moves, "w1", `${HOME}/elsewhere`, undefined, async () => "p9")).toEqual({ ok: false, why: "no_project" });
  l.fake.shell.scan.mockRejectedValueOnce("config_risk");
  expect(await readProject(l.moves, "w1", `${HOME}/shop`, undefined, idOf)).toEqual({ ok: false, why: "config_risk" });
});

it("moves the project exactly as it was shown: one passkey on the machine bound to the digest and the folder, every byte in order, and nothing deleted here", async () => {
  const l = local();
  const s = await machine();
  try {
    const read = await readProject(l.moves, "w1", `${HOME}/shop`, undefined, idOf);
    if (!read.ok) throw new Error(read.why);
    const snapshot = structuredClone(l.trees.get(`${HOME}/shop`));
    const progress: number[] = [];
    const result = await moveProject({ moves: l.moves, session: "w1", machines: s.machines, host: HOST, project: read.project, list: read.list, folder: "~/Developer/shop-copy", progress: (done) => progress.push(done) });
    expect(result).toEqual({ ok: true, name: "copy" });
    const digest = await moveDigest(read.list.plan);
    const opens = s.sent.filter((m) => m.step === "open");
    expect(opens).toHaveLength(2);
    expect(opens[0]).toEqual({ t: "move_in", step: "open", digest, folder: "~/Developer/shop-copy" });
    expect(Object.keys(opens[1]!)).toContain("passkey");
    expect(steps(s.sent)[0]).toBe("open");
    expect(steps(s.sent).slice(-2)).toEqual(["finish", "end"]);
    expect(s.sent.find((m) => m.step === "plan")).toMatchObject({ plan: JSON.parse(JSON.stringify(read.list.plan)), bundle: { bytes: 5000 } });
    const sent = s.sent.filter((m) => m.step === "write").reduce((n, m) => n + chunkBytes(String(m.data)), 0);
    expect(sent).toBe(5000 + 700 + 300 + 40);
    expect(progress.at(-1)).toBe(sent);
    // the machine's passkey sheet said what it was for, once; this Mac asked for none
    expect(s.keyring.signed).toHaveLength(1);
    expect(s.keyring.signed[0]!.reason).toContain("copy a project onto");
    // this Mac let go of its own staging folder and nothing else, and its project is what it was
    expect(l.fake.forgotten).toEqual(l.fake.made);
    expect(l.moves.open).toBe(0);
    expect(l.trees.get(`${HOME}/shop`)).toEqual(snapshot);
    expect(l.added).toEqual([]);
  } finally { s.machines.dispose(); }
});

it("sends nothing to a machine that does not give this Mac Work, or that is not one of the paired ones", async () => {
  const l = local();
  const read = await readProject(l.moves, "w1", `${HOME}/shop`, undefined, idOf);
  if (!read.ok) throw new Error(read.why);
  const low = await machine("answer");
  try {
    const before = low.sent.length;
    expect(await moveProject({ moves: l.moves, session: "w1", machines: low.machines, host: HOST, project: "p1", list: read.list, folder: "~/x" })).toEqual({ ok: false, why: "level" });
    expect(low.sent.length).toBe(before);
    expect(low.keyring.signed).toEqual([]);
  } finally { low.machines.dispose(); }
  const s = await machine();
  try {
    expect(await moveProject({ moves: l.moves, session: "w1", machines: s.machines, host: "someone-else", project: "p1", list: read.list, folder: "~/x" })).toEqual({ ok: false, why: "level" });
    expect(s.sent).toEqual([]);
  } finally { s.machines.dispose(); }
  expect(l.fake.shell.pack).not.toHaveBeenCalled();
});

it("stops with the machine's own reason, before this Mac's project is packed, when the machine refuses the folder", async () => {
  const l = local();
  const read = await readProject(l.moves, "w1", `${HOME}/shop`, undefined, idOf);
  if (!read.ok) throw new Error(read.why);
  const s = await machine("work", { refuse: "exists" });
  try {
    expect(await moveProject({ moves: l.moves, session: "w1", machines: s.machines, host: HOST, project: "p1", list: read.list, folder: "~/Developer/taken" })).toEqual({ ok: false, why: "exists" });
    expect(l.fake.shell.pack).not.toHaveBeenCalled();
    expect(l.moves.open).toBe(0);
    expect(s.keyring.signed).toEqual([]);
  } finally { s.machines.dispose(); }
});

it("refuses a project that changed since it was shown, and lets go of what the machine had begun", async () => {
  const l = local();
  const read = await readProject(l.moves, "w1", `${HOME}/shop`, undefined, idOf);
  if (!read.ok) throw new Error(read.why);
  l.trees.get(`${HOME}/shop`)!.patch = filled(701, 1);
  const s = await machine();
  try {
    expect(await moveProject({ moves: l.moves, session: "w1", machines: s.machines, host: HOST, project: "p1", list: read.list, folder: "~/Developer/shop-copy" })).toEqual({ ok: false, why: "changed" });
    expect(l.fake.shell.pack).not.toHaveBeenCalled();
    expect(steps(s.sent)).toEqual(["open", "open", "end"]);
    expect(l.moves.open).toBe(0);
  } finally { s.machines.dispose(); }
});

it("stops when the person cancels, tells the machine, and lets go of this Mac's staging folder", async () => {
  const l = local();
  const read = await readProject(l.moves, "w1", `${HOME}/shop`, undefined, idOf);
  if (!read.ok) throw new Error(read.why);
  const s = await machine();
  try {
    const controller = new AbortController();
    const result = await moveProject({ moves: l.moves, session: "w1", machines: s.machines, host: HOST, project: "p1", list: read.list, folder: "~/Developer/shop-copy", signal: controller.signal, progress: () => controller.abort() });
    expect(result).toEqual({ ok: false, why: "cancelled" });
    expect(steps(s.sent)).not.toContain("finish");
    expect(steps(s.sent).at(-1)).toBe("end");
    expect(l.fake.forgotten).toEqual(l.fake.made);
    expect(l.moves.open).toBe(0);
  } finally { s.machines.dispose(); }
});

it("keeps this Mac's move for the window that began it: another window's id finds nothing of it", async () => {
  const l = local();
  const read = await readProject(l.moves, "w1", `${HOME}/shop`, undefined, idOf);
  if (!read.ok) throw new Error(read.why);
  const digest = await moveDigest(read.list.plan);
  const opened = await l.moves.openOut(THIS_MAC, "w1", "p1", ["feat", "main"], digest, "local", () => null);
  if (!opened.ok) throw new Error(opened.why);
  expect(await l.moves.readOut(THIS_MAC, "w2", opened.move, "bundle", 0, 0, () => null)).toEqual({ ok: false, why: "no_move" });
  expect(await l.moves.readOut("a-machine", "w1", opened.move, "bundle", 0, 0, () => null)).toEqual({ ok: false, why: "no_move" });
  expect((await l.moves.readOut(THIS_MAC, "w1", opened.move, "bundle", 0, 0, () => null)).ok).toBe(true);
  l.moves.endSession(THIS_MAC, "w1");
  expect(l.moves.open).toBe(0);
});

it("has words for every reason a machine, the shell or the client can give, and one for any it does not know", () => {
  const known = [
    "level", "not_offered", "unknown_request", "no_project", "changed", "too_large", "exists", "outside_home", "bad_path", "malformed", "link", "not_a_folder", "no_parent", "in_repository", "busy",
    "disk_critical", "config_risk", "lane", "detached", "no_commits", "not_git", "not_root", "too_many", "odd_name", "typechange", "hash", "offset", "over", "incomplete", "bad_chunk", "bad_plan", "planned",
    "late", "expired", "unknown", "passkey_failed", "passkey_refused", "wrong_credential", "no_verification", "counter", "bad_signature", "no_answer", "cancelled",
  ];
  for (const code of known) {
    expect(whyKey(code), code).not.toBe("move.why.other");
    expect(t(whyKey(code)), code).not.toBe(whyKey(code));
  }
  // one the person cannot act on, or this build does not know, is the plain word, and never the code or a path
  for (const code of ["not_taken", "unread", "no_branch", "cross_volume", "ignored", "apply_failed", "fetch_failed", "no_move", "/Users/person/shop", "", "constructor", "__proto__", "toString", "hasOwnProperty"]) expect(whyKey(code), code).toBe("move.why.other");
  expect(t("move.why.other")).toBe("something went wrong, and nothing was built");
});
