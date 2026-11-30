import { env, runInDurableObject } from "cloudflare:test";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { sessionIndexKey, sessionIndexPrefix, sweepSessions, wipeGeneration, wipeTenantSessions } from "../src/session-index";
import type { Env } from "../src/index";

const tenant = fc.array(fc.constantFrom("a", "b", ":", "/", "%", "อ", "😀"), { minLength: 1, maxLength: 25 }).map((s) => s.join(""));
const session = fc.record({ other: fc.boolean(), generation: fc.integer({ min: 0, max: 5 }), expired: fc.boolean() });

describe("session isolation properties (item 42)", () => {
  it("tenant names never become another tenant's index prefix", () => {
    fc.assert(fc.property(tenant, tenant, (left, suffix) => {
      const right = left + ":" + suffix;
      expect(sessionIndexKey(right, "refresh").startsWith(sessionIndexPrefix(left))).toBe(false);
      expect(sessionIndexKey(left, "refresh").startsWith(sessionIndexPrefix(right))).toBe(false);
    }), propertyOptions);
  });

  it("unknown wipe generations never silently become generation zero", () => {
    fc.assert(fc.property(fc.jsonValue().filter((value) => !(typeof value === "number" && Number.isSafeInteger(value) && value >= 0)), (value) => {
      expect(() => wipeGeneration(value)).toThrow("invalid_wipe_generation");
    }), propertyOptions);
  });

  it("a tenant wipe removes only its older chains in real Durable Object storage", async () => {
    await fc.assert(fc.asyncProperty(tenant, fc.array(session, { minLength: 1, maxLength: 20 }), fc.integer({ min: 1, max: 6 }), fc.boolean(), async (name, sessions, generation, indexed) => {
      const stub = (env as unknown as Env).AUTH.get((env as unknown as Env).AUTH.newUniqueId());
      await runInDurableObject(stub, async (_instance, state) => {
        if (indexed) await state.storage.put("session-index-filled", true);
        const keys: string[][] = [];
        for (const [i, one] of sessions.entries()) {
          const owner = one.other ? name + ":other" : name;
          const access = `a${i}`, refresh = `r${i}`;
          const row = sessionIndexKey(owner, refresh);
          await state.storage.put({
            [`sat:${access}`]: { tenant: owner, exp: 100, refreshHash: refresh, wipeGeneration: one.generation },
            [`srt:${refresh}`]: { tenant: owner, exp: 100, born: 1, accessHash: access, wipeGeneration: one.generation },
            ...(indexed ? { [row]: { accessHash: access, generation: one.generation } } : {}),
          });
          keys.push([`sat:${access}`, `srt:${refresh}`, ...(indexed ? [row] : [])]);
        }
        await state.storage.transaction((tx) => wipeTenantSessions(tx, name, generation));
        for (const [i, one] of sessions.entries()) {
          for (const key of keys[i]!) expect((await state.storage.get(key)) !== undefined).toBe(one.other || one.generation >= generation);
        }
      });
    }), propertyOptions);
  });

  it("a sweep removes expired chains and indexes every live legacy chain", async () => {
    await fc.assert(fc.asyncProperty(tenant, fc.array(session, { minLength: 1, maxLength: 20 }), async (name, sessions) => {
      const stub = (env as unknown as Env).AUTH.get((env as unknown as Env).AUTH.newUniqueId());
      await runInDurableObject(stub, async (_instance, state) => {
        for (const [i, one] of sessions.entries()) {
          const exp = one.expired ? 100 : 101;
          await state.storage.put({
            [`sat:a${i}`]: { tenant: name, exp, refreshHash: `r${i}`, wipeGeneration: one.generation },
            [`srt:r${i}`]: { tenant: name, exp, born: 1, accessHash: `a${i}`, wipeGeneration: one.generation },
          });
        }
        await state.storage.transaction((tx) => sweepSessions(tx, 100));
        for (const [i, one] of sessions.entries()) {
          expect((await state.storage.get(`sat:a${i}`)) !== undefined).toBe(!one.expired);
          expect((await state.storage.get(`srt:r${i}`)) !== undefined).toBe(!one.expired);
          expect((await state.storage.get(sessionIndexKey(name, `r${i}`))) !== undefined).toBe(!one.expired);
        }
      });
    }), propertyOptions);
  });

  it("resumes sweeps and isolates wipes across the 128-key and 256-record page boundaries", async () => {
    await fc.assert(fc.asyncProperty(tenant, fc.constantFrom(127, 128, 129, 255, 256, 257), fc.integer({ min: 0, max: 100 }), async (name, count, salt) => {
      const stub = (env as unknown as Env).AUTH.get((env as unknown as Env).AUTH.newUniqueId());
      await runInDurableObject(stub, async (_instance, state) => {
        const records: Record<string, unknown> = {};
        const wanted = new Map<string, boolean>();
        for (let i = 0; i < count; i++) {
          const owner = i % 3 === 0 ? name + ":other" : name;
          const generation = (i + salt) % 2;
          const exp = (i + salt) % 5 === 0 ? 100 : 101;
          records[`sat:a${i}`] = { tenant: owner, exp, refreshHash: `r${i}`, wipeGeneration: generation };
          records[`srt:r${i}`] = { tenant: owner, exp, born: 1, accessHash: `a${i}`, wipeGeneration: generation };
          for (const key of [`sat:a${i}`, `srt:r${i}`, sessionIndexKey(owner, `r${i}`)]) wanted.set(key, exp > 100 && (owner !== name || generation >= 1));
        }
        const entries = Object.entries(records);
        for (let i = 0; i < entries.length; i += 128) await state.storage.put(Object.fromEntries(entries.slice(i, i + 128)));
        let completed = false;
        let resumed = false;
        for (let page = 0; page < 10; page++) {
          await state.storage.transaction((tx) => sweepSessions(tx, 100));
          if ((await state.storage.get("session-sweep")) === undefined) { completed = true; break; }
          resumed = true;
        }
        expect(completed).toBe(true);
        expect(resumed).toBe(count >= 128);
        await state.storage.transaction((tx) => wipeTenantSessions(tx, name, 1));
        const keys = [...wanted.keys()];
        for (let i = 0; i < keys.length; i += 128) {
          const page = keys.slice(i, i + 128);
          const present = await state.storage.get(page);
          for (const key of page) expect(present.has(key), key).toBe(wanted.get(key));
        }
      });
    }), { ...propertyOptions, numRuns: propertyOptions.numRuns / 5 });
  });
});
