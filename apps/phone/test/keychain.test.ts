// The phone's vault over its Keychain item (src/keychain.ts): the desktop's record of each Mac, K never readable back,
// changes one at a time so none is lost, an item it cannot read left as it is, refusals told, and the plugin asked by
// the names its permission allows. The Swift side is tested on its own (src-tauri/vault/core, `swift test`).
import { MAX_SPENT, type PairedMac } from "@manut/machine-client";
import { afterEach, describe, expect, it } from "vitest";
import { keychainVault, memoryKeychain, nativeKeychain, VaultRefused, type KeptDocument, type VaultRefusal } from "../src/keychain";

const HOST_A = "A".repeat(43);
const HOST_B = "B".repeat(43);

function mac(hostId: string, extra: Partial<PairedMac> = {}): PairedMac {
  return {
    hostId,
    deviceId: "0F8FAD5B-D9CB-469F-A165-70867728950E",
    doorToken: new Uint8Array(32).fill(3),
    // A made-up key: the vault keeps the bytes it is handed, never this.
    k: {} as CryptoKey,
    credentialId: new Uint8Array(16).fill(1),
    rpId: "dev.manut.xyz",
    pairedAt: 1_764_700_000_000,
    ...extra,
  };
}

const secret = () => new Uint8Array(32).map((_, i) => i + 1);
const kept = (item: { text: string | null }) => JSON.parse(item.text ?? "null") as KeptDocument;

function vault(text: string | null = null) {
  const item = memoryKeychain(text);
  const heard = { refused: [] as VaultRefusal[], machines: [] as number[] };
  const v = keychainVault(item, { reason: "Unlock", onRefused: (r) => heard.refused.push(r), onMachines: (n) => heard.machines.push(n) });
  return { item, v, heard };
}

describe("the phone's vault", () => {
  it("keeps a Mac as the desktop keeps it, and gives it back with K as a key that cannot be read back", async () => {
    const { item, v } = vault();
    await v.save(mac(HOST_A, { tailnet: { name: "mac.tail1234.ts.net", port: 47100 } }), secret());
    const doc = kept(item);
    expect(doc.v).toBe(1);
    expect(doc.machines).toEqual([
      {
        host: HOST_A,
        device: "0F8FAD5B-D9CB-469F-A165-70867728950E",
        token: "AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM",
        k: Array.from(secret(), (b) => b.toString(16).padStart(2, "0")).join(""),
        credential: "AQEBAQEBAQEBAQEBAQEBAQ",
        rpId: "dev.manut.xyz",
        pairedAt: 1_764_700_000_000,
        road: { name: "mac.tail1234.ts.net", port: 47100 },
      },
    ]);
    const [record] = await v.list();
    expect(record?.hostId).toBe(HOST_A);
    expect(record?.k.extractable).toBe(false);
    expect(record?.tailnet).toEqual({ name: "mac.tail1234.ts.net", port: 47100 });
    expect(await v.load(HOST_A)).toMatchObject({ hostId: HOST_A });
    expect(await v.load(HOST_B)).toBeNull();
  });

  it("keeps nothing for a pairing that did not hand over K", async () => {
    const { item, v } = vault();
    await expect(v.save(mac(HOST_A))).rejects.toThrow();
    await expect(v.save(mac(HOST_A), new Uint8Array(16))).rejects.toThrow();
    expect(item.writes).toBe(0);
  });

  it("makes changes one at a time, so two at once lose neither", async () => {
    const { item, v } = vault();
    await Promise.all([v.save(mac(HOST_A), secret()), v.save(mac(HOST_B), secret()), v.spend("door-1")]);
    const doc = kept(item);
    expect(doc.machines.map((m) => m.host).sort()).toEqual([HOST_A, HOST_B]);
    expect(doc.spent).toEqual(["door-1"]);
  });

  it("never writes over an item it cannot read, and says it could not be read", async () => {
    for (const text of ["not a document", JSON.stringify({ v: 2, machines: [], spent: [] })]) {
      const { item, v, heard } = vault(text);
      await expect(v.save(mac(HOST_A), secret())).rejects.toMatchObject({ refusal: "failed" });
      await expect(v.list()).rejects.toBeInstanceOf(VaultRefused);
      expect(item.text).toBe(text);
      expect(item.writes).toBe(0);
      expect(heard.refused).toEqual(["failed", "failed"]);
    }
  });

  it("tells a refused read, and the next read asks again", async () => {
    const { item, v, heard } = vault();
    await v.save(mac(HOST_A), secret());
    item.refuse = "cancelled";
    await expect(v.list()).rejects.toMatchObject({ refusal: "cancelled" });
    expect(heard.refused).toEqual(["cancelled"]);
    expect(await v.list()).toHaveLength(1);
  });

  it("counts the Macs it keeps after each read and change, leaving out a record without its forms", async () => {
    const doc: KeptDocument = { v: 1, machines: [], spent: [] };
    const { item, v, heard } = vault(JSON.stringify({ ...doc, machines: [null, { host: "short" }] }));
    expect(await v.list()).toEqual([]);
    await v.save(mac(HOST_A), secret());
    await v.forget(HOST_A);
    // A read, then a change's read and write, twice.
    expect(heard.machines).toEqual([0, 0, 1, 1, 0]);
    // An entry that is nothing is dropped; a record this build cannot use stays as it was.
    expect(kept(item).machines).toEqual([{ host: "short" }]);
  });

  it("forgets one Mac, or the first with none named, and writes nothing for one it does not keep", async () => {
    const { item, v } = vault();
    await v.save(mac(HOST_A), secret());
    await v.save(mac(HOST_B), secret());
    const writes = item.writes;
    await v.forget("C".repeat(43));
    expect(item.writes).toBe(writes);
    await v.forget(HOST_B);
    expect(kept(item).machines.map((m) => m.host)).toEqual([HOST_A]);
    await v.forget();
    expect(kept(item).machines).toEqual([]);
  });

  it("keeps the road a Mac reports, and drops it again", async () => {
    const { item, v } = vault();
    await v.save(mac(HOST_A), secret());
    await v.road(HOST_A, { name: "mac.tail1234.ts.net", port: 47100 });
    expect(kept(item).machines[0]?.road).toEqual({ name: "mac.tail1234.ts.net", port: 47100 });
    await v.road(HOST_A, null);
    expect(kept(item).machines[0]?.road).toBeUndefined();
    const writes = item.writes;
    await v.road(HOST_B, { name: "mac.tail1234.ts.net", port: 47100 });
    expect(item.writes).toBe(writes);
  });

  it("spends a code's door once, and keeps only the newest doors", async () => {
    const { item, v } = vault();
    expect(await v.spend("door-1")).toBe(true);
    expect(await v.spend("door-1")).toBe(false);
    for (let i = 2; i <= MAX_SPENT + 1; i += 1) await v.spend(`door-${i}`);
    const spent = kept(item).spent;
    expect(spent).toHaveLength(MAX_SPENT);
    expect(spent).not.toContain("door-1");
    expect(spent.at(-1)).toBe(`door-${MAX_SPENT + 1}`);
  });
});

describe("the Keychain plugin, as the page asks it", () => {
  const internals = window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string, args: unknown) => Promise<unknown> } };
  afterEach(() => {
    delete internals.__TAURI_INTERNALS__;
  });

  it("asks by the names its permission allows, and reads its refusals", async () => {
    const asked: [string, unknown][] = [];
    let answer: () => Promise<unknown> = async () => ({ document: '{"v":1,"machines":[],"spent":[]}' });
    internals.__TAURI_INTERNALS__ = {
      invoke: (cmd, args) => {
        asked.push([cmd, args]);
        return answer();
      },
    };
    const item = nativeKeychain();
    expect(await item.read("Unlock")).toBe('{"v":1,"machines":[],"spent":[]}');
    await item.write("{}");
    await item.remove();
    expect(asked).toEqual([
      ["plugin:manut-vault|read", { reason: "Unlock" }],
      ["plugin:manut-vault|write", { document: "{}" }],
      ["plugin:manut-vault|remove", {}],
    ]);
    answer = async () => ({ document: null });
    expect(await item.read("Unlock")).toBeNull();
    // The plugin rejects with its code as the message and as the code, so either form reads the same.
    const refusals: [unknown, VaultRefusal][] = [
      ["cancelled", "cancelled"],
      [{ code: "locked", message: "locked" }, "locked"],
      [new Error("anything else"), "failed"],
    ];
    for (const [thrown, refusal] of refusals) {
      answer = async () => {
        throw thrown;
      };
      await expect(item.read("Unlock")).rejects.toMatchObject({ refusal });
    }
  });

  it("refuses at once outside the app, where there is no Keychain", async () => {
    await expect(nativeKeychain().read("Unlock")).rejects.toMatchObject({ refusal: "failed" });
  });
});
