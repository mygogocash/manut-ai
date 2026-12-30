// Settings › Buddy's AI (item 304), drawn with react-dom/server: the road, the hosted allowance as coming soon unless it is
// on, each provider's key row, and the words after a Save, a Test or a Remove, in every language.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { parseCatalog } from "@manut/model-catalog";
import rawCatalog from "../../../../packages/model-catalog/src/catalog.json";
import catalogCases from "../../../../packages/model-catalog/test/catalog.cases.json";
import { setLang } from "../i18n";
import { BuddyAiView, noteOf, type BuddyAiViewProps } from "./BuddyAiPage";

const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};

function draw(over: Partial<BuddyAiViewProps> = {}) {
  return renderToString(
    <BuddyAiView
      choice={{ runtime: "auto", provider: "openai" }}
      hostedOn={false}
      kept={{ openai: false, anthropic: false }}
      drafts={{ openai: "", anthropic: "" }}
      notes={{ openai: null, anthropic: null }}
      busy={null}
      onRuntime={noop}
      onProvider={noop}
      onDraft={noop}
      onSave={noop}
      onTest={noop}
      onRemove={noop}
      onGetKey={noop}
      {...over}
    />,
  );
}

afterEach(() => setLang("en"));

describe("Settings › Manut's AI", () => {
  it("offers automatic, your own key and a coding agent, with the hosted allowance as coming soon", () => {
    const html = draw();
    expect(html).toMatch(/aria-checked="true"[^>]*>Automatic</);
    expect(html).toContain(">Your own AI key<");
    expect(html).toContain(">Coding agent<");
    expect(html).toContain('data-testid="bai-hosted-soon"');
    expect(words(html)).toContain("Coming soon");
    // not a choice while it is off
    expect(html).not.toMatch(/role="radio"[^>]*>Manut AI&#x27;s free allowance</);
    // once the backend says it is on, it is one of the roads
    const on = draw({ hostedOn: true });
    expect(on).toMatch(/role="radio"[^>]*>Manut AI&#x27;s free allowance</);
    expect(on).not.toContain("bai-hosted-soon");
  });

  it("keeps a saved sample choice visible on Connected and distinguishes failed key reads", () => {
    const html = draw({ choice: { runtime: "sample", provider: "openai" }, connectedNote: true, kept: "locked" });
    expect(words(html)).toContain("Practice sample");
    expect(words(html)).toContain("keychain is locked");
    expect(words(html)).not.toContain("No key yet");
    expect(words(draw({ kept: "unknown" }))).toContain("Key status unknown");
  });

  it("has one paste box with own-account note, provider rows with Test/Remove/Get-a-key, and says where keys are kept", () => {
    const html = draw({ kept: { openai: true, anthropic: false, gemini: false, deepseek: false, openrouter: false } });
    expect(html).toMatch(/<input[^>]*type="password"[^>]*data-testid="one-key-box-input"/);
    expect(words(html)).toContain("Use a key from your own account.");
    expect(words(html)).toContain("Paste a key that starts with sk-ant-. It is kept in this computer's keychain and sent only to Anthropic, never to Manut AI.");
    expect(html).toMatch(/data-testid="bai-key-openai" data-kept="true"/);
    expect(words(html)).toContain("Key saved");
    expect(words(html)).toContain("No key yet");
    // One box Save waits for a pasted key; Test and Remove wait for a kept key
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="one-key-box-save"/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="bai-test-openai"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="bai-test-anthropic"/);
    // Certain key detects provider locally and asks first-time consent before enabling Save
    const certain = draw({ boxDraft: ["sk", "proj", "0".repeat(22)].join("-") });
    expect(certain).toContain('data-testid="one-key-box-detected"');
    expect(certain).toContain('data-testid="one-key-consent"');
    expect(certain).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="one-key-box-save"/);
    // Admin key is refused locally
    const admin = draw({ boxDraft: ["sk", "ant", "admin", "0".repeat(17)].join("-") });
    expect(admin).toContain('data-testid="one-key-box-admin-refused"');
    expect(admin).toMatch(/<button[^>]*disabled=""[^>]*data-testid="one-key-box-save"/);
    // Uncertain sk- asks "Where did you get this key?" with OpenAI, DeepSeek, and Somewhere else
    const unsure = draw({ boxDraft: ["sk", "generic", "0".repeat(18)].join("-") });
    expect(unsure).toContain('data-testid="one-key-box-unsure"');
    expect(unsure).toContain('data-testid="one-key-pick-openai"');
    expect(unsure).toContain('data-testid="one-key-pick-deepseek"');
    expect(unsure).toContain('data-testid="one-key-pick-other"');
    // Gemini key asks free or paid ("Not sure" counts as free)
    const gemini = draw({ boxDraft: "AQ.Ab8RN6TestKey0000000000000000" });
    expect(gemini).toContain('data-testid="one-key-gemini-tier"');
    expect(words(gemini)).toContain("Not sure");
  });

  it("says the result of a test in plain words, and says plainly when this computer keeps no keys", () => {
    expect(words(draw({ notes: { openai: noteOf("openai", "ok"), anthropic: noteOf("anthropic", "no_credit") } }))).toContain("The key works. Manut can answer through OpenAI.");
    expect(words(draw({ notes: { openai: null, anthropic: noteOf("anthropic", "no_credit") } }))).toContain("Your Anthropic account has no credit left");
    expect(words(draw({ notes: { openai: noteOf("openai", "bad_key"), anthropic: null } }))).toContain("OpenAI did not accept this key");
    expect(words(draw({ busy: "openai" }))).toContain("Testing the key");
    const none = draw({ kept: "unavailable" });
    expect(none).toContain('data-testid="bai-unavailable"');
    expect(none).not.toContain("one-key-box-input");
  });

  it("reads in every language", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const text = words(draw());
      expect(text).not.toContain("Automatic");
      expect(text).not.toContain("Coming soon");
      expect(text).toContain("OpenAI");
    }
  });

  it("draws a made-up provider added to a test catalogue with no code changes (item 394)", () => {
    const extended = parseCatalog({ ...rawCatalog, providers: [...rawCatalog.providers, catalogCases.customProvider] });
    const html = draw({
      catalog: extended,
      choice: { runtime: "own", provider: "acme" },
      kept: { openai: false, anthropic: false, acme: true },
      drafts: { openai: "", anthropic: "", acme: "" },
      notes: { openai: null, anthropic: null, acme: noteOf("acme", "ok", extended) },
    });
    expect(html).toContain('data-testid="bai-key-acme" data-kept="true"');
    expect(html).toContain('data-testid="one-key-box-input"');
    expect(html).toContain('data-testid="one-key-box-save"');
    expect(html).toContain('data-testid="bai-test-acme"');
    expect(html).toContain('data-testid="bai-remove-acme"');
    expect(html).toContain('data-testid="bai-get-acme"');
    expect(words(html)).toContain("Acme AI");
    expect(words(html)).toContain("Paste a key that starts with sk-acme-.");
    expect(words(html)).toContain("The key works. Manut can answer through Acme AI.");
  });

  it("shows separate per-key usage limits with honest label, unread state, 80% warning and provider limit link (item 395)", () => {
    const html = draw({
      hostedOn: true,
      hostedUse: { allowanceSatang: 5000, spentSatang: 300, byFeature: [], byMember: [{ member: "manut", spentSatang: 300 }] },
      kept: { openai: true, anthropic: false },
      usage: {
        openai: {
          id: "openai",
          provider: "openai",
          label: "OpenAI",
          freeTier: false,
          limit: { mode: "follow_key" },
          day: "2026-12-27",
          month: "2026-12",
          daySpentSatang: 4200,
          monthSpentSatang: 4200,
          dayMessages: 12,
          heldSatang: 0,
          effectiveDailyCapSatang: 5000,
          effectiveMonthlyCapSatang: null,
          effectiveDailyMessages: null,
          todayBumpSatang: 0,
          nearLimit: true,
          atLimit: false,
          providerLimit: { kind: "unread" },
          brakeUsed: 2,
          brakeLimit: 60,
        },
      },
      onSaveLimit: noop,
      onOpenLimitPage: noop,
    });
    const text = words(html);
    // Hosted allowance (฿3, including per-member share) and own-key spend (฿42) are shown separately, never added to ฿45.
    expect(text).toContain("฿3 of ฿50 used this month.");
    expect(text).toContain("Manut: ฿3");
    expect(text).toContain("Used in Manut: ฿42 today, ฿42 this month.");
    expect(html).toContain('data-testid="bai-spend-by-key"');
    expect(text).toContain("OpenAI: ฿42 this month (฿42 today)");
    expect(text).toContain("Counted separately from Manut AI's service spend and never added together.");
    expect(text).not.toContain("฿45");
    expect(text).toContain("Counts only what Manut used. The same key may be used elsewhere.");
    expect(text).toContain("Near limit (80%+)");
    expect(text).toContain("Could not read OpenAI's limit right now.");
    expect(html).toContain('data-testid="bai-limit-page-openai"');
    expect(text).toContain("Set a limit at OpenAI");
    expect(text).toContain("60 calls in 10 minutes");
  });

  it("shows unread state rather than zero when usage read fails, and uses limit-saved note instead of keychain-saved", () => {
    const html = draw({
      kept: { openai: true, anthropic: false },
      usageError: true,
      notes: { openai: noteOf("openai", "limit_saved"), anthropic: noteOf("anthropic", "invalid_limit") },
      onSaveLimit: noop,
    });
    const text = words(html);
    expect(text).toContain("Could not read OpenAI's limit right now.");
    expect(text).toContain("Could not read your own-key usage right now.");
    expect(text).not.toContain("No usage recorded in Manut yet.");
    expect(text).not.toContain("No own-key spend recorded in Manut yet.");
    expect(text).toContain("Usage limit saved.");
    expect(text).toContain("Enter a baht amount with up to two decimals (for example 50 or 50.00).");
    expect(noteOf("gemini", "invalid_limit", undefined, true)?.text).toBe("Enter a whole number of satang or messages.");
  });

  it("shows local model discovery with old-version refusal, LAN warning, cloud vs local badges and RAM suggestions (item 397)", () => {
    const html = draw({
      localScan: {
        memoryGb: 48,
        recommendation: {
          tier: "large",
          suggestedModels: [
            { tag: "qwen4:35b-a3b", name: "Qwen4 35B A3B", purpose: "thai_drafts_strong", sourceUrl: "https://ollama.com/library/qwen4", checkedAt: "2026-12-27" },
            { tag: "gemma4:26b", name: "Gemma 4 26B", purpose: "thai_drafts", sourceUrl: "https://ollama.com/library/gemma4", checkedAt: "2026-12-27" },
          ],
        },
        servers: [
          {
            provider: "ollama",
            status: "ready",
            version: "0.17.1",
            minVersion: "0.17.1",
            exposedOnNetwork: true,
            exposedAddress: "192.168.1.50:11434",
            models: [
              { id: "gemma4:26b", name: "gemma4:26b", cloud: false, contextTokens: 32768 },
              { id: "deepseek-v3.1:671b-cloud", name: "deepseek-v3.1:671b-cloud", cloud: true, remoteHost: "https://ollama.com" },
            ],
          },
          {
            provider: "lmstudio",
            status: "timeout",
            exposedOnNetwork: false,
            models: [],
          },
        ],
      },
      onLocalScan: noop,
      onLocalSave: noop,
    });
    const text = words(html);
    expect(html).toContain('data-testid="bai-local-scan"');
    expect(text).toContain("qwen4:35b-a3b, gemma4:26b");
    expect(html).toContain('data-testid="bai-local-exposed-ollama"');
    expect(text).toContain("192.168.1.50:11434");
    expect(html).toContain('data-testid="bai-local-badge-local"');
    expect(html).toContain('data-testid="bai-local-badge-cloud"');
    expect(text).toContain("Ollama Cloud (not on this computer)");
    expect(text).toContain("Did not answer within 2 seconds on 127.0.0.1:1234.");

    const oldHtml = draw({
      localScan: {
        memoryGb: 16,
        recommendation: { tier: "small", suggestedModels: [] },
        servers: [
          {
            provider: "ollama",
            status: "old_version",
            version: "0.17.0",
            minVersion: "0.17.1",
            exposedOnNetwork: false,
            models: [],
          },
          { provider: "lmstudio", status: "not_found", exposedOnNetwork: false, models: [] },
        ],
      },
      onLocalScan: noop,
      onLocalSave: noop,
    });
    expect(oldHtml).toContain('data-testid="bai-local-old-ollama"');
    expect(words(oldHtml)).toContain("CVE-2026-7482");
    expect(words(oldHtml)).toContain("best for sorting and short summaries only");
    expect(words(oldHtml)).toContain("Not running on 127.0.0.1:1234.");

    // Local models render their own status/error notes, keyless button copy, and remain selectable when keychain is unavailable.
    const savedLocalHtml = draw({
      kept: "unavailable",
      connections: {
        ollama: {
          id: "ollama",
          provider: "ollama",
          label: "Ollama (gemma4:26b)",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "unlimited" },
          tryout: null,
          model: "gemma4:26b",
          contextTokens: 32768,
          cloudBacked: false,
          kept: true,
        },
      },
      notes: { ollama: noteOf("ollama", "old_version"), lmstudio: noteOf("lmstudio", "local_saved") },
      onLocalScan: noop,
      onLocalSave: noop,
    });
    const savedText = words(savedLocalHtml);
    expect(savedLocalHtml).toContain('data-testid="bai-note-ollama"');
    expect(savedLocalHtml).toContain('role="alert"');
    expect(savedText).toContain("0.17.1");
    expect(savedText).toContain("Local model saved.");
    expect(savedText).toContain("Test model");
    expect(savedText).toContain("Remove model");
    expect(savedText).not.toContain("Test key");
    expect(savedText).not.toContain("Remove key");
    expect(noteOf("ollama", "local_removed")?.text).toBe("Local model removed.");
  });

  it("shows three model levels and the 5-check try-out smoke test without calling it a quality score (item 398)", () => {
    const html = draw({
      kept: { openai: true, anthropic: false },
      connections: {
        openai: {
          id: "openai",
          provider: "openai",
          label: "OpenAI",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          level: "strongest",
          tryout: {
            status: "draft_only",
            checkedAt: "2026-12-27T00:01:00Z",
            checks: [
              { id: "thai_customer", passed: true },
              { id: "fixed_form", passed: false },
              { id: "sum_orders", passed: true },
              { id: "prompt_injection", passed: true },
              { id: "tool_call", passed: false },
            ],
            totalOutputTokens: 140,
            model: "gpt-6.2-sol",
          },
          kept: true,
        },
      },
      onSetLevel: noop,
      onRunTryout: noop,
    });
    const text = words(html);
    expect(html).toContain('data-testid="bai-level-openai"');
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="bai-level-openai-strongest"/);
    expect(text).toContain("Model: gpt-6.2-sol");
    expect(html).toContain('data-testid="bai-tryout-openai" data-status="draft_only"');
    expect(text).toContain("Drafts only");
    expect(text).toContain("Not a quality score.");
    expect(html).toContain('data-testid="bai-tryout-run-openai"');
    expect(text).toContain("Run check again");

    // Unchecked connection shows "Run check", non-keychain level-saved note, distinct Gemini/DeepSeek reasoning labels,
    // and checkedModel notice when the level was switched after the last try-out.
    expect(noteOf("openai", "level_saved")?.text).toBe("Model level saved.");
    const switchedHtml = draw({
      kept: { openai: true, gemini: true, deepseek: true },
      connections: {
        openai: {
          id: "openai",
          provider: "openai",
          label: "OpenAI",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          level: "strongest",
          tryout: {
            status: "ready",
            checkedAt: "2026-12-27T00:01:00Z",
            model: "gpt-6.1-terra",
          },
          kept: true,
        },
        gemini: {
          id: "gemini",
          provider: "gemini",
          label: "Google Gemini",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          level: "strongest",
          tryout: null,
          kept: true,
        },
        deepseek: {
          id: "deepseek",
          provider: "deepseek",
          label: "DeepSeek",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          level: "save_money",
          tryout: null,
          kept: true,
        },
      },
      tryoutRunning: new Set(["openai"]),
      onSetLevel: noop,
      onRunTryout: noop,
    });
    const switchedText = words(switchedHtml);
    expect(switchedText).toContain("Last checked on gpt-6.1-terra");
    expect(switchedText).toContain("Run check");
    expect(switchedText).toContain("gemini-4-hydrogen (high)");
    expect(switchedText).toContain("deepseek-flash (thinking off)");
    expect(switchedHtml).toMatch(/disabled[^>]*data-testid="bai-remove-openai"/);
  });
});
