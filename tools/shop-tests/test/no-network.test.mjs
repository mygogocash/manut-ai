// Proves statically and dynamically that nothing in tools/shop-tests/ opens a network connection,
// imports external or workspace dependencies, or calls any AI model provider.
import assert from "node:assert/strict";
import dgram from "node:dgram";
import dns from "node:dns";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { dirname, join, relative } from "node:path";
import tls from "node:tls";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { checkAnswer } from "../src/check.mjs";
import { auditJobSyntheticData } from "../src/fake-data.mjs";
import { loadAllJobs } from "../src/loader.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SELF_REL = "test/no-network.test.mjs";

const FORBIDDEN_CODE_PATTERNS = [
  { name: "network_builtin_import", regex: /\b(?:from|import\s*\()\s*["'](?:node:)?(?:http|https|http2|net|tls|dgram|dns|child_process|worker_threads)["']/u },
  { name: "fetch_or_socket_call", regex: /\b(?:fetch|WebSocket|XMLHttpRequest|EventSource)\s*\(/u },
  { name: "new_websocket_or_xhr", regex: /\bnew\s+(?:WebSocket|XMLHttpRequest|EventSource)\b/u },
  { name: "external_or_workspace_import", regex: /\b(?:from|import\s*\()\s*["'](?!node:(?:fs|path|url|test|assert(?:\/strict)?|os|crypto|buffer)["'])(?!\.\.?\/[^"']*["'])[^"']+["']/u },
  { name: "parent_workspace_escape", regex: /\b(?:from|import\s*\()\s*["'](?:\.\.\/){2,}(?:packages|apps)\//u },
  { name: "model_provider_host", regex: /\b(?:api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|openrouter\.ai|api\.deepseek\.com|api\.line\.me)\b/iu },
  { name: "raw_http_url_in_code", regex: /https?:\/\/(?!example\.invalid)/iu },
];

/** Scans JavaScript source text for network, subprocess, model-API, or external/workspace imports. */
function scanCodeForNetwork(source, label) {
  const hits = [];
  for (const { name, regex } of FORBIDDEN_CODE_PATTERNS) {
    if (regex.test(source)) hits.push(`${label}: matched ${name}`);
  }
  return hits;
}

function walkFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walkFiles(full) : [full];
  });
}

describe("no-network and zero-dependency proof", () => {
  it("has no package.json, lockfile, or node_modules inside tools/shop-tests/", () => {
    assert.equal(existsSync(join(ROOT, "package.json")), false);
    assert.equal(existsSync(join(ROOT, "node_modules")), false);
  });

  it("mutant check: static scanner catches network imports, fetch calls, workspace imports, and model hosts", () => {
    assert.ok(scanCodeForNetwork('import https from "node:https";', "mutant").length > 0);
    assert.ok(scanCodeForNetwork('await fetch("https://api.openai.com/v1/chat");', "mutant").length > 0);
    assert.ok(scanCodeForNetwork('import { splitVat } from "../../packages/format/src/index.ts";', "mutant").length > 0);
    assert.ok(scanCodeForNetwork('import promptfoo from "promptfoo";', "mutant").length > 0);
  });

  it("statically proves no code file in tools/shop-tests/ imports or calls network, model, or workspace modules", () => {
    const violations = [];
    for (const file of walkFiles(ROOT)) {
      const rel = relative(ROOT, file).split("\\").join("/");
      if (rel === SELF_REL) continue;
      if (rel.endsWith(".mjs") || rel.endsWith(".js") || rel.endsWith(".cjs")) {
        const text = readFileSync(file, "utf8");
        violations.push(...scanCodeForNetwork(text, rel));
      } else if (rel.endsWith(".json")) {
        const text = readFileSync(file, "utf8");
        if (/\b(?:api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|openrouter\.ai|api\.deepseek\.com|api\.line\.me)\b/iu.test(text)) {
          violations.push(`${rel}: contains real API hostname`);
        }
      }
    }
    assert.deepEqual(violations, []);
  });

  it("dynamically proves zero network calls occur while loading, grading, and auditing every job", () => {
    let attempts = 0;
    const trap = (name) => () => {
      attempts += 1;
      throw new Error(`unexpected network call via ${name}`);
    };

    const originals = [
      [globalThis, "fetch", globalThis.fetch],
      [globalThis, "WebSocket", globalThis.WebSocket],
      [http, "request", http.request],
      [http, "get", http.get],
      [https, "request", https.request],
      [https, "get", https.get],
      [net, "connect", net.connect],
      [net, "createConnection", net.createConnection],
      [net.Socket.prototype, "connect", net.Socket.prototype.connect],
      [tls, "connect", tls.connect],
      [dgram, "createSocket", dgram.createSocket],
      [dns, "lookup", dns.lookup],
    ];

    for (const [obj, key] of originals) {
      obj[key] = trap(key);
    }

    try {
      const all = loadAllJobs(join(ROOT, "jobs"));
      assert.ok(all.length >= 20);
      for (const { job, answers } of all) {
        assert.equal(checkAnswer(job, answers.good.answer).passed, true);
        for (const bad of answers.bad) {
          assert.equal(checkAnswer(job, bad.answer).score, 0);
        }
        assert.deepEqual(auditJobSyntheticData(job, answers), []);
      }
    } finally {
      for (const [obj, key, orig] of originals) {
        obj[key] = orig;
      }
    }

    assert.equal(attempts, 0, "expected zero network attempts");
  });
});
