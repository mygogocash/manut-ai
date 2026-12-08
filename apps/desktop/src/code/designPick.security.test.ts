// Security regression tests for designPick postMessage origin verification (code/designPick.ts): `sendDesignControl` and
// `designMessage` must enforce exact non-opaque `http(s)` origins and never throw or post to `"*"` or `"null"`.
import { describe, expect, it, vi } from "vitest";
import { DESIGN_POLICY, designMessage, sendDesignControl } from "./designPick";

const VALID_PAYLOAD = JSON.stringify({
  type: DESIGN_POLICY.selection,
  tag: "button",
  text: "Save",
  attributes: { id: "save-btn" },
  styles: Object.fromEntries(DESIGN_POLICY.styles.map((k) => [k, "12px"])),
  component: null,
});

describe("designPick postMessage origin boundary", () => {
  it("refuses malformed, non-http(s), credential-bearing, and opaque origins in sendDesignControl without throwing", () => {
    const postMessage = vi.fn();
    const frame = { postMessage };
    for (const bad of [
      "",
      "not a url",
      "javascript:alert(1)",
      "data:text/html,<h1>hi</h1>",
      "file:///tmp/index.html",
      "blob:http://127.0.0.1:5173/abc",
      "http://user:pass@127.0.0.1:5173/",
    ]) {
      expect(() => sendDesignControl(frame, bad, true), bad).not.toThrow();
    }
    expect(postMessage).not.toHaveBeenCalled();

    sendDesignControl(frame, "http://127.0.0.1:5173/preview?x=1", true);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ type: DESIGN_POLICY.control, enabled: true }), "http://127.0.0.1:5173");
  });

  it("rejects mismatched, wildcard, and opaque null origins in designMessage", () => {
    const frame = {} as Window;
    const here = { origin: "http://localhost:1420", windows: false };
    const src = "http://localhost:5173/";

    // Wrong source, wrong origin, and opaque null origin are all rejected.
    expect(designMessage({ source: {} as Window, origin: "http://localhost:5173", data: VALID_PAYLOAD }, frame, src, here)).toBeNull();
    expect(designMessage({ source: frame, origin: "http://evil.example", data: VALID_PAYLOAD }, frame, src, here)).toBeNull();
    expect(designMessage({ source: frame, origin: "null", data: VALID_PAYLOAD }, frame, src, here)).toBeNull();
    expect(designMessage({ source: frame, origin: "null", data: VALID_PAYLOAD }, frame, "data:text/html,x", here)).toBeNull();

    // Exact source + exact http(s) origin succeeds.
    const ok = designMessage({ source: frame, origin: "http://localhost:5173", data: VALID_PAYLOAD }, frame, src, here);
    expect(ok).toMatchObject({ tag: "button", text: "Save" });
  });
});
