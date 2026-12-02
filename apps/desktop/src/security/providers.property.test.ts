import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { checkArgs, checkVars } from "../settings/providers/model";

const letters = fc.array(fc.constantFrom(...Array.from("abcABC0123_-")), { maxLength: 24 }).map((xs) => xs.join(""));
const flags = fc.array(fc.boolean(), { minLength: 64, maxLength: 64 });
const spelling = (name: string, upper: boolean[], separator: string) =>
  Array.from(name.replace(/[-_]/g, "")).map((c, i) => upper[i] ? c.toUpperCase() : c.toLowerCase()).join(separator);

// These option names are the failing-first cases of item 87, independent of the allow-list under test.
const bypasses: readonly (readonly [string, string])[] = [
  ["claude", "dangerously-skip-permissions"], ["claude", "permission-mode"],
  ["codex", "dangerously-bypass-approvals-and-sandbox"], ["codex", "full-auto"],
  ["gemini", "approval-mode"], ["gemini", "skip-trust"],
  ["grok", "permission-mode"], ["omp", "approval-mode"], ["opencode", "auto"],
];
const reserved: readonly (readonly [string, string])[] = [
  ["claude", "PATH"], ["claude", "HOME"], ["claude", "CLAUDE_CONFIG_DIR"],
  ["gemini", "GEMINI_CLI_SYSTEM_SETTINGS_PATH"], ["codex", "CODEX_EXEC_SERVER_URL"],
  ["grok", "GROK_SANDBOX"], ["opencode", "OPENCODE_CONFIG"],
];

describe("provider permission properties from item 87", () => {
  it("never accepts a bypass through another parser spelling or leaks its assigned value", () => {
    fc.assert(fc.property(fc.constantFrom(...bypasses), flags, fc.constantFrom("", "-", "_"),
      fc.boolean(), fc.boolean(), letters, ([agent, name], upper, separator, negated, dotted, value) => {
        const option = `${negated ? "no-" : ""}${spelling(name, upper, separator)}${dotted ? ".enabled" : ""}`;
        const privateValue = `private-value:${value}`;
        const refusal = checkArgs(agent, [`--${option}=${privateValue}`]);
        expect(refusal?.why).toBe("arg_skips");
        expect(JSON.stringify(refusal)).not.toContain(privateValue);
      }), propertyOptions);
  });

  it("never lets another spelling of an app-owned environment variable change a launch", () => {
    fc.assert(fc.property(fc.constantFrom(...reserved), flags, fc.constantFrom("", "_"), letters,
      ([agent, name], upper, separator, value) => {
        const variable = spelling(name, upper, separator);
        const privateValue = `private-value:${value}`;
        const refusal = checkVars(agent, [{ name: variable, value: privateValue }]);
        expect(refusal).not.toBeNull();
        expect(["var_home", "var_own"]).toContain(refusal?.why);
        expect(refusal?.what).toBe(variable);
        expect(JSON.stringify(refusal)).not.toContain(privateValue);
      }), propertyOptions);
  });

  it("keeps a harmless model option as the positive twin of the refusal cases", () => {
    fc.assert(fc.property(letters, (value) => {
      expect(checkArgs("claude", [`--model=${value}`])).toBeNull();
    }), propertyOptions);
  });
});
