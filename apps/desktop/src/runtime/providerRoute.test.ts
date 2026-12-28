// UX G03 (#1112): pre-send responder, provider readiness, usage source and explicit recovery rules.
import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import type { AgentInfo } from "../sessions/agents";
import { classifyKeyStatusError } from "./ownKey";
import { boxUsage, resolveRouteStatus, type RouteProbeInput } from "./providerRoute";

afterEach(() => setLang("en"));

const OPEN_CONN = { open: true, offline: false, trouble: false, away: false as const };
const CLAUDE_READY: AgentInfo = { id: "claude", label: "Claude Code", path: "/usr/local/bin/claude", off: false };
const CLAUDE_OFF: AgentInfo = { ...CLAUDE_READY, off: true };
const CODEX_ONLY: AgentInfo = { id: "codex", label: "Codex", path: "/usr/local/bin/codex", off: false };

function basePractice(over: Partial<RouteProbeInput> = {}): RouteProbeInput {
  return {
    runtimeKind: "mock",
    started: { mode: "practice" },
    saved: { mode: "practice" },
    bot: "buddy",
    choice: { runtime: "auto", provider: "openai" },
    keys: { state: "ready", kept: { openai: false, anthropic: false } },
    agents: { state: "ready", list: [] },
    link: null,
    showingCache: false,
    conn: OPEN_CONN,
    ...over,
  };
}

function baseConnected(over: Partial<RouteProbeInput> = {}): RouteProbeInput {
  return {
    runtimeKind: "http",
    started: { mode: "connected", origin: "https://dev.manut.xyz" },
    saved: { mode: "connected", origin: "https://dev.manut.xyz" },
    bot: "buddy",
    choice: { runtime: "auto", provider: "openai" },
    keys: { state: "ready", kept: { openai: false, anthropic: false } },
    agents: { state: "ready", list: [] },
    link: "open",
    showingCache: false,
    conn: OPEN_CONN,
    botModel: "claude-haiku-5-5",
    budget: { spentSatang: 18_600, capSatang: 30_000 },
    ...over,
  };
}

describe("pre-send route and readiness status (UX G03, #1112)", () => {
  it("keeps Practice sample clearly separate from Connected and marks no provider contacted", () => {
    const teamMember = resolveRouteStatus(basePractice({ bot: "nam" }));
    expect(teamMember.workspaceMode).toBe("practice");
    expect(teamMember.workspaceLabel).toBe("Practice");
    expect(teamMember.routeKind).toBe("practice_sample");
    expect(teamMember.responder).toBe("Practice sample");
    expect(teamMember.readiness).toBe("ready");
    expect(teamMember.usageSource).toEqual({ kind: "sample_none" });
    expect(teamMember.usageLabel).toContain("no provider contacted");

    const explicitSample = resolveRouteStatus(basePractice({ choice: { runtime: "sample", provider: "openai" } }));
    expect(explicitSample.workspaceMode).toBe("practice");
    expect(explicitSample.routeKind).toBe("practice_sample");
    expect(explicitSample.readiness).toBe("ready");
    expect(explicitSample.usageSource).toEqual({ kind: "sample_none" });
  });

  it("shows own-key provider readiness and labels unknown cost explicitly, never free", () => {
    const ready = resolveRouteStatus(
      basePractice({
        choice: { runtime: "own", provider: "openai" },
        keys: { state: "ready", kept: { openai: true, anthropic: false } },
      }),
    );
    expect(ready.workspaceMode).toBe("practice");
    expect(ready.routeKind).toBe("own_key");
    expect(ready.responder).toBe("OpenAI (your key)");
    expect(ready.readiness).toBe("ready");
    expect(ready.usageSource).toEqual({ kind: "own_provider_unknown", provider: "OpenAI" });
    expect(ready.usageLabel.toLowerCase()).toContain("unknown");
    expect(ready.usageLabel.toLowerCase()).not.toContain("free");
  });

  it("surfaces missing credentials without silently switching to another provider", () => {
    const missing = resolveRouteStatus(
      basePractice({
        choice: { runtime: "own", provider: "openai" },
        keys: { state: "ready", kept: { openai: false, anthropic: false } },
        agents: { state: "ready", list: [CLAUDE_READY] },
      }),
    );
    expect(missing.readiness).toBe("missing_credentials");
    expect(missing.responder).toBe("OpenAI (your key)");
    expect(missing.detail).toContain("will not switch providers automatically");
    expect(missing.actions.map((a) => a.kind)).toEqual(["open_ai_settings", "use_agent", "use_sample"]);
  });

  it("surfaces locked keychain in both own-key and automatic modes without silently falling back", () => {
    expect(classifyKeyStatusError("keychain")).toBe("locked");
    expect(classifyKeyStatusError(new Error("unavailable"))).toBe("unavailable");

    const autoLocked = resolveRouteStatus(
      basePractice({
        choice: { runtime: "auto", provider: "openai" },
        keys: { state: "locked" },
        agents: { state: "ready", list: [CLAUDE_READY] },
      }),
    );
    expect(autoLocked.readiness).toBe("locked_keychain");
    expect(autoLocked.detail).toContain("keychain is locked");
    expect(autoLocked.actions.map((a) => a.kind)).toEqual(["retry_check", "open_ai_settings", "use_agent", "use_sample"]);

    const ownLocked = resolveRouteStatus(
      basePractice({
        choice: { runtime: "own", provider: "anthropic" },
        keys: { state: "locked" },
        agents: { state: "ready", list: [] },
      }),
    );
    expect(ownLocked.readiness).toBe("locked_keychain");
    expect(ownLocked.responder).toBe("Anthropic (your key)");
    expect(ownLocked.actions.map((a) => a.kind)).toEqual(["retry_check", "open_ai_settings", "use_sample"]);
  });

  it("only reports changes from a known send, including on Auto", () => {
    const keys = { state: "ready", kept: { openai: false, anthropic: true } } as const;
    const other = resolveRouteStatus(basePractice({ choice: { runtime: "own", provider: "openai" }, keys }));
    expect(other.readiness).toBe("missing_credentials");
    expect(other.detail).not.toContain("changed");
    const auto = resolveRouteStatus(basePractice({ keys, previous: { routeKind: "own_key", responder: "OpenAI (your key)" } }));
    expect(auto.detail).toContain("changed from OpenAI (your key) to Anthropic (your key)");
  });

  it("distinguishes switching to an unconfigured key from turning an agent off", () => {
    const switchedToMissing = resolveRouteStatus(
      basePractice({
        choice: { runtime: "own", provider: "anthropic" },
        keys: { state: "ready", kept: { openai: true, anthropic: false } },
        previous: { routeKind: "own_key", responder: "OpenAI (your key)" },
      }),
    );
    expect(switchedToMissing.readiness).toBe("changed_provider");
    expect(switchedToMissing.responder).toBe("Anthropic (your key)");
    expect(switchedToMissing.actions.some((a) => a.kind === "use_own_key" && a.provider === "openai")).toBe(true);
    expect(switchedToMissing.actions.some((a) => a.kind === "use_sample")).toBe(true);

    const disabledClaude = resolveRouteStatus(
      basePractice({
        choice: { runtime: "agent", provider: "openai" },
        agents: { state: "ready", list: [CLAUDE_OFF] },
      }),
    );
    expect(disabledClaude.readiness).toBe("agent_off");
    expect(disabledClaude.readinessLabel).toBe("Turned off in Providers");
    expect(disabledClaude.actions.some((a) => a.kind === "open_providers_settings")).toBe(true);
    expect(disabledClaude.actions.some((a) => a.kind === "use_sample")).toBe(true);
  });

  it("surfaces unsupported tool for unsupported coding agents and for attachments on text-only or sample routes", () => {
    const codexOnly = resolveRouteStatus(
      basePractice({
        choice: { runtime: "agent", provider: "openai" },
        agents: { state: "ready", list: [CODEX_ONLY] },
      }),
    );
    expect(codexOnly.readiness).toBe("unsupported_agent");
    expect(codexOnly.detail).toContain("Codex");
    expect(codexOnly.actions.some((a) => a.kind === "use_sample")).toBe(true);

    const ownWithTool = resolveRouteStatus(
      basePractice({
        choice: { runtime: "own", provider: "openai" },
        keys: { state: "ready", kept: { openai: true, anthropic: false } },
        agents: { state: "ready", list: [CLAUDE_READY] },
        hasUnsupportedToolInput: true,
      }),
    );
    expect(ownWithTool.readiness).toBe("unsupported_tool");
    expect(ownWithTool.actions.some((a) => a.kind === "use_agent")).toBe(true);

    const sampleWithTool = resolveRouteStatus(
      basePractice({
        choice: { runtime: "sample", provider: "openai" },
        agents: { state: "ready", list: [CLAUDE_READY] },
        hasUnsupportedToolInput: true,
      }),
    );
    expect(sampleWithTool.readiness).toBe("unsupported_tool");
    expect(sampleWithTool.actions.some((a) => a.kind === "use_agent")).toBe(true);
  });

  it("shows Connected service responder, known or unknown budget, and disconnected/signed-out states truthfully", () => {
    const ready = resolveRouteStatus(baseConnected());
    expect(ready.workspaceMode).toBe("connected");
    expect(ready.workspaceLabel).toBe("Connected");
    expect(ready.routeKind).toBe("connected_service");
    expect(ready.responder).toBe("Manut AI (dev.manut.xyz · claude-haiku-5-5)");
    expect(ready.readiness).toBe("ready");
    expect(ready.usageSource).toEqual({ kind: "workspace_budget", spentSatang: 18_600, capSatang: 30_000 });
    expect(ready.usageLabel).toContain("฿186");
    expect(ready.usageLabel).toContain("฿300");
    expect(ready.usageLabel).toContain("cost unknown before sending");
    const helper = resolveRouteStatus(baseConnected({ helped: { name: "Studio", owner: "Fon" } }));
    expect(helper.readinessLabel).toBe("Only the owner can chat");
    const pending = resolveRouteStatus(baseConnected({ saved: { mode: "practice" }, choice: { runtime: "sample", provider: "openai" } }));
    expect(pending.detail).toContain("workspace service");
    expect(pending.detail).toContain("Restart to use Practice");

    // Unknown budget is explicitly labeled unknown, never free.
    const unknownBudget = resolveRouteStatus(baseConnected({ budget: null }));
    expect(unknownBudget.usageSource).toEqual({ kind: "workspace_budget_unknown" });
    expect(unknownBudget.usageLabel.toLowerCase()).toContain("unknown");
    expect(unknownBudget.usageLabel.toLowerCase()).not.toContain("free");

    // Connected preserves #1002 / 304e and states honestly when Settings › Manut's AI holds another choice.
    const withOwnSetting = resolveRouteStatus(baseConnected({ choice: { runtime: "own", provider: "openai" } }));
    expect(withOwnSetting.detail).toBe(t("chat.route.detail.connectedNote"));

    const disconnected = resolveRouteStatus(baseConnected({ link: "offline", showingCache: true }));
    expect(disconnected.readiness).toBe("disconnected_service");
    expect(disconnected.actions.map((a) => a.kind)).toEqual(["open_connection_settings"]);

    const signedOut = resolveRouteStatus(baseConnected({ link: "signed_out" }));
    expect(signedOut.readiness).toBe("missing_credentials");
    expect(signedOut.actions.map((a) => a.kind)).toEqual(["sign_in"]);

    // Practice hosted allowance while off reads as disconnected with unknown usage (never assumed free).
    const hostedOff = resolveRouteStatus(basePractice({ choice: { runtime: "hosted", provider: "openai" } }));
    expect(hostedOff.readiness).toBe("disconnected_service");
    expect(hostedOff.usageSource).toEqual({ kind: "unknown" });
    expect(hostedOff.usageLabel).toContain("not assumed free");
  });

  it("renders localized labels across en, ja, ko and zh", () => {
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      const s = resolveRouteStatus(basePractice({ choice: { runtime: "own", provider: "openai" } }));
      expect(s.workspaceLabel.trim().length).toBeGreaterThan(0);
      expect(s.readinessLabel.trim().length).toBeGreaterThan(0);
      expect(s.usageLabel.trim().length).toBeGreaterThan(0);
      expect(s.detail?.trim().length).toBeGreaterThan(0);
      if (lang !== "en") {
        expect(s.readinessLabel).not.toBe("Setup needed");
        expect(s.workspaceLabel).not.toBe("Practice");
      }
    }
  });

  it("formats boxUsage for every catalog provider including Gemini, DeepSeek, OpenRouter, Ollama, and LM Studio", () => {
    expect(boxUsage({ agent: "openai", label: "OpenAI (your key)" })).toBe("Your OpenAI account · cost unknown before sending");
    expect(boxUsage({ agent: "anthropic", label: "Anthropic (your key)" })).toBe("Your Anthropic account · cost unknown before sending");
    expect(boxUsage({ agent: "gemini", label: "Google Gemini (your key)" })).toBe(
      "Your Google Gemini account · cost unknown before sending",
    );
    expect(boxUsage({ agent: "deepseek", label: "DeepSeek (your key)" })).toBe(
      "Your DeepSeek account · cost unknown before sending",
    );
    expect(boxUsage({ agent: "openrouter", label: "OpenRouter (your key)" })).toBe(
      "Your OpenRouter account · cost unknown before sending",
    );
    expect(boxUsage({ agent: "ollama", label: "Ollama (this computer)" })).toBe(
      "Your Ollama account · cost unknown before sending",
    );
    expect(boxUsage({ agent: "lmstudio", label: "LM Studio (this computer)" })).toBe(
      "Your LM Studio account · cost unknown before sending",
    );
    expect(boxUsage({ agent: "claude", label: "Claude Code" })).toBe("Your Claude Code account · cost unknown before sending");
    expect(boxUsage({ agent: "sample", label: "Practice sample" })).toBe("Sample only · no provider contacted");
    expect(boxUsage({ agent: "manut", label: "Manut AI" })).toBe("Usage source unknown · cost not assumed free");
    expect(boxUsage({ agent: "toString", label: "Unknown" })).toBe("Usage source unknown · cost not assumed free");
    expect(boxUsage({ agent: "", label: "" })).toBeNull();
  });
});
