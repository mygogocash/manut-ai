// Which machine's chat is open over the main column, and whether New thread on a machine is open: two small facts the
// side menu, the Lanes band, the + menu and the sheets that draw them share. The store's own views, its back and forward and
// their tests are not touched: a machine's chat is a sheet over whatever is showing, as the key sheet and the lane switcher
// are, and closing it leaves the person where they were.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";

export interface OpenMachineChat {
  readonly host: string;
  readonly chat: string;
}

/** New thread's start: the agent the + menu's Chat with Kit row was, where it goes (this chip's choice), and the folder the
 *  + menu named, whose project the thread offers first when a machine holds the same one. */
export interface NewMachineThread {
  readonly agent: string;
  readonly target: string;
  readonly folder: string | null;
}

let chat: OpenMachineChat | null = null;
let thread: NewMachineThread | null = null;
const listeners = changes();
let version = 0;

const emit = () => {
  version += 1;
  listeners.emit();
};

export function openMachineChat(open: OpenMachineChat): void {
  chat = { host: open.host, chat: open.chat };
  thread = null;
  emit();
}

export function closeMachineChat(): void {
  if (!chat) return;
  chat = null;
  emit();
}

export function openNewMachineThread(start: NewMachineThread): void {
  thread = { ...start };
  chat = null;
  emit();
}

export function closeNewMachineThread(): void {
  if (!thread) return;
  thread = null;
  emit();
}

const subscribe = (listener: () => void) => listeners.subscribe(listener);

export function useOpenMachineChat(): OpenMachineChat | null {
  useSyncExternalStore(subscribe, () => version, () => version);
  return chat;
}

export function useNewMachineThread(): NewMachineThread | null {
  useSyncExternalStore(subscribe, () => version, () => version);
  return thread;
}

/** For tests. */
export function resetMachineSheetsForTests(): void {
  chat = null;
  thread = null;
  version = 0;
}
