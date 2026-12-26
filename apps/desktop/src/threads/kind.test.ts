// A thread's kind in words (item 102l-2, narrowed in item 383c4d): since Recents holds chats alone, only the team's work
// ("Team's work") carries a kind pill in the header; chats and Practice threads show none.
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { kindWord } from "./kind";

afterEach(() => setLang("en"));

describe("a thread's kind", () => {
  it("names only the team's work, and shows no kind word for chats or unmarked threads", () => {
    setLang("en");
    expect(kindWord("chat")).toBeNull();
    expect(kindWord("task")).toBe("Team's work");
    expect(kindWord(undefined)).toBeNull();
  });

  it("says Team's work in every language and leaves chats unmarked", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(kindWord("chat"), lang).toBeNull();
      expect(kindWord("task"), lang).toBe(t("thread.kind.task"));
    }
  });
});
