// Browser/web Move Project screen and remote-to-remote orchestration tests (item 108i, docs/multi-machine.md, part 10 and R12):
// verifies fail-closed guards (`mayMove`, offline machines, `moveLimit` 256 MiB relay cap, `moveDigest` mismatch), explicit
// confirmation before starting a move, secret masking and zero raw path/secret leakage in error strings, cancel/error recovery,
// happy-path two-passkey remote-to-remote transfer with progress, and 5-language copy hygiene.
import { createHash } from "node:crypto";
import { answerOption, toBase64Url, type Grant } from "@manut/remote-channel";
import {
  Machines,
  MOVE_CHUNK,
  MOVE_LIMIT,
  MOVE_REQUESTS,
  PasskeyCancelled,
  RELAY_MOVE_LIMIT,
  chunkBytes,
  mayMove,
  memoryVault,
  moveDigest,
  systemTimers,
  type MacBackend,
  type MacLink,
  type Message,
  type MoveBundle,
  type MoveList,
  type MovePlan,
  type PasskeyGet,
  type Passkeys,
} from "@manut/machine-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MacTab } from "../src/mac/MacTab";
import { MachineMovePanel, MoveProjectView, type MovePhase, type MoveProjectViewProps } from "../src/mac/MoveProject";
import {
  canMoveFrom,
  formatMoveBytes,
  formatOverLimitBytes,
  isSafeTargetFolder,
  moveBetweenMachines,
  moveByteLimit,
  moveDeclaredBytes,
  moveTargetChoices,
  moveWhyKey,
  readRemoteProject,
  type MoveStage,
} from "../src/mac/moveRun";
import { en as appEn, th as appTh } from "../src/strings/app";
import { macEn, moveWords, moveWordsFor, type MoveLang } from "../src/strings/mac";

const HOST_A = "A".repeat(43);
const HOST_B = "B".repeat(43);
const MOVE_A = "11111111-1111-1111-1111-111111111111";
const MOVE_B = "22222222-2222-2222-2222-222222222222";
const HEX = "a".repeat(64);
const WORK: Grant = { level: "work", terminal: false, manage: false };
const WORK_TERM: Grant = { level: "work", terminal: true, manage: false };
const SERVED = ["status", "list", "projects", ...MOVE_REQUESTS];

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const makePlan = (extra: Partial<MovePlan> = {}): MovePlan => ({
  v: 1,
  name: "atlas-app",
  current: "feat/ui",
  branches: [
    { name: "feat/ui", tip: "a".repeat(40) },
    { name: "main", tip: "b".repeat(40) },
  ],
  remote: "https://example.com/team/atlas-app.git",
  patch: { bytes: 1024, sha256: HEX, files: [{ path: "src/index.ts", bytes: 1024 }] },
  files: [
    { path: "notes.md", bytes: 300, sha256: HEX, exec: false },
    { path: "scripts/check.sh", bytes: 40, sha256: HEX, exec: true },
  ],
  held: [],
  leftOut: [],
  submodules: false,
  ...extra,
});

const makeList = (plan: MovePlan = makePlan(), estimate = 5 * 1024 * 1024): MoveList => ({
  plan,
  available: [
    { name: "feat/ui", tip: "a".repeat(40), current: true, base: false },
    { name: "main", tip: "b".repeat(40), current: false, base: true },
    { name: "experiment", tip: "c".repeat(40), current: false, base: false },
  ],
  estimate,
});

interface FakeMachineSpec {
  id: string;
  name: string;
  grant?: Grant;
  requests?: string[];
  editors?: string[];
  road?: "relay" | "tailnet" | "local" | null;
  projects?: { id: string; name: string }[];
  list?: MoveList | ((project: string, branches?: string[]) => MoveList);
  bundleBytes?: number;
  refuseList?: string;
  nullList?: boolean;
  nullRead?: boolean;
  refuseOpenOut?: string;
  refuseOpenIn?: string;
  holdOpenInAfterPasskey?: () => Promise<void>;
  onOpenInAfterPasskey?: () => void;
  refusePlan?: string;
  refuseWrite?: string;
  refuseFinish?: string;
  holdFinish?: () => Promise<void>;
  onFinishStart?: () => void;
  movedName?: string;
  cancelFirstPasskey?: boolean;
  cancelSourcePasskey?: boolean;
  cancelEditorPasskey?: boolean;
  holdPasskey?: (req: PasskeyGet) => Promise<void>;
  onListCall?: (project: string, branches?: string[]) => Promise<void> | void;
  onListDone?: (project: string, branches?: string[]) => void;
  offline?: boolean;
  holdWrite?: () => Promise<void>;
  onWriteStart?: () => void;
}

async function twoMachineFixture(specs: FakeMachineSpec[]) {
  const vault = memoryVault();
  const credentialId = new Uint8Array(16).fill(7);
  const signed: PasskeyGet[] = [];
  const cancelInOnce = new Set<string>(specs.filter((s) => s.cancelFirstPasskey).map((s) => s.id));
  const cancelOutOnce = new Set<string>(specs.filter((s) => s.cancelSourcePasskey).map((s) => s.id));
  const cancelEditorOnce = new Set<string>(specs.filter((s) => s.cancelEditorPasskey).map((s) => s.id));
  const passkeys: Passkeys = {
    available: true,
    create: async () => ({
      credentialId,
      clientDataJSON: new Uint8Array([1]),
      authenticatorData: new Uint8Array([2]),
    }),
    get: async (req) => {
      for (const spec of specs) {
        if (spec.holdPasskey) await spec.holdPasskey(req);
      }
      if (req.purpose === "move_in") {
        const owner = specs.find((s) => cancelInOnce.has(s.id));
        if (owner) {
          cancelInOnce.delete(owner.id);
          throw new PasskeyCancelled();
        }
      }
      if (req.purpose === "move_out") {
        const owner = specs.find((s) => cancelOutOnce.has(s.id));
        if (owner) {
          cancelOutOnce.delete(owner.id);
          throw new PasskeyCancelled();
        }
      }
      if (req.purpose === "editor_open") {
        const owner = specs.find((s) => cancelEditorOnce.has(s.id));
        if (owner) {
          cancelEditorOnce.delete(owner.id);
          throw new PasskeyCancelled();
        }
      }
      signed.push(req);
      return {
        credentialId,
        clientDataJSON: new Uint8Array([1]),
        authenticatorData: new Uint8Array([2]),
        signature: new Uint8Array([3]),
      };
    },
  };

  const sentByHost = new Map<string, Message[]>();
  const links = new Map<string, MacLink>();
  const specMap = new Map<string, FakeMachineSpec>();
  let now = 1_700_000_000_000;

  for (const spec of specs) {
    specMap.set(spec.id, spec);
    sentByHost.set(spec.id, []);
    await vault.save({
      hostId: spec.id,
      deviceId: crypto.randomUUID().toUpperCase(),
      doorToken: new Uint8Array(32).fill(1),
      k: {} as CryptoKey,
      credentialId,
      pairedAt: now,
      rpId: "test.manut.local",
    });
  }

  const backend: MacBackend = {
    vault,
    timers: systemTimers,
    now: () => now,
    passkeys,
    relay: async () => "on",
    pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async (mac) => {
      const spec = specMap.get(mac.hostId)!;
      if (spec.offline) return { ok: false, end: { why: "mac_away", state: "offline" } };
      const binding = `channel:${spec.id}`;
      let activeBundle: MoveBundle = { bytes: spec.bundleBytes ?? 4096, sha256: HEX };
      let activeList: MoveList = typeof spec.list === "function" ? spec.list("p1") : (spec.list ?? makeList());
      const link: MacLink = {
        road: spec.road === undefined ? "relay" : spec.road,
        onEvent: null,
        onEnd: null,
        close() {},
        request: async (message) => {
          sentByHost.get(spec.id)!.push(message);
          if (message.t === "status") {
            return {
              t: "status",
              grant: spec.grant ?? WORK,
              requests: spec.requests ?? SERVED,
              binding,
              status: {
                name: spec.name,
                atOnce: 2,
                working: 0,
                waiting: 0,
                disk: { level: "ok", free: 100_000_000_000 },
                agents: [],
                ...(spec.editors ? { editors: spec.editors } : {}),
              },
            };
          }
          if (message.t === "list") return { t: "chats", chats: [] };
          if (message.t === "projects") {
            const list = spec.projects ?? [{ id: "p1", name: "atlas-app" }];
            return {
              t: "projects",
              projects: list.map((p) => ({ ...p, identity: null })),
            };
          }
          if (message.t === "move_list") {
            const proj = String(message.project ?? "");
            const picks = Array.isArray(message.branches) ? (message.branches as string[]) : undefined;
            if (spec.onListCall) await spec.onListCall(proj, picks);
            if (spec.nullList) {
              spec.onListDone?.(proj, picks);
              return null;
            }
            if (spec.refuseList) {
              spec.onListDone?.(proj, picks);
              return { t: "refused", request: "move_list", reason: spec.refuseList };
            }
            activeList = typeof spec.list === "function" ? spec.list(proj, picks) : (spec.list ?? makeList());
            spec.onListDone?.(proj, picks);
            return { t: "move_list", list: activeList };
          }
          if (message.t === "editor_open") {
            const { t, passkey, ...payload } = message;
            if (!passkey) {
              return {
                t: "challenge",
                binding,
                revision: 1,
                option: await answerOption(JSON.stringify([t, payload])),
                nonce: toBase64Url(new Uint8Array(32).fill(6)),
                expiresAt: now + 60_000,
              };
            }
            return { t: "refused", request: "editor_open", reason: "no_editor" };
          }
          if (message.t === "move_out") {
            const { t, passkey, ...payload } = message;
            if (message.step === "open") {
              if (spec.refuseOpenOut) return { t: "refused", request: "move_out", reason: spec.refuseOpenOut };
              if (!passkey) {
                return {
                  t: "challenge",
                  binding,
                  revision: 1,
                  option: await answerOption(JSON.stringify([t, payload])),
                  nonce: toBase64Url(new Uint8Array(32).fill(4)),
                  expiresAt: now + 60_000,
                };
              }
              activeBundle = { bytes: spec.bundleBytes ?? 4096, sha256: HEX };
              return { t: "done", move: MOVE_A, bundle: activeBundle };
            }
            if (message.step === "read") {
              if (spec.nullRead) return null;
              const part = String(message.part);
              const index = Number(message.index);
              const offset = Number(message.offset);
              const total =
                part === "bundle"
                  ? activeBundle.bytes
                  : part === "patch"
                    ? activeList.plan.patch.bytes
                    : activeList.plan.files[index]?.bytes ?? 0;
              const chunkSize = Math.min(MOVE_CHUNK, Math.max(0, total - offset));
              return {
                t: "move_data",
                part,
                index,
                offset,
                total,
                data: toBase64Url(new Uint8Array(chunkSize).fill(9)),
              };
            }
            return { t: "done" };
          }
          if (message.t === "move_in") {
            const { t, passkey, ...payload } = message;
            if (message.step === "open") {
              if (spec.refuseOpenIn) return { t: "refused", request: "move_in", reason: spec.refuseOpenIn };
              if (!passkey) {
                return {
                  t: "challenge",
                  binding,
                  revision: 1,
                  option: await answerOption(JSON.stringify([t, payload])),
                  nonce: toBase64Url(new Uint8Array(32).fill(5)),
                  expiresAt: now + 60_000,
                };
              }
              spec.onOpenInAfterPasskey?.();
              if (spec.holdOpenInAfterPasskey) await spec.holdOpenInAfterPasskey();
              return { t: "done", move: MOVE_B };
            }
            if (message.step === "plan") {
              if (spec.refusePlan) return { t: "refused", request: "move_in", reason: spec.refusePlan };
              return { t: "done" };
            }
            if (message.step === "write") {
              spec.onWriteStart?.();
              if (spec.holdWrite) await spec.holdWrite();
              if (spec.refuseWrite) return { t: "refused", request: "move_in", reason: spec.refuseWrite };
              return { t: "done" };
            }
            if (message.step === "finish") {
              spec.onFinishStart?.();
              if (spec.holdFinish) await spec.holdFinish();
              if (spec.refuseFinish) return { t: "refused", request: "move_in", reason: spec.refuseFinish };
              return { t: "done", moved: { name: spec.movedName ?? "atlas-copy" } };
            }
            return { t: "done" };
          }
          return null;
        },
      };
      links.set(spec.id, link);
      return { ok: true, link };
    },
  };

  const machines = new Machines(backend);
  await machines.start();
  await waitFor(() => {
    for (const spec of specs) {
      if (spec.offline) continue;
      const entry = machines.entries.find((e) => e.id === spec.id);
      if (!entry || entry.remote.view.phase !== "paired" || entry.remote.view.link !== "live" || !entry.remote.view.machine) {
        throw new Error(`waiting for ${spec.id}`);
      }
      const wantsProjects = (spec.grant ?? WORK).level === "work" && (spec.requests ?? SERVED).includes("projects");
      if (wantsProjects && (spec.projects ?? [{ id: "p1", name: "atlas-app" }]).length > 0 && entry.remote.view.projects.length === 0) {
        throw new Error(`waiting for projects on ${spec.id}`);
      }
    }
  });
  const drop = (id: string) => {
    const spec = specMap.get(id);
    if (spec) spec.offline = true;
    links.get(id)?.onEnd?.({ why: "mac_away", state: "offline" });
  };
  return {
    backend,
    machines,
    signed,
    sent: (id: string) => sentByHost.get(id) ?? [],
    drop,
    dispose: () => machines.dispose(),
  };
}

const origSubtle = Object.getOwnPropertyDescriptor(globalThis.crypto, "subtle");

beforeAll(() => {
  // jsdom under Vitest vmThreads omits `crypto.subtle` on its default non-HTTPS origin; provide real SHA-256 via
  // `node:crypto` so `moveDigest`, `answerOption`, and `decisionChallenge` compute authentic digests.
  const digest = async (algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> => {
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
    const name = typeof algorithm === "string" ? algorithm : algorithm.name;
    const hash = createHash(name.toLowerCase().replace("-", "")).update(bytes).digest();
    const out = new Uint8Array(hash.length);
    out.set(hash);
    return out.buffer;
  };
  Object.defineProperty(globalThis.crypto, "subtle", {
    configurable: true,
    value: { digest },
  });
});

afterAll(() => {
  if (origSubtle) Object.defineProperty(globalThis.crypto, "subtle", origSubtle);
  else Reflect.deleteProperty(globalThis.crypto, "subtle");
});

describe("moveWords 5-language dictionary & hygiene", () => {
  it("provides complete strings in en, th, ja, ko, and zh with zero polite particles, Buddy, shop, em-dash, or emoji", () => {
    const langs: readonly MoveLang[] = ["en", "th", "ja", "ko", "zh"];
    expect(macEn.move).toBe(moveWords.en);
    expect(moveWordsFor("th-TH")).toBe(moveWords.th);
    expect(moveWordsFor("ja-JP")).toBe(moveWords.ja);
    expect(moveWordsFor("ko")).toBe(moveWords.ko);
    expect(moveWordsFor("zh-CN")).toBe(moveWords.zh);
    expect(moveWordsFor("en-GB")).toBe(moveWords.en);
    expect(moveWordsFor("fr-FR")).toBe(moveWords.en);
    expect(moveWordsFor(undefined)).toBe(moveWords.en);

    for (const lang of langs) {
      const w = moveWords[lang];
      const rendered = [
        w.title,
        w.open,
        w.close,
        w.intro("Studio Mac"),
        w.project,
        w.projectChoose,
        w.reading,
        w.branches,
        w.branchCurrent("main"),
        w.branchBase("alpha"),
        w.patch(2, "2.0 KB"),
        w.files(3, "512 B"),
        w.remote("https://example.com/repo.git"),
        w.noRemote,
        w.size("5.0 MB"),
        w.relayLimit("256 MB"),
        w.overLimit("300 MB", "256 MB"),
        w.held,
        w.heldRow(".env.local", w.heldFile, w.heldKey),
        w.heldKey,
        w.heldUnread,
        w.heldPatch,
        w.heldFile,
        w.left,
        w.leftRow("vendor/sub", w.leftWhy.repository),
        ...Object.values(w.leftWhy),
        w.never,
        w.submodules,
        w.target,
        w.targetChoose,
        w.targetNone,
        w.folder,
        w.folderHelp("atlas"),
        w.folderInvalid,
        w.touch,
        w.review,
        w.confirmTitle,
        w.confirmBody("atlas", "Mac A", "Mac B", "~/Developer/atlas", 2, "5.0 MB"),
        w.confirmDigest("abcdef012345"),
        w.confirmMove,
        w.confirmBack,
        w.confirmPasskey("Mac B"),
        w.passkeyWaiting("Mac B"),
        w.cancel,
        w.again,
        w.moving("2.0 MB", "5.0 MB"),
        w.stageOpeningTarget("Mac B"),
        w.stageOpeningSource("Mac A"),
        w.stageStreaming(50),
        w.done("atlas-copy", "Mac B", "Mac A"),
        w.stopped("Mac B"),
        w.stoppedUncertain("Mac B"),
        w.why(w.whyMap.exists),
        ...Object.values(w.whyMap),
      ];
      for (const text of rendered) {
        expect(text.trim().length, `${lang}: empty`).toBeGreaterThan(0);
        expect(text, `${lang}: polite particle`).not.toMatch(/(ค่ะ|คะ|ครับ|นะ)(?![\u0e00-\u0e7f])/);
        expect(text, `${lang}: Buddy`).not.toMatch(/buddy/i);
        expect(text, `${lang}: shop`).not.toMatch(/shop/i);
        expect(text, `${lang}: Thai shop`).not.toContain("ร้าน");
        expect(text, `${lang}: em-dash`).not.toContain("\u2014");
        expect(text, `${lang}: emoji`).not.toMatch(/\p{Extended_Pictographic}/u);
      }
      expect(w.confirmBody("atlas", "Mac A", "Mac B", "~/Developer/atlas", 2, "5.0 MB")).toContain("Mac A");
      expect(w.confirmBody("atlas", "Mac A", "Mac B", "~/Developer/atlas", 2, "5.0 MB")).toContain("Mac B");
      expect(w.confirmDigest("abcdef012345")).toContain("abcdef012345");
    }
  });

  it("maps every known refusal code cleanly and never echoes raw paths, secrets, or prototype keys", () => {
    const known = [
      "level", "not_offered", "unknown_request", "no_project", "same_machine", "changed", "too_large", "exists",
      "outside_home", "bad_path", "malformed", "link", "not_a_folder", "no_parent", "in_repository", "busy",
      "disk_critical", "config_risk", "lane", "detached", "no_commits", "not_git", "not_root", "too_many",
      "odd_name", "typechange", "hash", "offset", "over", "incomplete", "bad_chunk", "bad_plan", "planned",
      "late", "expired", "unknown", "passkey_failed", "passkey_refused", "wrong_credential", "no_verification",
      "counter", "bad_signature", "no_answer", "cancelled",
    ];
    for (const code of known) {
      const key = moveWhyKey(code);
      expect(key, code).not.toBe("other");
      expect(moveWords.en.whyMap[key], code).toBeTruthy();
    }
    for (const untrusted of [
      "/Users/alice/private/repo",
      "sk-" + "FAKE0000000000000000TEST",
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
      "",
      "unknown_wire_error",
    ]) {
      expect(moveWhyKey(untrusted), untrusted).toBe("other");
    }
    expect(formatMoveBytes(0)).toBe("0 B");
    expect(formatMoveBytes(340)).toBe("340 B");
    expect(formatMoveBytes(2048)).toBe("2.0 KB");
    expect(formatMoveBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatMoveBytes(256 * 1024 * 1024)).toBe("256 MB");
    expect(formatMoveBytes(2 * 1024 * 1024 * 1024)).toBe("2.0 GB");
    expect(formatOverLimitBytes(RELAY_MOVE_LIMIT + 1, RELAY_MOVE_LIMIT)).toBe("256.1 MB");
    expect(formatOverLimitBytes(MOVE_LIMIT + 1, MOVE_LIMIT)).toBe("4.1 GB");
    expect(moveWords.en.patch(1, "10 B")).toContain("1 file,");
    expect(moveWords.en.patch(2, "10 B")).toContain("2 files,");
    expect(moveWords.en.files(1, "10 B")).toContain("1 file,");
    expect(moveWords.en.files(0, "0 B")).toContain("0 files,");
    expect(moveDeclaredBytes(makeList(makePlan({ files: [{ path: "a.bin", bytes: 200 * 1024 * 1024, sha256: HEX, exec: false }] }), 100))).toBe(200 * 1024 * 1024 + 1024);
    expect(moveDeclaredBytes(makeList(makePlan(), Number.NaN))).toBe(Number.POSITIVE_INFINITY);
    expect(moveWords.en.folderInvalid).toContain("up to 1024 bytes");
    expect(isSafeTargetFolder("~/Developer/atlas")).toBe(true);
    expect(isSafeTargetFolder("a".repeat(1024))).toBe(true);
    expect(isSafeTargetFolder("   ")).toBe(false);
    expect(isSafeTargetFolder("~/Developer/bad\nname")).toBe(false);
    expect(isSafeTargetFolder("a".repeat(1025))).toBe(false);
    // Multi-byte UTF-8 folder over 1024 bytes (400 Thai characters = 1200 UTF-8 bytes) is rejected.
    expect(isSafeTargetFolder("~/".concat("ก".repeat(400)))).toBe(false);
  });
});

describe("moveRun fail-closed orchestration", () => {
  it("refuses when mayMove disallows source or target, or when source equals target, without touching either machine", async () => {
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", grant: WORK, requests: SERVED },
      { id: HOST_B, name: "MacBook Pro", grant: { level: "answer", terminal: false, manage: false }, requests: SERVED },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const targetRemote = f.machines.entries.find((e) => e.id === HOST_B)!.remote;
      expect(canMoveFrom(sourceRemote)).toBe(true);
      expect(mayMove(targetRemote)).toEqual({ out: false, in: false });
      expect(moveTargetChoices(f.machines, HOST_A)).toEqual([]);

      const read = await readRemoteProject(sourceRemote, "p1");
      expect(read.ok).toBe(true);
      if (!read.ok) throw new Error(read.why);

      const beforeA = f.sent(HOST_A).length;
      const beforeB = f.sent(HOST_B).length;
      const refused = await moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-copy",
      });
      expect(refused).toEqual({ ok: false, why: "level" });
      expect(f.sent(HOST_A).length).toBe(beforeA);
      expect(f.sent(HOST_B).length).toBe(beforeB);
      expect(f.signed).toEqual([]);

      const same = await moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_A,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-copy",
      });
      expect(same).toEqual({ ok: false, why: "same_machine" });
    } finally {
      f.dispose();
    }

    // Source missing `move_out` (even with `move_list`) and source missing `move_list` (even with `move_out`) both fail closed.
    for (const requests of [
      ["status", "list", "projects", "move_list"],
      ["status", "list", "projects", "move_out"],
    ]) {
      const fPartial = await twoMachineFixture([
        { id: HOST_A, name: "Mac Studio", grant: WORK, requests },
        { id: HOST_B, name: "MacBook Pro", grant: WORK, requests: SERVED },
      ]);
      try {
        const sourceRemote = fPartial.machines.entries.find((e) => e.id === HOST_A)!.remote;
        expect(canMoveFrom(sourceRemote)).toBe(false);
        expect(await readRemoteProject(sourceRemote, "p1")).toEqual({ ok: false, why: "level" });
        const list = makeList();
        const digest = await moveDigest(list.plan);
        expect(
          await moveBetweenMachines({
            machines: fPartial.machines,
            sourceHost: HOST_A,
            targetHost: HOST_B,
            project: "p1",
            list,
            expectedDigest: digest,
            folder: "~/Developer/atlas-copy",
          }),
        ).toEqual({ ok: false, why: "level" });
        expect(fPartial.signed).toEqual([]);
      } finally {
        fPartial.dispose();
      }
    }
  });

  it("enforces moveLimit (256 MiB relay cap) fail-closed before prompting either machine, and permits larger moves when both ends use door", async () => {
    const oversized = makeList(makePlan(), RELAY_MOVE_LIMIT + 1);
    const fRelay = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", road: "tailnet", list: oversized },
      { id: HOST_B, name: "MacBook Pro", road: "relay" },
    ]);
    try {
      const sourceRemote = fRelay.machines.entries.find((e) => e.id === HOST_A)!.remote;
      expect(moveByteLimit("door", "relay")).toBe(RELAY_MOVE_LIMIT);
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);

      const result = await moveBetweenMachines({
        machines: fRelay.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-copy",
      });
      expect(result).toEqual({ ok: false, why: "too_large" });
      expect(fRelay.sent(HOST_A).filter((m) => m.t === "move_out")).toEqual([]);
      expect(fRelay.sent(HOST_B).filter((m) => m.t === "move_in")).toEqual([]);
      expect(fRelay.signed).toEqual([]);
    } finally {
      fRelay.dispose();
    }

    // Reverse road direction (source on relay, target on door), plus non-finite estimate (`bad_plan`) and plan total > limit even when estimate <= limit.
    const fReverse = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", road: "relay", list: oversized },
      { id: HOST_B, name: "MacBook Pro", road: "tailnet" },
    ]);
    try {
      const sourceRemote = fReverse.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);
      expect(
        await moveBetweenMachines({
          machines: fReverse.machines,
          sourceHost: HOST_A,
          targetHost: HOST_B,
          project: "p1",
          list: read.list,
          expectedDigest: read.digest,
          folder: "~/Developer/atlas-copy",
        }),
      ).toEqual({ ok: false, why: "too_large" });

      // NaN estimate fails closed as `bad_plan` before any passkey prompt.
      expect(
        await moveBetweenMachines({
          machines: fReverse.machines,
          sourceHost: HOST_A,
          targetHost: HOST_B,
          project: "p1",
          list: { ...read.list, estimate: Number.NaN },
          expectedDigest: read.digest,
          folder: "~/Developer/atlas-copy",
        }),
      ).toEqual({ ok: false, why: "bad_plan" });

      // Plan whose files alone exceed 256 MiB fails closed as `too_large` even when `estimate` claims a small size.
      const hugeFilesPlan = makePlan({
        files: [{ path: "huge.bin", bytes: RELAY_MOVE_LIMIT + 1, sha256: HEX, exec: false }],
      });
      const hugeFilesDigest = await moveDigest(hugeFilesPlan);
      expect(
        await moveBetweenMachines({
          machines: fReverse.machines,
          sourceHost: HOST_A,
          targetHost: HOST_B,
          project: "p1",
          list: makeList(hugeFilesPlan, 1024),
          expectedDigest: hugeFilesDigest,
          folder: "~/Developer/atlas-copy",
        }),
      ).toEqual({ ok: false, why: "too_large" });
      expect(fReverse.signed).toEqual([]);
    } finally {
      fReverse.dispose();
    }

    const fDoor = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", road: "tailnet", list: oversized, bundleBytes: 4096 },
      { id: HOST_B, name: "MacBook Pro", road: "local" },
    ]);
    try {
      const sourceRemote = fDoor.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);
      const ok = await moveBetweenMachines({
        machines: fDoor.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-copy",
      });
      expect(ok).toEqual({ ok: true, name: "atlas-copy" });
    } finally {
      fDoor.dispose();
    }
  });

  it("fails closed when moveDigest mismatches locally or when source/target reports changed or hash mismatch", async () => {
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio" },
      { id: HOST_B, name: "MacBook Pro" },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);

      // Mutate plan after reading so moveDigest(plan) !== expectedDigest: refused before any wire call or passkey.
      const tampered: MoveList = {
        ...read.list,
        plan: { ...read.list.plan, patch: { ...read.list.plan.patch, bytes: read.list.plan.patch.bytes + 1 } },
      };
      const localMismatch = await moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: tampered,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-copy",
      });
      expect(localMismatch).toEqual({ ok: false, why: "changed" });
      expect(f.sent(HOST_A).filter((m) => m.t === "move_out")).toEqual([]);
      expect(f.sent(HOST_B).filter((m) => m.t === "move_in")).toEqual([]);
      expect(f.signed).toEqual([]);

      // Invalid expectedDigest format also fails closed.
      const badDigest = await moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: "not-a-digest",
        folder: "~/Developer/atlas-copy",
      });
      expect(badDigest).toEqual({ ok: false, why: "changed" });
    } finally {
      f.dispose();
    }

    // Target reports hash mismatch at finish -> fails closed and ends both staging folders.
    const fHash = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio" },
      { id: HOST_B, name: "MacBook Pro", refuseFinish: "hash" },
    ]);
    try {
      const sourceRemote = fHash.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);
      const res = await moveBetweenMachines({
        machines: fHash.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-copy",
      });
      expect(res).toEqual({ ok: false, why: "hash" });
      expect(fHash.sent(HOST_A).filter((m) => m.t === "move_out").at(-1)).toMatchObject({ step: "end" });
      expect(fHash.sent(HOST_B).filter((m) => m.t === "move_in").at(-1)).toMatchObject({ step: "end" });
    } finally {
      fHash.dispose();
    }
  });

  it("fails closed when target or source goes offline before moving", async () => {
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio" },
      { id: HOST_B, name: "MacBook Pro" },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);
      f.drop(HOST_B);
      expect(moveTargetChoices(f.machines, HOST_A)).toEqual([]);
      const res = await moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-copy",
      });
      expect(res).toEqual({ ok: false, why: "no_answer" });
      expect(f.signed).toEqual([]);
    } finally {
      f.dispose();
    }

    // Source offline before move also fails closed without prompting target.
    const fSourceOff = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio" },
      { id: HOST_B, name: "MacBook Pro" },
    ]);
    try {
      const sourceRemote = fSourceOff.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);
      fSourceOff.drop(HOST_A);
      expect(await readRemoteProject(sourceRemote, "p1")).toEqual({ ok: false, why: "no_answer" });
      expect(
        await moveBetweenMachines({
          machines: fSourceOff.machines,
          sourceHost: HOST_A,
          targetHost: HOST_B,
          project: "p1",
          list: read.list,
          expectedDigest: read.digest,
          folder: "~/Developer/atlas-copy",
        }),
      ).toEqual({ ok: false, why: "no_answer" });
      expect(fSourceOff.signed).toEqual([]);
    } finally {
      fSourceOff.dispose();
    }
  });

  it("cancelling while target.open passkey is in flight cancels #operate immediately, never prompts source, and leaves zero orphaned confirm", async () => {
    const passkeyEntered = deferred();
    const passkeyHeld = deferred();
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio" },
      {
        id: HOST_B,
        name: "MacBook Pro",
        cancelFirstPasskey: true,
        holdPasskey: async (req) => {
          if (req.purpose === "move_in") {
            passkeyEntered.resolve();
            await passkeyHeld.promise;
          }
        },
      },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const targetRemote = f.machines.entries.find((e) => e.id === HOST_B)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);

      const stages: MoveStage[] = [];
      const controller = new AbortController();
      const pending = moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-abort-open",
        signal: controller.signal,
        onStage: (s) => stages.push(s),
      });

      await passkeyEntered.promise;
      // Abort while `targetRemote.view.operation.busy === true` and `confirm === null`.
      // `moveBetweenMachines` must resolve immediately WITHOUT waiting for the hung passkey prompt to settle.
      expect(targetRemote.view.phase === "paired" && targetRemote.view.operation.busy).toBe(true);
      controller.abort();

      const res = await pending;
      expect(res).toEqual({ ok: false, why: "cancelled" });
      expect(stages).toEqual(["opening_target"]);
      expect(f.sent(HOST_A).filter((m) => m.t === "move_out")).toEqual([]);
      expect(f.signed).toEqual([]);
      // Neither remote has an orphaned confirm button or stale operation note.
      expect(targetRemote.view.phase === "paired" && targetRemote.view.operation).toEqual({ busy: false, note: null, confirm: null });
      expect(sourceRemote.view.phase === "paired" && sourceRemote.view.operation).toEqual({ busy: false, note: null, confirm: null });

      // Release the detached passkey prompt afterward and verify it stays cleanly ignored.
      passkeyHeld.resolve();
      await Promise.resolve();
      expect(targetRemote.view.phase === "paired" && targetRemote.view.operation).toEqual({ busy: false, note: null, confirm: null });
    } finally {
      f.dispose();
    }
  });

  it("post-abort late open RPC cleans up staging without clearing an unrelated later operation's note, and stale notes never bleed into reasonOf", async () => {
    const openEntered = deferred();
    const openHeld = deferred();
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", grant: WORK_TERM, requests: [...SERVED, "editor_open"], editors: ["cursor"], nullList: false, nullRead: true },
      {
        id: HOST_B,
        name: "MacBook Pro",
        grant: WORK_TERM,
        requests: [...SERVED, "editor_open"],
        editors: ["cursor"],
        onOpenInAfterPasskey: () => openEntered.resolve(),
        holdOpenInAfterPasskey: () => openHeld.promise,
      },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const targetRemote = f.machines.entries.find((e) => e.id === HOST_B)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);

      // Start a move and abort while target's post-passkey `move_in` `open` RPC is still in flight.
      const controller = new AbortController();
      const pending = moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-late-open",
        signal: controller.signal,
      });
      await openEntered.promise;
      controller.abort();
      expect(await pending).toEqual({ ok: false, why: "cancelled" });

      // Run an unrelated settled operation on target (`editor_open` -> refused `no_editor`) BEFORE the aborted open RPC returns.
      await targetRemote.openInEditor({ project: "p1" }, "cursor");
      expect(targetRemote.view.phase === "paired" && targetRemote.view.operation.note).toBe("no_editor");

      // Now let the late aborted `target.open` resolve with `{ ok: true, move: MOVE_B }`:
      // it MUST send `step: "end"` to clean up staging AND MUST NOT wipe the unrelated `no_editor` note!
      openHeld.resolve();
      await waitFor(() => {
        expect(f.sent(HOST_B).some((m) => m.t === "move_in" && m.step === "end" && m.move === MOVE_B)).toBe(true);
      });
      expect(targetRemote.view.phase === "paired" && targetRemote.view.operation.note).toBe("no_editor");

      // Also verify stale `operation.note` on source does not bleed into `source.read` returning null (`no_answer`, not `no_editor`).
      await sourceRemote.openInEditor({ project: "p1" }, "cursor");
      expect(sourceRemote.view.phase === "paired" && sourceRemote.view.operation.note).toBe("no_editor");
      targetRemote.clearOperation();
      const fNullList = await twoMachineFixture([
        { id: HOST_A, name: "Mac Studio", grant: WORK_TERM, requests: [...SERVED, "editor_open"], editors: ["cursor"], nullList: true },
      ]);
      try {
        const sr = fNullList.machines.entries.find((e) => e.id === HOST_A)!.remote;
        await sr.openInEditor({ project: "p1" }, "cursor");
        expect(sr.view.phase === "paired" && sr.view.operation.note).toBe("no_editor");
        expect(await readRemoteProject(sr, "p1")).toEqual({ ok: false, why: "no_answer" });
        // Unrelated note remains intact.
        expect(sr.view.phase === "paired" && sr.view.operation.note).toBe("no_editor");
      } finally {
        fNullList.dispose();
      }

      // During streaming, `source.read` returning null must report `no_answer` even if sourceRemote holds a sibling operation's note.
      const fNullRead = await twoMachineFixture([
        { id: HOST_A, name: "Mac Studio", grant: WORK_TERM, requests: [...SERVED, "editor_open"], editors: ["cursor"], nullRead: true },
        { id: HOST_B, name: "MacBook Pro" },
      ]);
      try {
        const sr = fNullRead.machines.entries.find((e) => e.id === HOST_A)!.remote;
        const r2 = await readRemoteProject(sr, "p1");
        if (!r2.ok) throw new Error(r2.why);
        const res = await moveBetweenMachines({
          machines: fNullRead.machines,
          sourceHost: HOST_A,
          targetHost: HOST_B,
          project: "p1",
          list: r2.list,
          expectedDigest: r2.digest,
          folder: "~/Developer/atlas-null-read",
          onStage: (stage) => {
            if (stage === "streaming") void sr.openInEditor({ project: "p1" }, "cursor");
          },
        });
        expect(res).toEqual({ ok: false, why: "no_answer" });
      } finally {
        fNullRead.dispose();
      }
    } finally {
      f.dispose();
    }
  });

  it("refuses as busy when either end already has a pending operation, and leaves unrelated operations intact", async () => {
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", cancelSourcePasskey: true },
      { id: HOST_B, name: "MacBook Pro" },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);

      // Put source into a waiting `operation.confirm` via an unrelated `moveOpen` cancellation.
      const unrelated = sourceRemote.moveOpen("move_out", { step: "open", project: "p1", branches: ["feat/ui"], digest: HEX });
      await waitFor(() => {
        if (sourceRemote.view.phase !== "paired" || !sourceRemote.view.operation.confirm) throw new Error("waiting for confirm");
      });

      expect(
        await moveBetweenMachines({
          machines: f.machines,
          sourceHost: HOST_A,
          targetHost: HOST_B,
          project: "p1",
          list: read.list,
          expectedDigest: read.digest,
          folder: "~/Developer/atlas-busy",
        }),
      ).toEqual({ ok: false, why: "busy" });

      sourceRemote.clearOperation();
      await unrelated;
    } finally {
      f.dispose();
    }
  });

  it("runs a full two-passkey remote-to-remote transfer with digest binding, progress, and clean cancellation", async () => {
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", bundleBytes: MOVE_CHUNK + 128 },
      { id: HOST_B, name: "MacBook Pro", movedName: "atlas-on-b" },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);
      expect(read.digest).toBe(await moveDigest(read.list.plan));

      const progress: [number, number][] = [];
      const res = await moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-on-b",
        progress: (done, total) => progress.push([done, total]),
      });
      expect(res).toEqual({ ok: true, name: "atlas-on-b" });
      // Target opens first (`move_in`), then source (`move_out`), both bound to the exact digest.
      expect(f.signed.map((s) => s.purpose)).toEqual(["move_in", "move_out"]);
      const inOpen = f.sent(HOST_B).find((m) => m.t === "move_in" && m.step === "open");
      const outOpen = f.sent(HOST_A).find((m) => m.t === "move_out" && m.step === "open");
      expect(inOpen).toMatchObject({ digest: read.digest, folder: "~/Developer/atlas-on-b" });
      expect(outOpen).toMatchObject({ project: "p1", digest: read.digest, branches: ["feat/ui", "main"] });

      const written = f.sent(HOST_B)
        .filter((m) => m.t === "move_in" && m.step === "write")
        .reduce((sum, m) => sum + chunkBytes(String(m.data)), 0);
      const expectedTotal = MOVE_CHUNK + 128 + 1024 + 300 + 40;
      expect(written).toBe(expectedTotal);
      expect(progress.length).toBeGreaterThan(2);
      expect(progress.at(-1)).toEqual([expectedTotal, expectedTotal]);
      expect(f.sent(HOST_A).filter((m) => m.t === "move_out").at(-1)).toMatchObject({ step: "end" });
      expect(f.sent(HOST_B).filter((m) => m.t === "move_in").at(-1)).toMatchObject({ step: "end" });

      // Now test AbortController cancellation mid-transfer: skips finish and cleans up both ends.
      const controller = new AbortController();
      const cancelled = await moveBetweenMachines({
        machines: f.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-cancelled",
        signal: controller.signal,
        progress: () => controller.abort(),
      });
      expect(cancelled).toEqual({ ok: false, why: "cancelled" });
      const inAfter = f.sent(HOST_B).filter((m) => m.t === "move_in");
      expect(inAfter.at(-1)).toMatchObject({ step: "end" });
    } finally {
      f.dispose();
    }

    // Aborting AFTER `target.finish` has already been dispatched must emit `"finishing"` and report `uncertain: true`.
    const finishStarted = deferred();
    const finishHeld = deferred();
    const fFinish = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio" },
      {
        id: HOST_B,
        name: "MacBook Pro",
        onFinishStart: () => finishStarted.resolve(),
        holdFinish: () => finishHeld.promise,
      },
    ]);
    try {
      const sourceRemote = fFinish.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const read = await readRemoteProject(sourceRemote, "p1");
      if (!read.ok) throw new Error(read.why);
      const stages: MoveStage[] = [];
      const controller = new AbortController();
      const pending = moveBetweenMachines({
        machines: fFinish.machines,
        sourceHost: HOST_A,
        targetHost: HOST_B,
        project: "p1",
        list: read.list,
        expectedDigest: read.digest,
        folder: "~/Developer/atlas-cancel-finish",
        signal: controller.signal,
        onStage: (s) => stages.push(s),
      });
      await finishStarted.promise;
      controller.abort();
      const res = await pending;
      expect(stages).toContain("finishing");
      expect(res).toEqual({ ok: false, why: "cancelled", uncertain: true });
      finishHeld.resolve();
    } finally {
      fFinish.dispose();
    }
  });
});

describe("MoveProjectView safety & presentation", () => {
  const baseProps = (extra: Partial<MoveProjectViewProps> = {}): MoveProjectViewProps => ({
    words: moveWords.en,
    unnamed: "Machine",
    sourceName: "Mac Studio",
    sourceRoad: "relay",
    sourceCanMove: true,
    projects: [{ id: "p1", name: "atlas-app", identity: null }],
    project: "p1",
    phase: { at: "ready", project: "p1", list: makeList(), digest: HEX },
    targets: [{ id: HOST_B, name: "MacBook Pro", road: "relay" }],
    target: "",
    folder: "",
    confirming: false,
    onProject: vi.fn(),
    onPick: vi.fn(),
    onTarget: vi.fn(),
    onFolder: vi.fn(),
    onReview: vi.fn(),
    onBackFromConfirm: vi.fn(),
    onConfirmMove: vi.fn(),
    onCancel: vi.fn(),
    onClose: vi.fn(),
    onAgain: vi.fn(),
    ...extra,
  });

  it("renders held secret files, left-out files, credential-free remote, masks secrets everywhere including branches, and enforces explicit confirmation", () => {
    const fakeKey = "sk-" + "FAKE0000000000000000TEST";
    const heldPlan = makePlan({
      name: `proj/${fakeKey}`,
      remote: `https://example.com/${fakeKey}/repo.git`,
      branches: [
        { name: "feat/ui", tip: "a".repeat(40) },
        { name: `fix/${fakeKey}`, tip: "b".repeat(40) },
      ],
      held: [
        { path: `.env.${fakeKey}`, why: "key", in: "file" },
        { path: "src/config.ts", why: "key", in: "patch" },
        { path: "weights.bin", why: "unread", in: "file" },
      ],
      leftOut: [
        { path: `vendor/${fakeKey}`, why: "repository" },
        { path: "nested-lane", why: "lane" },
      ],
      submodules: true,
    });
    const listWithSecretBranch: MoveList = {
      plan: heldPlan,
      available: [
        { name: "feat/ui", tip: "a".repeat(40), current: true, base: false },
        { name: `fix/${fakeKey}`, tip: "b".repeat(40), current: false, base: true },
      ],
      estimate: 5 * 1024 * 1024,
    };
    const onReview = vi.fn();
    const onConfirmMove = vi.fn();
    const { rerender } = render(
      <MoveProjectView
        {...baseProps({
          projects: [{ id: "p1", name: `proj/${fakeKey}`, identity: null }],
          phase: { at: "ready", project: "p1", list: listWithSecretBranch, digest: HEX },
          onReview,
          onConfirmMove,
        })}
      />,
    );

    // Current branch is locked checked; Review move stays disabled until target and folder are set.
    expect(screen.getByTestId<HTMLInputElement>("move-branch-0").checked).toBe(true);
    expect(screen.getByTestId<HTMLInputElement>("move-branch-0").disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>("move-start").disabled).toBe(true);

    // Secret-like tokens in branches, project select, remote, held, left-out paths, AND DOM attributes (`innerHTML`) are all masked.
    const formEl = screen.getByTestId("move-project");
    expect(formEl.textContent ?? "").not.toContain("FAKE0000");
    expect(formEl.innerHTML).not.toContain("FAKE0000");
    const heldBox = screen.getByTestId("move-held");
    expect(heldBox.textContent).not.toContain("FAKE0000");
    expect(heldBox.textContent).toContain("••••");
    expect(screen.getByTestId("move-left").textContent).not.toContain("FAKE0000");
    expect(screen.getByTestId("move-left").textContent).toContain("••••");
    expect(screen.getByTestId("move-remote").textContent).not.toContain("FAKE0000");
    expect(screen.getByTestId("move-remote").textContent).toContain("••••");

    // Once target + folder are filled, clicking Review move opens confirmation and does NOT start the move.
    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "ready", project: "p1", list: listWithSecretBranch, digest: HEX },
          target: HOST_B,
          folder: `~/Developer/${fakeKey}`,
          onReview,
          onConfirmMove,
        })}
      />,
    );
    const reviewBtn = screen.getByTestId<HTMLButtonElement>("move-start");
    expect(reviewBtn.disabled).toBe(false);
    fireEvent.click(reviewBtn);
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(onConfirmMove).not.toHaveBeenCalled();

    // Only inside the confirmation step does submitting trigger onConfirmMove, and folder/project names are masked.
    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "ready", project: "p1", list: listWithSecretBranch, digest: HEX },
          target: HOST_B,
          folder: `~/Developer/${fakeKey}`,
          confirming: true,
          onReview,
          onConfirmMove,
        })}
      />,
    );
    const confirmBox = screen.getByTestId("move-confirm-box");
    expect(confirmBox.textContent).not.toContain("FAKE0000");
    expect(confirmBox.textContent).toContain("••••");
    expect(screen.getByTestId("move-confirm-digest").textContent).toContain(HEX.slice(0, 12));
    fireEvent.click(screen.getByTestId("move-confirm"));
    expect(onConfirmMove).toHaveBeenCalledTimes(1);
  });

  it("blocks over-limit relay moves and never leaks raw paths or secrets in stopped/unreadable alerts", () => {
    const oversized: MovePhase = { at: "ready", project: "p1", list: makeList(makePlan(), RELAY_MOVE_LIMIT + 1024), digest: HEX };
    const { rerender } = render(
      <MoveProjectView
        {...baseProps({
          phase: oversized,
          target: HOST_B,
          folder: "~/Developer/big",
        })}
      />,
    );
    expect(screen.getByTestId("move-over-limit")).toBeTruthy();
    expect(screen.getByTestId<HTMLButtonElement>("move-start").disabled).toBe(true);

    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "stopped", target: "MacBook Pro", why: `/Users/alice/secret ${"sk-" + "FAKE0000000000000000TEST"}` },
        })}
      />,
    );
    const alert = screen.getByTestId("move-stopped");
    expect(alert.textContent).toBe(moveWords.en.why(moveWords.en.whyMap.other));
    expect(alert.textContent).not.toContain("/Users/alice");
    expect(alert.textContent).not.toContain("FAKE0000");
    expect(screen.getByTestId("move-stopped-note").textContent).toBe(moveWords.en.stopped("MacBook Pro"));

    // Uncertain `no_answer` never claims "Nothing was built".
    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "stopped", target: "MacBook Pro", why: "no_answer" },
        })}
      />,
    );
    expect(screen.getByTestId("move-stopped-note").textContent).toBe(moveWords.en.stoppedUncertain("MacBook Pro"));
    expect(screen.getByTestId("move-stopped-note").textContent).not.toContain("Nothing was built");

    // Cancelled during `finishing` (`uncertain: true`) also renders `stoppedUncertain`, never "Nothing was built".
    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "stopped", target: "MacBook Pro", why: "cancelled", uncertain: true },
        })}
      />,
    );
    expect(screen.getByTestId("move-stopped-note").textContent).toBe(moveWords.en.stoppedUncertain("MacBook Pro"));
    expect(screen.getByTestId("move-stopped-note").textContent).not.toContain("Nothing was built");

    // Server-side project removal while focused inside `move-confirm-box` (`ready` + confirming -> `reading`) recovers focus.
    rerender(
      <MoveProjectView
        {...baseProps({
          target: HOST_B,
          folder: "~/Developer/confirm-vanish",
          confirming: true,
        })}
      />,
    );
    const box = screen.getByTestId("move-confirm-box");
    box.focus();
    expect(document.activeElement).toBe(box);
    rerender(
      <MoveProjectView
        {...baseProps({
          target: HOST_B,
          folder: "~/Developer/confirm-vanish",
          phase: { at: "reading" },
          confirming: false,
        })}
      />,
    );
    expect(document.activeElement).toBe(screen.getByTestId("move-close"));
  });

  it("displays declaredBytes (not understated estimate), fails closed on NaN estimate, links folderHelp/errors via aria-describedby, and throttles progress live-region announcements", () => {
    const bigFilesPlan = makePlan({
      files: [{ path: "bundle.dat", bytes: 200 * 1024 * 1024, sha256: HEX, exec: false }],
    });
    const { rerender } = render(
      <MoveProjectView
        {...baseProps({
          sourceRoad: "door",
          targets: [{ id: HOST_B, name: "MacBook Pro", road: "door" }],
          target: HOST_B,
          folder: "~/Developer/big",
          phase: { at: "ready", project: "p1", list: makeList(bigFilesPlan, 100), digest: HEX },
          confirming: true,
        })}
      />,
    );
    expect(screen.getByTestId("move-size").textContent).toContain("200 MB");
    expect(screen.getByTestId("move-confirm-box").textContent).toContain("200 MB");
    expect(screen.getByTestId("move-confirm-box").textContent).not.toContain("100 B");

    // Folder input links to folderHelp via aria-describedby, and an oversized UTF-8 folder sets aria-invalid + inline alert.
    const folderInput = screen.getByTestId<HTMLInputElement>("move-folder");
    const describedBy = folderInput.getAttribute("aria-describedby") ?? "";
    expect(describedBy.length).toBeGreaterThan(0);
    expect(document.getElementById(describedBy)?.textContent).toContain("~/Developer/atlas-app");

    rerender(
      <MoveProjectView
        {...baseProps({
          target: HOST_B,
          folder: "~/".concat("ก".repeat(400)),
        })}
      />,
    );
    expect(screen.getByTestId("move-folder").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("move-folder-error").textContent).toBe(moveWords.en.folderInvalid);
    expect(screen.getByTestId<HTMLButtonElement>("move-start").disabled).toBe(true);

    // Non-finite `estimate: NaN` fails closed in MoveProjectView even on door road.
    rerender(
      <MoveProjectView
        {...baseProps({
          sourceRoad: "door",
          targets: [{ id: HOST_B, name: "MacBook Pro", road: "door" }],
          target: HOST_B,
          folder: "~/Developer/ok",
          phase: { at: "ready", project: "p1", list: makeList(makePlan(), Number.NaN), digest: HEX },
        })}
      />,
    );
    expect(screen.getByTestId("move-over-limit")).toBeTruthy();
    expect(screen.getByTestId<HTMLButtonElement>("move-start").disabled).toBe(true);

    // Per-chunk byte text has NO role="status"; dedicated stage status announces stages and 25% milestones only.
    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "moving", stage: "opening_target", done: 0, total: 100, targetId: HOST_B, targetName: "MacBook Pro" },
        })}
      />,
    );
    expect(screen.getByTestId("move-progress").getAttribute("role")).toBeNull();
    expect(screen.getByTestId("move-stage-status").getAttribute("role")).toBe("status");
    expect(screen.getByTestId("move-stage-status").textContent).toBe(moveWords.en.stageOpeningTarget("MacBook Pro"));

    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "moving", stage: "streaming", done: 10, total: 100, targetId: HOST_B, targetName: "MacBook Pro" },
        })}
      />,
    );
    const at10 = screen.getByTestId("move-stage-status").textContent;
    expect(at10).toBe(moveWords.en.stageStreaming(0));
    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "moving", stage: "streaming", done: 20, total: 100, targetId: HOST_B, targetName: "MacBook Pro" },
        })}
      />,
    );
    // Still inside the 0%..24% bucket -> live-region text stays identical (zero per-chunk SR spam).
    expect(screen.getByTestId("move-stage-status").textContent).toBe(at10);
    rerender(
      <MoveProjectView
        {...baseProps({
          phase: { at: "moving", stage: "streaming", done: 50, total: 100, targetId: HOST_B, targetName: "MacBook Pro" },
        })}
      />,
    );
    expect(screen.getByTestId("move-stage-status").textContent).toBe(moveWords.en.stageStreaming(50));
  });
});

describe("MachineMovePanel & MacTab integration", () => {
  it("stays hidden when only 1 machine is paired or no other machine allows move_in", async () => {
    const single = await twoMachineFixture([{ id: HOST_A, name: "Mac Studio" }]);
    try {
      const { unmount } = render(<MacTab s={appEn} backend={single.backend} machines={single.machines} />);
      expect(await screen.findByText(appEn.mac.live)).toBeTruthy();
      expect(screen.queryByTestId("machine-move")).toBeNull();
      unmount();
    } finally {
      single.dispose();
    }

    const noTargetWork = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", grant: WORK, requests: SERVED },
      { id: HOST_B, name: "MacBook Pro", grant: { level: "watch", terminal: false, manage: false }, requests: SERVED },
    ]);
    try {
      noTargetWork.machines.select(HOST_A);
      const { unmount } = render(<MacTab s={appEn} backend={noTargetWork.backend} machines={noTargetWork.machines} />);
      expect(await screen.findByText(appEn.mac.live)).toBeTruthy();
      expect(screen.queryByTestId("machine-move")).toBeNull();
      unmount();
    } finally {
      noTargetWork.dispose();
    }
  });

  it("mounts in MacTab, requires explicit confirmation, streams chunks with progress, and supports Thai locale", async () => {
    const f = await twoMachineFixture([
      {
        id: HOST_A,
        name: "Mac Studio",
        projects: [
          { id: "p1", name: "atlas-app" },
          { id: "p2", name: "beacon-web" },
        ],
        list: (project) => makeList(makePlan({ name: project === "p2" ? "beacon-web" : "atlas-app" })),
        bundleBytes: MOVE_CHUNK + 64,
      },
      { id: HOST_B, name: "MacBook Pro", movedName: "beacon-copy" },
    ]);
    try {
      f.machines.select(HOST_A);
      const { rerender, unmount } = render(<MacTab s={appEn} backend={f.backend} machines={f.machines} />);
      const panel = await screen.findByTestId("machine-move");

      // Nothing listed or moved until the user explicitly opens the panel.
      expect(f.sent(HOST_A).filter((m) => m.t === "move_list")).toHaveLength(0);
      fireEvent.click(within(panel).getByTestId("machine-move-open"));
      await within(panel).findByTestId("move-list");

      // Switching projects reads the new plan only and NEVER starts a move.
      fireEvent.change(within(panel).getByTestId("move-project-select"), { target: { value: "p2" } });
      await waitFor(() => {
        expect(f.sent(HOST_A).filter((m) => m.t === "move_list").at(-1)).toMatchObject({ project: "p2" });
      });
      await within(panel).findByTestId("move-list");
      expect(f.sent(HOST_A).filter((m) => m.t === "move_out")).toHaveLength(0);
      expect(f.sent(HOST_B).filter((m) => m.t === "move_in")).toHaveLength(0);

      // Select target and destination folder, click Review move -> opens confirmation box without starting move.
      fireEvent.change(within(panel).getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(within(panel).getByTestId("move-folder"), { target: { value: "~/Developer/beacon-copy" } });
      fireEvent.click(within(panel).getByTestId("move-start"));
      expect(within(panel).getByTestId("move-confirm-box")).toBeTruthy();
      expect(f.sent(HOST_A).filter((m) => m.t === "move_out")).toHaveLength(0);
      expect(f.sent(HOST_B).filter((m) => m.t === "move_in")).toHaveLength(0);

      // Confirm and move -> runs both passkeys and completes with untouched source notice.
      fireEvent.click(within(panel).getByTestId("move-confirm"));
      const done = await within(panel).findByTestId("move-done");
      expect(done.textContent).toContain("beacon-copy");
      expect(done.textContent).toContain("MacBook Pro");
      expect(done.textContent).toContain("Mac Studio");
      expect(f.signed.map((s) => s.purpose)).toEqual(["move_in", "move_out"]);

      // Re-rendering MacTab in Thai locale renders Thai Move Project copy.
      fireEvent.click(within(panel).getByTestId("move-close"));
      rerender(<MacTab s={appTh} backend={f.backend} machines={f.machines} />);
      expect(screen.getByRole("heading", { name: moveWords.th.title })).toBeTruthy();
      unmount();
    } finally {
      f.dispose();
    }
  });

  it("handles passkey cancellation retry, user cancel during transfer, and refusal alerts cleanly", async () => {
    const writeBlocked = deferred();
    const writeStarted = deferred();
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", bundleBytes: MOVE_CHUNK + 64 },
      {
        id: HOST_B,
        name: "MacBook Pro",
        cancelFirstPasskey: true,
        onWriteStart: () => writeStarted.resolve(),
        holdWrite: () => writeBlocked.promise,
      },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const { unmount } = render(
        <MachineMovePanel m={macEn} machines={f.machines} machineId={HOST_A} remote={sourceRemote} name="Mac Studio" />,
      );
      fireEvent.click(screen.getByTestId("machine-move-open"));
      await screen.findByTestId("move-list");
      fireEvent.change(screen.getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(screen.getByTestId("move-folder"), { target: { value: "~/Developer/atlas-copy" } });
      fireEvent.click(screen.getByTestId("move-start"));
      fireEvent.click(screen.getByTestId("move-confirm"));

      // Target passkey sheet cancelled -> retry button appears naming target machine.
      const retryBtn = await screen.findByTestId("move-passkey-target");
      expect(retryBtn.textContent).toContain("MacBook Pro");
      fireEvent.click(retryBtn);

      // Transfer reaches chunk writes; clicking Cancel aborts mid-transfer and reports cancelled without claiming success.
      await writeStarted.promise;
      expect(screen.getByTestId("move-progress-bar")).toBeTruthy();
      fireEvent.click(screen.getByTestId("move-cancel"));
      act(() => {
        writeBlocked.resolve();
      });
      const stopped = await screen.findByTestId("move-stopped");
      expect(stopped.textContent).toContain(moveWords.en.whyMap.cancelled);
      expect(screen.queryByTestId("move-done")).toBeNull();
      expect(screen.getByTestId("move-again")).toBeTruthy();
      unmount();
    } finally {
      f.dispose();
    }
  });

  it("in MacTab: avoids duplicate source Confirm buttons, avoids false OperationNote banners on refusal/cancel, and drops confirmation if target disconnects", async () => {
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio", cancelSourcePasskey: true },
      { id: HOST_B, name: "MacBook Pro", refuseFinish: "hash" },
    ]);
    try {
      f.machines.select(HOST_A);
      const { unmount } = render(<MacTab s={appEn} backend={f.backend} machines={f.machines} />);
      const panel = await screen.findByTestId("machine-move");
      fireEvent.click(within(panel).getByTestId("machine-move-open"));
      await within(panel).findByTestId("move-list");

      // Toggle branch pick -> re-reads move_list with explicit branch set.
      fireEvent.click(within(panel).getByTestId("move-branch-2"));
      await waitFor(() => {
        const lastList = f.sent(HOST_A).filter((m) => m.t === "move_list").at(-1);
        expect(lastList?.branches).toEqual(["feat/ui", "main", "experiment"]);
      });
      await within(panel).findByTestId("move-list");

      fireEvent.change(within(panel).getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(within(panel).getByTestId("move-folder"), { target: { value: "~/Developer/atlas-hash" } });
      fireEvent.click(within(panel).getByTestId("move-start"));
      const confirmBtn = within(panel).getByTestId("move-confirm");

      // Double-click move-confirm synchronously -> starts only ONE transfer.
      fireEvent.click(confirmBtn);
      fireEvent.click(confirmBtn);

      // Source passkey cancelled -> ONLY MachineMovePanel's source prompt renders inside machine-content (no duplicate SingleMachine OperationNote Confirm button).
      const sourceRetry = await within(panel).findByTestId("move-passkey-source");
      expect(sourceRetry.textContent).toContain("Mac Studio");
      const machineContent = panel.closest<HTMLElement>(".machine-content")!;
      expect(within(machineContent).queryByRole("button", { name: appEn.mac.confirm })).toBeNull();
      fireEvent.click(sourceRetry);

      // Transfer fails at finish with `hash` -> stopped alert renders, and OperationNote shows NO false "Done on this machine." or "passkey_refused".
      const stopped = await within(panel).findByTestId("move-stopped");
      expect(stopped.textContent).toContain(moveWords.en.whyMap.hash);
      expect(screen.queryByText(appEn.mac.actionDone)).toBeNull();
      expect(screen.queryByText(appEn.mac.notes.passkey_refused)).toBeNull();

      // Re-open list, enter confirmation, then drop target -> confirmation drops cleanly.
      fireEvent.click(within(panel).getByTestId("move-again"));
      await within(panel).findByTestId("move-list");
      fireEvent.change(within(panel).getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(within(panel).getByTestId("move-folder"), { target: { value: "~/Developer/atlas-drop" } });
      fireEvent.click(within(panel).getByTestId("move-start"));
      expect(within(panel).getByTestId("move-confirm-box")).toBeTruthy();

      act(() => {
        f.drop(HOST_B);
      });
      await waitFor(() => {
        expect(within(panel).queryByTestId("move-confirm-box")).toBeNull();
        expect(within(panel).getByTestId("move-no-target")).toBeTruthy();
      });
      unmount();
    } finally {
      f.dispose();
    }
  });

  it("does not surface false passkey_refused in OperationNote when target refuses with exists, and discards stale out-of-order move_list responses", async () => {
    const firstListHeld = deferred();
    const firstListFinished = deferred();
    let listCalls = 0;
    const f = await twoMachineFixture([
      {
        id: HOST_A,
        name: "Mac Studio",
        projects: [
          { id: "p1", name: "first-proj" },
          { id: "p2", name: "second-proj" },
        ],
        onListCall: async (proj) => {
          listCalls += 1;
          if (listCalls === 1 && proj === "p1") await firstListHeld.promise;
        },
        onListDone: (proj) => {
          if (proj === "p1") firstListFinished.resolve();
        },
        list: (proj) => makeList(makePlan({ name: proj === "p2" ? "second-proj" : "first-proj" })),
      },
      { id: HOST_B, name: "MacBook Pro", refuseOpenIn: "exists" },
    ]);
    try {
      f.machines.select(HOST_A);
      const { unmount } = render(<MacTab s={appEn} backend={f.backend} machines={f.machines} />);
      const panel = await screen.findByTestId("machine-move");
      fireEvent.click(within(panel).getByTestId("machine-move-open"));
      await within(panel).findByTestId("move-reading");

      // Switch to p2 before p1's move_list returns; p2 resolves first, then stale p1 arrives and must be ignored.
      fireEvent.change(within(panel).getByTestId("move-project-select"), { target: { value: "p2" } });
      await within(panel).findByTestId("move-list");
      expect(within(panel).getByTestId("move-project").textContent).toContain("second-proj");
      await act(async () => {
        firstListHeld.resolve();
        await firstListFinished.promise;
        await Promise.resolve();
      });
      expect(within(panel).getByTestId("move-project").textContent).toContain("second-proj");
      expect(within(panel).getByTestId("move-project").textContent).not.toContain("~/Developer/first-proj");

      // Target refuses with `exists` -> MachineMovePanel reports exists, and target machine's OperationNote is clean.
      fireEvent.change(within(panel).getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(within(panel).getByTestId("move-folder"), { target: { value: "~/Developer/taken" } });
      fireEvent.click(within(panel).getByTestId("move-start"));
      fireEvent.click(within(panel).getByTestId("move-confirm"));
      const stopped = await within(panel).findByTestId("move-stopped");
      expect(stopped.textContent).toContain(moveWords.en.whyMap.exists);

      const targetRemote = f.machines.entries.find((e) => e.id === HOST_B)!.remote;
      expect(targetRemote.view.phase === "paired" && targetRemote.view.operation.note).toBeNull();
      unmount();
    } finally {
      f.dispose();
    }
  });

  it("keeps MacTab OperationNote visible during chunk streaming so sibling panels' passkey Confirm buttons remain usable", async () => {
    const writeStarted = deferred();
    const writeBlocked = deferred();
    const f = await twoMachineFixture([
      {
        id: HOST_A,
        name: "Mac Studio",
        grant: WORK_TERM,
        requests: [...SERVED, "editor_open"],
        editors: ["cursor"],
        cancelEditorPasskey: true,
        bundleBytes: MOVE_CHUNK + 64,
      },
      {
        id: HOST_B,
        name: "MacBook Pro",
        onWriteStart: () => writeStarted.resolve(),
        holdWrite: () => writeBlocked.promise,
      },
    ]);
    try {
      f.machines.select(HOST_A);
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const { unmount } = render(<MacTab s={appEn} backend={f.backend} machines={f.machines} />);
      const panel = await screen.findByTestId("machine-move");
      fireEvent.click(within(panel).getByTestId("machine-move-open"));
      await within(panel).findByTestId("move-list");
      fireEvent.change(within(panel).getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(within(panel).getByTestId("move-folder"), { target: { value: "~/Developer/stream-sibling" } });
      fireEvent.click(within(panel).getByTestId("move-start"));
      fireEvent.click(within(panel).getByTestId("move-confirm"));

      await writeStarted.promise;
      // Trigger a concurrent sibling operation on source during streaming whose passkey sheet is cancelled.
      const siblingOp = sourceRemote.openInEditor({ project: "p1" }, "cursor");
      const machineContent = panel.closest<HTMLElement>(".machine-content")!;
      // OperationNote MUST be visible during streaming so the sibling operation's Confirm retry button is reachable.
      const siblingConfirm = await within(machineContent).findByRole("button", { name: appEn.mac.confirm });
      expect(siblingConfirm).toBeTruthy();

      act(() => {
        sourceRemote.clearOperation();
        writeBlocked.resolve();
      });
      await siblingOp;
      await within(panel).findByTestId("move-done");
      unmount();
    } finally {
      f.dispose();
    }
  });

  it("preserves keyboard focus and Escape behavior across every state transition without ever dropping focus to document.body", async () => {
    const branchListHeld = deferred();
    const passkeyEntered = deferred();
    const passkeyHeld = deferred();
    let listCount = 0;
    let heldOnce = false;
    const f = await twoMachineFixture([
      {
        id: HOST_A,
        name: "Mac Studio",
        onListCall: async () => {
          listCount += 1;
          if (listCount === 2) await branchListHeld.promise;
        },
        list: (_proj, picks) =>
          makeList(
            makePlan({
              branches: (picks ?? ["feat/ui", "main"]).map((name) => ({ name, tip: "a".repeat(40) })),
            }),
          ),
      },
      {
        id: HOST_B,
        name: "MacBook Pro",
        cancelFirstPasskey: true,
        holdPasskey: async (req) => {
          if (req.purpose === "move_in" && !heldOnce) {
            heldOnce = true;
            passkeyEntered.resolve();
            await passkeyHeld.promise;
          }
        },
      },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const { unmount } = render(
        <div>
          <button type="button" data-testid="sibling-fallback">Sibling</button>
          <MachineMovePanel m={macEn} machines={f.machines} machineId={HOST_A} remote={sourceRemote} name="Mac Studio" />
        </div>,
      );

      // 1. Open panel: focus moves off unmounting opener into the expanded panel.
      const openBtn = screen.getByTestId("machine-move-open");
      openBtn.focus();
      fireEvent.click(openBtn);
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(screen.getByTestId("move-project-select"));
      await screen.findByTestId("move-list");

      // 2. Branch checkbox toggle: keeps <fieldset> mounted, disables Review move synchronously, and keeps focus on the checkbox!
      const branchBox = screen.getByTestId<HTMLInputElement>("move-branch-2");
      branchBox.focus();
      fireEvent.click(branchBox);
      expect(document.activeElement).toBe(branchBox);
      expect(screen.queryByTestId("move-list")).toBeNull();
      expect(screen.getByTestId<HTMLButtonElement>("move-start").disabled).toBe(true);
      act(() => {
        branchListHeld.resolve();
      });
      await screen.findByTestId("move-list");
      expect(document.activeElement).toBe(branchBox);

      // 3. Review move -> focus moves into move-confirm-box (never document.body).
      fireEvent.change(screen.getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(screen.getByTestId("move-folder"), { target: { value: "~/Developer/focus-check" } });
      const reviewBtn = screen.getByTestId("move-start");
      reviewBtn.focus();
      fireEvent.click(reviewBtn);
      expect(document.activeElement).toBe(screen.getByTestId("move-confirm-box"));

      // 4. Escape while confirming -> backs out of confirmation and restores focus to move-start!
      fireEvent.keyDown(screen.getByTestId("move-confirm-box"), { key: "Escape" });
      expect(screen.queryByTestId("move-confirm-box")).toBeNull();
      expect(document.activeElement).toBe(screen.getByTestId("move-start"));

      // 5. Back button from confirmation -> restores focus to move-start!
      fireEvent.click(screen.getByTestId("move-start"));
      const backBtn = screen.getByTestId("move-back");
      backBtn.focus();
      fireEvent.click(backBtn);
      expect(document.activeElement).toBe(screen.getByTestId("move-start"));

      // 6. Confirm and move -> moves focus to move-cancel; immediate Cancel unblocks UI even while passkey prompt is hung!
      fireEvent.click(screen.getByTestId("move-start"));
      const confirmBtn = screen.getByTestId("move-confirm");
      confirmBtn.focus();
      fireEvent.click(confirmBtn);
      expect(document.activeElement).toBe(screen.getByTestId("move-cancel"));

      await passkeyEntered.promise;
      // Click Cancel BEFORE passkeyHeld resolves -> UI immediately transitions to stopped and moves focus to move-again!
      fireEvent.click(screen.getByTestId("move-cancel"));
      expect(screen.getByTestId("move-stopped")).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByTestId("move-again"));
      act(() => {
        passkeyHeld.resolve();
      });

      // 7. Look again -> focus moves to move-close (not document.body).
      fireEvent.click(screen.getByTestId("move-again"));
      expect(document.activeElement).toBe(screen.getByTestId("move-close"));
      await screen.findByTestId("move-list");

      // 8. Escape while expanded (not moving, not confirming) -> closes panel and restores focus to machine-move-open!
      fireEvent.keyDown(screen.getByTestId("move-project"), { key: "Escape" });
      expect(screen.queryByTestId("move-project")).toBeNull();
      expect(document.activeElement).toBe(screen.getByTestId("machine-move-open"));

      // 9. Re-open, enter confirmation, then drop target -> focus never drops to document.body.
      fireEvent.click(screen.getByTestId("machine-move-open"));
      await screen.findByTestId("move-list");
      fireEvent.change(screen.getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(screen.getByTestId("move-folder"), { target: { value: "~/Developer/focus-drop" } });
      fireEvent.click(screen.getByTestId("move-start"));
      expect(document.activeElement).toBe(screen.getByTestId("move-confirm-box"));
      act(() => {
        f.drop(HOST_B);
      });
      await waitFor(() => {
        expect(screen.queryByTestId("move-confirm-box")).toBeNull();
      });
      expect(document.activeElement).not.toBe(document.body);

      // 10. Source unpairs (forget) while panel has focus -> card unmounts and focus recovers to sibling button!
      screen.getByTestId("move-close").focus();
      await act(async () => {
        await sourceRemote.forget();
      });
      await waitFor(() => {
        expect(screen.queryByTestId("machine-move")).toBeNull();
      });
      expect(document.activeElement).toBe(screen.getByTestId("sibling-fallback"));
      unmount();
    } finally {
      f.dispose();
    }
  });

  it("announces passkey retry with role=alert + focus, moves focus to Close on done, invalidates synchronously on project switch, and stops cleanly if machines prop identity changes while moving", async () => {
    const projectTwoListHeld = deferred();
    const writeStarted = deferred();
    const writeBlocked = deferred();
    const f = await twoMachineFixture([
      {
        id: HOST_A,
        name: "Mac Studio",
        projects: [
          { id: "p1", name: "proj-one" },
          { id: "p2", name: "proj-two" },
        ],
        onListCall: async (proj) => {
          if (proj === "p2") await projectTwoListHeld.promise;
        },
        list: (proj) => makeList(makePlan({ name: proj === "p2" ? "proj-two" : "proj-one" })),
        bundleBytes: MOVE_CHUNK + 64,
      },
      {
        id: HOST_B,
        name: "MacBook Pro",
        cancelFirstPasskey: true,
        onWriteStart: () => writeStarted.resolve(),
        holdWrite: () => writeBlocked.promise,
      },
    ]);
    const fOther = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio" },
      { id: HOST_B, name: "MacBook Pro" },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const { rerender, unmount } = render(
        <MachineMovePanel m={macEn} machines={f.machines} machineId={HOST_A} remote={sourceRemote} name="Mac Studio" />,
      );
      fireEvent.click(screen.getByTestId("machine-move-open"));
      await screen.findByTestId("move-list");

      // Synchronous invalidation on project switch: stale plan & Review move disappear immediately while p2 is still loading.
      fireEvent.change(screen.getByTestId("move-project-select"), { target: { value: "p2" } });
      expect(screen.queryByTestId("move-list")).toBeNull();
      expect(screen.queryByTestId("move-start")).toBeNull();
      act(() => {
        projectTwoListHeld.resolve();
      });
      await screen.findByTestId("move-list");

      fireEvent.change(screen.getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(screen.getByTestId("move-folder"), { target: { value: "~/Developer/passkey-focus" } });
      fireEvent.click(screen.getByTestId("move-start"));
      fireEvent.click(screen.getByTestId("move-confirm"));

      // Passkey retry renders role="alert" notice AND focuses move-passkey-target.
      const retryBtn = await screen.findByTestId("move-passkey-target");
      expect(screen.getByTestId("move-passkey-notice").getAttribute("role")).toBe("alert");
      expect(document.activeElement).toBe(retryBtn);
      fireEvent.click(retryBtn);

      await writeStarted.promise;
      // Swap `machines` prop identity while moving -> aborts cleanly and transitions to `stopped` instead of hanging at `moving`.
      rerender(
        <MachineMovePanel m={macEn} machines={fOther.machines} machineId={HOST_A} remote={sourceRemote} name="Mac Studio" />,
      );
      expect(screen.getByTestId("move-stopped")).toBeTruthy();
      expect(screen.queryByTestId("move-cancel")).toBeNull();
      act(() => {
        writeBlocked.resolve();
      });

      // Run a clean completion on fOther and verify focus moves to move-close on `done`.
      const sourceOther = fOther.machines.entries.find((e) => e.id === HOST_A)!.remote;
      rerender(
        <MachineMovePanel m={macEn} machines={fOther.machines} machineId={HOST_A} remote={sourceOther} name="Mac Studio" />,
      );
      fireEvent.click(screen.getByTestId("machine-move-open"));
      await screen.findByTestId("move-list");
      fireEvent.change(screen.getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(screen.getByTestId("move-folder"), { target: { value: "~/Developer/done-focus" } });
      fireEvent.click(screen.getByTestId("move-start"));
      fireEvent.click(screen.getByTestId("move-confirm"));
      await screen.findByTestId("move-done");
      expect(document.activeElement).toBe(screen.getByTestId("move-close"));
      unmount();
    } finally {
      f.dispose();
      fOther.dispose();
    }
  });

  it("preserves terminal done and stoppedUncertain banners across source offline/reconnect, and marks Cancel during target.finish as uncertain", async () => {
    const finishStarted = deferred();
    const finishHeld = deferred();
    let holdOnce = true;
    const f = await twoMachineFixture([
      { id: HOST_A, name: "Mac Studio" },
      {
        id: HOST_B,
        name: "MacBook Pro",
        movedName: "atlas-on-b",
        onFinishStart: () => {
          if (holdOnce) finishStarted.resolve();
        },
        holdFinish: async () => {
          if (holdOnce) {
            holdOnce = false;
            await finishHeld.promise;
          }
        },
      },
    ]);
    try {
      const sourceRemote = f.machines.entries.find((e) => e.id === HOST_A)!.remote;
      const { unmount } = render(
        <MachineMovePanel m={macEn} machines={f.machines} machineId={HOST_A} remote={sourceRemote} name="Mac Studio" />,
      );
      fireEvent.click(screen.getByTestId("machine-move-open"));
      await screen.findByTestId("move-list");
      fireEvent.change(screen.getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(screen.getByTestId("move-folder"), { target: { value: "~/Developer/finish-cancel" } });
      fireEvent.click(screen.getByTestId("move-start"));
      fireEvent.click(screen.getByTestId("move-confirm"));

      // Cancel AFTER `target.finish` was dispatched -> immediately shows `stoppedUncertain`, NEVER "Nothing was built".
      await finishStarted.promise;
      fireEvent.click(screen.getByTestId("move-cancel"));
      expect(screen.getByTestId("move-stopped").textContent).toContain(moveWords.en.whyMap.cancelled);
      expect(screen.getByTestId("move-stopped-note").textContent).toBe(moveWords.en.stoppedUncertain("MacBook Pro"));
      expect(screen.getByTestId("move-stopped-note").textContent).not.toContain("Nothing was built");
      act(() => {
        finishHeld.resolve();
      });

      // Source drops offline and reconnects while viewing `stoppedUncertain` -> banner stays intact until Look again!
      const listsBefore = f.sent(HOST_A).filter((m) => m.t === "move_list").length;
      act(() => {
        sourceRemote.setOnline(false);
      });
      await waitFor(() => {
        expect(sourceRemote.view.phase === "paired" && sourceRemote.view.link === "down").toBe(true);
      });
      expect(screen.getByTestId("move-stopped-note").textContent).toBe(moveWords.en.stoppedUncertain("MacBook Pro"));

      act(() => {
        sourceRemote.setOnline(true);
      });
      await waitFor(() => {
        expect(sourceRemote.view.phase === "paired" && sourceRemote.view.link === "live" && sourceRemote.view.projects.length > 0).toBe(true);
      });
      expect(screen.getByTestId("move-stopped-note").textContent).toBe(moveWords.en.stoppedUncertain("MacBook Pro"));
      expect(f.sent(HOST_A).filter((m) => m.t === "move_list").length).toBe(listsBefore);

      // Clicking Look again explicitly leaves `stopped` and reads the project again, then completes to `done`.
      fireEvent.click(screen.getByTestId("move-again"));
      await screen.findByTestId("move-list");
      fireEvent.change(screen.getByTestId("move-target"), { target: { value: HOST_B } });
      fireEvent.change(screen.getByTestId("move-folder"), { target: { value: "~/Developer/done-survives" } });
      fireEvent.click(screen.getByTestId("move-start"));
      fireEvent.click(screen.getByTestId("move-confirm"));
      await screen.findByTestId("move-done");

      // Source drops offline and reconnects while viewing `done` -> `done` banner stays visible!
      const listsBeforeDone = f.sent(HOST_A).filter((m) => m.t === "move_list").length;
      act(() => {
        sourceRemote.setOnline(false);
      });
      await waitFor(() => {
        expect(sourceRemote.view.phase === "paired" && sourceRemote.view.link === "down").toBe(true);
      });
      expect(screen.getByTestId("move-done")).toBeTruthy();

      act(() => {
        sourceRemote.setOnline(true);
      });
      await waitFor(() => {
        expect(sourceRemote.view.phase === "paired" && sourceRemote.view.link === "live" && sourceRemote.view.projects.length > 0).toBe(true);
      });
      expect(screen.getByTestId("move-done")).toBeTruthy();
      expect(f.sent(HOST_A).filter((m) => m.t === "move_list").length).toBe(listsBeforeDone);
      unmount();
    } finally {
      f.dispose();
    }
  });
});
