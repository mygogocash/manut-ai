// Which of the ChatGPT dialogs is open (item 311): the import of an export, the paste of what ChatGPT remembers, or one imported
// chat being read. One at a time, over whatever shows; App.tsx draws whichever it is (Chatgpt.tsx).
import { useSyncExternalStore } from "react";

/** Where a search found a message of a chat: the message's id (searchIndex.ts) and the words searched, which the reader checks again. */
export interface ChatFoundAt {
  at: string;
  query: string;
}

export type ChatgptOpen = { seq: number } & (
  | { kind: "offer" }
  | { kind: "import" }
  | { kind: "memory" }
  | { kind: "chat"; id: string; found?: ChatFoundAt }
  | { kind: "remove"; ids: readonly string[]; title: string }
);

let opened: ChatgptOpen | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const fn of listeners) fn();
};

type What = ChatgptOpen extends infer U ? (U extends { seq: number } ? Omit<U, "seq"> : never) : never;

/** Opens one dialog in place of any other: a chat opened from History while the import is open replaces it. */
export function openChatgpt(what: What): void {
  opened = { seq: ++seq, ...what };
  emit();
}

export function closeChatgpt(): void {
  if (!opened) return;
  opened = null;
  emit();
}

export const chatgptOpen = (): ChatgptOpen | null => opened;

export function useChatgptOpen(): ChatgptOpen | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    chatgptOpen,
    chatgptOpen,
  );
}
