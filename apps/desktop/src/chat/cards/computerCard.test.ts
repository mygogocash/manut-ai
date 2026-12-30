// A computer use card in the person's language (item 82): the act in the title, and every line whole, the text to type
// exactly as it will be typed.
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../../i18n";
import { computerWords } from "./computerCard";

afterEach(() => setLang("en"));

describe("a computer use card", () => {
  it("says the act and exactly where and with what", () => {
    setLang("en");
    expect(computerWords({ act: "look", app: "TextEdit" })).toEqual({
      title: "Let your agent look at TextEdit in this chat?",
      lines: "App: TextEdit\nIt may read the text and controls of TextEdit's windows and take their picture until this chat ends, for 24 hours at most. After 2 hours without use it asks again. Never what a password field holds.",
    });
    for (const l of LANGS) {
      setLang(l);
      const lookCard = computerWords({ act: "look", app: "TextEdit" });
      expect(lookCard.lines, l).toContain("24");
      expect(lookCard.lines, l).toMatch(/(?:^|\D)2(?:\D|$)/);
      const settingsLooks = t("computer.looks");
      expect(settingsLooks, l).toContain("24");
      expect(settingsLooks, l).toMatch(/(?:^|\D)2(?:\D|$)/);
    }
    setLang("en");
    // a control's name is the app's own words, and the card says so (a web page names its controls as it likes)
    expect(computerWords({ act: "click", app: "TextEdit", window: "Untitled", control: "button “Save”" })).toEqual({
      title: "Click button “Save” in TextEdit?",
      lines: "App: TextEdit\nWindow: Untitled\nControl: button “Save”\nThe control's name is the one TextEdit gives it (a web page names its own controls), so check it is the one you mean.",
    });
    // the text whole, its line breaks and a key-like word too: what is allowed is what is typed
    expect(computerWords({ act: "set", app: "Safari", window: "Shopee", control: "text field “Search”", text: "sk-live-123\nsecond line" }).lines).toBe(
      "App: Safari\nWindow: Shopee\nControl: text field “Search”\nThe control's name is the one Safari gives it (a web page names its own controls), so check it is the one you mean.\nText: sk-live-123\nsecond line",
    );
    expect(computerWords({ act: "key", app: "TextEdit", window: "Untitled", keys: "Cmd+S" }).title).toBe("Press Cmd+S in TextEdit?");
    expect(computerWords({ act: "menu", app: "TextEdit", menu: ["File", "Save…"] })).toEqual({ title: "Choose File › Save… in TextEdit?", lines: "App: TextEdit\nMenu: File › Save…" });
  });

  it("says typing replaces everything a field holds, and how much, whenever it holds anything", () => {
    setLang("en");
    expect(computerWords({ act: "replace", app: "TextEdit", window: "Letter.rtf", control: "text area", replaces: 1204, text: "Thanks!" })).toEqual({
      title: "Replace everything in text area (1204 characters) in TextEdit?",
      lines:
        "App: TextEdit\nWindow: Letter.rtf\nControl: text area\nThe control's name is the one TextEdit gives it (a web page names its own controls), so check it is the one you mean.\nReplace with: Thanks!",
    });
    expect(computerWords({ act: "replace", app: "Safari", control: "text field “Name”", replaces: 1, text: "Mint" }).title).toBe(
      "Replace everything in text field “Name” (1 character) in Safari?",
    );
    for (const l of LANGS) {
      setLang(l);
      const w = computerWords({ act: "replace", app: "TextEdit", control: "text area", replaces: 1204, text: "Thanks!" });
      expect(w.title, l).toContain("1204");
      expect(w.title, l).toContain("text area");
      expect(w.title, l).not.toBe(computerWords({ act: "set", app: "TextEdit", control: "text area", text: "Thanks!" }).title);
      expect(w.lines, l).toContain("Thanks!");
    }
  });

  it("reads in every language with the app's own names kept", () => {
    for (const l of LANGS) {
      setLang(l);
      const w = computerWords({ act: "set", app: "TextEdit", window: "Untitled", control: "text field “Name”", text: "Mint" });
      expect(w.title, l).toContain("TextEdit");
      expect(w.title, l).toContain("text field “Name”");
      expect(w.lines.split("\n"), l).toHaveLength(5);
      expect(w.lines, l).toContain("Mint");
    }
  });

  it("says Add to the end of for append and warns when replacing rich text in a text area", () => {
    setLang("en");
    const add = computerWords({ act: "append", app: "TextEdit", window: "Draft", control: "text area", text: " more" });
    expect(add.title).toBe("Add to the end of text area in TextEdit?");
    expect(add.lines).toContain("Add:  more");
    expect(add.lines).toContain("a web page names its own controls");

    const repRich = computerWords({ act: "replace", app: "TextEdit", window: "Draft", control: "text area", replaces: 12, text: "plain", rich: true });
    expect(repRich.lines).toContain("Bold, colours and links in it are lost.");

    const repPlain = computerWords({ act: "replace", app: "TextEdit", window: "Draft", control: "text field “Name”", replaces: 4, text: "plain" });
    expect(repPlain.lines).not.toContain("Bold, colours and links in it are lost.");

    for (const l of LANGS) {
      setLang(l);
      const wAdd = computerWords({ act: "append", app: "TextEdit", control: "text area", text: "hi" });
      const wSet = computerWords({ act: "set", app: "TextEdit", control: "text area", text: "hi" });
      expect(wAdd.title, l).not.toBe(wSet.title);
      expect(wAdd.title, l).toContain("TextEdit");
      const wRich = computerWords({ act: "replace", app: "TextEdit", control: "text area", replaces: 5, text: "x", rich: true });
      const wNorm = computerWords({ act: "replace", app: "TextEdit", control: "text area", replaces: 5, text: "x" });
      expect(wRich.lines.length, l).toBeGreaterThan(wNorm.lines.length);
    }
  });

  it("names both the menu item and shortcut for menu-matched keys and notes when a key brings an app forward", () => {
    setLang("en");
    const shortcutMenu = computerWords({ act: "menu", app: "TextEdit", window: "Draft", control: "text area", menu: ["File", "Save…"], keys: "Cmd+S" });
    expect(shortcutMenu.title).toBe("Choose File › Save… (Cmd+S) in TextEdit?");
    expect(shortcutMenu.lines).toContain("Window: Draft");
    expect(shortcutMenu.lines).toContain("Control: text area");
    expect(shortcutMenu.lines).toContain("Keys: Cmd+S");
    expect(shortcutMenu.lines).toContain("Menu: File › Save…");

    const keyFront = computerWords({ act: "key", app: "TextEdit", window: "Untitled", keys: "Return", bringsFront: true });
    expect(keyFront.title).toBe("Press Return in TextEdit?");
    expect(keyFront.lines).toContain("TextEdit will be brought to the front.");

    for (const l of LANGS) {
      setLang(l);
      const sm = computerWords({ act: "menu", app: "TextEdit", menu: ["File", "Save…"], keys: "Cmd+S" });
      expect(sm.title, l).toContain("File › Save…");
      expect(sm.title, l).toContain("Cmd+S");
      expect(sm.title, l).toContain("TextEdit");
      const kf = computerWords({ act: "key", app: "TextEdit", keys: "Return", bringsFront: true });
      const kn = computerWords({ act: "key", app: "TextEdit", keys: "Return" });
      expect(kf.lines.length, l).toBeGreaterThan(kn.lines.length);
    }
  });

  it("localizes scroll approval cards in all five languages", () => {
    setLang("en");
    const sc = computerWords({ act: "scroll", app: "TextEdit", window: "Draft", control: "down (4 lines)" });
    expect(sc.title).toBe("Scroll down (4 lines) in TextEdit?");
    expect(sc.lines).toContain("Window: Draft");
    expect(sc.lines).toContain("Control: down (4 lines)");
    for (const l of LANGS) {
      setLang(l);
      const w = computerWords({ act: "scroll", app: "TextEdit", window: "Draft", control: "down (4 lines)" });
      expect(w.title, l).toContain("TextEdit");
      expect(w.title, l).toContain("down (4 lines)");
      expect(w.title, l).not.toContain("Choose");
    }
  });
});
