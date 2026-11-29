import { afterEach, expect, it, vi } from "vitest";
import { toHex } from "@manut/remote-channel";
import { keychainVault, shellKeyring } from "./keys";
import { shellPasskeys } from "./passkeys";
import { clientFixture, HOST, ORIGIN } from "./testkit/client";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("keeps K and the device private key only in the shell, never in page storage or a vault cache", async () => {
  const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };
  const indexedDB = { open: vi.fn(), deleteDatabase: vi.fn() };
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, localStorage: storage, sessionStorage: storage, indexedDB });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("indexedDB", indexedDB);
  const s = await clientFixture();
  invoke.mockImplementation(async (command: string, args?: Record<string, any>) => {
    switch (command) {
      case "machine_keys_read": return JSON.stringify(await s.keyring.read());
      case "machine_keys_remove": return s.keyring.remove(args!.host);
      case "machine_passkey_sign": return s.keyring.signPasskey(args!.request);
      default: throw new Error(`unexpected command ${command}`);
    }
  });
  try {
    const ring = shellKeyring(), vault = keychainVault(ring);
    const saved = await vault.load(HOST);
    expect(saved).not.toBeNull();
    expect(saved!.k.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", saved!.k)).rejects.toThrow();
    const raw = await ring.read();
    expect(JSON.stringify(raw)).not.toContain(s.keyring.doc().machines[0]!.key);
    expect(raw!.machines[0]).not.toHaveProperty("key");
    const passkeys = shellPasskeys(ring, { origin: ORIGIN, available: true });
    await passkeys.get({ rpId: saved!.rpId, credentialId: saved!.credentialId, challenge: new Uint8Array(32), purpose: "answer" });
    expect(s.keyring.signed).toHaveLength(1);
    // A new read observes a keychain update rather than retaining K across vault calls.
    const replacement = { ...raw!.machines[0]!, k: "08".repeat(32) };
    invoke.mockImplementationOnce(async () => JSON.stringify({ v: 1, machines: [replacement] }));
    const next = await vault.load(HOST);
    expect(next!.k).not.toBe(saved!.k);
    await vault.forget(HOST);
    expect(await vault.load(HOST)).toBeNull();
    expect(await keychainVault(shellKeyring()).list()).toEqual([]);
    for (const call of [...Object.values(storage), ...Object.values(indexedDB)]) expect(call).not.toHaveBeenCalled();
  } finally { s.machines.dispose(); }
});

it("saves K only through invoke, requires its bytes, and sends no private device key to the page", async () => {
  const s = await clientFixture();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  invoke.mockResolvedValue(undefined);
  try {
    const record = await s.backend.vault.load(HOST);
    const vault = keychainVault(shellKeyring());
    await expect(vault.save(record!)).rejects.toThrow("no K to keep");
    expect(invoke).not.toHaveBeenCalled();
    const secret = new Uint8Array(32).fill(9);
    await vault.save(record!, secret);
    expect(invoke).toHaveBeenCalledWith("machine_keys_add", { machine: expect.objectContaining({ host: HOST, k: toHex(secret) }) });
    expect(invoke.mock.calls[0]![1].machine).not.toHaveProperty("key");
  } finally { s.machines.dispose(); }
});

it("refuses every shell operation outside Tauri without any storage fallback", async () => {
  vi.stubGlobal("window", {});
  await expect(shellKeyring().read()).rejects.toThrow("unavailable");
  expect(invoke).not.toHaveBeenCalled();
});
