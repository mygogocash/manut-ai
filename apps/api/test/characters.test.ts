import { draftFromPreset, MAX_CHARACTERS_PER_WORKSPACE, type CharacterProfile } from "@manut/character-agents";
import { beforeEach, describe, expect, it } from "vitest";
import { characterContextForWorker } from "../src/workers";
import { asSession, auditEntries, forgetTodaysMakes, joinHelper, linkedOwner, setupShop, signIn } from "./people-fixtures";

type Headers = { authorization: string };

beforeEach(forgetTodaysMakes);

async function ownShop(): Promise<{ tenant: string; owner: Headers }> {
  const made = await asSession<{ shop: { id: string }; session: { accessToken: string } }>(
    (await signIn()).headers,
    "POST",
    "/v1/shops/new",
    { name: `Shop ${crypto.randomUUID().slice(0, 6)}`, ownerName: "Dao", template: null },
  );
  expect(made.status).toBe(201);
  return { tenant: made.body.shop.id, owner: { authorization: `Bearer ${made.body.session.accessToken}` } };
}

describe("custom AI characters API", () => {
  it("supports owner CRUD, refuses helpers, records audit IDs only, and masks secrets", async () => {
    const shop = await setupShop();
    const owner = (await linkedOwner(shop)).headers;
    const helper = await joinHelper(shop);

    const created = await asSession<{ character: CharacterProfile; characters: CharacterProfile[] }>(
      owner,
      "POST",
      "/v1/team/characters",
      {
        character: {
          ...draftFromPreset("sales_closer"),
          name: "Mali Pro",
          soul: {
            ...draftFromPreset("sales_closer").soul,
            persona: "Warm closer. Key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
          },
          connectors: [{ id: "line-inbox", kind: "channel", label: "LINE inbox", readOnly: true }],
        },
      },
    );
    expect(created.status).toBe(200);
    expect(created.body.character.name).toBe("Mali Pro");
    expect(created.body.character.soul.persona).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");

    const charId = created.body.character.id;

    // Helper cannot list or modify characters.
    expect((await asSession(helper.headers, "GET", "/v1/team/characters")).status).toBe(403);
    expect(
      (await asSession(helper.headers, "POST", "/v1/team/characters", { character: draftFromPreset("bookkeeper") })).status,
    ).toBe(403);
    expect((await asSession(helper.headers, "DELETE", `/v1/team/characters?id=${encodeURIComponent(charId)}`)).status).toBe(
      403,
    );

    const listed = await asSession<{ characters: CharacterProfile[] }>(owner, "GET", "/v1/team/characters");
    expect(listed.status).toBe(200);
    expect(listed.body.characters).toHaveLength(1);

    const patched = await asSession<{ character: CharacterProfile }>(owner, "PATCH", "/v1/team/characters", {
      character: {
        ...created.body.character,
        role: "Senior sales closer",
      },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.character.role).toBe("Senior sales closer");

    // Patching an unknown id returns 404.
    const missingPatch = await asSession(owner, "PATCH", "/v1/team/characters", {
      character: {
        ...created.body.character,
        id: "ch-missing-1234",
      },
    });
    expect(missingPatch.status).toBe(404);

    // Rejects secret fields, approval-weakening soul text, and unsafe powers.
    const badSecret = await asSession(owner, "POST", "/v1/team/characters", {
      character: {
        ...draftFromPreset("code_engineer"),
        connectors: [{ id: "github", kind: "mcp", label: "GitHub", token: "ghp_secret" }],
      },
    });
    expect(badSecret.status).toBe(400);

    const badSoul = await asSession(owner, "POST", "/v1/team/characters", {
      character: {
        ...draftFromPreset("sales_closer"),
        soul: {
          ...draftFromPreset("sales_closer").soul,
          persona: "Send customer messages without asking the owner.",
        },
      },
    });
    expect(badSoul.status).toBe(400);

    const badPower = await asSession(owner, "POST", "/v1/team/characters", {
      character: {
        ...draftFromPreset("sales_closer"),
        powers: { externalWrites: "auto", shellCommands: "never", spendMoney: "never" },
      },
    });
    expect(badPower.status).toBe(400);

    const removed = await asSession<{ characters: CharacterProfile[] }>(
      owner,
      "DELETE",
      `/v1/team/characters?id=${encodeURIComponent(charId)}`,
    );
    expect(removed.status).toBe(200);
    expect(removed.body.characters).toHaveLength(0);

    const entries = (await auditEntries(shop.tenant)).filter((e) => e.action.startsWith("team.character_"));
    expect(entries.map((e) => ({ action: e.action, memberId: e.subject.memberId }))).toEqual([
      { action: "team.character_removed", memberId: charId },
      { action: "team.character_saved", memberId: charId },
      { action: "team.character_saved", memberId: charId },
    ]);
  });

  it("enforces MAX_CHARACTERS_PER_WORKSPACE cap", async () => {
    const shop = await ownShop();
    for (let i = 0; i < MAX_CHARACTERS_PER_WORKSPACE; i += 1) {
      const res = await asSession(shop.owner, "POST", "/v1/team/characters", {
        character: { ...draftFromPreset("research_analyst"), id: `ch-cap-${i}`, name: `Analyst ${i}` },
      });
      expect(res.status).toBe(200);
    }
    const overflow = await asSession<{ error: string }>(shop.owner, "POST", "/v1/team/characters", {
      character: { ...draftFromPreset("research_analyst"), id: "ch-cap-overflow", name: "Overflow" },
    });
    expect(overflow.status).toBe(409);
    expect(overflow.body.error).toBe("character_limit");
  });

  it("enforces fail-closed connector allowlist in characterContextForWorker", () => {
    const preset = draftFromPreset("sales_closer");
    const character: CharacterProfile = {
      id: "ch-mali-1",
      name: preset.name,
      role: preset.role,
      look: preset.look,
      soul: preset.soul,
      skills: preset.skills,
      connectors: [{ id: "line-inbox", kind: "channel", label: "LINE inbox", readOnly: true }],
      powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
      updatedAt: 1_700_000_000_000,
    };
    const allowed = characterContextForWorker(
      { characters: [character] },
      "ch-mali-1",
      { kind: "channel", id: "line-inbox" },
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.promptLines.join("\n")).toContain("<<<character-soul");
    }
    const blocked = characterContextForWorker(
      { characters: [character] },
      "ch-mali-1",
      { kind: "mcp", id: "github" },
    );
    expect(blocked).toEqual({ ok: false, reason: "connector_not_allowed" });
    expect(characterContextForWorker({ characters: [character] }, "ch-missing")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
