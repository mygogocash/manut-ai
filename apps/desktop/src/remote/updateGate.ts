// The updater reserves admission only after the app is idle. Every last send and agent launch reads this gate, so a
// waiting task or held message cannot turn a safe idle check into an install over newly started work.
let held = false;
// A shell can accept input before it reports turn.start. Keep uncertain inputs per store, in memory only, until
// that authoritative event arrives or the send fails. An acknowledgement alone is not proof that the app is idle.
const inputs = new WeakMap<object, Map<string, Map<symbol, string | undefined>>>();
export function beginMachineInput(owner: object, key: string, id?: string): () => void {
  let byChat = inputs.get(owner);
  if (!byChat) { byChat = new Map(); inputs.set(owner, byChat); }
  let pending = byChat.get(key);
  if (!pending) { pending = new Map(); byChat.set(key, pending); }
  const token = Symbol(); pending.set(token, id);
  return () => {
    pending.delete(token);
    if (!pending.size && byChat.get(key) === pending) byChat.delete(key);
  };
}
/** Each turn consumes one input, never every message that may still be queued for a later turn. */
export function clearMachineInputs(owner: object, key: string, id?: string): void {
  const byChat = inputs.get(owner), pending = byChat?.get(key);
  if (!pending) return;
  const token = id === undefined ? pending.keys().next().value : [...pending].find(([, input]) => input === id)?.[0];
  if (token !== undefined) pending.delete(token);
  if (!pending.size) byChat?.delete(key);
}
export function pendingMachineInputs(owner: object): string[] { return [...(inputs.get(owner)?.keys() ?? [])]; }
export const machineUpdateHeld = (): boolean => held;
export function reserveMachineUpdate(): (() => void) | null {
  if (held) return null;
  held = true;
  return () => { held = false; };
}
