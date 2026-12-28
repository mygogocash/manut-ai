// @vitest-environment jsdom
// The interface font is applied app-wide through <html data-font> (item 99e, updated for New Look N2): what
// useLookAttributes writes is what theme/tokens.css reads, so Manut is active by default and switching to the
// computer's own font, Geist, or Source Serif reaches every screen at once through the same attribute.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LOOK, type Look } from "../state/store";
import { bootTheme } from "../theme/apply";
import { useLookAttributes } from "./theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ look }: { look: Look }) {
  useLookAttributes(look);
  return null;
}

describe("the interface font on the document", () => {
  afterEach(() => {
    localStorage.removeItem("manut.look");
    delete document.documentElement.dataset.font;
  });

  it("sets data-font=\"manut\" in index.html and applies any saved font synchronously in bootTheme before React mounts", () => {
    const html = readFileSync(join(__dirname, "..", "..", "index.html"), "utf8");
    expect(html).toContain('<html lang="en" data-font="manut">');

    localStorage.removeItem("manut.look");
    delete document.documentElement.dataset.font;
    bootTheme();
    expect(document.documentElement.dataset.font).toBe("manut");

    for (const font of ["system", "geist", "serif"] as const) {
      localStorage.setItem("manut.look", JSON.stringify({ ...DEFAULT_LOOK, font, v: 2 }));
      bootTheme();
      expect(document.documentElement.dataset.font).toBe(font);
    }
  });

  it("is Manut at start, then follows the look the person chooses", async () => {
    const root = createRoot(document.createElement("div"));
    const draw = (look: Look) => act(async () => root.render(<Probe look={look} />));
    await draw(DEFAULT_LOOK);
    expect(document.documentElement.dataset.font).toBe("manut");
    await draw({ ...DEFAULT_LOOK, font: "system" });
    expect(document.documentElement.dataset.font).toBe("system");
    await draw({ ...DEFAULT_LOOK, font: "geist" });
    expect(document.documentElement.dataset.font).toBe("geist");
    await draw({ ...DEFAULT_LOOK, font: "serif" });
    expect(document.documentElement.dataset.font).toBe("serif");
    await draw(DEFAULT_LOOK);
    expect(document.documentElement.dataset.font).toBe("manut");
    await act(async () => root.unmount());
  });
});
