// The page's side of the offline plugin (src/offline.ts, item 345): the commands it calls and the arguments it sends,
// answers read field by field, every refusal turned into the views' code, a missing plugin read as a failure and never a
// throw, and the host giving the store to a live phone only, never to practice.
import type { MacBackend } from "@manut/machine-client";
import { describe, expect, it } from "vitest";
import { phoneHost } from "../src/host";
import { phoneOffline } from "../src/offline";
import { phoneStrings } from "../src/strings";

function plugin(answers: Record<string, unknown>) {
  const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];
  const call = async (command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    const answer = answers[command];
    if (answer instanceof Error || typeof answer === "string") throw answer;
    return answer;
  };
  return { call, calls };
}

const SCOPE = { person: "owner-1", workspace: "t_1" };

describe("the offline plugin's page side", () => {
  it("calls the plugin's six commands by their names, with what each needs and nothing more", async () => {
    const status = { on: true, bytes: 2048 };
    const p = plugin({
      "plugin:manut-offline|status": status,
      "plugin:manut-offline|turn_on": status,
      "plugin:manut-offline|turn_off": { on: false, bytes: 0 },
      "plugin:manut-offline|clear": { on: true, bytes: 0 },
      "plugin:manut-offline|put": status,
      "plugin:manut-offline|read": { person: null, workspace: null, snapshot: null },
    });
    const store = phoneOffline(p.call);
    expect(await store.status()).toEqual({ ok: true, value: status });
    expect(await store.turnOn("Unlock")).toEqual({ ok: true, value: status });
    expect(await store.turnOff()).toEqual({ ok: true, value: { on: false, bytes: 0 } });
    expect(await store.clear()).toEqual({ ok: true, value: { on: true, bytes: 0 } });
    expect(await store.clearScope?.({ workspace: "t_1", person: "owner-1" })).toEqual({ ok: true, value: { on: true, bytes: 0 } });
    expect(await store.clearScope?.({ workspace: "t_1", person: null })).toEqual({ ok: true, value: { on: true, bytes: 0 } });
    const entry = Object.assign({ kind: "feed" as const, id: "f1", at: 5, body: "{}" }, { extra: "not sent" });
    expect(await store.put(SCOPE, [entry], 9, "Unlock")).toEqual({ ok: true, value: status });
    expect(await store.read("Unlock")).toEqual({ ok: true, value: null });
    expect(await store.read("Unlock", SCOPE)).toEqual({ ok: true, value: null });
    expect(p.calls).toEqual([
      { command: "plugin:manut-offline|status", args: undefined },
      { command: "plugin:manut-offline|turn_on", args: { reason: "Unlock" } },
      { command: "plugin:manut-offline|turn_off", args: undefined },
      { command: "plugin:manut-offline|clear", args: undefined },
      { command: "plugin:manut-offline|clear", args: { workspace: "t_1", person: "owner-1" } },
      { command: "plugin:manut-offline|clear", args: { workspace: "t_1" } },
      { command: "plugin:manut-offline|put", args: { reason: "Unlock", person: "owner-1", workspace: "t_1", now: 9, entries: [{ kind: "feed", id: "f1", at: 5, body: "{}" }] } },
      { command: "plugin:manut-offline|read", args: { reason: "Unlock" } },
      { command: "plugin:manut-offline|read", args: { reason: "Unlock", person: "owner-1", workspace: "t_1" } },
    ]);
  });

  it("reads an opened copy field by field, leaving out an entry it cannot read", async () => {
    const p = plugin({
      "plugin:manut-offline|read": {
        person: "owner-1",
        workspace: "t_1",
        snapshot: {
          v: 1,
          savedAt: 100,
          entries: [
            { kind: "message", id: "m1", at: 3, body: "{}" },
            { kind: "ask", id: "x", at: 3, body: "{}" },
            { kind: "feed", id: "", at: 3, body: "{}" },
            { kind: "feed", id: "f", at: "3", body: "{}" },
          ],
        },
      },
    });
    expect(await phoneOffline(p.call).read("Unlock")).toEqual({
      ok: true,
      value: { scope: SCOPE, savedAt: 100, entries: [{ kind: "message", id: "m1", at: 3, body: "{}" }] },
    });
  });

  it("turns each refusal into its code, and anything else, a missing plugin above all, into failed", async () => {
    for (const code of ["off", "cancelled", "locked", "invalid", "failed"] as const) {
      const p = plugin({ "plugin:manut-offline|turn_on": code, "plugin:manut-offline|read": code });
      expect(await phoneOffline(p.call).turnOn("r")).toEqual({ ok: false, refusal: code });
      expect(await phoneOffline(p.call).read("r")).toEqual({ ok: false, refusal: code });
    }
    const missing = plugin({ "plugin:manut-offline|status": new Error("plugin manut-offline not found") });
    expect(await phoneOffline(missing.call).status()).toEqual({ ok: false, refusal: "failed" });
    const odd = plugin({ "plugin:manut-offline|status": { on: "yes", bytes: -1 }, "plugin:manut-offline|read": { snapshot: { savedAt: 1 } } });
    expect(await phoneOffline(odd.call).status()).toEqual({ ok: false, refusal: "failed" });
    expect(await phoneOffline(odd.call).read("r")).toEqual({ ok: false, refusal: "failed" });
  });

  it("is the live phone's only: practice has none", () => {
    const store = phoneOffline(plugin({}).call);
    const backend = {} as MacBackend;
    expect(phoneHost(phoneStrings(), backend, null, null, undefined, undefined, store).offline).toBe(store);
    expect(phoneHost(phoneStrings(), backend, { kind: "practice" } as never, null, undefined, undefined, store).offline).toBeNull();
    expect(phoneHost(phoneStrings(), backend, null).offline).toBeNull();
  });

  it("reads and persists validated pending removal records via manut-offline without Keychain prompts", async () => {
    const records = [
      { workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending" as const, existsCount: 1 },
      { workspace: "t_1", person: "o-1", chatId: "cht-2", stage: "cleanup" as const, existsCount: 0, confirmed: false },
    ];
    const p = plugin({
      "plugin:manut-offline|pending_removals": {
        records: [
          ...records,
          { workspace: "", person: "o-1", chatId: "cht-bad", stage: "pending", existsCount: 0 },
          { workspace: "t_1", person: "o-1", chatId: "cht-bad-stage", stage: "other", existsCount: 0 },
        ],
      },
      "plugin:manut-offline|save_pending_removals": true,
    });
    const store = phoneOffline(p.call);
    expect(await store.pendingRemovals?.()).toEqual({ ok: true, value: records });
    expect(await store.savePendingRemovals?.(records)).toEqual({ ok: true, value: null });
    expect(p.calls).toEqual([
      { command: "plugin:manut-offline|pending_removals", args: undefined },
      { command: "plugin:manut-offline|save_pending_removals", args: { records } },
    ]);

    const refused = plugin({
      "plugin:manut-offline|pending_removals": "failed",
      "plugin:manut-offline|save_pending_removals": "invalid",
    });
    expect(await phoneOffline(refused.call).pendingRemovals?.()).toEqual({ ok: false, refusal: "failed" });
    expect(await phoneOffline(refused.call).savePendingRemovals?.(records)).toEqual({ ok: false, refusal: "invalid" });
  });
});
