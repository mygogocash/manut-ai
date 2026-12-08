import { afterEach, describe, expect, it } from "vitest";
import { runChecks } from "../spike/checks";
import { quickTimers } from "./quickTimers";

// The spike's checks (spike/checks.ts) run in the iOS web view through scripts/ios-sim.mjs, and here in Node, so a check
// that fails in the web view fails because of the web view and not because the check is wrong. jsdom has no
// `isSecureContext`, so each test sets it as a browser does for the page it stands for.
function secureContext(value: boolean | undefined): void {
  Object.defineProperty(window, "isSecureContext", { value, configurable: true });
}

afterEach(() => {
  secureContext(undefined);
});

describe("item 240's spikes", () => {
  it("pass in a secure context with Web Crypto: the handshake, a session, a decision and Practice mode", async () => {
    secureContext(true);
    const checks = await runChecks({ practiceTimers: quickTimers });
    expect(checks.map((c) => c.name)).toEqual([
      "secure context and Web Crypto",
      "pairing handshake",
      "session and records",
      "decision with a passkey's answer",
      "practice mode's pretend Mac",
    ]);
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    // The four digits are never written out, even in a report nobody else sees.
    expect(checks[1]?.detail).toMatch(/^four digits ####, grant for device /);
  }, 30_000);

  it("fail the platform check on a page that is not a secure context, where Web Crypto would be missing", async () => {
    secureContext(false);
    const [platform] = await runChecks({ practiceTimers: quickTimers });
    expect(platform).toMatchObject({ name: "secure context and Web Crypto", ok: false });
    expect(platform?.detail).toContain("isSecureContext is false");
  }, 30_000);
});
