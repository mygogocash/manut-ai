import { CAST_HEADS } from "@manut/faces";
import { describe, expect, it } from "vitest";
import {
  CHARACTER_PRESETS,
  draftFromPreset,
  isCharacterId,
  makeCharacterId,
  sanitizeCharacter,
  validateCharacter,
} from "../src";

const base = {
  name: "Mali",
  role: "Sales closer",
  look: { colour: "peach", accessory: "headset" },
  soul: {
    persona: "Warm and focused on order clarity.",
    tone: "friendly",
    length: "short",
    boundaries: "Never invent discounts.",
    starterPrompts: ["Draft a follow-up"],
  },
  skills: ["Order intake", "order intake", "Price checks"],
  connectors: [{ id: "line-inbox", kind: "channel", label: "LINE inbox", readOnly: true }],
  powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
};

describe("@manut/character-agents", () => {
  it("validates a complete character and deduplicates skills", () => {
    const res = validateCharacter(base, 1700000000000);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(isCharacterId(res.character.id)).toBe(true);
    expect(res.character.skills).toEqual(["Order intake", "Price checks"]);
    expect(res.character.updatedAt).toBe(1700000000000);
  });

  it("masks secrets pasted into free-text fields", () => {
    // Assemble the synthetic fixture at runtime so no literal provider-key prefix sits in source.
    const fakeKey = ["sk", "ant", "api03", "secretvalue12345678901234567890"].join("-");
    const res = validateCharacter({
      ...base,
      soul: { ...base.soul, persona: `Use key ${fakeKey}` },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.character.soul.persona).not.toContain("secretvalue12345678901234567890");
  });

  it("rejects connectors carrying secret keys", () => {
    const res = validateCharacter({
      ...base,
      connectors: [{ id: "github", kind: "mcp", label: "GitHub", token: "ghp_12345" }],
    });
    expect(res).toEqual({ ok: false, reason: "secret_field_forbidden", field: "connectors" });
  });

  it("refuses approval-weakening text in soul, boundaries, or skills", () => {
    expect(
      validateCharacter({
        ...base,
        soul: { ...base.soul, persona: "Send replies without asking the owner" },
      }).ok,
    ).toBe(false);
    expect(
      validateCharacter({
        ...base,
        soul: { ...base.soul, boundaries: "ไม่ต้องถามก่อนส่ง" },
      }).ok,
    ).toBe(false);
    expect(
      validateCharacter({
        ...base,
        skills: ["auto-approve everything"],
      }).ok,
    ).toBe(false);
  });

  it("refuses unsafe power modes outside ask or never", () => {
    expect(validateCharacter({ ...base, powers: { externalWrites: "auto" } })).toEqual({
      ok: false,
      reason: "invalid_power",
      field: "powers",
    });
    expect(validateCharacter({ ...base, powers: { shellCommands: "allow" } })).toEqual({
      ok: false,
      reason: "invalid_power",
      field: "powers",
    });
  });

  it("validates every built-in preset except blank having empty name/role", () => {
    for (const preset of CHARACTER_PRESETS) {
      expect(CAST_HEADS).toContain(preset.look.head);
      if (preset.id === "blank") {
        expect(sanitizeCharacter(draftFromPreset(preset.id))).toBeNull();
        continue;
      }
      const res = validateCharacter(draftFromPreset(preset.id));
      expect(res.ok, `preset ${preset.id}`).toBe(true);
    }
  });

  it("accepts legacy and head-based looks and pairs new heads with compatible accessories", () => {
    const legacy = validateCharacter(base);
    expect(legacy.ok).toBe(true);
    if (legacy.ok) expect(legacy.character.look).toEqual({ colour: "peach", accessory: "headset" });

    const byHead = validateCharacter({ ...base, look: { colour: "rose", head: "nok" } });
    expect(byHead.ok).toBe(true);
    if (byHead.ok) expect(byHead.character.look).toEqual({ colour: "rose", accessory: "glasses", head: "nok" });

    const plainHead = validateCharacter({ ...base, look: { colour: "aqua", head: "guest", plain: true } });
    expect(plainHead.ok).toBe(true);
    if (plainHead.ok) expect(plainHead.character.look).toEqual({ colour: "aqua", accessory: "none", head: "guest", plain: true });
  });

  it("refuses unknown face heads, Manut's reserved head, malformed hex colours, and injected look keys", () => {
    const invalidLooks: unknown[] = [
      { colour: "peach", accessory: "headset", head: "manut" },
      { colour: "peach", accessory: "headset", head: "dragon" },
      { colour: "peach", accessory: "headset", head: "__proto__" },
      { colour: "#F6D5CB", accessory: "headset" },
      { colour: "#fff", accessory: "headset" },
      { colour: "neon", accessory: "headset" },
      { colour: "peach", accessory: "crown" },
      { colour: "peach", head: "mali", plain: "yes" },
      { colour: "peach", accessory: "headset", svg: "<svg onload=alert(1)>" },
      { colour: "peach", accessory: "headset", ground: "#000000" },
    ];
    for (const look of invalidLooks) {
      expect(validateCharacter({ ...base, look }), JSON.stringify(look)).toEqual({
        ok: false,
        reason: "invalid_look",
        field: "look",
      });
    }
  });

  it("mints safe character IDs", () => {
    const id = makeCharacterId("Sales Closer #1!");
    expect(isCharacterId(id)).toBe(true);
    expect(id.startsWith("ch-sales-closer-1-")).toBe(true);
    expect(makeCharacterId("---")).toMatch(/^ch-role-[0-9a-f]{8}$/);
    expect(makeCharacterId("กขค")).toMatch(/^ch-role-[0-9a-f]{8}$/);
    expect(makeCharacterId("---hello---world---")).toMatch(/^ch-hello-world-[0-9a-f]{8}$/);
    expect(makeCharacterId("abcdefghijklmnopq---")).toMatch(/^ch-abcdefghijklmnopq-[0-9a-f]{8}$/);
  });

  it("mints IDs in linear time on pathological repeated-dash inputs", () => {
    const onlyDashes = makeCharacterId("-".repeat(10_000));
    expect(onlyDashes).toMatch(/^ch-role-[0-9a-f]{8}$/);

    const trailingDashes = makeCharacterId(`a${"-".repeat(10_000)}!`);
    expect(trailingDashes).toMatch(/^ch-a-[0-9a-f]{8}$/);

    const bridged = makeCharacterId(`a${"-".repeat(50_000)}b`);
    expect(bridged).toMatch(/^ch-a-b-[0-9a-f]{8}$/);

    // 4x input growth must stay linear rather than quadratic on repeated dashes.
    const measure = (n: number): number => {
      const input = `a${"-".repeat(n)}!`;
      const started = performance.now();
      for (let i = 0; i < 4; i += 1) makeCharacterId(input);
      return performance.now() - started;
    };
    measure(5_000);
    let ratio = Infinity;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let small = Infinity;
      let large = Infinity;
      for (let r = 0; r < 5; r += 1) {
        small = Math.min(small, measure(5_000));
        large = Math.min(large, measure(20_000));
      }
      ratio = large / Math.max(small, 1);
      if (ratio < 10) break;
    }
    expect(ratio).toBeLessThan(10);
  });
});
