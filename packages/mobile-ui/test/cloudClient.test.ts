// The shared cloud client (src/cloud/client.ts, item 341c) over a stand-in transport in both shapes: the web's (its fetch,
// with headers, cookies left to the browser) and the phone's (the plugin's status and body, a jar it can empty and ask
// about). Each call sends exactly the contract's body, reads answers field by field, and types answers and refusals the
// same on both; nothing an answer carries beyond the contract, a token above all, comes back to the caller.
import { describe, expect, it, vi } from "vitest";
import { cloudClient, webTransport, type CloudReply, type CloudRequest, type CloudTransport } from "../src";

const ORIGIN = "https://dev.manut.xyz";

type Answer = { status: number; body: unknown; retryAfter?: number } | { error: "offline" | "failed" };

/** The web's shape: the real `webTransport` over a stand-in fetch, which records what the browser would send. */
function webShape(answer: (request: CloudRequest) => Answer) {
  const sent: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    sent.push({ url, init: init ?? {} });
    const parsed = new URL(url);
    const query = Object.fromEntries(parsed.searchParams);
    const request: CloudRequest = {
      method: (init?.method ?? "GET") as CloudRequest["method"],
      path: parsed.pathname,
      ...(Object.keys(query).length ? { query } : {}),
      ...(init?.body ? { body: JSON.parse(String(init.body)) as unknown } : {}),
    };
    const reply = answer(request);
    if ("error" in reply) {
      if (reply.error === "offline") throw new TypeError("Failed to fetch");
      return new Response("<html>bad gateway</html>", { status: 502 });
    }
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (reply.retryAfter !== undefined) headers["retry-after"] = String(reply.retryAfter);
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers });
  });
  return { transport: webTransport({ origin: `${ORIGIN}/`, fetch }), sent, forgotten: () => 0 };
}

/** The phone's shape: what `phoneTransport` gives over the plugin, with no headers and a jar it can empty and ask about. */
function phoneShape(answer: (request: CloudRequest) => Answer, jar = { signedIn: true }) {
  let forgotten = 0;
  const sent: CloudRequest[] = [];
  const transport: CloudTransport = {
    send: async (request): Promise<CloudReply> => {
      sent.push(request);
      const reply = answer(request);
      if ("error" in reply) return reply;
      // The plugin hands the page no headers, so no `retry-after` reaches it.
      return { status: reply.status, body: reply.body };
    },
    forget: async () => {
      forgotten += 1;
      jar.signedIn = false;
      return true;
    },
    mayHaveSession: async () => jar.signedIn,
  };
  return { transport, sent, forgotten: () => forgotten };
}

const shapes = [
  ["the web", webShape],
  ["the phone", phoneShape],
] as const;

describe.each(shapes)("the cloud client over %s's transport", (_name, shape) => {
  it("asks for a code with exactly the address, and reads how long it works", async () => {
    const { transport } = shape(() => ({ status: 200, body: { sent: true, expiresIn: 600, resendIn: 60, extra: "x" } }));
    expect(await cloudClient(transport).requestCode("fon@example.com")).toEqual({ ok: true, value: { expiresIn: 600, resendIn: 60 } });
  });

  it("types a refusal of a code the same way, with its tries left", async () => {
    const wrong = shape(() => ({ status: 401, body: { error: "wrong_code", triesLeft: 2, accessToken: "mat1.secret" } }));
    expect(await cloudClient(wrong.transport).signIn("fon@example.com", "000000")).toEqual({
      ok: false,
      refusal: { kind: "refused", status: 401, code: "wrong_code", triesLeft: 2 },
    });
    const ended = shape(() => ({ status: 401, body: { error: "code_ended" } }));
    expect(await cloudClient(ended.transport).signIn("fon@example.com", "123456")).toEqual({
      ok: false,
      refusal: { kind: "refused", status: 401, code: "code_ended" },
    });
    const off = shape(() => ({ status: 400, body: { error: "email_not_configured" } }));
    expect(await cloudClient(off.transport).requestCode("fon@example.com")).toEqual({
      ok: false,
      refusal: { kind: "refused", status: 400, code: "email_not_configured" },
    });
    // A wait in the body is read on both; a refusal with no code is named by its status.
    const many = shape(() => ({ status: 429, body: { error: "too_many_codes", retryAfter: 120 } }));
    expect(await cloudClient(many.transport).requestCode("fon@example.com")).toMatchObject({ refusal: { code: "too_many_codes", retryAfter: 120 } });
    const bare = shape(() => ({ status: 503, body: {} }));
    expect(await cloudClient(bare.transport).signIn("a@b.c", "123456")).toMatchObject({ refusal: { code: "http_503" } });
  });

  it("signs in with exactly the address and the code", async () => {
    const seen: CloudRequest[] = [];
    const { transport } = shape((request) => {
      seen.push(request);
      return { status: 200, body: { signedIn: true } };
    });
    expect(await cloudClient(transport).signIn("fon@example.com", "123456")).toEqual({ ok: true, value: true });
    expect(seen).toEqual([{ method: "POST", path: "/v1/web/sign-in", body: { email: "fon@example.com", code: "123456" } }]);
  });

  it("reads the workspaces field by field, and signed out as a state", async () => {
    const shops = [
      { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-1", ready: true, token: "mos1.secret" },
      { id: "t_2", name: "Khao Soi", ownerName: "Lek", role: "helper", you: "", ready: false },
      { id: "t_3", name: "Odd", ownerName: "Dao", role: "manager", you: "x", ready: true },
      { id: "t_1", name: "Twice", ownerName: "Fon", role: "owner", you: "owner-1", ready: true },
    ];
    const listed = shape(() => ({ status: 200, body: { shops, session: { accessToken: "mat1.secret" } } }));
    const read = await cloudClient(listed.transport).workspaces();
    expect(read).toEqual({
      ok: true,
      value: {
        signedIn: true,
        workspaces: [
          { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-1", ready: true },
          { id: "t_2", name: "Khao Soi", ownerName: "Lek", role: "helper", you: null, ready: false },
        ],
      },
    });
    expect(JSON.stringify(read)).not.toContain("secret");
    const out = shape(() => ({ status: 401, body: { error: "signed_out", emailSignIn: false } }));
    expect(await cloudClient(out.transport).workspaces()).toEqual({ ok: true, value: { signedIn: false, emailSignIn: false } });
    const down = shape(() => ({ status: 503, body: { error: "shops_unavailable" } }));
    expect(await cloudClient(down.transport).workspaces()).toMatchObject({ ok: false, refusal: { kind: "refused", code: "shops_unavailable" } });
    const odd = shape(() => ({ status: 200, body: { nothing: true } }));
    expect(await cloudClient(odd.transport).workspaces()).toEqual({ ok: false, refusal: { kind: "failed" } });
  });

  it("says offline and failed alike on both", async () => {
    expect(await cloudClient(shape(() => ({ error: "offline" })).transport).signIn("a@b.c", "123456")).toEqual({ ok: false, refusal: { kind: "offline" } });
    expect(await cloudClient(shape(() => ({ error: "failed" })).transport).workspaces()).toEqual({ ok: false, refusal: { kind: "failed" } });
  });

  it("signs out on the server first, then forgets the device's session", async () => {
    const seen: CloudRequest[] = [];
    const s = shape((request) => {
      seen.push(request);
      return { status: 200, body: { signedOut: true, shopsEnded: 1 } };
    });
    expect(await cloudClient(s.transport).signOut()).toEqual({ ok: true, value: true });
    expect(seen).toEqual([{ method: "POST", path: "/v1/web/sign-out", body: {} }]);
  });

  it("shares a chat only through the server-held ask: exact bodies, answers read field by field (item 331f)", async () => {
    const thread = "cht-000000001-000-0000abcd";
    const link = { id: "chl-000000001-000-0000abcd", thread, title: "Our prices", includeDetails: false, by: "acct", createdAt: 1, expiresAt: 2,
      opens: 0, messages: 4 };
    const url = `https://web.manut.test/shared/${"S".repeat(43)}.${"k".repeat(32)}`;
    const request = { id: "6f1c2d3e-4a5b-4c6d-8e7f-001122334455", kind: "public_post", revision: 1, expiresAt: 600_000, extra: "x",
      detail: { action: "chat.link.create", threadId: thread, title: "Our prices", messages: 4, copiesNewest: 200,
        includeDetails: false, linkLastsMs: 604_800_000, tenant: "t_1" } };
    const seen: CloudRequest[] = [];
    const s = shape((r) => {
      seen.push(r);
      if (r.path === "/v1/web/chat-links/ask") return { status: 200, body: { request } };
      if (r.path === "/v1/web/chat-links/stop") return { status: 200, body: { id: link.id } };
      if (r.path === "/v1/web/chat-links") return { status: 200, body: { publishing: "on", links: [link] } };
      return { status: 200, body: { decision: { optionId: "share" }, link: { ...link, url } } };
    });
    const client = cloudClient(s.transport);
    expect(await client.chatLinkAsk("t_1", thread, false)).toEqual({ ok: true, value: { id: request.id, revision: 1, expiresAt: 600_000,
      thread, title: "Our prices", messages: 4, copiesNewest: 200, includeDetails: false, linkLastsMs: 604_800_000 } });
    const made = await client.chatLinkDecide({ workspace: "t_1", approval: request.id, seenRevision: 1, approve: true });
    expect(made).toEqual({ ok: true, value: { shared: true, url, link: { id: link.id, thread, title: "Our prices", includeDetails: false,
      createdAt: 1, expiresAt: 2, opens: 0, messages: 4 } } });
    expect(await client.chatLinks("t_1")).toMatchObject({ ok: true, value: { publishing: "on", links: [{ id: link.id }] } });
    expect(await client.chatLinkStop("t_1", link.id)).toEqual({ ok: true, value: { id: link.id } });
    expect(seen).toEqual([
      { method: "POST", path: "/v1/web/chat-links/ask", body: { shop: "t_1", thread, includeDetails: false } },
      { method: "POST", path: "/v1/web/chat-links/ask/decision", body: { shop: "t_1", approval: request.id, seenRevision: 1, approve: true } },
      { method: "GET", path: "/v1/web/chat-links", query: { shop: "t_1" } },
      { method: "POST", path: "/v1/web/chat-links/stop", body: { shop: "t_1", id: link.id } },
    ]);
  });

  it("refuses a share ask for another conversation or details choice, a link address off /shared/, and a list it cannot read whole", async () => {
    const thread = "cht-000000001-000-0000abcd";
    const request = { id: "a1", kind: "public_post", revision: 1, expiresAt: 1, detail: { action: "chat.link.create", threadId: thread,
      title: "T", messages: 1, copiesNewest: 200, includeDetails: true, linkLastsMs: 1 } };
    const asked = shape(() => ({ status: 200, body: { request } }));
    expect(await cloudClient(asked.transport).chatLinkAsk("t_1", thread, false)).toEqual({ ok: false, refusal: { kind: "failed" } });
    expect(await cloudClient(asked.transport).chatLinkAsk("t_1", "cht-other", true)).toEqual({ ok: false, refusal: { kind: "failed" } });
    const other = shape(() => ({ status: 200, body: { request: { ...request, kind: "command" } } }));
    expect(await cloudClient(other.transport).chatLinkAsk("t_1", thread, true)).toEqual({ ok: false, refusal: { kind: "failed" } });
    const link = { id: "l", thread, title: "T", includeDetails: false, createdAt: 1, expiresAt: 2, opens: 0, messages: 1 };
    const odd = shape(() => ({ status: 200, body: { decision: {}, link: { ...link, url: "javascript:alert(1)" } } }));
    expect(await cloudClient(odd.transport).chatLinkDecide({ workspace: "t_1", approval: "a1", seenRevision: 1, approve: true }))
      .toEqual({ ok: false, refusal: { kind: "failed" } });
    const half = shape(() => ({ status: 200, body: { publishing: "on", links: [link, { ...link, opens: "1" }] } }));
    expect(await cloudClient(half.transport).chatLinks("t_1")).toEqual({ ok: false, refusal: { kind: "failed" } });
  });

  it("says a no made nothing, and a replayed answer names the link an earlier yes made", async () => {
    const kept = shape(() => ({ status: 200, body: { decision: { optionId: "keep" } } }));
    expect(await cloudClient(kept.transport).chatLinkDecide({ workspace: "t_1", approval: "a1", seenRevision: 1, approve: false }))
      .toEqual({ ok: true, value: { shared: false } });
    const replay = shape(() => ({ status: 409, body: { error: "already_decided", linkId: "chl-1" } }));
    expect(await cloudClient(replay.transport).chatLinkDecide({ workspace: "t_1", approval: "a1", seenRevision: 1, approve: true }))
      .toEqual({ ok: false, refusal: { kind: "refused", status: 409, code: "already_decided", linkId: "chl-1" } });
    // Item 331g: the chat changed after the ask, so the yes shared nothing. A refusal, not a lost answer: ask again.
    const changed = shape(() => ({ status: 409, body: { error: "thread_changed" } }));
    expect(await cloudClient(changed.transport).chatLinkDecide({ workspace: "t_1", approval: "a1", seenRevision: 1, approve: true }))
      .toEqual({ ok: false, refusal: { kind: "refused", status: 409, code: "thread_changed" } });
    const helper = shape(() => ({ status: 403, body: { error: "not_yours" } }));
    expect(await cloudClient(helper.transport).chatLinkAsk("t_1", "cht-1", false))
      .toEqual({ ok: false, refusal: { kind: "refused", status: 403, code: "not_yours" } });
  });

  it("passes the approvals' answers on as they came, with the workspace as the contract's `shop`", async () => {
    const seen: CloudRequest[] = [];
    const s = shape((request) => {
      seen.push(request);
      return { status: 409, body: { error: "already_decided" } };
    });
    const client = cloudClient(s.transport);
    expect(await client.approvals("t_1", "open")).toEqual({ ok: true, value: { status: 409, body: { error: "already_decided" } } });
    await client.decide({ workspace: "t_1", requestId: "a/1", optionId: "approve", seenRevision: 3 });
    expect(seen).toEqual([
      { method: "GET", path: "/v1/web/approvals", query: { shop: "t_1", state: "open" } },
      { method: "POST", path: "/v1/web/approvals/a%2F1/decision", body: { shop: "t_1", optionId: "approve", seenRevision: 3 } },
    ]);
  });
});

describe("the web's transport", () => {
  it("sends a web route with this origin's cookies and the app's header, and the open route with neither", async () => {
    const { transport, sent } = webShape(() => ({ status: 200, body: { sent: true, expiresIn: 600, resendIn: 60 } }));
    const client = cloudClient(transport);
    await client.requestCode("fon@example.com");
    await client.signIn("fon@example.com", "123456");
    await client.approvals("t_1", "recent");
    const [code, signIn, approvals] = sent;
    expect(code!.url).toBe(`${ORIGIN}/v1/auth/email/code`);
    expect(code!.init.credentials).toBe("omit");
    expect(code!.init.headers).not.toHaveProperty("x-manut-web");
    expect(signIn!.url).toBe(`${ORIGIN}/v1/web/sign-in`);
    expect(signIn!.init.credentials).toBe("same-origin");
    expect(signIn!.init.headers).toMatchObject({ "x-manut-web": "1", "content-type": "application/json" });
    expect(approvals!.url).toBe(`${ORIGIN}/v1/web/approvals?shop=t_1&state=recent`);
    expect(approvals!.init.body).toBeUndefined();
    for (const { init } of sent) {
      expect(Object.keys(init.headers as Record<string, string>).map((h) => h.toLowerCase())).not.toContain("authorization");
    }
  });

  it("reads the retry-after header's wait when the body names none", async () => {
    const { transport } = webShape(() => ({ status: 429, body: { error: "rate_limited" }, retryAfter: 30 }));
    expect(await cloudClient(transport).requestCode("a@b.c")).toMatchObject({ refusal: { code: "rate_limited", retryAfter: 30 } });
  });

  it("forgets nothing of its own: the server's sign-out answer clears the cookies", async () => {
    expect(await webTransport({ origin: ORIGIN, fetch: vi.fn() }).forget()).toBe(true);
  });

  it("strips trailing slashes in linear time without regex backtracking (CodeQL #69)", async () => {
    const capture = async (origin: string): Promise<string> => {
      let seenUrl = "";
      const fetch = vi.fn(async (input: RequestInfo | URL) => {
        seenUrl = String(input);
        return new Response(JSON.stringify({ sent: true, expiresIn: 600, resendIn: 60 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });
      await cloudClient(webTransport({ origin, fetch })).requestCode("fon@example.com");
      return seenUrl;
    };

    expect(await capture("")).toBe("/v1/auth/email/code");
    expect(await capture("/")).toBe("/v1/auth/email/code");
    expect(await capture("///")).toBe("/v1/auth/email/code");
    expect(await capture(ORIGIN)).toBe(`${ORIGIN}/v1/auth/email/code`);
    expect(await capture(`${ORIGIN}/`)).toBe(`${ORIGIN}/v1/auth/email/code`);
    expect(await capture(`${ORIGIN}///`)).toBe(`${ORIGIN}/v1/auth/email/code`);
    expect(await capture(`${ORIGIN}/base//`)).toBe(`${ORIGIN}/base/v1/auth/email/code`);

    // Compare interleaved 12,500-slash vs 50,000-slash rounds (4x size) so linear work grows ~4x while quadratic `/\/+$/`
    // backtracking grows ~16x without relying on a load-sensitive absolute millisecond gate.
    const smallN = 12_500;
    const largeN = smallN * 4;
    const smallTrailing = `${ORIGIN}${"/".repeat(smallN)}`;
    const smallNonTrailing = `${ORIGIN}/${"/".repeat(smallN)}x`;
    const largeTrailing = `${ORIGIN}${"/".repeat(largeN)}`;
    const largeNonTrailing = `${ORIGIN}/${"/".repeat(largeN)}x`;
    const noopFetch = vi.fn();
    const timePair = (trailing: string, nonTrailing: string): number => {
      const started = performance.now();
      webTransport({ origin: trailing, fetch: noopFetch });
      webTransport({ origin: nonTrailing, fetch: noopFetch });
      return performance.now() - started;
    };

    timePair(smallTrailing, smallNonTrailing);
    let small = Infinity;
    let large = Infinity;
    for (let round = 0; round < 5; round += 1) {
      small = Math.min(small, timePair(smallTrailing, smallNonTrailing));
      large = Math.min(large, timePair(largeTrailing, largeNonTrailing));
    }

    // Clamp `small` to 1 ms so sub-millisecond clock readings do not inflate the ratio on fast machines.
    expect(large / Math.max(small, 1)).toBeLessThan(10);
    expect(await capture(largeTrailing)).toBe(`${ORIGIN}/v1/auth/email/code`);
    expect(await capture(largeNonTrailing)).toBe(`${largeNonTrailing}/v1/auth/email/code`);
  });
});

describe("the phone's transport", () => {
  it("sends nothing while the jar holds no sign-in", async () => {
    const s = phoneShape(() => ({ status: 200, body: { shops: [] } }), { signedIn: false });
    expect(await cloudClient(s.transport).workspaces()).toEqual({ ok: true, value: { signedIn: false, emailSignIn: true } });
    expect(s.sent).toEqual([]);
  });

  it("empties the jar after the server's sign-out, and after an answer that the server holds no session either", async () => {
    const s = phoneShape(() => ({ status: 200, body: { signedOut: true } }));
    await cloudClient(s.transport).signOut();
    expect(s.forgotten()).toBe(1);
    const gone = phoneShape(() => ({ status: 401, body: { error: "signed_out" } }));
    expect(await cloudClient(gone.transport).signOut()).toEqual({ ok: true, value: true });
    expect(gone.forgotten()).toBe(1);
  });

  it("keeps the jar when the server could not be reached or refused, so the person can try again", async () => {
    for (const reply of [{ error: "offline" }, { error: "failed" }, { status: 503, body: { error: "auth_unavailable" } }] as const) {
      const s = phoneShape(() => reply);
      const result = await cloudClient(s.transport).signOut();
      expect(result.ok).toBe(false);
      expect(s.forgotten()).toBe(0);
    }
  });

  it("retries forgetting a session the server ended but the device kept, once, and never after a new sign-in (crfh)", async () => {
    let forgets = 0;
    let works = false;
    const t: CloudTransport = { send: async () => ({ status: 200, body: {} }), forget: async () => (++forgets, works) };
    const client = cloudClient(t);
    expect(await client.retryForget()).toBe(true);
    expect(forgets).toBe(0);
    await client.signOut();
    expect(await client.retryForget()).toBe(false);
    works = true;
    expect(await client.retryForget()).toBe(true);
    const done = forgets;
    expect(await client.retryForget()).toBe(true);
    expect(forgets).toBe(done);
    // A sign-in replaces the session left behind, so forgetting it later would end the new one.
    works = false;
    await client.signOut();
    await client.signIn("a@b.co", "123456");
    expect(await client.retryForget()).toBe(true);
    expect(forgets).toBe(done + 1);
  });

  it("drops a retry that settles false after a sign-in replaced the session, so it never re-arms a forget (crfh)", async () => {
    const pending: Array<(forgotten: boolean) => void> = [];
    let forgets = 0;
    let first = true;
    const t: CloudTransport = {
      send: async () => ({ status: 200, body: {} }),
      forget: () => {
        forgets += 1;
        if (first) {
          first = false;
          return Promise.resolve(false);
        }
        return new Promise<boolean>((resolve) => pending.push(resolve));
      },
    };
    const client = cloudClient(t);
    await client.signOut();
    const stale = client.retryForget();
    await client.signIn("a@b.co", "123456");
    pending[0]!(false);
    expect(await stale).toBe(false);
    const seen = forgets;
    expect(await client.retryForget()).toBe(true);
    expect(forgets).toBe(seen);
  });

  it("says failed when the jar could not be emptied, or a transport throws", async () => {
    const stuck: CloudTransport = { send: async () => ({ status: 200, body: {} }), forget: async () => false };
    expect(await cloudClient(stuck).signOut()).toEqual({ ok: false, refusal: { kind: "failed", sessionEnded: true } });
    const thrown: CloudTransport = { send: () => Promise.reject(new Error("boom at https://x")), forget: () => Promise.reject(new Error("x")) };
    expect(await cloudClient(thrown).workspaces()).toEqual({ ok: false, refusal: { kind: "failed" } });
  });

  it("aligns workspace IDs with the chat-link grammar and propagates too_large refusals", async () => {
    const dotted = { id: "legacy.one", name: "Legacy", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
    const maxLen = { id: "w".repeat(128), name: "Long", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
    const tooLong = { id: "w".repeat(129), name: "Too Long", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
    const badChars = { id: "bad/id with space", name: "Bad", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
    const listed = phoneShape(() => ({ status: 200, body: { shops: [dotted, maxLen, tooLong, badChars] } }));
    const got = await cloudClient(listed.transport).workspaces();
    expect(got).toEqual({
      ok: true,
      value: {
        signedIn: true,
        workspaces: [
          { id: "legacy.one", name: "Legacy", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
          { id: "w".repeat(128), name: "Long", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        ],
      },
    });

    const tooLargeTransport: CloudTransport = {
      send: async () => ({ error: "too_large" }),
      forget: async () => true,
      mayHaveSession: async () => true,
    };
    expect(await cloudClient(tooLargeTransport).webShop({ workspace: "legacy.one", route: "GET /v1/web/tenant/export" })).toEqual({
      ok: false,
      refusal: { kind: "failed", tooLarge: true },
    });
  });
});
