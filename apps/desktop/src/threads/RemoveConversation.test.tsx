// The question before a conversation with Buddy is removed, as it is drawn (item 102l-6): it names the conversation and says a removal
// deletes every message in it for good, offers Cancel (which takes the focus: the safe answer) and the destructive button, says why a
// press did not remove it, and has words in all four languages. And Remove on a conversation's row menu: the last entry, for a
// conversation only, never for several rows selected at once.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t, type Key } from "../i18n";
import { RowMenu } from "../sidebar/RowMenu";
import { removeEntry, RemoveConversationView } from "./RemoveConversation";
import { canRemove } from "./types";
import type { ConversationRef, RemoveState } from "./removeAsk";

afterEach(() => setLang("en"));

const PRICES: ConversationRef = { bot: "buddy", thread: "cht-000000001-abc-00000001", title: "Which prices changed?" };
const draw = (state: Partial<RemoveState> = {}, ref: ConversationRef = PRICES) =>
  renderToString(createElement(RemoveConversationView, { state: { asked: ref, busy: false, error: null, ...state }, onCancel: () => undefined, onConfirm: () => undefined }));

describe("the question", () => {
  it("names the conversation, says a removal deletes every message in it for good, and offers Cancel and the destructive button", () => {
    setLang("en");
    const html = draw();
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toMatch(/<h2[^>]*data-testid="remove-title"[^>]*>Remove this chat\?<\/h2>/);
    expect(html).toMatch(/data-testid="remove-name"[^>]*>“Which prices changed\?”<\/p>/);
    expect(html).toMatch(/data-testid="remove-body"[^>]*>This deletes every message in it for good\. It cannot be taken back\.<\/p>/);
    // Cancel is the safe answer, and holds the focus
    expect(html).toMatch(/<button[^>]*data-autofocus[^>]*data-testid="remove-cancel"[^>]*>Cancel<\/button>/);
    expect(html).toMatch(/<button[^>]*class="rm-btn danger"[^>]*data-testid="remove-yes"[^>]*>Remove chat<\/button>/);
    // no reason before anything was pressed
    expect(html).not.toContain('data-testid="remove-error"');
  });

  it("names a conversation no message has named yet by the name a new thread shows", () => {
    setLang("en");
    expect(draw({}, { ...PRICES, title: "" })).toContain(`“${t("thread.untitled")}”</p>`);
  });

  it("does not let a name be taken for markup", () => {
    const html = draw({}, { ...PRICES, title: '<img src=x onerror=alert(1)>' });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("says why a press did not remove it, as an alert, and keeps both buttons", () => {
    const html = draw({ error: "This conversation is not there any more." });
    expect(html).toMatch(/role="alert"[^>]*data-testid="remove-error"[^>]*>This conversation is not there any more\.<\/p>/);
    expect(html).toContain('data-testid="remove-cancel"');
    expect(html).toContain('data-testid="remove-yes"');
  });

  it("marks both buttons busy while the removal is on its way", () => {
    const html = draw({ busy: true });
    expect(html).toMatch(/aria-disabled="true"[^>]*data-autofocus[^>]*data-testid="remove-cancel"/);
    expect(html).toMatch(/aria-disabled="true" aria-busy="true"[^>]*data-testid="remove-yes"/);
    expect(html).toContain('aria-busy="true" data-testid="remove-conversation"');
  });

  it("draws nothing when no question is open", () => {
    expect(draw({ asked: null })).toBe("");
  });

  it("asks to stop a running turn first when the chat is still working, keeping focus on Cancel", () => {
    setLang("en");
    const html = draw({}, { ...PRICES, running: true });
    expect(html).toMatch(/<h2[^>]*data-testid="remove-title"[^>]*>Stop and remove this chat\?<\/h2>/);
    expect(html).toMatch(/data-testid="remove-body"[^>]*>This chat is still working\. Its running turn will be stopped first, then every message in it will be deleted\.<\/p>/);
    expect(html).toMatch(/<button[^>]*data-autofocus[^>]*data-testid="remove-cancel"[^>]*>Cancel<\/button>/);
    expect(html).toMatch(/<button[^>]*class="rm-btn danger"[^>]*data-testid="remove-yes"[^>]*>Stop and remove<\/button>/);
  });

  it("has its words in every language, with the conversation's name in its own line", () => {
    const keys: Key[] = ["row.removeChat", "thread.chatRemoveTitle", "thread.chatRemoveName", "thread.chatRemoveBody", "thread.chatRemoveYes", "thread.chatRemoveRunningTitle", "thread.chatRemoveRunningBody", "thread.chatRemoveStopYes", "thread.chatDeleted", "thread.chatDeleteFailed", "thread.cancel", "rt.chat.removeOwnerOnly", "rt.chat.removeRefused", "rt.chat.removeUnavailable", "older.messages.show", "older.messages.reading", "older.messages.failed"];
    for (const lang of LANGS) {
      setLang(lang);
      for (const key of keys) expect(t(key, { title: "X", owner: "O", shop: "S" }), `${lang} ${key}`).not.toBe(key);
      expect(t("thread.chatRemoveName", { title: "Which prices changed?" }), lang).toContain("Which prices changed?");
    }
  });
});

describe("Remove on a conversation's row menu", () => {
  const menu = (extra: ReturnType<typeof removeEntry> | undefined, keys?: string[]) =>
    renderToString(createElement(RowMenu, { rowKey: "thread:buddy:cht-1", kind: "chat", mark: undefined, name: "Which prices changed?", at: { x: 4, y: 4 }, onDismiss: () => undefined, extra, keys }));

  it("is the last entry, Delete… in red, set apart by a line, after Pin, Snooze, Done for now and Archive", () => {
    setLang("en");
    const html = menu(removeEntry(PRICES));
    const at = (id: string) => html.indexOf(`data-testid="${id}"`);
    expect(at("row-pin")).toBeGreaterThan(-1);
    expect(at("row-remove")).toBeGreaterThan(at("row-archive"));
    expect(html).toMatch(/role="separator"[^>]*><\/div><button[^>]*class="row-mi danger"[^>]*data-testid="row-remove"[^>]*>.*Delete…<\/button>/);
    // it says it opens a question (chat.md: "Delete announces “Delete, opens a confirmation”")
    expect(html).toMatch(/<button type="button" role="menuitem" class="row-mi danger" aria-haspopup="dialog" data-testid="row-remove">/);
  });

  it("waits for the connection while the API cannot be reached, and says so", () => {
    setLang("en");
    const html = menu(removeEntry(PRICES, { offline: true }));
    expect(html).toMatch(/class="row-mi danger" aria-haspopup="dialog" aria-disabled="true" title="Needs a connection" data-testid="row-remove">.*Delete…<span class="row-mi-why">Needs a connection<\/span><\/button>/);
  });

  it("is worded in every language", () => {
    const words = { en: "Delete…", th: "ลบ…", ko: "삭제…", ja: "削除…", zh: "删除…" } as const;
    for (const lang of LANGS) {
      setLang(lang);
      expect(t("row.removeChat"), lang).toBe(words[lang]);
      expect(t("row.needsConnection"), lang).not.toBe("row.needsConnection");
    }
    setLang("en");
  });

  it("is not on the menu of a row that is not a conversation, nor of several rows selected at once", () => {
    expect(menu(undefined)).not.toContain('data-testid="row-remove"');
    expect(menu(removeEntry(PRICES), ["thread:buddy:cht-1", "thread:buddy:cht-2"])).not.toContain('data-testid="row-remove"');
  });

  it("is offered for a conversation of the connected runtime only: not the team's work, and not a thread of a runtime that marks none", () => {
    expect(canRemove({ kind: "chat" })).toBe(true);
    expect(canRemove({ kind: "task" })).toBe(false);
    expect(canRemove({})).toBe(false);
  });
});
