import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { asksFirst, draftAgent, offeredAgents, opensAs, type AgentInfo } from "../sessions/agents";

const agent = fc.constantFrom("claude", "codex", "grok", "omp", "pi", "omo");
const installed = fc.array(fc.record({ id: agent, found: fc.boolean(), off: fc.boolean() }), { maxLength: 12 });
const recent = fc.array(fc.record({ agent, cwd: fc.constant("/code/project"), at: fc.integer({ min: 0, max: 1_000_000 }) }), { maxLength: 12 });

// Item 170 extended item 139's terminal-only restriction to every app-started path.
describe("agent launch grant properties from fix/no-pi-start", () => {
  it("never offers or chooses an agent without an ask path, whatever is installed or most recent", () => {
    fc.assert(fc.property(installed, recent, (rows, recents) => {
      const infos: AgentInfo[] = rows.map((r) => ({ id: r.id, label: r.id, path: r.found ? `/bin/${r.id}` : null, off: r.off }));
      const offered = offeredAgents(infos).map((r) => r.id);
      expect(offered).not.toContain("pi");
      expect(offered).not.toContain("omo");
      expect(["pi", "omo"]).not.toContain(draftAgent(recents, infos));
      expect(["pi", "omo"]).not.toContain(draftAgent(recents, null));
      for (const unsafe of ["pi", "omo"]) {
        expect(asksFirst(unsafe)).toBe(false);
        expect(opensAs(unsafe, infos)).toEqual({ chat: false, terminal: false });
      }
      expect(opensAs("shell", infos)).toEqual({ chat: false, terminal: true });
    }), propertyOptions);
  });
});
