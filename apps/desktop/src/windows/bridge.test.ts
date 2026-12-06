// The page's side of the shell's window commands (item 163d): what it will believe of the shell's answers, and what it lets out of
// a refused call. The shell's own rules are tested in src-tauri/src/windows.rs.
import { beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ invoke: vi.fn(), emitTo: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (word: unknown) => void = () => {};
  },
  invoke: shell.invoke,
}));
vi.mock("@tauri-apps/api/event", () => ({ emitTo: shell.emitTo, listen: shell.listen }));

import { assignment, registration, shellBridge } from "./bridge";
import { isRefusal, PROTOCOL_VERSION, type SnapshotIdentity } from "./protocol";

const main = { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
const secondary = { label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 2, scopeGeneration: 3, displayGeneration: 4 };
const seen: SnapshotIdentity = { version: PROTOCOL_VERSION, ownerEpoch: 2, scopeGeneration: 3, displayGeneration: 4, target: { kind: "lane", laneId: "lane-1" }, sequence: 7 };

beforeEach(() => {
  shell.invoke.mockReset();
  shell.emitTo.mockReset();
  shell.listen.mockReset();
});

describe("a registration is believed only when it is exactly one of the two roles", () => {
  it("reads main's, with no target, and a secondary's, with the one it was given", () => {
    expect(registration(main)).toEqual(main);
    expect(registration(secondary)).toEqual(secondary);
    expect(Object.isFrozen(registration(main))).toBe(true);
    // the extra things a shell might add are not passed on
    expect(registration({ ...main, owner: true })).toEqual(main);
  });

  it.each([
    ["nothing", undefined],
    ["null, which a stand-in shell with no registry answers", null],
    ["a string", "main"],
    ["a role that is not one", { ...main, role: "owner", label: "owner" }],
    ["a label that is not the role", { ...main, label: "secondary" }],
    ["a label of a third window", { ...secondary, label: "outpost", role: "outpost" }],
    ["a role that is not one, with a lane to go with it", { ...secondary, role: "owner", label: "owner" }],
    ["main's label on a secondary's role", { ...secondary, label: "main" }],
    ["a window the shell has revoked", { ...secondary, lifecycle: "revoked" }],
    ["a window still opening", { ...secondary, lifecycle: "opening" }],
    ["main with a target", { ...main, target: { kind: "lane", laneId: "lane-1" } }],
    ["a secondary with none", { ...secondary, target: null }],
    ["a secondary with a target of no known kind", { ...secondary, target: { kind: "dispatch", method: "approve" } }],
    ["a secondary with a target that is a string of JSON", { ...secondary, target: JSON.stringify(secondary.target) }],
    ["a secondary with a lane that has no id", { ...secondary, target: { kind: "lane" } }],
    ["a secondary with a lane id over the cap", { ...secondary, target: { kind: "lane", laneId: "x".repeat(129) } }],
    ["an epoch of zero", { ...main, ownerEpoch: 0 }],
    ["a negative generation", { ...main, scopeGeneration: -1 }],
    ["a fractional generation", { ...main, displayGeneration: 1.5 }],
    ["a generation that is not a number", { ...main, displayGeneration: "1" }],
    ["a generation past the safe integers", { ...main, ownerEpoch: Number.MAX_SAFE_INTEGER + 1 }],
    ["a missing generation", { ...main, scopeGeneration: undefined }],
  ])("refuses %s", (_name, input) => {
    expect(() => registration(input)).toThrow("window_registration_invalid");
  });

  it("gives a secondary the generations it must carry on every read and intent, and main none", () => {
    expect(assignment(registration(secondary))).toEqual({ version: PROTOCOL_VERSION, ownerEpoch: 2, scopeGeneration: 3, displayGeneration: 4, target: { kind: "lane", laneId: "lane-1" } });
    expect(() => assignment(registration(main))).toThrow("window_target_required");
  });
});

describe("the shell's commands", () => {
  it("asks who this window is with no argument at all, so nothing the page says can name its role", async () => {
    shell.invoke.mockResolvedValue(secondary);
    expect(await shellBridge.bootstrap()).toEqual(secondary);
    expect(shell.invoke).toHaveBeenCalledTimes(1);
    expect(shell.invoke.mock.calls[0]).toEqual(["windows_bootstrap"]);
  });

  it("refuses to bootstrap on an answer that is not a registration, and on a rejection", async () => {
    shell.invoke.mockResolvedValueOnce(null);
    await expect(shellBridge.bootstrap()).rejects.toThrow("window_registration_invalid");
    shell.invoke.mockRejectedValueOnce("not_available");
    await expect(shellBridge.bootstrap()).rejects.toBe("not_available");
  });

  it.each([
    ["snapshot", () => shellBridge.snapshot(seen), ["windows_snapshot", { seen }]],
    ["enqueue", () => shellBridge.enqueue({ kind: "intent" } as never), ["windows_enqueue", { input: { kind: "intent" } }]],
    ["receipt", () => shellBridge.receipt(seen, 9), ["windows_receipt", { seen, operationId: 9 }]],
    ["publish", () => shellBridge.publish({ kind: "snapshot" } as never), ["windows_publish", { input: { kind: "snapshot" } }]],
    ["drain", () => shellBridge.drain(), ["windows_drain", undefined]],
    ["complete", () => shellBridge.complete({ kind: "receipt" } as never), ["windows_complete", { input: { kind: "receipt" } }]],
    ["forget", () => shellBridge.forget(seen, 5), ["windows_forget", { seen, through: 5 }]],
  ])("%s calls its own command and returns what it answered", async (_name, call, expected) => {
    shell.invoke.mockResolvedValue("answer");
    expect(await call()).toEqual({ ok: true, value: "answer" });
    expect(shell.invoke.mock.calls).toEqual([expected]);
  });

  it("lets only a closed protocol reason out of a refused call, and none of the shell's own words", async () => {
    shell.invoke.mockRejectedValueOnce("stale_scope");
    expect(await shellBridge.drain()).toEqual({ ok: false, reason: "stale_scope" });
    const secret = "sk-test-0000 /Users/someone/.config/token: permission denied";
    for (const rejection of [secret, new Error(secret), { reason: secret }, undefined, null, 7, "stale-scope", "STALE_SCOPE"]) {
      shell.invoke.mockRejectedValueOnce(rejection);
      const result = await shellBridge.snapshot(seen);
      expect(result).toEqual({ ok: false, reason: "not_available" });
      expect(JSON.stringify(result)).not.toContain("sk-test");
    }
  });

  it("knows every refusal the shell can name, and no other string", () => {
    for (const reason of ["malformed", "unsupported_version", "too_large", "stale_owner", "stale_scope", "wrong_target", "stale_display", "stale_sequence", "sequence_gap", "snapshot_required", "expired", "deadline_too_far", "operation_conflict", "queue_full", "not_available"]) expect(isRefusal(reason)).toBe(true);
    for (const other of ["", "refused", "completed", "toString", "__proto__", 1, null, {}]) expect(isRefusal(other)).toBe(false);
  });
});

describe("hints", () => {
  it("wake a window with no data, whatever the event carried (main's, which the shell gives no hint channel, item 266)", async () => {
    // main is refused `windows_hear`, so it hears the event; the second window's channel is hearHints.test.ts
    shell.invoke.mockRejectedValueOnce("not_available");
    let handler: (event: unknown) => void = () => {};
    shell.listen.mockImplementation(async (_name: string, fn: (event: unknown) => void) => {
      handler = fn;
      return () => {};
    });
    const wake = vi.fn();
    await shellBridge.listen(wake);
    expect(shell.listen.mock.calls[0][0]).toBe("windows-changed");
    handler({ id: 1, payload: { snapshot: "forged", approved: true } });
    expect(wake).toHaveBeenCalledTimes(1);
    expect(wake.mock.calls[0]).toEqual([]);
  });

  // item 163o: the secondary's capability grants no event emit, so a hint is a command whose recipient and event the shell names, and
  // the page never emits an event of its own
  it("go by the shell's command to one named window with no payload, and a lost one is not an error", async () => {
    shell.invoke.mockResolvedValue(undefined);
    await shellBridge.hint("secondary");
    await shellBridge.hint("main");
    expect(shell.invoke.mock.calls).toEqual([["windows_hint", { to: "secondary" }], ["windows_hint", { to: "main" }]]);
    expect(shell.emitTo).not.toHaveBeenCalled();
    shell.invoke.mockRejectedValueOnce("wrong_target");
    await expect(shellBridge.hint("main")).resolves.toBeUndefined();
  });
});
