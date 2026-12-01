import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import config from "../../src-tauri/tauri.conf.json";

it("permits exactly the relay origins and the tailnet's fixed TLS socket port in both policies", () => {
  for (const policy of [config.app.security.csp, config.app.security.devCsp]) {
    expect(policy["connect-src"].split(" ").filter((s) => s.startsWith("wss:"))).toEqual(["wss://manut.xyz", "wss://*.manut.xyz", "wss://*.ts.net:47100"]);
    expect(policy["connect-src"].split(" ").filter((s) => s.startsWith("https:"))).toEqual([]);
  }
});

it("exposes all machine commands through the same guarded handler as remote_keys", () => {
  const lib = readFileSync(new URL("../../src-tauri/src/lib.rs", import.meta.url), "utf8");
  const handler = lib.slice(lib.indexOf("fn commands("));
  const list = handler.slice(handler.indexOf("generate_handler!["), handler.indexOf("];"));
  for (const name of ["remote_keys_read", "machine_keys_read", "machine_pairing", "machine_passkey_make", "machine_keys_add", "machine_passkey_sign", "machine_keys_road", "machine_keys_remove", "machine_keys_spend"]) expect(list).toContain(`${name},`);
  const capability = JSON.parse(readFileSync(new URL("../../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
  // The app's own two windows and no pattern: main, and the fixed second window that item 163f makes on a command main calls. A page
  // cannot make a window, so no other label has a grant, and the permission list for both is pinned in lib.rs's own test.
  expect(capability.windows).toEqual(["main", "secondary"]);
  expect(capability.remote).toBeUndefined();
});
