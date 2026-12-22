// The page's side of the API plugin (src/api.ts): the commands by the names its permission allows, the body sent as
// JSON text, every status read as an answer, and the plugin's two refusals, a malformed answer or a missing plugin read
// as `failed`. The rules themselves are the Swift side's (src-tauri/api/core, `swift test`).
import { describe, expect, it } from "vitest";
import { cloudClient, companionApi, openCompanion, sendToCompanion } from "@manut/mobile-ui";
import { answered, phoneApi, phoneTransport, type PluginCall } from "../src/api";

function plugin(answer: (command: string, args?: Record<string, unknown>) => unknown) {
  const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];
  const call: PluginCall = async (command, args) => {
    calls.push({ command, args });
    return answer(command, args);
  };
  return { calls, api: phoneApi(call) };
}

describe("the phone's pipe to the API", () => {
  it("sends a method, a path and the body as JSON, and nothing else", async () => {
    const { calls, api } = plugin(() => ({ status: 200, body: "{\"ok\":true}" }));
    const result = await api.request("POST", "/v1/web/sign-in", { email: "a@b.c", code: "123456" });
    expect(result).toEqual({ status: 200, body: "{\"ok\":true}" });
    expect(calls).toEqual([
      { command: "plugin:manut-api|request", args: { method: "POST", path: "/v1/web/sign-in", body: "{\"email\":\"a@b.c\",\"code\":\"123456\"}" } },
    ]);
  });

  it("sends no body on a read", async () => {
    const { calls, api } = plugin(() => ({ status: 200, body: "{}" }));
    await api.request("GET", "/v1/web/approvals?shop=t_1&state=waiting");
    expect(calls[0]?.args).toEqual({ method: "GET", path: "/v1/web/approvals?shop=t_1&state=waiting" });
  });

  it("answers failed, and calls no plugin, for a body that cannot be JSON", async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    for (const body of [{ value: 1n }, circular, () => 1, Symbol("x")]) {
      const { calls, api } = plugin(() => ({ status: 200, body: "{}" }));
      expect(await api.request("POST", "/v1/web/shops", body)).toEqual({ error: "failed" });
      expect(calls).toEqual([]);
    }
  });

  it("reads every status as an answer", async () => {
    const { api } = plugin(() => ({ status: 401, body: "{\"error\":\"signed_out\"}" }));
    const result = await api.request("POST", "/v1/web/shops", {});
    expect(answered(result)).toBe(true);
    expect(result).toEqual({ status: 401, body: "{\"error\":\"signed_out\"}" });
  });

  it("passes on the plugin's two refusals and nothing of its own words", async () => {
    expect(await plugin(() => ({ error: "offline" })).api.request("GET", "/v1/health")).toEqual({ error: "offline" });
    expect(await plugin(() => ({ error: "failed" })).api.request("GET", "/v1/health")).toEqual({ error: "failed" });
    expect(await plugin(() => ({ error: "The Internet connection appears to be offline." })).api.request("GET", "/v1/health"))
      .toEqual({ error: "failed" });
  });

  it("reads a malformed answer as failed", async () => {
    for (const bad of [null, "200", { status: "200", body: "" }, { status: 200 }, { status: 99, body: "" },
      { status: 200.5, body: "" }, { status: 600, body: "" }, { status: 200, body: {} }]) {
      const result = await plugin(() => bad).api.request("GET", "/v1/health");
      expect(result, JSON.stringify(bad)).toEqual({ error: "failed" });
      expect(answered(result)).toBe(false);
    }
  });

  it("reads a missing plugin as failed, as in a browser preview", async () => {
    const api = phoneApi(async () => {
      throw new Error("plugin manut-api not found");
    });
    expect(await api.request("GET", "/v1/health")).toEqual({ error: "failed" });
    // A jar that could not be asked is unknown, not empty: the client asks the server instead of ending the session.
    await expect(api.signedIn()).rejects.toThrow();
    expect(await api.clear()).toBe(false);
  });

  it("clears the jar and says whether it did", async () => {
    const { calls, api } = plugin(() => undefined);
    expect(await api.clear()).toBe(true);
    expect(calls).toEqual([{ command: "plugin:manut-api|clear", args: undefined }]);
  });

  it("learns whether there is a sign-in and nothing more", async () => {
    const yes = plugin(() => ({ signedIn: true }));
    expect(await yes.api.signedIn()).toBe(true);
    expect(yes.calls[0]?.command).toBe("plugin:manut-api|signed_in");
    expect(await plugin(() => ({ signedIn: "yes" })).api.signedIn()).toBe(false);
    expect(await plugin(() => ({})).api.signedIn()).toBe(false);
  });

  it("uses Tauri's invoke by default", async () => {
    const internals = window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string, args: unknown) => Promise<unknown> } };
    const heard: string[] = [];
    internals.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        heard.push(cmd);
        return { signedIn: true };
      },
    };
    try {
      expect(await phoneApi().signedIn()).toBe(true);
      expect(heard).toEqual(["plugin:manut-api|signed_in"]);
    } finally {
      delete internals.__TAURI_INTERNALS__;
    }
  });
});

describe("the phone's cloud transport", () => {
  it("puts a read's query on its path, sends a body only where there is one, and reads the answer as JSON", async () => {
    const { calls, api } = plugin(() => ({ status: 200, body: "{\"state\":\"open\",\"approvals\":[]}" }));
    const transport = phoneTransport(api);
    expect(await transport.send({ method: "GET", path: "/v1/web/approvals", query: { shop: "t_1", state: "open" } }))
      .toEqual({ status: 200, body: { state: "open", approvals: [] } });
    // A query on anything but a read is not sent: the plugin would refuse it.
    await transport.send({ method: "POST", path: "/v1/web/shops", query: { shop: "t_1" }, body: {} });
    expect(calls.map((c) => c.args)).toEqual([
      { method: "GET", path: "/v1/web/approvals?shop=t_1&state=open" },
      { method: "POST", path: "/v1/web/shops", body: "{}" },
    ]);
  });

  it("reads an answer that is not JSON as failed, and passes on the plugin's refusals", async () => {
    expect(await phoneTransport(plugin(() => ({ status: 502, body: "<html>" })).api).send({ method: "POST", path: "/v1/web/shops" }))
      .toEqual({ error: "failed" });
    expect(await phoneTransport(plugin(() => ({ error: "offline" })).api).send({ method: "POST", path: "/v1/web/shops" }))
      .toEqual({ error: "offline" });
    expect(await phoneTransport(plugin(() => ({ error: "too_large" })).api).send({ method: "GET", path: "/v1/web/tenant/export" }))
      .toEqual({ error: "too_large" });
  });

  it("forgets the session by emptying the jar, and asks the jar whether it may hold one", async () => {
    const { calls, api } = plugin((command) => (command.endsWith("signed_in") ? { signedIn: false } : undefined));
    const transport = phoneTransport(api);
    expect(await transport.mayHaveSession?.()).toBe(false);
    expect(await transport.forget()).toBe(true);
    expect(calls.map((c) => c.command)).toEqual(["plugin:manut-api|signed_in", "plugin:manut-api|clear"]);
  });

  it("signs in and out through the shared client with no cookie or token in any call, and empties the jar last", async () => {
    let signedIn = false;
    const { calls, api } = plugin((command, args) => {
      if (command.endsWith("signed_in")) return { signedIn };
      if (command.endsWith("clear")) {
        signedIn = false;
        return undefined;
      }
      // The plugin keeps the cookies, so what comes back is a status and a body only.
      switch (args?.path) {
        case "/v1/auth/email/code":
          return { status: 200, body: "{\"sent\":true,\"expiresIn\":600,\"resendIn\":60}" };
        case "/v1/web/sign-in":
          signedIn = true;
          return { status: 200, body: "{\"signedIn\":true}" };
        case "/v1/web/shops":
          return { status: 200, body: "{\"shops\":[{\"id\":\"t_1\",\"name\":\"Northlight Studio\",\"ownerName\":\"Fon\",\"role\":\"owner\",\"you\":\"o\",\"ready\":true}]}" };
        case "/v1/web/sign-out":
          return { status: 200, body: "{\"signedOut\":true,\"shopsEnded\":1}" };
        default:
          return { error: "failed" };
      }
    });
    const client = cloudClient(phoneTransport(api));
    expect(await client.workspaces()).toEqual({ ok: true, value: { signedIn: false, emailSignIn: true } });
    expect(await client.requestCode("fon@example.com")).toMatchObject({ ok: true });
    expect(await client.signIn("fon@example.com", "123456")).toEqual({ ok: true, value: true });
    expect(await client.workspaces()).toMatchObject({ ok: true, value: { signedIn: true, workspaces: [{ id: "t_1" }] } });
    expect(await client.signOut()).toEqual({ ok: true, value: true });
    expect(signedIn).toBe(false);
    expect(calls.map((c) => `${c.command} ${String(c.args?.path ?? "")}`.trim())).toEqual([
      "plugin:manut-api|signed_in",
      "plugin:manut-api|request /v1/auth/email/code",
      "plugin:manut-api|request /v1/web/sign-in",
      "plugin:manut-api|signed_in",
      "plugin:manut-api|request /v1/web/shops",
      "plugin:manut-api|request /v1/web/sign-out",
      "plugin:manut-api|clear",
    ]);
    // The page names a method, a path and a body; never a header, a host, a cookie or a token.
    for (const { args } of calls) {
      for (const key of Object.keys(args ?? {})) expect(["method", "path", "body"]).toContain(key);
      expect(JSON.stringify(args ?? {})).not.toMatch(/cookie|token|__Host|https?:/i);
    }
  });

  it("delivers a delayed companion send response through phoneTransport without timing out prematurely", async () => {
    const api = companionApi(cloudClient(phoneTransport(plugin(async (_command, args) => {
      if (args?.path === "/v1/web/chat/companion?shop=t_1") {
        return { status: 200, body: JSON.stringify({ current: { id: "cmp-1", segment: 1 }, earlier: [] }) };
      }
      if (args?.path === "/v1/web/chat/threads/cmp-1?shop=t_1&limit=30") {
        return { status: 200, body: JSON.stringify({ messages: [], next: null }) };
      }
      if (args?.path === "/v1/web/chat/messages") {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return {
          status: 200,
          body: JSON.stringify({
            thread: { id: "cmp-1", segment: 1 },
            message: { id: "m1", from: "owner", text: "Hi Manut", at: "2026-12-07T10:00:00Z" },
            answer: { id: "m2", from: "buddy", text: "Delayed answer", at: "2026-12-07T10:01:00Z" },
          }),
        };
      }
      return { status: 200, body: "{}" };
    }).api)));
    const opened = await openCompanion(api, "t_1");
    if (!opened.ok) throw new Error(opened.why);
    const sent = await sendToCompanion(api, "t_1", "Hi Manut", opened.value);
    if (!sent.ok) throw new Error(sent.why);
    expect(sent.value.messages.map((m) => m.text)).toEqual(["Hi Manut", "Delayed answer"]);
  });
});
