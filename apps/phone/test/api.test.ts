// The page's side of the API plugin (src/api.ts): the commands by the names its permission allows, the body sent as
// JSON text, every status read as an answer, and the plugin's two refusals, a malformed answer or a missing plugin read
// as `failed`. The rules themselves are the Swift side's (src-tauri/api/core, `swift test`).
import { describe, expect, it } from "vitest";
import { answered, phoneApi, type PluginCall } from "../src/api";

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
    expect(await api.signedIn()).toBe(false);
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
