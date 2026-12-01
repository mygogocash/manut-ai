// The test copy of the local road's hello (testkit/localHello.ts) is held to the vector the shell's Rust is held to
// (src-tauri/src/remote_door.rs, `the_local_proof_is_made_over_every_field_each_after_its_length`), which was computed
// apart from both with Python's `hmac`, `hashlib` and `struct`. So the door in memory checks what the real door checks.
import { describe, expect, it } from "vitest";
import { HELLO_SKEW, localHello, localHelloMessage, localProof, readLocalHello } from "./localHello";

const HOST = "A".repeat(43);
const DEVICE = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const TOKEN = new Uint8Array(32).fill(1);
const NOW = 1_800_000_000;
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

async function hashOf(token: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", token.slice()));
}

describe("the local road's hello", () => {
  it("is the vector the Rust is held to", async () => {
    const key = await hashOf(TOKEN);
    expect(b64url(key)).toBe("cs1uhCLEB_ttCYaQ8RMLfe1-wvf14dML2dUh8BU2N5M");
    const nonce = new Uint8Array(32).fill(2);
    expect(localHelloMessage(HOST, DEVICE, NOW, nonce)).toHaveLength(159);
    expect(hex(await localProof(key, HOST, DEVICE, NOW, nonce))).toBe("36e2a5a45dbcbca11cbc04926205fb44b822b78ef1dc63161a9a9243f9aba49b");
  });

  it("is taken once, in time, for this door and device, and never with a token", async () => {
    const hashes = new Map([[DEVICE, b64url(await hashOf(TOKEN))]]);
    const seen = new Set<string>();
    const good = await localHello(HOST, DEVICE, TOKEN, NOW);
    expect(await readLocalHello(good, hashes, HOST, NOW, seen)).toBe(DEVICE);
    expect(await readLocalHello(good, hashes, HOST, NOW, seen), "played again").toBeNull();
    const withToken = JSON.stringify({ ...JSON.parse(await localHello(HOST, DEVICE, TOKEN, NOW)), token: b64url(TOKEN) });
    for (const [what, text, now] of [
      ["the relay's hello", JSON.stringify({ t: "hello", v: 1, device: DEVICE, token: b64url(TOKEN) }), NOW],
      ["a proof that carries the token too", withToken, NOW],
      ["another machine's", await localHello("B".repeat(43), DEVICE, TOKEN, NOW), NOW],
      ["another token's", await localHello(HOST, DEVICE, new Uint8Array(32).fill(9), NOW), NOW],
      ["past the window", await localHello(HOST, DEVICE, TOKEN, NOW - HELLO_SKEW - 1), NOW],
      ["ahead of it", await localHello(HOST, DEVICE, TOKEN, NOW + HELLO_SKEW + 1), NOW],
    ] as const) {
      expect(await readLocalHello(text, hashes, HOST, now, new Set()), what).toBeNull();
    }
    expect(await readLocalHello(await localHello(HOST, DEVICE, TOKEN, NOW - HELLO_SKEW), hashes, HOST, NOW, new Set()), "at the window's edge").toBe(DEVICE);
  });
});
