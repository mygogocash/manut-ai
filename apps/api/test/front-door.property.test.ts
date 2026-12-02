import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import worker, { type Env } from "../src/index";
import { relaySourceGroup } from "../src/relay";
import { testWorker } from "../src/test-origin";
import { readBodyBytes } from "../src/body";
import { ALL_DAILY_CODES, SOURCE_DAILY_CODES, countCodeDay, readCodeDay } from "../src/email-code";
import { sessionOpenRefusal } from "../src/session-limits";

const word = fc.array(fc.constantFrom(...Array.from("abcdefghijklmnopqrstuvwxyz0123456789")), { minLength: 1, maxLength: 20 }).map((s) => s.join(""));
const hextets = fc.tuple(...Array.from({ length: 4 }, () => fc.integer({ min: 0, max: 0xffff })));

describe("front door security properties (items 41, 42 and 143)", () => {
  it("rotating any IPv6 host bits stays in one /64 bucket", () => {
    fc.assert(fc.property(hextets, hextets, hextets, (prefix, left, right) => {
      const address = (suffix: number[]) => [...prefix, ...suffix].map((n) => n.toString(16).padStart(4, "0")).join(":");
      const group = relaySourceGroup(address(left));
      expect(group).not.toBeNull();
      expect(group).toBe(relaySourceGroup(address(right).toUpperCase()));
      expect(group).toMatch(/::\/64$/);
    }), propertyOptions);
  });

  it("IPv4, mapped IPv6 and zero-padded IPv4 share the same bucket", () => {
    fc.assert(fc.property(fc.tuple(...Array.from({ length: 4 }, () => fc.integer({ min: 0, max: 255 }))), (parts) => {
      const address = parts.join(".");
      expect(relaySourceGroup(`::ffff:${address}`)).toBe(address);
      expect(relaySourceGroup(parts.map((n) => String(n).padStart(3, "0")).join("."))).toBe(address);
    }), propertyOptions);
  });

  it("test credentials are enabled only for the exact HTTPS .test origin", () => {
    fc.assert(fc.property(word, (host) => {
      expect(testWorker({ PUBLIC_API_ORIGIN: `https://${host}.test` })).toBe(true);
      for (const origin of [`http://${host}.test`, `https://${host}.test/`, `https://${host}.test:443`, `https://${host}.test.evil.example`, `https://${host}.test@evil.example`, `https://${host}.test?x=1`, `https://${host}.test#x`, `https://${host}.example`]) {
        expect(testWorker({ PUBLIC_API_ORIGIN: origin }), origin).toBe(false);
      }
    }), propertyOptions);
  });

  it("non-JSON content types refuse before reading any generated body", async () => {
    const routes = ["/v1/auth/email/code", "/v1/auth/exchange", "/v1/auth/refresh", "/v1/web/sign-in", "/v1/web/shops", "/v1/shops/new", "/v1/people/accept", "/v1/approvals/req-1/decision", "/v1/outposts/register", "/v1/routines", "/v1/chat/messages", "/v1/chat/threads/remove", "/v1/admin/flags", "/v1/consent/cloud", "/v1/tasks"];
    await fc.assert(fc.asyncProperty(fc.constantFrom("POST", "PUT", "PATCH"), fc.constantFrom(...routes), word, fc.string({ maxLength: 100 }), async (method, path, suffix, body) => {
      let read = 0;
      const request = new Request(`https://api.manut.test${path}`, {
        method, headers: { "content-type": `text/${suffix};charset=UTF-8`, "cf-connecting-ip": "192.0.2.178" },
        body: new ReadableStream({ pull(controller) { read++; controller.enqueue(new TextEncoder().encode(body)); controller.close(); } }, { highWaterMark: 0 }),
      });
      const context = createExecutionContext();
      const response = await worker.fetch(request, env as unknown as Env, context);
      await waitOnExecutionContext(context);
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({ error: "json_required" });
      expect(read).toBe(0);
    }), propertyOptions);
  });

  it("the streamed byte cap holds for any chunk boundaries, including empty chunks", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.uint8Array({ maxLength: 40 }), { maxLength: 20 }), fc.integer({ min: 0, max: 256 }), async (chunks, limit) => {
      let at = 0;
      const request = new Request("https://api.manut.test/v1/tasks", { method: "POST", body: new ReadableStream({
        pull(controller) { if (at < chunks.length) controller.enqueue(chunks[at++]!); else controller.close(); },
      }) });
      const result = await readBodyBytes(request, limit);
      const expected = chunks.flatMap((chunk) => [...chunk]);
      expect(result.ok).toBe(expected.length <= limit);
      if (result.ok) expect([...new Uint8Array(result.value)]).toEqual(expected);
      else expect(result).toEqual({ ok: false, status: 413, error: "body_too_large" });
    }), propertyOptions);
  });

  it("the global and source email caps hold under arbitrary source order", () => {
    // Asks run past the day's cap, and about half of them come from one busy source, so the property meets both limits, a
    // source's own twenty and the day's fifty. Spread evenly over 30 sources, none would reach its twenty before the day
    // reached its fifty.
    const source = fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 29 }));
    fc.assert(fc.property(fc.array(source, { minLength: ALL_DAILY_CODES + 10, maxLength: ALL_DAILY_CODES + 80 }), (sources) => {
      const now = 1_790_000_000;
      let today = readCodeDay(undefined, now);
      const counts = new Map<string, number>();
      let sent = 0;
      for (const source of sources) {
        const tag = String(source).padStart(43, "A");
        const previous = counts.get(tag) ?? 0;
        const result = countCodeDay(today, tag, now);
        expect(result.ok).toBe(sent < ALL_DAILY_CODES && previous < SOURCE_DAILY_CODES);
        if (result.ok) { today = result.today; sent++; counts.set(tag, previous + 1); }
        expect(today.sent).toBe(sent);
        expect(sent).toBeLessThanOrEqual(ALL_DAILY_CODES);
        expect(today.from[tag] ?? 0).toBeLessThanOrEqual(SOURCE_DAILY_CODES);
      }
    }), propertyOptions);
  });

  it("shop sessions fail closed for every malformed or unavailable limiter result", async () => {
    await fc.assert(fc.asyncProperty(word, fc.jsonValue().filter((value) => value !== true), async (subject, success) => {
      const binding = { limit: async ({ key }: { key: string }) => { expect(key).toBe(subject); return { success }; } } as unknown as RateLimit;
      const refused = await sessionOpenRefusal({ SHOP_SESSION_LIMITER: binding }, subject);
      expect(refused?.status).toBe(success === false ? 429 : 503);
      expect((await sessionOpenRefusal({}, subject))?.status).toBe(503);
      expect((await sessionOpenRefusal({ SHOP_SESSION_LIMITER: { limit: async () => { throw new Error("fixture-unavailable"); } } }, subject))?.status).toBe(503);
    }), propertyOptions);
  });
});
