import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { build } from "vite";
import { afterEach, expect, it, vi } from "vitest";
import tauriConfig from "../../src-tauri/tauri.conf.json" with { type: "json" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** A made-up public half; only whether the build was given one matters to the page. */
const MADE_UP_ALPHA_KEY = "bWFkZS11cC1hbHBoYS1rZXk=";

it("production bundles follow the compiled alpha key flag and ignore the dev stand-ins", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubGlobal("__manutNightly", true);
  vi.stubGlobal("__manutAlphaKey", true);
  vi.stubEnv("TAURI_CONFIG", JSON.stringify({ version: "0.1.2" }));
  for (const key of ["", MADE_UP_ALPHA_KEY]) {
    vi.stubEnv("NIGHTLY_UPDATER_PUBKEY", key);
    const result = await build({
      configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
      logLevel: "silent",
      build: {
        write: false,
        minify: false,
        lib: { entry: fileURLToPath(new URL("./updateChannel.ts", import.meta.url)), formats: ["es"] },
      },
    });
    const bundle = Array.isArray(result) ? result[0] : result;
    if (!("output" in bundle)) throw new Error("Expected an in-memory bundle");
    const chunk = bundle.output.find((o) => o.type === "chunk");
    if (!chunk) throw new Error("Expected a JavaScript chunk");
    // Load the emitted module outside Vitest, so its runner cannot replace production constants with test ones.
    const answer = execFileSync(process.execPath, ["--input-type=module", "-e", `
      let code = "";
      for await (const chunk of process.stdin) code += chunk;
      globalThis.__manutNightly = true;
      globalThis.__manutAlphaKey = true;
      const page = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
      process.stdout.write(JSON.stringify({ nightly: page.isNightlyBuild(), alpha: page.holdsAlphaKey(), channels: page.availableChannels(), parsed: page.parseChannel("nightly") }));
    `], { input: chunk.code, encoding: "utf8" });
    const alpha = key !== "";
    expect(JSON.parse(answer)).toEqual({ nightly: false, alpha, channels: alpha ? ["stable", "nightly"] : ["stable"], parsed: alpha ? "nightly" : "stable" });
    // the page gets a boolean, never the key itself
    expect(chunk.code).not.toContain(MADE_UP_ALPHA_KEY);
  }
});

it("marks the page from the nightly workflow's existing Tauri version override", async () => {
  for (const [override, nightly] of [
    ["", false],
    ['{"version":"0.1.2"}', false],
    ['{"version":"0.1.2-beta.1"}', false],
    ['{"version":"0.1.2+nightly.20261129"}', false],
    ['{"version":"0.1.2-nightly.20261129"}', true],
  ] as const) {
    vi.stubEnv("TAURI_CONFIG", override);
    vi.resetModules();
    const raw = (await import("../../vite.config")).default as unknown as (env: { command: "build" | "serve"; mode: string }) => { define: Record<string, string> };
    const config = raw({ command: "build", mode: "production" });
    expect(config.define.__MANUT_NIGHTLY__, override).toBe(String(nightly));
    expect(Object.keys(config.define).sort()).toEqual(["__MANUT_ALPHA_KEY__", "__MANUT_API_ORIGIN__", "__MANUT_APP_STORE__", "__MANUT_MOCKS__", "__MANUT_NIGHTLY__"]);
  }
});

it("holds the alpha key only for a non-empty key that is not the stable one", async () => {
  for (const [key, holds] of [
    [undefined, false],
    ["", false],
    ["  \n", false],
    [tauriConfig.plugins.updater.pubkey, false],
    [`${tauriConfig.plugins.updater.pubkey}\n`, false],
    [MADE_UP_ALPHA_KEY, true],
    [`${MADE_UP_ALPHA_KEY}\n`, true],
  ] as const) {
    if (key === undefined) vi.stubEnv("NIGHTLY_UPDATER_PUBKEY", undefined);
    else vi.stubEnv("NIGHTLY_UPDATER_PUBKEY", key);
    vi.resetModules();
    const raw = (await import("../../vite.config")).default as unknown as (env: { command: "build" | "serve"; mode: string }) => { define: Record<string, string> };
    const config = raw({ command: "build", mode: "production" });
    expect(config.define.__MANUT_ALPHA_KEY__, JSON.stringify(key)).toBe(String(holds));
  }
});
