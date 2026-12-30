// @vitest-environment jsdom
// Verifies that Cmd/Ctrl+A and Cmd/Ctrl+Z recover on the very first keypress right after IME
// compositionend, and that Cmd/Ctrl+V is never swallowed by post-IME guards across Korean,
// Vietnamese, Thai, and CJK inputs.
import { describe, expect, it, vi } from "vitest";
import { createPostImeShortcutGuard, recoverPostImeShortcut, type EditShortcutAction } from "./keys";

function makeTextarea(value: string): HTMLTextAreaElement {
  const el = document.createElement("textarea");
  el.value = value;
  document.body.appendChild(el);
  el.focus();
  el.setSelectionRange(value.length, value.length);
  return el;
}

describe("post-IME shortcut recovery in a textarea", () => {
  const locales = [
    { name: "Korean 2-Set", committed: "안녕하세요", keyA: "ㅁ", keyV: "ㅍ", keyZ: "ㅋ" },
    { name: "Vietnamese Telex", committed: "tiếng Việt", keyA: "a", keyV: "v", keyZ: "z" },
    { name: "Thai", committed: "สวัสดี", keyA: "ฟ", keyV: "ฮ", keyZ: "ผ" },
    { name: "Japanese CJK", committed: "日本語テスト", keyA: "a", keyV: "v", keyZ: "z" },
    { name: "Chinese Pinyin", committed: "你好世界", keyA: "a", keyV: "v", keyZ: "z" },
  ] as const;

  for (const mac of [true, false]) {
    const mod = mac ? { metaKey: true, ctrlKey: false } : { metaKey: false, ctrlKey: true };
    const modLabel = mac ? "Cmd" : "Ctrl";

    for (const loc of locales) {
      it(`${loc.name} (${modLabel}): first-press A and Z recover after compositionend, and V is never swallowed`, () => {
        const el = makeTextarea(loc.committed);
        let now = 1000;
        const guard = createPostImeShortcutGuard(() => now);
        const actions: EditShortcutAction[] = [];

        try {
          // During composition, a shortcut must NOT hijack active composition
          guard.onCompositionStart();
          expect(
            guard.classify(
              { key: loc.keyA, code: "KeyA", ...mod, altKey: false, shiftKey: false, isComposing: true },
              mac,
            ),
          ).toBeNull();

          guard.onCompositionEnd();
          now += 1;

          // 1. First-press Select All with degraded WebKit keyCode 229 / non-Latin key / stale isComposing
          const selectAction = guard.classify(
            { key: loc.keyA, code: "KeyA", ...mod, altKey: false, shiftKey: false, keyCode: 229, isComposing: true },
            mac,
          );
          expect(selectAction).toBe("selectAll");
          expect(recoverPostImeShortcut(el, selectAction!, { onAction: (a) => actions.push(a) })).toBe(true);
          expect(el.selectionStart).toBe(0);
          expect(el.selectionEnd).toBe(loc.committed.length);

          // 2. First-press Paste immediately after compositionend is never intercepted or prevented
          guard.onCompositionStart();
          guard.onCompositionEnd();
          now += 2;
          const pasteKey = new KeyboardEvent("keydown", {
            key: loc.keyV,
            code: "KeyV",
            ...mod,
            bubbles: true,
            cancelable: true,
          });
          expect(guard.classify(pasteKey, mac)).toBeNull();
          el.dispatchEvent(pasteKey);
          expect(pasteKey.defaultPrevented).toBe(false);

          // 3. First-press Undo immediately after compositionend with non-Latin layout key
          guard.onCompositionStart();
          guard.onCompositionEnd();
          now += 1;
          const undoAction = guard.classify(
            { key: loc.keyZ, code: "KeyZ", ...mod, altKey: false, shiftKey: false, keyCode: 229 },
            mac,
          );
          expect(undoAction).toBe("undo");
          const undoCallback = vi.fn();
          expect(recoverPostImeShortcut(el, undoAction!, { onAction: undoCallback })).toBe(true);
          expect(undoCallback).toHaveBeenCalledTimes(1);
          expect(undoCallback).toHaveBeenCalledWith("undo");

          expect(actions).toEqual(["selectAll"]);
        } finally {
          el.remove();
        }
      });
    }
  }
});
