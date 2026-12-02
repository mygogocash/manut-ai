import { describe, expect, it } from "vitest";
import { portLabel, parseStaticPortsConfig } from "./staticPorts";

describe("Paradev's ports.json form", () => {
  it("reads integer ports and trims labels", () => {
    expect(parseStaticPortsConfig('{"ports":[{"port":3000,"label":" Web "}]}')).toEqual({ ports: [{ port: 3000, label: "Web" }], error: null });
  });
  it.each(["bad", "null", "[]", "{}", '{"ports":{}}', '{"ports":[null]}', '{"ports":[{}]}', '{"ports":[{"port":1}]}', '{"ports":[{"port":1,"label":true}]}', '{"ports":[{"port":1,"label":" "}]}', ...[0, 65536, 1.5, "3000"].map(port => JSON.stringify({ ports: [{ port, label: "Web" }] })), '{"ports":[{"port":1,"label":"A"},{"port":1,"label":"B"}]}'])("refuses a bad file: %s", text => {
    expect(parseStaticPortsConfig(text).ports).toBeNull();
  });
  it("masks before clipping, removes escapes and controls, and never executes label text", () => {
    const text = 'STRIPE_SECRET_KEY=sk-FAKE0000000000000000TEST';
    expect(portLabel(text)).not.toContain("FAKE000000");
    expect(portLabel(text.replace("sk-", "sk-\u200b"))).not.toContain("FAKE000000");
    expect(portLabel("x".repeat(200))).toHaveLength(120);
    expect(portLabel("\x1b[31mWeb\x1b[0m\n\u202e")).toBe("Web");
    expect(parseStaticPortsConfig(JSON.stringify({ ports: [{ port: 3000, label: "$(touch nowhere)" }] })).ports?.[0].label).toBe("$(touch nowhere)");
  });
  it("bounds file bytes and entry count", () => {
    expect(parseStaticPortsConfig('{"ports":[]}' + " ".repeat(65536 - 12)).ports).toEqual([]);
    expect(parseStaticPortsConfig(JSON.stringify({ ports: [], padding: "x".repeat(65536) })).ports).toBeNull();
    expect(parseStaticPortsConfig(JSON.stringify({ ports: Array.from({ length: 257 }, (_, i) => ({ port: i + 1, label: "a" })) })).ports).toBeNull();
  });
});
