// Negative security regression tests for the external URL allowlist (`openExternal.ts`) and prototype-safe key helpers (`safeKey.ts`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { isAllowedExternalUrl, openExternal } from "./openExternal";
import { isSafeKey, ownOf } from "./safeKey";

describe("isAllowedExternalUrl & openExternal", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      globalThis.window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  it("allows thread deep links and credential-free http(s) URLs", () => {
    for (const url of [
      "https://github.com/mygogocash/manut-ai/pull/779",
      "http://127.0.0.1:3000/preview",
      "slack://channel?team=T123&id=C456",
      "https://app.slack.com/client/T123/C456",
      "https://discord.com/channels/111/222",
      "discord://discord.com/channels/111/222",
      "https://t.me/manut_channel/42",
    ]) {
      expect(isAllowedExternalUrl(url), url).toBe(true);
    }
  });

  it("rejects dangerous schemes, protocol-relative URLs, embedded credentials, backslashes, and control characters", async () => {
    const open = vi.fn();
    globalThis.window = { open } as unknown as Window & typeof globalThis;

    const blocked = [
      "",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "java\tscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "blob:https://example.com/123",
      "//evil.example/phish",
      "https://github.com@evil.example/pull/1",
      "https://user:pass@example.com/",
      "https://example.com\\evil.example",
      "https://example.com/path with space",
      "https://example.com/\nheader",
      "https://example.com/\u0000null",
      "https://",
      "slack://open?team=T1",
      "discord://evil.example/channels/1/2",
    ];
    for (const url of blocked) {
      expect(isAllowedExternalUrl(url), url).toBe(false);
      await expect(openExternal(url), url).rejects.toThrow("not a thread or web link");
    }
    expect(open).not.toHaveBeenCalled();
  });

  it("opens allowed URLs in a browser build with noopener,noreferrer", async () => {
    const open = vi.fn();
    globalThis.window = { open } as unknown as Window & typeof globalThis;
    await openExternal("https://example.com/docs");
    expect(open).toHaveBeenCalledWith("https://example.com/docs", "_blank", "noopener,noreferrer");
  });
});

describe("safeKey helpers", () => {
  it("rejects empty and __proto__ keys, never walks Object.prototype, and allows legitimate own keys named prototype", () => {
    expect(isSafeKey("")).toBe(false);
    expect(isSafeKey("__proto__")).toBe(false);
    expect(isSafeKey("buddy")).toBe(true);
    expect(isSafeKey("prototype")).toBe(true);
    expect(isSafeKey("constructor")).toBe(true);

    const dict: Record<string, string> = { buddy: "ok" };
    expect(ownOf(dict, "buddy")).toBe("ok");
    expect(ownOf(dict, "toString")).toBeUndefined();
    expect(ownOf(dict, "constructor")).toBeUndefined();
    expect(ownOf(dict, "prototype")).toBeUndefined();
    expect(ownOf(dict, "__proto__")).toBeUndefined();
    expect(ownOf(dict, "valueOf")).toBeUndefined();

    const withProtoBot: Record<string, string> = { prototype: "draft" };
    expect(ownOf(withProtoBot, "prototype")).toBe("draft");
  });
});
