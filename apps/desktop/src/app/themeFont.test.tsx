// @vitest-environment jsdom
// The interface font is applied app-wide through <html data-font> (item 99e): what useLookAttributes writes is what
// theme/tokens.css reads, so a font chosen in Settings reaches every screen at once, and changing it back to the computer's own
// is the same one attribute.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, type Look } from "../state/store";
import { useLookAttributes } from "./theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ look }: { look: Look }) {
  useLookAttributes(look);
  return null;
}

describe("the interface font on the document", () => {
  it("is the computer's own at start, then follows the look the person chooses", async () => {
    const root = createRoot(document.createElement("div"));
    const draw = (look: Look) => act(async () => root.render(<Probe look={look} />));
    await draw(DEFAULT_LOOK);
    expect(document.documentElement.dataset.font).toBe("system");
    await draw({ ...DEFAULT_LOOK, font: "geist" });
    expect(document.documentElement.dataset.font).toBe("geist");
    await draw({ ...DEFAULT_LOOK, font: "serif" });
    expect(document.documentElement.dataset.font).toBe("serif");
    await draw(DEFAULT_LOOK);
    expect(document.documentElement.dataset.font).toBe("system");
    await act(async () => root.unmount());
  });
});
