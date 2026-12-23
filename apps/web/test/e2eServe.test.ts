// Tests for the pre-built E2E static server routing rules (e2e/serveRoutes.ts) and the E2E-only practice fake
// latency helper (src/api/index.ts).
import { describe, expect, it, vi } from "vitest";
import { contentTypeFor, resolveE2eResponse, type E2eAssets } from "../e2e/serveRoutes";
import { createApi, DEFAULT_PRACTICE_LATENCY_MS, practiceLatencyMs } from "../src/api";

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

function sampleAssets(): E2eAssets {
  return {
    indexHtml: encode("<html>main</html>"),
    appHtml: encode("<html>app-plain</html>"),
    appShellHtml: encode("<html>app-shell</html>"),
    files: new Map([
      ["/assets/main-abc.js", { body: encode("console.log('main')"), contentType: contentTypeFor("/assets/main-abc.js"), immutable: true }],
      ["/assets-shell/app-xyz.js", { body: encode("console.log('shell')"), contentType: contentTypeFor("/assets-shell/app-xyz.js"), immutable: true }],
      ["/e2e/budget-sheet.html", { body: encode("<html>budget</html>"), contentType: contentTypeFor("/e2e/budget-sheet.html"), immutable: false }],
      ["/src/app/mac/vault.ts", { body: encode("export function indexedDbVault() {}"), contentType: contentTypeFor("/src/app/mac/vault.ts"), immutable: false }],
      ["/app/manifest.webmanifest", { body: encode("{}"), contentType: contentTypeFor("/app/manifest.webmanifest"), immutable: false }],
    ]),
  };
}

describe("practiceLatencyMs and createApi", () => {
  it("defaults to 300ms when unset, empty, negative, fractional, non-numeric or above the cap", () => {
    for (const raw of [undefined, "", "   ", "-1", "12.5", "fast", "5001", "999999"]) {
      expect(practiceLatencyMs(raw), String(raw)).toBe(DEFAULT_PRACTICE_LATENCY_MS);
    }
    expect(DEFAULT_PRACTICE_LATENCY_MS).toBe(300);
  });

  it("parses valid non-negative integer millisecond delays up to 5000ms", () => {
    expect(practiceLatencyMs("0")).toBe(0);
    expect(practiceLatencyMs("20")).toBe(20);
    expect(practiceLatencyMs(" 5000 ")).toBe(5000);
  });

  it("ignores practice latency when VITE_API_ORIGIN selects live mode", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}));
    const setup = await createApi("https://api.example.test", 0);
    expect(setup.mode).toBe("live");
    await setup.api.getApproval("tok");
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe("https://api.example.test/v1/pilot/approvals/tok");
  });

  it("passes an explicit latency into the practice fake", async () => {
    const setup = await createApi(undefined, 0);
    expect(setup.mode).toBe("fake");
    const started = performance.now();
    await setup.api.getApproval("demo");
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe("resolveE2eResponse", () => {
  const assets = sampleAssets();

  it("serves plain /app/ without shell=1 and the shell bundle with shell=1, including query and subpath variants", () => {
    for (const url of ["/app", "/app/", "/app/index.html", "/app/?demo=machines", "/app/chat/shop_northlight/cht-1"]) {
      const reply = resolveE2eResponse("GET", url, assets);
      expect(reply.status, url).toBe(200);
      expect(reply.contentType).toBe("text/html; charset=utf-8");
      expect(reply.cacheControl).toBe("no-store");
      expect(decode(reply.body), url).toBe("<html>app-plain</html>");
    }

    for (const url of ["/app/?shell=1", "/app/index.html?shell=1", "/app/?demo=machines&shell=1", "/app/chat/shop_northlight/cht-1?shell=1"]) {
      const reply = resolveE2eResponse("GET", url, assets);
      expect(reply.status, url).toBe(200);
      expect(decode(reply.body), url).toBe("<html>app-shell</html>");
    }
  });

  it("serves bundled assets, E2E harness pages, manifests and the compiled vault module with exact MIME and cache headers", () => {
    const mainJs = resolveE2eResponse("GET", "/assets/main-abc.js", assets);
    expect(mainJs.status).toBe(200);
    expect(mainJs.contentType).toBe("text/javascript; charset=utf-8");
    expect(mainJs.cacheControl).toContain("immutable");

    const shellJs = resolveE2eResponse("GET", "/assets-shell/app-xyz.js", assets);
    expect(shellJs.status).toBe(200);
    expect(shellJs.cacheControl).toContain("immutable");

    const harness = resolveE2eResponse("GET", "/e2e/budget-sheet.html?free=1&lang=ja", assets);
    expect(harness.status).toBe(200);
    expect(harness.contentType).toBe("text/html; charset=utf-8");
    expect(harness.cacheControl).toBe("no-cache");
    expect(decode(harness.body)).toBe("<html>budget</html>");

    const vault = resolveE2eResponse("GET", "/src/app/mac/vault.ts", assets);
    expect(vault.status).toBe(200);
    expect(vault.contentType).toBe("text/javascript; charset=utf-8");
    expect(decode(vault.body)).toContain("indexedDbVault");

    const manifest = resolveE2eResponse("GET", "/app/manifest.webmanifest", assets);
    expect(manifest.status).toBe(200);
    expect(manifest.contentType).toBe("application/manifest+json; charset=utf-8");
  });

  it("returns 404 for missing chunks, fixtures, source modules or static /app/ files instead of silently serving HTML", () => {
    for (const url of ["/assets/missing.js", "/assets-shell/missing.css", "/e2e/missing.html", "/src/other.ts", "/app/sw.js", "/app/icons/nope.png"]) {
      const reply = resolveE2eResponse("GET", url, assets);
      expect(reply.status, url).toBe(404);
    }
  });

  it("serves index.html for main SPA routes, including malformed percent-encoding, and supports HEAD while rejecting POST", () => {
    for (const url of ["/", "/approve/demo", "/approve/%E0%A4%A", "/delete/demo-delete", "/ops", "/open/chat/a/b"]) {
      const reply = resolveE2eResponse("GET", url, assets);
      expect(reply.status, url).toBe(200);
      expect(decode(reply.body), url).toBe("<html>main</html>");
    }

    expect(resolveE2eResponse("HEAD", "/", assets).status).toBe(200);
    const post = resolveE2eResponse("POST", "/", assets);
    expect(post.status).toBe(405);
    expect(post.allow).toBe("GET, HEAD");
  });
});
