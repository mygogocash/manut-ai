import { describe, expect, it } from "vitest";
import cases from "./catalog.cases.json";
import rawCatalog from "../src/catalog.json";
import {
  CATALOG,
  MAX_KEY_LENGTH,
  ceilSatang,
  costMillisatang,
  defaultModelOf,
  detectKeyPrefix,
  endpointUrl,
  findProvider,
  floorSatang,
  modelForLevel,
  parseCatalog,
  providerIds,
  validateKeyFormat,
} from "../src/index";

describe("model-catalog shared cases", () => {
  it("validates keys identically to the shared cases table", () => {
    for (const c of cases.validateKey) {
      expect(validateKeyFormat(c.provider, c.key), `${c.provider}: ${c.key}`).toBe(c.ok);
    }
    // Boundary tests at MAX_KEY_LENGTH and MAX_KEY_LENGTH + 1.
    const exactMax = `sk-${"a".repeat(MAX_KEY_LENGTH - 3)}`;
    const overMax = `sk-${"a".repeat(MAX_KEY_LENGTH - 2)}`;
    expect(validateKeyFormat("openai", exactMax)).toBe(true);
    expect(validateKeyFormat("openai", overMax)).toBe(false);
  });

  it("detects key prefixes identically to the shared cases table", () => {
    for (const c of cases.detectPrefix) {
      const got = detectKeyPrefix(c.key);
      expect(got.kind, c.key).toBe(c.kind);
      if (got.kind === "certain" || got.kind === "refused") {
        expect(got.provider, c.key).toBe(c.provider);
      } else {
        expect(got.providers, c.key).toEqual(c.providers);
      }
    }
  });

  it("builds compiled-in endpoints identically to the shared cases table", () => {
    for (const c of cases.endpoints) {
      const got = endpointUrl(c.provider, c.what as "chat" | "models" | "limit");
      expect(got, `${c.provider}/${c.what}`).toBe(c.url);
    }
  });

  it("prices token counts in exact integer millisatang identically to the shared cases table", () => {
    for (const c of cases.costMillisatang) {
      const provider = findProvider(c.provider);
      expect(provider).not.toBeNull();
      const model = provider!.models.find((m) => m.id === c.model);
      expect(model).not.toBeNull();
      expect(
        costMillisatang(model!, { inputTokens: c.inputTokens, outputTokens: c.outputTokens }, c.satangPerUsd),
        `${c.provider}/${c.model}`,
      ).toBe(c.expected);
    }
    expect(ceilSatang(0)).toBe(0);
    expect(ceilSatang(1)).toBe(1);
    expect(ceilSatang(1000)).toBe(1);
    expect(ceilSatang(1001)).toBe(2);
    expect(floorSatang(1999)).toBe(1);
    expect(() => costMillisatang({ inputMicrosUsd: 1, outputMicrosUsd: 1 }, { inputTokens: -1, outputTokens: 0 })).toThrow();
    expect(() => costMillisatang({ inputMicrosUsd: 1, outputMicrosUsd: 1 }, { inputTokens: 1, outputTokens: 0 }, 0)).toThrow();
  });

  it("handles a made-up provider added to a test catalogue with no code changes", () => {
    const extended = parseCatalog({
      ...rawCatalog,
      providers: [...rawCatalog.providers, cases.customProvider],
    });
    expect(providerIds(extended)).toEqual(["openai", "anthropic", "acme"]);
    const acme = findProvider("acme", extended);
    expect(acme).not.toBeNull();
    expect(defaultModelOf(acme!)?.id).toBe("acme-smart");
    expect(modelForLevel(acme!, "recommended")?.id).toBe("acme-smart");
    expect(detectKeyPrefix("sk-acme-00000000000000000000", extended)).toEqual({ kind: "certain", provider: "acme" });
    expect(detectKeyPrefix("sk-acme-admin-00000000000000", extended)).toEqual({
      kind: "refused",
      provider: "acme",
      prefix: "sk-acme-admin-",
    });
    expect(validateKeyFormat("acme", "sk-acme-00000000000000000000", extended)).toBe(true);
    expect(validateKeyFormat("openai", "sk-acme-00000000000000000000", extended)).toBe(false);
    expect(endpointUrl("acme", "chat", extended)).toBe("https://api.acme-ai.invalid/v1/chat/completions");
  });

  it("rejects malformed or unsafe catalogue inputs", () => {
    expect(() => parseCatalog(null)).toThrow();
    expect(() => parseCatalog({ ...rawCatalog, version: 2 })).toThrow();
    expect(() =>
      parseCatalog({
        ...rawCatalog,
        providers: [{ ...cases.customProvider, host: "https://evil.invalid" }],
      }),
    ).toThrow();
    expect(() =>
      parseCatalog({
        ...rawCatalog,
        providers: [{ ...cases.customProvider, local: true, host: "localhost:11434" }],
      }),
    ).toThrow();
    expect(() =>
      parseCatalog({
        ...rawCatalog,
        providers: [{ ...cases.customProvider, paths: { chat: "/v1/../secret", models: "/v1/models" } }],
      }),
    ).toThrow();
    expect(CATALOG.providers.length).toBeGreaterThanOrEqual(2);
  });
});
