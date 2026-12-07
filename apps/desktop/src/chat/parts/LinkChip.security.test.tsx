// @vitest-environment jsdom
// Security regression tests for LinkChip (chat/parts/LinkChip.tsx): dangerous URL schemes and credential-bearing URLs must
// render as inert text (never `<a href>`), Slack/Discord channel label lookups must never return `Object.prototype` methods,
// and transitioning a focused chip from allowed to disallowed recovers focus instead of dropping it to document.body.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LinkChip } from "./LinkChip";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("LinkChip security boundaries", () => {
  it("renders dangerous schemes and credential-bearing URLs as plain text with no clickable anchor", () => {
    const badUrls = [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "vbscript:msgbox(1)",
      "https://github.com@evil.example/org/repo/pull/1",
      "https://user:secret@example.com/page",
      "not a url",
    ];
    for (const url of badUrls) {
      const html = renderToString(<LinkChip url={url}>Click me</LinkChip>);
      expect(html, url).toContain('data-testid="link-unsafe"');
      expect(html, url).not.toContain("<a ");
      expect(html, url).not.toContain("href=");
      expect(html, url).toContain("Click me");
    }
  });

  it("still renders safe http(s) links as clickable noreferrer chips", () => {
    const html = renderToString(<LinkChip url="https://github.com/mygogocash/manut-ai/pull/779" />);
    expect(html).toContain("<a ");
    expect(html).toContain('href="https://github.com/mygogocash/manut-ai/pull/779"');
    expect(html).toContain('rel="noreferrer"');
  });

  it("never leaks Object.prototype properties when a Slack or Discord URL names a prototype key as channel id", () => {
    for (const url of [
      "https://workspace.slack.com/archives/toString/p1700000000000001",
      "https://workspace.slack.com/archives/constructor",
      "https://discord.com/channels/123456/toString",
      "https://discord.com/channels/123456/valueOf",
    ]) {
      const html = renderToString(<LinkChip url={url} />);
      expect(html, url).not.toContain("native code");
      expect(html, url).not.toContain("function ");
    }
  });

  it("recovers keyboard focus to the next enabled control when a focused LinkChip transitions to a disallowed URL", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      const View = ({ url }: { url: string }) => (
        <main>
          <LinkChip url={url}>Link</LinkChip>
          <button type="button" data-testid="after-chip">
            Next
          </button>
        </main>
      );
      await act(async () => root.render(<View url="https://example.com/docs" />));
      const anchor = host.querySelector<HTMLAnchorElement>("a[href]");
      expect(anchor).not.toBeNull();
      await act(async () => anchor!.focus());
      expect(document.activeElement).toBe(anchor);

      await act(async () => root.render(<View url="javascript:alert(1)" />));
      expect(host.querySelector("a[href]")).toBeNull();
      expect(host.querySelector('[data-testid="link-unsafe"]')).not.toBeNull();
      expect(document.activeElement).toBe(host.querySelector('[data-testid="after-chip"]'));
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
