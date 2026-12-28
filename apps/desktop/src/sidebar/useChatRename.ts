// Shared in-place rename state machine for a chat (item 366, shared with the chat header in item 383c4d): owns the
// editing flag, draft text, validation, in-flight request guard, workspace-switch cancellation, screen-reader
// announcements, and keyboard focus return so Recents (`ChatRow`) and the open chat header (`ThreadChat`) behave
// identically without duplicating logic.
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { t } from "../i18n";
import { composing } from "../lib/ime";
import { chatTitleProblemWords, chatTitleToSend } from "../threads/title";
import { announce } from "./pinnedDrag";

export interface UseChatRenameArgs {
  /** Stable identity of the chat being renamed; changing it cancels any open or in-flight rename. */
  readonly key: string;
  /** Current saved title of the chat. */
  readonly title: string;
  /** Saves a validated title and resolves with the stored title (or rejects with an Error). Absent when read-only. */
  readonly rename?: (title: string) => Promise<string | void>;
  /** Offline cache mode refuses starting a rename until the connection returns. */
  readonly offline: boolean;
  /** Active workspace id: switching workspaces invalidates any in-flight rename and closes the inline input. */
  readonly workspace: string | null;
  /** Element that regains keyboard focus when the person saves via Enter or cancels via Escape. */
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}

export function useChatRename({ key, title, rename, offline, workspace, returnFocusTo }: UseChatRenameArgs) {
  const errId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const genRef = useRef(0);
  const mountedRef = useRef(true);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const focusBackRef = useRef(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      genRef.current += 1;
    };
  }, []);

  // Switching workspaces or changing chats invalidates any in-flight rename and closes the inline input.
  useEffect(() => {
    genRef.current += 1;
    focusBackRef.current = false;
    setRenaming(false);
    setSaving(false);
    setError(null);
  }, [workspace, key]);

  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (focusBackRef.current) {
      focusBackRef.current = false;
      returnFocusTo.current?.focus();
    }
  }, [renaming, returnFocusTo]);

  const start = useCallback(() => {
    if (!rename || offline) return;
    setDraft(title);
    setError(null);
    setSaving(false);
    setRenaming(true);
  }, [rename, title, offline]);

  const cancel = useCallback((restoreFocus = true) => {
    genRef.current += 1;
    focusBackRef.current = restoreFocus;
    setRenaming(false);
    setSaving(false);
    setError(null);
  }, []);

  const commit = useCallback(
    async (fromBlur = false) => {
      if (saving || !rename) return;
      const checked = chatTitleToSend(draft);
      if (!checked.ok) {
        if (fromBlur && checked.code === "empty") {
          cancel(false);
          return;
        }
        const msg = chatTitleProblemWords(checked.code);
        setError(msg);
        announce(msg);
        inputRef.current?.focus();
        return;
      }
      if (checked.title === title) {
        cancel(!fromBlur);
        return;
      }
      const myGen = ++genRef.current;
      const myWorkspace = workspace;
      setSaving(true);
      setError(null);
      try {
        const saved = await rename(checked.title);
        if (!mountedRef.current || genRef.current !== myGen || myWorkspace !== workspaceRef.current) return;
        focusBackRef.current = !fromBlur;
        setRenaming(false);
        setError(null);
        announce(t("row.renamed", { name: typeof saved === "string" && saved ? saved : checked.title }));
      } catch (err) {
        if (!mountedRef.current || genRef.current !== myGen || myWorkspace !== workspaceRef.current) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : typeof err === "object" && err && "message" in err && typeof err.message === "string" && err.message
              ? err.message
              : t("row.renameInvalid");
        setError(msg);
        announce(msg);
        inputRef.current?.focus();
      } finally {
        if (mountedRef.current && genRef.current === myGen) setSaving(false);
      }
    },
    [saving, rename, draft, title, workspace, cancel],
  );

  const inputProps = {
    type: "text" as const,
    value: draft,
    readOnly: saving,
    "aria-busy": saving || undefined,
    "aria-label": t("row.renameLabel"),
    "aria-invalid": error ? ("true" as const) : undefined,
    "aria-describedby": error ? errId : undefined,
    spellCheck: false,
    "data-testid": "row-rename-input",
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      if (saving) return;
      setDraft(e.target.value);
      if (error) setError(null);
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => {
      e.stopPropagation();
      if (composing(e)) return;
      if (e.key === "Enter") {
        e.preventDefault();
        void commit(false);
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancel(true);
      }
    },
    onBlur: () => {
      if (saving) return;
      if (error) {
        cancel(false);
        return;
      }
      const trimmed = draft.trim();
      if (!trimmed || trimmed === title) {
        cancel(false);
        return;
      }
      void commit(true);
    },
  };

  return { renaming, saving, error, errId, inputRef, start, cancel, commit, inputProps };
}
