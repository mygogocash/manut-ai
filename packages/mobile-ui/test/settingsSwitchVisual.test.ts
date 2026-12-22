// Visual regression checks for SettingsSheet controls in src/settings/settings.css:
// 1. Keep ui-kit's .k-switch::before circular thumb intact (the 44px press area already lives on .k-switch::after).
// 2. Stretch segmented Theme and Text size options evenly across their full-width track.
// 3. Draw an inset hairline between sibling Switch Workspace radio options inside their shared radiogroup list item.
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import controlsCss from "../../ui-kit/controls.css?raw";
import { parseCss, splitSelectors, type CssRule } from "../../ui-kit/test/cssRules";
import { SettingsSheet } from "../src/settings/SettingsSheet";
import settingsCss from "../src/settings/settings.css?raw";
import { macEn } from "../src/strings/mac";
import { phoneWords } from "./words";

const settingsRules = parseCss(settingsCss);
const controlsRules = parseCss(controlsCss);

/** Merge every declaration whose selector list contains an exact match for `selector`, in cascade order. */
function mergedDecls(rules: CssRule[], selector: string): Record<string, string> {
  const matched = rules.filter((r) => splitSelectors(r.selector).includes(selector));
  if (matched.length === 0) throw new Error(`no rule for ${selector}`);
  return Object.fromEntries(matched.flatMap((r) => r.decls.map((d) => [d.prop, d.value] as const)));
}

describe("Settings visual polish in settings.css", () => {
  it("never overrides .k-switch::before so the kit's circular thumb stays centered inside the track", () => {
    // Verify the kit contract that settings.css relies on: ::before draws the circular thumb and ::after extends the press area to 44px.
    const kitThumb = mergedDecls(controlsRules, ".k-switch::before");
    expect(kitThumb).toMatchObject({
      left: "3px",
      top: "3px",
      width: "22px",
      height: "22px",
      "border-radius": "50%",
    });
    const kitHit = mergedDecls(controlsRules, ".k-switch::after");
    expect(kitHit.inset).toBe("-8px 0");

    const switchBeforeOverrides = settingsRules.filter((r) => splitSelectors(r.selector).some((s) => /\.k-switch:{1,2}before\b/.test(s)));
    expect(switchBeforeOverrides).toEqual([]);
  });

  it("distributes segmented Theme and Text size buttons across their full-width track and wraps whole words cleanly at 150%", () => {
    const track = mergedDecls(settingsRules, ".pm-stack .ui-modes");
    expect(track).toMatchObject({
      width: "100%",
      "flex-wrap": "wrap",
      height: "auto",
      "min-height": "44px",
      "border-radius": "var(--rad-lg)",
    });

    const option = mergedDecls(settingsRules, ".pm-stack .ui-mode");
    expect(option).toMatchObject({
      flex: "1 0 auto",
      display: "inline-flex",
      "align-items": "center",
      "justify-content": "center",
      "text-align": "center",
      "max-width": "100%",
      "min-height": "44px",
      height: "auto",
      "white-space": "normal",
      "overflow-wrap": "break-word",
    });
  });

  it("separates sibling Switch Workspace radio options with the inset hairline token", () => {
    const listRowDivider = mergedDecls(settingsRules, ".pm-li + .pm-li");
    const optionDivider = mergedDecls(settingsRules, ".pm-option + .pm-option");
    expect(optionDivider["border-top"]).toBe("1px solid var(--line)");
    expect(optionDivider["border-top"]).toBe(listRowDivider["border-top"]);
  });

  it("matches the live SettingsSheet DOM structure for switches, segmented controls, and workspace options", () => {
    render(
      createElement(SettingsSheet, {
        words: phoneWords.settings,
        m: macEn,
        host: {
          version: "0.1.0",
          prefs: { theme: "dark", oledDark: true, textSize: "medium", set: vi.fn() },
          workspaces: {
            current: "ws-1",
            options: [
              { id: "ws-1", name: "Northlight Studio" },
              { id: "ws-2", name: "Noi Photography" },
            ],
            choose: vi.fn(),
          },
        },
        machines: null,
        practice: null,
        close: vi.fn(),
      }),
    );

    const oledSwitch = screen.getByTestId("settings-oled");
    expect(oledSwitch.classList.contains("k-switch")).toBe(true);
    expect(oledSwitch.closest(".pm-row")).not.toBeNull();

    for (const [testId, count] of [
      ["settings-theme", 3],
      ["settings-text-size", 4],
    ] as const) {
      const track = screen.getByTestId(testId);
      expect(track.classList.contains("ui-modes")).toBe(true);
      expect(track.closest(".pm-stack")).not.toBeNull();
      const choices = track.querySelectorAll(".ui-mode");
      expect(choices.length).toBe(count);
    }

    const workspaces = screen.getByTestId("settings-workspaces");
    const options = workspaces.querySelectorAll("button.pm-option");
    expect(options.length).toBe(2);
    expect(options[1]?.previousElementSibling).toBe(options[0]);
  });
});
