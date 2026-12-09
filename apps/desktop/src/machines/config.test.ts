import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import config from "../../src-tauri/tauri.conf.json";

it("permits exactly the relay origins and the tailnet's fixed TLS socket port in both policies", () => {
  for (const policy of [config.app.security.csp, config.app.security.devCsp]) {
    expect(policy["connect-src"].split(" ").filter((s) => s.startsWith("wss:"))).toEqual(["wss://manut.xyz", "wss://*.manut.xyz", "wss://*.ts.net:47100"]);
    expect(policy["connect-src"].split(" ").filter((s) => s.startsWith("https:"))).toEqual([]);
  }
});

it("names no local address and no unencrypted socket for the local road in either policy (R10: the shell dials it, the page never does)", () => {
  for (const policy of [config.app.security.csp, config.app.security.devCsp]) {
    const sources = policy["connect-src"].split(" ");
    // the only ws: sources are the dev server's own loopback ones, which exist in the dev policy alone
    const plain = sources.filter((s) => s.startsWith("ws:"));
    expect(plain).toEqual(policy === config.app.security.csp ? [] : ["ws://localhost:5207", "ws://127.0.0.1:*"]);
    // nothing names a private address, a wildcard host, the local door's port or a bare IP of any kind
    for (const source of sources) {
      expect(source, source).not.toMatch(/47101/);
      expect(source, source).not.toMatch(/\b(10|172|192|169)\.\d+\.\d+\.\d+/);
      expect(source, source).not.toMatch(/^\*$|:\/\/\*(:|$)|\[::\]|0\.0\.0\.0/);
    }
    // each source that carries a host is one the relay or the tailnet's fixed port needs, or the packaged page's own
    expect(sources.filter((s) => /^(wss?|https?):/.test(s)).filter((s) => !/^(http:\/\/localhost:5207|ws:\/\/localhost:5207|ws:\/\/127\.0\.0\.1:\*|http:\/\/ipc\.localhost|wss:\/\/manut\.xyz|wss:\/\/\*\.manut\.xyz|wss:\/\/\*\.ts\.net:47100)$/.test(s))).toEqual([]);
  }
});

it("exposes the local road's shell commands only through the same guarded handler as remote_keys, under the names the page calls", () => {
  const lib = readFileSync(new URL("../../src-tauri/src/lib.rs", import.meta.url), "utf8");
  const handler = lib.slice(lib.indexOf("fn commands("));
  const list = handler.slice(handler.indexOf("generate_handler!["), handler.indexOf("];"));
  const door = ["on", "off", "devices", "status", "message", "close"].map((name) => `local_door::local_door_${name}`);
  const socket = ["connect", "send", "disconnect"].map((name) => `local_socket::local_${name}`);
  for (const command of [...door, ...socket]) expect(list).toContain(`${command},`);
  // Item 206h: the page sends the door no raw frame, so the command is gone.
  expect(list).not.toContain("local_door::local_door_send,");
  // the page's calls are those same names, and no other command of the local road is called from the page
  const calls = [readFileSync(new URL("../remote/state.ts", import.meta.url), "utf8"), readFileSync(new URL("./localSocket.ts", import.meta.url), "utf8")].join("\n");
  const called = [...calls.matchAll(/"(local_[a-z_]+)"/g)].map((m) => m[1]).sort();
  expect(called).toEqual([...door, ...socket].map((command) => command.split("::")[1]).sort());
});

it("exposes all machine commands through the same guarded handler as remote_keys", () => {
  const lib = readFileSync(new URL("../../src-tauri/src/lib.rs", import.meta.url), "utf8");
  const handler = lib.slice(lib.indexOf("fn commands("));
  const list = handler.slice(handler.indexOf("generate_handler!["), handler.indexOf("];"));
  for (const name of ["remote_keys_read", "machine_keys_read", "machine_pairing", "machine_passkey_make", "machine_keys_add", "machine_passkey_sign", "machine_keys_road", "machine_keys_remove", "machine_keys_spend"]) expect(list).toContain(`${name},`);
  const capability = JSON.parse(readFileSync(new URL("../../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
  // The app's own two windows, each in a file of its own and no pattern: main in `default.json`, and the fixed second window that item 163f
  // makes on a command main calls in `secondary.json` (item 163o split them, so the second window has less than main). A page cannot make
  // a window, so no other label has a grant, and the permission lists are pinned in lib.rs's own tests.
  expect(capability.windows).toEqual(["main"]);
  expect(capability.remote).toBeUndefined();
  const second = JSON.parse(readFileSync(new URL("../../src-tauri/capabilities/secondary.json", import.meta.url), "utf8"));
  expect(second.windows).toEqual(["secondary"]);
  expect(second.remote).toBeUndefined();
});
