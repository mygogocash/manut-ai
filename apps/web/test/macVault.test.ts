import { importSharedSecret } from "@manut/remote-channel";
import { expect, it } from "vitest";
import { indexedDbVault } from "../src/app/mac/vault";
import { recordingIndexedDb } from "./recordingVault";

it("migrates the installed single record and records every durable write without any chat or state", async () => {
  const storage = recordingIndexedDb(), vault = indexedDbVault(storage.factory);
  const base = { hostId: "one", deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D", doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: new Uint8Array(16), rpId: "test", pairedAt: 1 };
  storage.kept.set("mac", base);
  expect((await vault.list()).map((m) => m.hostId)).toEqual(["one"]);
  expect(storage.kept.has("mac")).toBe(false);
  await vault.save({ ...base, hostId: "two", messages: ["private-chat-marker"], status: "private-state-marker" } as typeof base);
  await vault.save({ ...base, tailnet: { name: "mini.tail123.ts.net", port: 47100 } });
  expect((await vault.list()).map((m) => m.hostId)).toEqual(["one", "two"]);
  expect(await vault.spend("door")).toBe(true);
  await vault.forget("one");
  expect((await vault.list()).map((m) => m.hostId)).toEqual(["two"]);
  expect(await vault.spend("door")).toBe(false);
  for (const { key, value } of storage.writes) {
    if (key === "spent") { expect(value).toEqual(["door"]); continue; }
    expect(Object.keys(value as object).sort()).toEqual([...Object.keys(base), ...(Object.hasOwn(value as object, "tailnet") ? ["tailnet"] : [])].sort());
    expect(value).not.toHaveProperty("messages"); expect(value).not.toHaveProperty("status");
  }
});
