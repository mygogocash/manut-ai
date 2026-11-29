import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { build } from "vite";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("production bundles follow the compiled marker and ignore the dev stand-in", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubGlobal("__manutNightly", true);
  for (const nightly of [false, true]) {
    vi.stubEnv("TAURI_CONFIG", JSON.stringify({ version: nightly ? "0.1.2-nightly.20261129" : "0.1.2" }));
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
      const page = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
      process.stdout.write(JSON.stringify({ nightly: page.isNightlyBuild(), channels: page.availableChannels(), parsed: page.parseChannel("nightly") }));
    `], { input: chunk.code, encoding: "utf8" });
    expect(JSON.parse(answer)).toEqual({ nightly, channels: nightly ? ["stable", "nightly"] : ["stable"], parsed: nightly ? "nightly" : "stable" });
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
    const config = (await import("../../vite.config")).default as { define: Record<string, string> };
    expect(config.define.__MANUT_NIGHTLY__, override).toBe(String(nightly));
    expect(Object.keys(config.define).sort()).toEqual(["__MANUT_APP_STORE__", "__MANUT_NIGHTLY__"]);
  }
});
