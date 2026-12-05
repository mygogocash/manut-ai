// "Try a faster model" (the flow's line under a model that has been slow for a minute) opens the model menu of the chat's own box. The
// line sits in the thread and the menu in the box, far apart in the tree, so a menu says here that it can be opened, by the key of the
// chat it belongs to, and the line asks. Nothing is chosen here: the menu opens, and the person picks in it as ever, so a model is
// changed only by the person, through the menu's own choice.
import { useSyncExternalStore } from "react";

/** The menus that can be opened, by chat key. A chat has one box, but a menu that remounts is listed before the old one leaves. */
const menus = new Map<string, Set<() => void>>();
const heard = new Set<() => void>();

const changed = () => heard.forEach((f) => f());

/** A model menu of chat `chat` says it can be opened by `open`; the returned call takes it back (when the menu unmounts). */
export function offerModelMenu(chat: string, open: () => void): () => void {
  const set = menus.get(chat) ?? new Set<() => void>();
  set.add(open);
  menus.set(chat, set);
  changed();
  return () => {
    set.delete(open);
    if (!set.size && menus.get(chat) === set) menus.delete(chat);
    changed();
  };
}

/** Opens the newest menu of chat `chat`, on its list of models; false when there is none to open. */
export function askModelMenu(chat: string): boolean {
  const set = menus.get(chat);
  if (!set?.size) return false;
  [...set][set.size - 1]();
  return true;
}

/** Whether chat `chat` has a model menu to open, read as the menus come and go (the menu mounts after the thread does). */
export function useModelMenuOffered(chat: string): boolean {
  return useSyncExternalStore(
    (f) => {
      heard.add(f);
      return () => void heard.delete(f);
    },
    () => menus.has(chat),
    () => false,
  );
}
