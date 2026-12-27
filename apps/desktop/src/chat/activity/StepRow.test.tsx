// StepRow plain localized verbs for computer-use MCP tools (item 414): every `mcp__manut-computer__*` tool renders
// plain localized words in all five languages instead of the raw `mcp__manut-computer__...` identifier.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang } from "../../i18n";
import { withoutTags } from "../../withoutTags";
import { StepRow } from "./StepRow";

const COMPUTER_TOOLS = [
  ["mcp__manut-computer__list_windows", "Listed open windows"],
  ["mcp__manut-computer__get_app_state", "Looked at window"],
  ["mcp__manut-computer__click", "Clicked"],
  ["mcp__manut-computer__click_at", "Clicked spot"],
  ["mcp__manut-computer__set_value", "Typed into field"],
  ["mcp__manut-computer__type_text", "Added text"],
  ["mcp__manut-computer__press_key", "Pressed key"],
  ["mcp__manut-computer__choose_menu_item", "Chose menu item"],
  ["mcp__manut-computer__scroll", "Scrolled"],
  ["mcp__manut-computer__wait_until", "Waited for window"],
] as const;

afterEach(() => setLang("en"));

describe("StepRow computer-use tool names", () => {
  it("renders plain localized verbs for all ten computer-use tools in every language", () => {
    for (const [name, enLabel] of COMPUTER_TOOLS) {
      setLang("en");
      const enText = withoutTags(
        renderToString(<StepRow step={{ id: "s1", name, detail: "TextEdit", startedAt: 1000, endedAt: 1400, ok: true }} live={false} now={1500} />),
      );
      expect(enText, name).toContain(enLabel);
      expect(enText, name).not.toContain("mcp");
      expect(enText, name).not.toContain("manut-computer");

      for (const lang of LANGS) {
        setLang(lang);
        const text = withoutTags(
          renderToString(<StepRow step={{ id: "s1", name, detail: "TextEdit", startedAt: 1000, endedAt: 1400, ok: true }} live={false} now={1500} />),
        );
        expect(text, `${lang}:${name}`).not.toContain("mcp");
        expect(text, `${lang}:${name}`).not.toContain("manut-computer");
        expect(text, `${lang}:${name}`).toContain("TextEdit");
      }
    }
  });
});
