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
      expectedUpdatedAt: created.body.character.updatedAt,
    });
    expect(patched.status).toBe(200);
    expect(patched.body.character.role).toBe("Senior sales closer");
    expect(patched.body.character.updatedAt).toBeGreaterThan(created.body.character.updatedAt);

    // Stale expectedUpdatedAt is refused 409 changed without mutating the profile or audit log.
    const stalePatch = await asSession<{ error: string }>(owner, "PATCH", "/v1/team/characters", {
      character: {
        ...created.body.character,
        role: "Stale overwrite",
      },
      expectedUpdatedAt: created.body.character.updatedAt,
    });
    expect(stalePatch.status).toBe(409);
    expect(stalePatch.body.error).toBe("changed");

    // DELETE validates expectedShop for both query-string and JSON-body forms.
    const badQueryDelete = await asSession<{ error: string }>(
      owner,
      "DELETE",
      `/v1/team/characters?id=${encodeURIComponent(charId)}&expectedShop=other-shop-1234`,
    );
    expect(badQueryDelete.status).toBe(409);
    expect(badQueryDelete.body.error).toBe("shop_mismatch");

    const badBodyDelete = await asSession<{ error: string }>(owner, "DELETE", "/v1/team/characters", {
      id: charId,
      expectedShop: "other-shop-1234",
    });
    expect(badBodyDelete.status).toBe(409);
    expect(badBodyDelete.body.error).toBe("shop_mismatch");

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

  it("injects saved character context into POST /v1/chat/messages and rejects unknown or malformed characterId", async () => {
    const { CHARACTER_SOUL_OPEN } = await import("@manut/agent-prompts");
    const { runInDurableObject } = await import("cloudflare:test");
    const { chatRoute } = await import("../src/chat");
    const { CODE_DAY_KEY, codeKey, emailAccount } = await import("../src/email-code");
    const { testOutbox } = await import("../src/email-sender");
    const { standInProvider } = await import("../src/model-provider");
    const { webSessionRoute } = await import("../src/web-session");
    const { bindings, call, emailSignIn, setFlags, shopConsents } = await import("./people-fixtures");

    expect((await setFlags({ buddyChat: true, officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
    const shop = await setupShop();
    const ownerEmail = `char-${crypto.randomUUID()}@northlight.example`;
    const person = await emailSignIn(ownerEmail);
    const owner = (await linkedOwner(shop, person)).headers;
    await shopConsents(shop.tenant);

    const saved = await asSession<{ character: CharacterProfile }>(owner, "POST", "/v1/team/characters", {
      character: {
        ...draftFromPreset("sales_closer"),
        id: "ch-mali-chat",
        name: "Mali Chat",
        soul: {
          ...draftFromPreset("sales_closer").soul,
          persona: "Always answer in crisp bullets. Key ghp_1234567890abcdefghij1234567890abcdef",
        },
        skills: ["Order intake"],
        connectors: [{ id: "line-inbox", kind: "channel", label: "LINE inbox", readOnly: true }],
      },
    });
    expect(saved.status).toBe(200);

    const seenSystems: string[] = [];
    const base = standInProvider();
    const spyProvider = {
      ...base,
      async complete(req: Parameters<typeof base.complete>[0]) {
        seenSystems.push(req.system ?? "");
        return base.complete(req);
      },
    };
    const env = { ...bindings, MODEL_PROVIDER: "stand-in" } as Parameters<typeof chatRoute>[2];
    const flags = async () => ({ buddyChat: true });

    // Malformed characterId -> 400 invalid_request without calling the model.
    const badReq = new Request("https://api.manut.test/v1/chat/messages", {
      method: "POST",
      headers: { ...owner, "content-type": "application/json" },
      body: JSON.stringify({ text: "Hi", characterId: "bad id!" }),
    });
    const badRes = await chatRoute(badReq, new URL(badReq.url), env, flags, { provider: spyProvider });
    expect(badRes?.status).toBe(400);
    expect(await badRes?.json()).toEqual({ error: "invalid_request" });
    expect(seenSystems).toHaveLength(0);

    // Unknown valid-format characterId -> 404 character_not_found without calling the model.
    const missingReq = new Request("https://api.manut.test/v1/chat/messages", {
      method: "POST",
      headers: { ...owner, "content-type": "application/json" },
      body: JSON.stringify({ text: "Hi", characterId: "ch-missing-999" }),
    });
    const missingRes = await chatRoute(missingReq, new URL(missingReq.url), env, flags, { provider: spyProvider });
    expect(missingRes?.status).toBe(404);
    expect(await missingRes?.json()).toEqual({ error: "character_not_found" });
    expect(seenSystems).toHaveLength(0);

    // Valid characterId on /v1/chat/messages -> injects fenced soul, skills, connectors, and masks secret.
    const okReq = new Request("https://api.manut.test/v1/chat/messages", {
      method: "POST",
      headers: { ...owner, "content-type": "application/json" },
      body: JSON.stringify({ text: "Help with today's orders", characterId: "ch-mali-chat" }),
    });
    const okRes = await chatRoute(okReq, new URL(okReq.url), env, flags, { provider: spyProvider });
    expect(okRes?.status).toBe(200);
    expect(seenSystems).toHaveLength(1);
    expect(seenSystems[0]).toContain(CHARACTER_SOUL_OPEN);
    expect(seenSystems[0]).toContain("Mali Chat");
    expect(seenSystems[0]).toContain("Order intake");
    expect(seenSystems[0]).toContain("LINE inbox");
    expect(seenSystems[0]).not.toContain("1234567890abcdefghij1234567890abcdef");

    // Verify /v1/web/chat/messages proxy allows characterId (does not reject as unknown body key).
    const key = codeKey(await emailAccount(ownerEmail));
    await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_instance, state) => {
      await state.storage.delete([key, CODE_DAY_KEY]);
    });
    const codeBody = JSON.stringify({ email: ownerEmail });
    expect(
      (
        await call("/v1/auth/email/code", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": String(new TextEncoder().encode(codeBody).byteLength),
          },
          body: codeBody,
        })
      ).status,
    ).toBe(200);
    const code = /sign-in code is (\d{6})\./.exec(
      testOutbox().filter((one) => one.to === ownerEmail).at(-1)?.text ?? "",
    )?.[1];
    expect(code).toBeTruthy();

    const webHeaders = { "x-manut-web": "1", origin: "https://api.manut.test" };
    const jar = new Map<string, string>();
    const absorb = (res: Response) => {
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const at = pair!.indexOf("=");
        jar.set(pair!.slice(0, at), pair!.slice(at + 1));
      }
    };
    const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const signInBody = JSON.stringify({ email: ownerEmail, code });
    const signInRes = await call("/v1/web/sign-in", {
      method: "POST",
      headers: {
        ...webHeaders,
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(signInBody).byteLength),
      },
      body: signInBody,
    });
    expect(signInRes.status).toBe(200);
    absorb(signInRes);
    const shopsBody = "{}";
    const shopsRes = await call("/v1/web/shops", {
      method: "POST",
      headers: {
        ...webHeaders,
        cookie: cookieHeader(),
        "content-type": "application/json",
        "content-length": String(shopsBody.length),
      },
      body: shopsBody,
    });
    expect(shopsRes.status).toBe(200);
    absorb(shopsRes);

    const webBody = JSON.stringify({
      shop: shop.tenant,
      thread: "companion",
      text: "Hello web",
      characterId: "ch-missing-999",
    });
    const webReq = new Request("https://api.manut.test/v1/web/chat/messages", {
      method: "POST",
      headers: {
        ...webHeaders,
        cookie: cookieHeader(),
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(webBody).byteLength),
      },
      body: webBody,
    });
    const webRes = await webSessionRoute(
      webReq,
      new URL(webReq.url),
      env as Parameters<typeof webSessionRoute>[2],
      {} as ExecutionContext,
      async () => ({ buddyChat: true, officeCloud: true, officeExternalWrites: true }),
    );
    expect(webRes?.status).toBe(404);
    expect(await webRes?.json()).toEqual({ error: "character_not_found" });
  });
});
