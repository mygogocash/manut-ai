// Moving a project (item 108i), as the shared client holds it: what is read of a machine's list and kept, the digest both passkeys
// are bound to, the limits and a chunk's size, the order a move goes in and how every failure lets go of both ends, and the two
// requests that ask for a passkey through a paired machine. The machine's side is tested in the desktop
// (apps/desktop/src/remote/moves.test.ts, which runs this client against two real servers); here the machine is a script.
import { DEFAULT_MAX_MESSAGE_BYTES, answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { expect, it } from "vitest";
import { Machines } from "../src/machines";
import type { MacBackend } from "../src/remote";
import type { MacLink, Message } from "../src/session";
import { memoryVault } from "../src/vault";
import {
  MOVE_CHUNK, MOVE_CHUNK_TEXT, MOVE_IDLE_MS, MOVE_LIMIT, MOVE_REQUESTS, MOVE_SLOW_MS, RELAY_MOVE_LIMIT, branchName, chunkBytes, chunkText, mayMove, moveDigest, moveLimit, movePartsOf, moveTotal,
  readMoveBundle, readMoveList, readMovePlan, remoteSource, remoteTarget, runMove, safeRelPath, withoutTrailingDotsAndSpaces,
  type MoveBundle, type MoveList, type MovePlan, type MoveSource, type MoveTarget,
} from "../src/move";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const ID = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
const WORK: Grant = { level: "work", terminal: false, manage: false };
const SERVED = ["status", "list", "projects", ...MOVE_REQUESTS];
const HEX = "a".repeat(64);

const plan = (extra: Partial<MovePlan> = {}): MovePlan => ({
  v: 1, name: "shop", current: "feat", branches: [{ name: "feat", tip: "a".repeat(40) }, { name: "main", tip: "b".repeat(40) }], remote: "https://example.com/shop/till.git",
  patch: { bytes: 700, sha256: HEX, files: [{ path: "app.txt", bytes: 700 }] },
  files: [{ path: "notes.txt", bytes: 300, sha256: HEX, exec: false }, { path: "empty.txt", bytes: 0, sha256: HEX, exec: false }, { path: "run.sh", bytes: 40, sha256: HEX, exec: true }],
  held: [{ path: ".env.local", why: "key", in: "file" }], leftOut: [{ path: "vendor/thing", why: "repository" }], submodules: false, ...extra,
});
const list = (p = plan()): MoveList => ({ plan: p, available: [{ name: "feat", tip: "a".repeat(40), current: true, base: false }, { name: "main", tip: "b".repeat(40), current: false, base: true }], estimate: 6040 });

it("the limits are the design's: 256 MB over the relay, a chunk that fits the channel's 4 MiB message, and ten idle minutes", () => {
  expect([RELAY_MOVE_LIMIT, MOVE_CHUNK, MOVE_IDLE_MS, MOVE_SLOW_MS]).toEqual([256 * 1024 * 1024, 2 * 1024 * 1024, 10 * 60_000, 15 * 60_000]);
  expect(moveLimit("relay")).toBe(RELAY_MOVE_LIMIT);
  expect(moveLimit(null)).toBe(RELAY_MOVE_LIMIT);
  expect(moveLimit(undefined)).toBe(RELAY_MOVE_LIMIT);
  expect(moveLimit("door")).toBe(MOVE_LIMIT);
  expect(moveLimit("local")).toBe(MOVE_LIMIT);
  expect(MOVE_LIMIT).toBeGreaterThan(RELAY_MOVE_LIMIT);
  // the largest message a move sends: a chunk, with its fields around it, is inside what the channel takes
  const full = toBase64Url(new Uint8Array(MOVE_CHUNK));
  expect(full.length).toBeLessThanOrEqual(MOVE_CHUNK_TEXT);
  const message = JSON.stringify({ t: "move_data", id: Number.MAX_SAFE_INTEGER, part: "file", index: 1999, offset: Number.MAX_SAFE_INTEGER, data: full, total: Number.MAX_SAFE_INTEGER });
  expect(message.length).toBeLessThan(DEFAULT_MAX_MESSAGE_BYTES - 1024 * 1024);
  expect(new TextEncoder().encode(message).length).toBeLessThan(DEFAULT_MAX_MESSAGE_BYTES);
});

it("believes a chunk only as unpadded base64url of at most one full chunk", () => {
  const full = toBase64Url(new Uint8Array(MOVE_CHUNK).fill(5));
  expect(chunkText(full)).toBe(true);
  expect(chunkBytes(full)).toBe(MOVE_CHUNK);
  expect(chunkBytes(toBase64Url(new Uint8Array([1, 2, 3, 4, 5])))).toBe(5);
  for (const bad of ["", "a", "AA==", "a b c d", "@@@@", "A".repeat(MOVE_CHUNK_TEXT + 1), 7, null, undefined, ["AAAA"], { length: 4 }]) expect(chunkText(bad), String(bad).slice(0, 20)).toBe(false);
  // a length that no byte count makes is not a chunk
  expect(chunkText("AAAAA")).toBe(false);
});

it("reads a plan whole or not at all, keeps only the fields it knows, and refuses a path git or the file system would read another way", () => {
  const p = plan();
  expect(readMovePlan(p)).toEqual(p);
  expect(readMovePlan({ ...p, extra: "x", patch: { ...p.patch, more: 1 }, files: p.files.map((f) => ({ ...f, owner: "root" })) })).toEqual(p);
  expect(readMoveList(list())).toEqual(list());
  expect(readMoveList({ ...list(), junk: 1 })).toEqual(list());
  const bad: Record<string, unknown>[] = [
    { v: 2 }, { v: undefined }, { name: 7 }, { name: "a\nb" }, { current: "other" }, { current: "-x" }, { branches: [] }, { branches: "feat" }, { branches: [{ name: "feat", tip: "xyz" }, { name: "main", tip: "b".repeat(40) }] },
    { branches: [{ name: "feat", tip: "a".repeat(40) }, { name: "feat", tip: "b".repeat(40) }] }, { branches: [{ name: "refs/../x", tip: "a".repeat(40) }, { name: "feat", tip: "a".repeat(40) }] },
    { remote: 5 }, { remote: "https://x/y\n" }, { submodules: "no" }, { patch: null }, { patch: { ...p.patch, sha256: "A".repeat(64) } }, { patch: { ...p.patch, bytes: -1 } }, { patch: { ...p.patch, bytes: 1.5 } },
    { patch: { ...p.patch, files: [{ path: "../x", bytes: 1 }] } }, { patch: { ...p.patch, files: [{ path: ".git/hooks/pre-commit", bytes: 1 }] } },
    { files: [{ path: "/etc/passwd", bytes: 1, sha256: HEX, exec: false }] }, { files: [{ path: "a/../b", bytes: 1, sha256: HEX, exec: false }] }, { files: [{ path: ".GIT/config", bytes: 1, sha256: HEX, exec: false }] },
    { files: [{ path: "a\\b", bytes: 1, sha256: HEX, exec: false }] }, { files: [{ path: "ok.txt", bytes: 1, sha256: "xyz", exec: false }] }, { files: [{ path: "ok.txt", bytes: 1, sha256: HEX, exec: "yes" }] },
    { files: Array.from({ length: 2001 }, () => ({ path: "a.txt", bytes: 1, sha256: HEX, exec: false })) }, { held: [{ path: "a", why: "weird", in: "file" }] }, { held: [{ path: "a", why: "key", in: "elsewhere" }] }, { held: [{ path: "a\nb", why: "key", in: "file" }] },
    { leftOut: [{ path: "a", why: "weird" }] }, { leftOut: [{ path: 7, why: "link" }] },
  ];
  for (const edit of bad) expect(readMovePlan({ ...p, ...edit }), JSON.stringify(edit).slice(0, 100)).toBeNull();
  for (const notAPlan of [null, undefined, 7, "plan", [], {}]) expect(readMovePlan(notAPlan)).toBeNull();
  expect(readMoveList({ ...list(), estimate: -1 })).toBeNull();
  expect(readMoveList({ ...list(), available: [{ name: "feat", tip: "xyz", current: true, base: false }] })).toBeNull();
  expect(readMoveList({ ...list(), available: "all" })).toBeNull();
  expect(readMoveBundle({ bytes: 10, sha256: HEX })).toEqual({ bytes: 10, sha256: HEX });
  for (const notABundle of [null, {}, { bytes: 0, sha256: HEX }, { bytes: 10, sha256: "A".repeat(64) }, { bytes: "10", sha256: HEX }]) expect(readMoveBundle(notABundle)).toBeNull();
});

it("tells a plain path from one that is not, as the shell does", () => {
  for (const ok of ["a.txt", "src/a b/c.txt", "เมนู/ข้อมูล.md", ".github/workflows/ci.yml", ".gitignore", ".gitmodules", "x/.env.example"]) expect(safeRelPath(ok), ok).toBe(true);
  for (const bad of ["", "/etc/passwd", "../x", "a/../../x", "a/./b", "a//b", ".git/hooks/post-checkout", "a/.git/config", ".GIT/config", ".Git/x", ".git /x", ".git./x", "a\\b", "a\0b", "a\nb", ".g‌it/config", "a/", "./a", "a".repeat(1025), `${"d".repeat(256)}/x`]) {
    expect(safeRelPath(bad), JSON.stringify(bad).slice(0, 40)).toBe(false);
  }
  for (const ok of ["feat", "feat/x", "kit/shop-1", "release-1.2"]) expect(branchName(ok), ok).toBe(true);
  for (const bad of ["", "-x", "HEAD", "a..b", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[", "a\\b", "a@{1}", "a.", ".a", "a/.b", "a.lock", "a//b", "x".repeat(201), 7, null]) expect(branchName(bad), String(bad)).toBe(false);
});

it("drops a part's trailing dots and spaces as /[. ]+$/ did, in time that grows with the part and no faster (item 202)", () => {
  // Every string of up to seven characters from these four, against the regular expression the loop replaced. The newline
  // is there because `$` without the m flag is the end of the text only, never the end of a line.
  let strings = [""];
  const all = [""];
  for (let length = 1; length <= 7; length++) {
    strings = strings.flatMap((s) => [".", " ", "g", "\n"].map((c) => s + c));
    all.push(...strings);
  }
  for (const s of all) expect(withoutTrailingDotsAndSpaces(s), JSON.stringify(s)).toBe(s.replace(/[. ]+$/, ""));
  // A long run of dots or spaces that does not end the part: the regular expression took about a second on 50,000 of them
  // on the Mac this was written on (it tried the run again from each place in it), the loop a few microseconds.
  const longRuns: Array<[string, string]> = [[`${" ".repeat(50_000)}x`, `${" ".repeat(50_000)}x`], [`${". ".repeat(25_000)}x`, `${". ".repeat(25_000)}x`], [`x${". ".repeat(25_000)}`, "x"]];
  for (const [long, kept] of longRuns) {
    const started = performance.now();
    const got = withoutTrailingDotsAndSpaces(long);
    expect(performance.now() - started).toBeLessThan(100);
    expect(got).toBe(kept);
  }
  // and the rule it serves still reads `.git` with any dots and spaces after it, in any case
  for (const bad of [".git. . /x", ".GIT.. /x", "a/.Git ./b"]) expect(safeRelPath(bad), bad).toBe(false);
});

it("hashes the plan the way every client and machine does, and no word of it can change without the digest changing", async () => {
  const digest = await moveDigest(plan());
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
  // a fixed vector: if the canonical form drifts, a client and a machine of two versions stop agreeing, and every move is refused
  // (computed on its own, with node's crypto, from the canonical form written out by hand in docs/multi-machine.md, part 10)
  expect(digest).toBe("4f75131773c8a05cd9e6036e19033609f2e049c1b04e0148c3d13027d2177b59");
  const edits: ((p: MovePlan) => MovePlan)[] = [
    (p) => ({ ...p, name: "other" }), (p) => ({ ...p, current: "main" }), (p) => ({ ...p, branches: [p.branches[0]!] }), (p) => ({ ...p, branches: [{ ...p.branches[0]!, tip: "c".repeat(40) }, p.branches[1]!] }),
    (p) => ({ ...p, branches: [{ ...p.branches[0]!, name: "feat2" }, p.branches[1]!] }), (p) => ({ ...p, remote: null }), (p) => ({ ...p, remote: "https://example.com/shop/other.git" }),
    (p) => ({ ...p, patch: { ...p.patch, bytes: 701 } }), (p) => ({ ...p, patch: { ...p.patch, sha256: "b".repeat(64) } }), (p) => ({ ...p, patch: { ...p.patch, files: [{ path: "app2.txt", bytes: 700 }] } }),
    (p) => ({ ...p, files: p.files.slice(1) }), (p) => ({ ...p, files: [{ ...p.files[0]!, path: "notes2.txt" }, ...p.files.slice(1)] }), (p) => ({ ...p, files: [{ ...p.files[0]!, bytes: 301 }, ...p.files.slice(1)] }),
    (p) => ({ ...p, files: [{ ...p.files[0]!, sha256: "b".repeat(64) }, ...p.files.slice(1)] }), (p) => ({ ...p, files: [p.files[0]!, p.files[1]!, { ...p.files[2]!, exec: false }] }),
    (p) => ({ ...p, held: [] }), (p) => ({ ...p, held: [{ path: ".env.local", why: "unread", in: "file" }] }), (p) => ({ ...p, held: [{ path: ".env.local", why: "key", in: "patch" }] }),
    (p) => ({ ...p, leftOut: [] }), (p) => ({ ...p, leftOut: [{ path: "vendor/thing", why: "lane" }] }), (p) => ({ ...p, submodules: true }),
  ];
  const seen = new Set([digest]);
  for (const edit of edits) seen.add(await moveDigest(edit(plan())));
  expect(seen.size).toBe(edits.length + 1);
  expect(await moveDigest(JSON.parse(JSON.stringify(plan())))).toBe(digest);
  // a field the plan does not have is not part of it
  expect(await moveDigest({ ...plan(), extra: "x" } as MovePlan)).toBe(digest);
});

it("lists the parts that carry bytes in the order they travel, and adds up what a move carries", () => {
  const p = plan();
  const bundle: MoveBundle = { bytes: 5000, sha256: HEX };
  expect(movePartsOf(p, bundle)).toEqual([{ part: "bundle", index: 0, bytes: 5000 }, { part: "patch", index: 0, bytes: 700 }, { part: "file", index: 0, bytes: 300 }, { part: "file", index: 2, bytes: 40 }]);
  expect(movePartsOf(plan({ patch: { bytes: 0, sha256: HEX, files: [] } }), bundle).map((x) => x.part)).toEqual(["bundle", "file", "file"]);
  expect(moveTotal(p, 5000)).toBe(5000 + 700 + 300 + 40);
});

// ---- the order a move goes in, with scripted ends ----

/** Two ends that serve a move from memory and write down what they were asked, in order. */
function ends(over: { source?: Partial<MoveSource>; target?: Partial<MoveTarget>; bundleBytes?: number; sourceRoad?: "relay" | "door" | "local"; targetRoad?: "relay" | "door" | "local"; p?: MovePlan } = {}) {
  const calls: string[] = [];
  const p = over.p ?? plan();
  const bundle: MoveBundle = { bytes: over.bundleBytes ?? MOVE_CHUNK + 5, sha256: HEX };
  const sizes = new Map(movePartsOf(p, bundle).map((x) => [`${x.part}:${x.index}`, x.bytes]));
  const written: Record<string, number> = {};
  const source: MoveSource = {
    road: over.sourceRoad ?? "relay",
    async list() { return { ok: true, list: list(p) }; },
    async open(project, branches, digest) { calls.push(`out.open ${project} ${branches.join(",")} ${digest.slice(0, 8)}`); return { ok: true, move: "s-move", bundle }; },
    async read(move, part, index, offset) {
      calls.push(`out.read ${part}:${index}@${offset}`);
      const total = sizes.get(`${part}:${index}`)!;
      return { ok: true, data: toBase64Url(new Uint8Array(Math.min(MOVE_CHUNK, total - offset)).fill(1)), total };
    },
    async end(move) { calls.push(`out.end ${move}`); },
    ...over.source,
  };
  const target: MoveTarget = {
    road: over.targetRoad ?? "relay",
    async open(digest, folder) { calls.push(`in.open ${digest.slice(0, 8)} ${folder}`); return { ok: true, move: "t-move" }; },
    async plan(move, got, b) { calls.push(`in.plan ${got === p} ${b.bytes}`); return { ok: true }; },
    async write(move, part, index, offset, data) { calls.push(`in.write ${part}:${index}@${offset}`); written[`${part}:${index}`] = (written[`${part}:${index}`] ?? 0) + chunkBytes(data); return { ok: true }; },
    async finish(move) { calls.push(`in.finish ${move}`); return { ok: true, name: "copy" }; },
    async end(move) { calls.push(`in.end ${move}`); },
    ...over.target,
  };
  return { source, target, calls, written, p, bundle };
}

it("opens the target first, then the source, sends the plan, carries each part in chunks in order, finishes, and lets go of both", async () => {
  const e = ends();
  const progress: [number, number][] = [];
  const digest = (await moveDigest(e.p)).slice(0, 8);
  const result = await runMove({ source: e.source, target: e.target, project: "p1", list: list(e.p), folder: "/home/person/copy", progress: (done, total) => progress.push([done, total]) });
  expect(result).toEqual({ ok: true, name: "copy" });
  expect(e.calls).toEqual([
    `in.open ${digest} /home/person/copy`, `out.open p1 feat,main ${digest}`, `in.plan true ${MOVE_CHUNK + 5}`,
    "out.read bundle:0@0", "in.write bundle:0@0", `out.read bundle:0@${MOVE_CHUNK}`, `in.write bundle:0@${MOVE_CHUNK}`,
    "out.read patch:0@0", "in.write patch:0@0", "out.read file:0@0", "in.write file:0@0", "out.read file:2@0", "in.write file:2@0",
    "in.finish t-move", "out.end s-move", "in.end t-move",
  ]);
  const total = MOVE_CHUNK + 5 + 700 + 300 + 40;
  expect(progress.at(-1)).toEqual([total, total]);
  expect(progress.map(([done]) => done)).toEqual([MOVE_CHUNK, MOVE_CHUNK + 5, MOVE_CHUNK + 705, MOVE_CHUNK + 1005, total]);
  expect(e.written).toEqual({ "bundle:0": MOVE_CHUNK + 5, "patch:0": 700, "file:0": 300, "file:2": 40 });
});

it("takes the digest from the list it was shown, never from a machine, and the same one to both ends", async () => {
  const e = ends();
  const shown = list(plan({ name: "what the person read" }));
  await runMove({ source: e.source, target: e.target, project: "p1", list: shown, folder: "/home/person/copy" });
  const digest = (await moveDigest(shown.plan)).slice(0, 8);
  expect(e.calls[0]).toBe(`in.open ${digest} /home/person/copy`);
  expect(e.calls[1]).toContain(digest);
  expect(digest).not.toBe((await moveDigest(plan())).slice(0, 8));
  // the machine is asked for the branches the plan carries, in the plan's order, nothing it chose itself
  expect(e.calls[1]).toContain("feat,main");
});

it("holds a move to the smaller limit of the two roads before any end is asked, and says why", async () => {
  const big = { ...list(), estimate: 300 * 1024 * 1024 };
  for (const [from, to] of [["relay", "relay"], ["door", "relay"], ["relay", "door"]] as const) {
    const e = ends({ sourceRoad: from, targetRoad: to });
    expect(await runMove({ source: e.source, target: e.target, project: "p1", list: big, folder: "/home/person/copy" }), `${from} ${to}`).toEqual({ ok: false, why: "too_large" });
    expect(e.calls).toEqual([]);
  }
  // exactly the limit goes; one byte more does not; both on the door or on this Mac, a 300 MB move goes on
  const edge = ends();
  expect((await runMove({ source: edge.source, target: edge.target, project: "p1", list: { ...list(), estimate: RELAY_MOVE_LIMIT }, folder: "/f" })).ok).toBe(true);
  const over = ends();
  expect(await runMove({ source: over.source, target: over.target, project: "p1", list: { ...list(), estimate: RELAY_MOVE_LIMIT + 1 }, folder: "/f" })).toEqual({ ok: false, why: "too_large" });
  for (const road of ["door", "local"] as const) {
    const e = ends({ sourceRoad: road, targetRoad: road });
    expect((await runMove({ source: e.source, target: e.target, project: "p1", list: big, folder: "/f" })).ok, road).toBe(true);
  }
  // a bundle the machine made larger than the road has left is refused before a byte is written
  const huge = ends({ bundleBytes: RELAY_MOVE_LIMIT });
  expect(await runMove({ source: huge.source, target: huge.target, project: "p1", list: list(), folder: "/f" })).toEqual({ ok: false, why: "too_large" });
  expect(huge.calls.some((c) => c.startsWith("in.write") || c.startsWith("in.plan"))).toBe(false);
  expect(huge.calls.slice(-2)).toEqual(["out.end s-move", "in.end t-move"]);
});

it("stops where a machine refuses and lets go of what was opened: a source that refuses ends the target, a target that refuses asks the source nothing", async () => {
  const refuse = async () => ({ ok: false as const, why: "changed" });
  const sourceRefuses = ends({ source: { open: refuse } });
  expect(await runMove({ source: sourceRefuses.source, target: sourceRefuses.target, project: "p1", list: list(), folder: "/f" })).toEqual({ ok: false, why: "changed" });
  expect(sourceRefuses.calls.map((c) => c.split(" ")[0])).toEqual(["in.open", "in.end"]);
  const targetRefuses = ends({ target: { open: async () => ({ ok: false as const, why: "exists" }) } });
  expect(await runMove({ source: targetRefuses.source, target: targetRefuses.target, project: "p1", list: list(), folder: "/f" })).toEqual({ ok: false, why: "exists" });
  expect(targetRefuses.calls).toEqual([]);
  // a plan, a chunk or a finish that is refused ends both, and the reason is the machine's
  for (const [where, over, why] of [
    ["plan", { target: { plan: async () => ({ ok: false as const, why: "changed" }) } }, "changed"],
    ["write", { target: { write: async () => ({ ok: false as const, why: "offset" }) } }, "offset"],
    ["read", { source: { read: async () => ({ ok: false as const, why: "no_move" }) } }, "no_move"],
    ["finish", { target: { finish: async () => ({ ok: false as const, why: "hash" }) } }, "hash"],
  ] as const) {
    const e = ends(over as Parameters<typeof ends>[0]);
    expect(await runMove({ source: e.source, target: e.target, project: "p1", list: list(), folder: "/f" }), where).toEqual({ ok: false, why });
    expect(e.calls.slice(-2), where).toEqual(["out.end s-move", "in.end t-move"]);
  }
});

it("believes a chunk only if its part is the length the plan gave it and its text is a chunk", async () => {
  const wrong: [string, Partial<MoveSource>][] = [
    ["a total the plan did not give", { read: async () => ({ ok: true as const, data: toBase64Url(new Uint8Array(10)), total: 11 }) }],
    ["no bytes", { read: async (_m, part, index) => ({ ok: true as const, data: "", total: part === "bundle" ? MOVE_CHUNK + 5 : index }) }],
    ["a text that is not base64url", { read: async () => ({ ok: true as const, data: "AA==", total: MOVE_CHUNK + 5 }) }],
    ["more than a chunk", { read: async () => ({ ok: true as const, data: "A".repeat(MOVE_CHUNK_TEXT + 4), total: MOVE_CHUNK + 5 }) }],
    ["more than the part has left", { read: async () => ({ ok: true as const, data: toBase64Url(new Uint8Array(MOVE_CHUNK)), total: MOVE_CHUNK + 5 }) }],
  ];
  for (const [why, source] of wrong) {
    const e = ends({ source });
    expect(await runMove({ source: e.source, target: e.target, project: "p1", list: list(), folder: "/f" }), why).toEqual({ ok: false, why: "changed" });
    expect(e.calls.filter((c) => c.startsWith("in.finish")), why).toEqual([]);
  }
});

it("stops between chunks when cancelled, and finishes nothing", async () => {
  const controller = new AbortController();
  const e = ends();
  const result = await runMove({ source: e.source, target: e.target, project: "p1", list: list(), folder: "/f", signal: controller.signal, progress: () => controller.abort() });
  expect(result).toEqual({ ok: false, why: "cancelled" });
  expect(e.calls.filter((c) => c.startsWith("in.write"))).toHaveLength(1);
  expect(e.calls.some((c) => c.startsWith("in.finish"))).toBe(false);
  expect(e.calls.slice(-2)).toEqual(["out.end s-move", "in.end t-move"]);
  // cancelled before it begins: nothing is asked of either machine
  const before = new AbortController();
  before.abort();
  const none = ends();
  expect(await runMove({ source: none.source, target: none.target, project: "p1", list: list(), folder: "/f", signal: before.signal })).toEqual({ ok: false, why: "cancelled" });
  expect(none.calls).toEqual([]);
});

it("refuses a plan that carries no branch or whose current branch is not one of them, before it asks anyone", async () => {
  for (const bad of [{ ...plan(), branches: [] }, { ...plan(), current: "-x" }]) {
    const e = ends();
    expect(await runMove({ source: e.source, target: e.target, project: "p1", list: list(bad), folder: "/f" })).toEqual({ ok: false, why: "bad_plan" });
    expect(e.calls).toEqual([]);
  }
});

// ---- the two requests that ask for a passkey, through a paired machine ----

async function paired(grant: Grant = WORK, requests: string[] = SERVED, road: "relay" | "tailnet" | "local" | null = "relay") {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys();
  const sent: { message: Message; ms: number | undefined }[] = [];
  const state = { answer: null as Message | null, refuse: null as string | null, data: {} as Message };
  const status = (): Message => ({ t: "status", grant, requests, binding: "channel:one", status: { name: "one", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
  await vault.save({ hostId: "one", deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, pairedAt: 0, rpId: "test" });
  const bundle = { bytes: 5000, sha256: HEX };
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => {
      const link: MacLink = { road, onEvent: null, onEnd: null, close() {}, request: async (message, ms) => {
        sent.push({ message, ms });
        if (message.t === "status") return status();
        if (message.t === "list") return { t: "chats", chats: [] };
        if (message.t === "projects") return { t: "projects", projects: [] };
        if (state.refuse && MOVE_REQUESTS.includes(message.t as never)) return { t: "refused", reason: state.refuse };
        if (message.t === "move_list") return { t: "move_list", list: list() };
        if (message.t === "move_out" || message.t === "move_in") {
          const { t, passkey, ...payload } = message;
          if (message.step === "open") {
            if (!passkey) return { t: "challenge", binding: "channel:one", revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(3)), expiresAt: clock.now + 60_000, option: await answerOption(JSON.stringify([t, payload])) };
            return t === "move_out" ? { t: "done", move: ID, bundle } : { t: "done", move: ID };
          }
          if (message.step === "read") return { t: "move_data", part: message.part, index: message.index, offset: message.offset, data: toBase64Url(new Uint8Array(4)), total: 4, ...state.data };
          if (message.step === "finish") return { t: "done", moved: { name: "copy" } };
          return { t: "done" };
        }
        return null;
      } };
      return { ok: true, link };
    } };
  const machines = new Machines(backend); await machines.start(); await settle();
  const remote = machines.entries[0]!.remote;
  const named = (name: string) => sent.filter((m) => m.message.t === name);
  return { machines, remote, sent, named, passkeys, state, bundle };
}

it("opens a move out and a move in through the passkey, with the exact fields, a passkey over the machine's challenge for them, and the long wait only for the work after it", async () => {
  const s = await paired();
  try {
    expect(mayMove(s.remote)).toEqual({ out: true, in: true });
    const out = await remoteSource(s.remote).open("p1", ["feat", "main"], HEX);
    expect(out).toEqual({ ok: true, move: ID, bundle: s.bundle });
    const asks = s.named("move_out");
    expect(asks).toHaveLength(2);
    expect(asks[0]!.message).toEqual({ t: "move_out", step: "open", project: "p1", branches: ["feat", "main"], digest: HEX });
    expect(Object.keys(asks[1]!.message)).toEqual(["t", "step", "project", "branches", "digest", "passkey"]);
    expect(asks[0]!.ms).toBeUndefined();
    expect(asks[1]!.ms).toBe(MOVE_SLOW_MS);
    expect(s.passkeys.signed).toHaveLength(1);
    expect(s.passkeys.signed[0]?.purpose).toBe("move_out");
    const into = await remoteTarget(s.remote).open(HEX, "/home/person/copy");
    expect(into).toEqual({ ok: true, move: ID });
    const second = s.named("move_in");
    expect(second[0]!.message).toEqual({ t: "move_in", step: "open", digest: HEX, folder: "/home/person/copy" });
    expect(s.passkeys.signed).toHaveLength(2);
    expect(s.passkeys.signed[1]?.purpose).toBe("move_in");
  } finally { s.machines.dispose(); }
});

it("carries the rest of a move without a passkey, with the exact fields of each step, and the long wait for the list and the build", async () => {
  const s = await paired();
  try {
    const source = remoteSource(s.remote), target = remoteTarget(s.remote);
    await s.remote.refreshProjects(); s.sent.length = 0;
    expect(await source.list("p1", undefined)).toMatchObject({ ok: true, list: { plan: { name: "shop" } } });
    expect(await source.list("p1", ["feat", "main"])).toMatchObject({ ok: true });
    expect(s.named("move_list").map((m) => m.message)).toEqual([{ t: "move_list", project: "p1" }, { t: "move_list", project: "p1", branches: ["feat", "main"] }]);
    expect(s.named("move_list").every((m) => m.ms === MOVE_SLOW_MS)).toBe(true);
    expect(await source.read(ID, "file", 2, 0)).toEqual({ ok: true, data: toBase64Url(new Uint8Array(4)), total: 4 });
    await source.end(ID);
    expect(await target.plan(ID, plan(), { bytes: 5000, sha256: HEX })).toEqual({ ok: true });
    expect(await target.write(ID, "patch", 0, 0, "AAAA")).toEqual({ ok: true });
    expect(await target.finish(ID)).toEqual({ ok: true, name: "copy" });
    await target.end(ID);
    const sentSteps = s.sent.map((m) => m.message).filter((m) => ["move_out", "move_in"].includes(String(m.t)));
    expect(sentSteps).toEqual([
      { t: "move_out", step: "read", move: ID, part: "file", index: 2, offset: 0 }, { t: "move_out", step: "end", move: ID },
      { t: "move_in", step: "plan", move: ID, plan: plan(), bundle: { bytes: 5000, sha256: HEX } }, { t: "move_in", step: "write", move: ID, part: "patch", index: 0, offset: 0, data: "AAAA" },
      { t: "move_in", step: "finish", move: ID }, { t: "move_in", step: "end", move: ID },
    ]);
    expect(s.named("move_in").find((m) => m.message.step === "finish")!.ms).toBe(MOVE_SLOW_MS);
    expect(s.sent.some((m) => "passkey" in m.message)).toBe(false);
    expect(s.passkeys.signed).toEqual([]);
  } finally { s.machines.dispose(); }
});

it("believes a read's answer only if it names the part, the index and the offset asked and has a chunk's text, and a refusal only as one short word", async () => {
  const s = await paired();
  try {
    const source = remoteSource(s.remote), target = remoteTarget(s.remote);
    expect(await source.read(ID, "file", 2, 0)).toMatchObject({ ok: true });
    for (const wrong of [{ part: "bundle" }, { index: 1 }, { offset: 5 }, { data: "AA==" }, { data: "" }, { total: -1 }, { total: "4" }, { t: "done" }]) {
      s.state.data = wrong;
      expect((await source.read(ID, "file", 2, 0)).ok, JSON.stringify(wrong)).toBe(false);
    }
    s.state.data = {};
    s.state.refuse = "exists";
    expect(await target.open(HEX, "/home/person/copy")).toEqual({ ok: false, why: "exists" });
    expect(await source.list("p1", undefined)).toEqual({ ok: false, why: "exists" });
    s.state.refuse = "/Users/person/shop failed";
    expect(await source.list("p1", undefined)).toEqual({ ok: false, why: "not_taken" });
    s.state.refuse = null;
  } finally { s.machines.dispose(); }
});

it("asks nothing, and signs nothing, when this connection may not move or the machine does not serve it", async () => {
  for (const [grant, requests] of [
    [{ level: "answer", terminal: false, manage: false }, SERVED], [{ level: "watch", terminal: false, manage: false }, SERVED], [WORK, ["status", "list", "projects"]], [WORK, ["status", "list", "projects", "move_list"]],
  ] as [Grant, string[]][]) {
    const s = await paired(grant, requests);
    try {
      const may = mayMove(s.remote);
      expect(may.out || may.in).toBe(false);
      s.sent.length = 0;
      expect(await remoteSource(s.remote).open("p1", ["feat"], HEX)).toEqual({ ok: false, why: "no_answer" });
      expect((await remoteTarget(s.remote).open(HEX, "/home/person/copy")).ok).toBe(false);
      expect((await remoteTarget(s.remote).finish(ID)).ok).toBe(false);
      expect(s.sent.filter((m) => MOVE_REQUESTS.includes(m.message.t as never))).toEqual([]);
      expect(s.passkeys.signed).toEqual([]);
    } finally { s.machines.dispose(); }
  }
  // move_list alone is the one a machine may serve without the other two
  const s = await paired(WORK, ["status", "list", "projects", "move_list"]);
  try { expect(s.remote.may("move_list")).toBe(true); expect(s.remote.may("move_out")).toBe(false); expect(s.remote.may("move_in")).toBe(false); } finally { s.machines.dispose(); }
});

it("sends no name but the three of the request table through a machine, whatever it is given", async () => {
  const s = await paired();
  try {
    s.sent.length = 0;
    for (const name of ["start", "send", "term_open", "revoke", "update", "move", "move_out ", "MOVE_OUT", "status"]) expect(await s.remote.moveAsk({ t: name, step: "end", move: ID })).toBeNull();
    expect(await s.remote.moveAsk({ step: "end", move: ID })).toBeNull();
    expect(await s.remote.moveAsk({ t: 7 })).toBeNull();
    expect(s.sent).toEqual([]);
    expect(await s.remote.moveAsk({ t: "move_out", step: "end", move: ID })).toEqual({ t: "done" });
  } finally { s.machines.dispose(); }
});

it("counts a machine reached over the tailnet's door or the local network's door as a road with the larger limit, and any other as the relay", async () => {
  for (const [road, want] of [["tailnet", "door"], ["local", "door"], ["relay", "relay"], [null, "relay"]] as const) {
    const s = await paired(WORK, SERVED, road);
    try {
      await settle();
      expect(remoteSource(s.remote).road, String(road)).toBe(want);
      expect(remoteTarget(s.remote).road, String(road)).toBe(want);
    } finally { s.machines.dispose(); }
  }
});
