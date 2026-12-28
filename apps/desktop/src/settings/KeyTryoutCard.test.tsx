import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CATALOG, findProvider, type Catalog } from "@manut/model-catalog";
import { KeyTryoutCard } from "./KeyTryoutCard";
import { OneKeyBox } from "./OneKeyBox";
import { BuddyAiView } from "./BuddyAiPage";

const noop = () => undefined;

const TEST_CATALOG: Catalog = {
  version: 1,
  checkedAt: "2026-12-27",
  providers: [
    {
      id: "testco",
      name: "TestCo",
      wire: "openai_chat",
      host: "api.example.test",
      local: false,
      paths: { chat: "/v1/chat/completions", models: "/v1/models", test: "/v1/models" },
      auth: { kind: "header", header: "Authorization", prefix: "Bearer ", extraHeaders: {} },
      keyPrefixes: [{ prefix: "tkey-", certain: true }],
      refusedPrefixes: [],
      keyChars: "alnum_dash_underscore",
      keyHintPrefix: "tkey-",
      keyPage: "https://example.test/keys",
      limitPage: "https://example.test/limits",
      limitReader: "none",
      dataNote: {
        id: "testco_default",
        sourceUrl: "https://example.test/privacy",
        checkedAt: "2026-12-27",
        summary: "TestCo test privacy summary.",
      },
      requestOptions: {
        tokenLimitField: "max_completion_tokens",
        storeFalse: true,
        includeUsage: true,
        extraBody: {},
      },
      stopCodes: {
        sourceUrl: "https://example.test/errors",
        checkedAt: "2026-12-27",
        noCreditHttp: [402],
        noCreditMatches: [],
        declinedMatches: [],
        temporary402Matches: [],
      },
      defaultModel: "test-model-1",
      models: [
        {
          id: "test-model-1",
          name: "Test Model 1",
          level: "recommended",
          inputMicrosUsd: 1_000_000,
          outputMicrosUsd: 2_000_000,
          maxOutputTokens: 8_000,
          contextTokens: 32_000,
          sourceUrl: "https://example.test/models",
          checkedAt: "2026-12-27",
        },
      ],
    },
  ],
};

describe("KeyTryoutCard reasoning-level staleness (item 398)", () => {
  it("marks DeepSeek stale when switching between thinking off and thinking high on the same model id", () => {
    const deepseek = findProvider("deepseek", CATALOG)!;

    const matchingHtml = renderToStaticMarkup(
      <KeyTryoutCard
        spec={deepseek}
        level="save_money"
        tryout={{
          status: "ready",
          checkedAt: "2026-12-27T00:00:00Z",
          model: "deepseek-flash",
          modelConfig: "deepseek-flash (thinking off)",
        }}
        running={false}
        busy={false}
        onSetLevel={noop}
        onRunTryout={noop}
      />,
    );
    expect(matchingHtml).toContain('data-stale="false"');
    expect(matchingHtml).not.toContain('data-testid="bai-tryout-model-deepseek"');

    const staleHtml = renderToStaticMarkup(
      <KeyTryoutCard
        spec={deepseek}
        level="recommended"
        tryout={{
          status: "ready",
          checkedAt: "2026-12-27T00:00:00Z",
          model: "deepseek-flash",
          modelConfig: "deepseek-flash (thinking off)",
        }}
        running={false}
        busy={false}
        onSetLevel={noop}
        onRunTryout={noop}
      />,
    );
    expect(staleHtml).toContain('data-stale="true"');
    expect(staleHtml).toContain('data-testid="bai-tryout-model-deepseek"');
    expect(staleHtml).toContain("Last checked on deepseek-flash (thinking off)");
  });

  it("marks Gemini stale when switching between medium and high reasoning on gemini-4-hydrogen", () => {
    const gemini = findProvider("gemini", CATALOG)!;

    const staleHtml = renderToStaticMarkup(
      <KeyTryoutCard
        spec={gemini}
        level="strongest"
        tryout={{
          status: "ready",
          checkedAt: "2026-12-27T00:00:00Z",
          model: "gemini-4-hydrogen",
          modelConfig: "gemini-4-hydrogen (medium)",
        }}
        running={false}
        busy={false}
        onSetLevel={noop}
        onRunTryout={noop}
      />,
    );
    expect(staleHtml).toContain('data-stale="true"');
    expect(staleHtml).toContain("Last checked on gemini-4-hydrogen (medium)");

    // Legacy summary without modelConfig on a shared model.id is conservatively marked stale.
    const legacyStaleHtml = renderToStaticMarkup(
      <KeyTryoutCard
        spec={gemini}
        level="strongest"
        tryout={{
          status: "ready",
          checkedAt: "2026-12-27T00:00:00Z",
          model: "gemini-4-hydrogen",
        }}
        running={false}
        busy={false}
        onSetLevel={noop}
        onRunTryout={noop}
      />,
    );
    expect(legacyStaleHtml).toContain('data-stale="true"');
    expect(legacyStaleHtml).toContain("Last checked on gemini-4-hydrogen");
  });
});

describe("Pre-dispatch 5-check / 6,000-token try-out notice (item 398)", () => {
  it("shows the 5-check / 6,000-token notice in OneKeyBox before saving for both first-time and consented providers", () => {
    const firstTimeHtml = renderToStaticMarkup(
      <OneKeyBox
        catalog={TEST_CATALOG}
        draft="tkey-demo000000000000000000"
        consents={[]}
        status={{ kind: "idle" }}
        autoTryoutNotice
        onDraft={noop}
        onSubmit={noop}
      />,
    );
    expect(firstTimeHtml).toContain('data-testid="one-key-consent"');
    expect(firstTimeHtml).toContain("5 short smoke checks");
    expect(firstTimeHtml).toContain("6,000 output tokens");

    const returningHtml = renderToStaticMarkup(
      <OneKeyBox
        catalog={TEST_CATALOG}
        draft="tkey-demo000000000000000000"
        consents={[
          {
            provider: "testco",
            acceptedAt: "2026-12-27T00:00:00Z",
            noteId: "testco_default",
            words: "Agreed.",
          },
        ]}
        status={{ kind: "idle" }}
        autoTryoutNotice
        onDraft={noop}
        onSubmit={noop}
      />,
    );
    expect(returningHtml).not.toContain('data-testid="one-key-consent"');
    expect(returningHtml).toContain('data-testid="one-key-tryout-notice"');
    expect(returningHtml).toContain("one-key-tryout-notice");
    expect(returningHtml).toContain("5 short smoke checks");
    expect(returningHtml).toContain("6,000 output tokens");
  });

  it("shows the 5-check / 6,000-token notice beside Test key when Test will auto-run try-out, and hides it once already checked", () => {
    const baseProps = {
      catalog: TEST_CATALOG,
      choice: { runtime: "own" as const, provider: "testco" },
      hostedOn: false,
      hostedUse: null,
      sampleOn: true,
      kept: { testco: true },
      notes: {},
      busy: null,
      onRuntime: noop,
      onProvider: noop,
      onTest: noop,
      onRemove: noop,
      onGetKey: noop,
      onRunTryout: noop,
    };

    const uncheckedHtml = renderToStaticMarkup(
      <BuddyAiView
        {...baseProps}
        connections={{
          testco: {
            id: "testco",
            provider: "testco",
            label: "TestCo",
            freeTier: false,
            addedAt: "2026-12-27T00:00:00Z",
            limit: { mode: "follow_key" },
            tryout: null,
            kept: true,
          },
        }}
      />,
    );
    expect(uncheckedHtml).toContain('data-testid="bai-test-tryout-notice-testco"');
    expect(uncheckedHtml).toContain('aria-describedby="bai-test-tryout-notice-testco"');
    expect(uncheckedHtml).toContain("6,000 output tokens");

    const checkedHtml = renderToStaticMarkup(
      <BuddyAiView
        {...baseProps}
        connections={{
          testco: {
            id: "testco",
            provider: "testco",
            label: "TestCo",
            freeTier: false,
            addedAt: "2026-12-27T00:00:00Z",
            limit: { mode: "follow_key" },
            tryout: {
              status: "ready",
              checkedAt: "2026-12-27T00:01:00Z",
              model: "test-model-1",
              modelConfig: "test-model-1",
            },
            untested: false,
            kept: true,
          },
        }}
      />,
    );
    expect(checkedHtml).not.toContain('data-testid="bai-test-tryout-notice-testco"');
  });
});
