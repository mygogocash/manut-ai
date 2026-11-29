// The updater reserves admission only after the app is idle. Every last send and agent launch reads this gate, so a
// waiting task or held message cannot turn a safe idle check into an install over newly started work.
let held = false;
export const machineUpdateHeld = (): boolean => held;
export function reserveMachineUpdate(): (() => void) | null {
  if (held) return null;
  held = true;
  return () => { held = false; };
}
