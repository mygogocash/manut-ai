// A stand-in for the shell's side of item 212's three commands, for the tests of this folder and the report's. It is the real
// host with the bridge to the shell swapped for one that records what the page tells it and answers what a test says, so a test
// reads exactly the calls the page would have made to the shell and no others.
import { TauriMeasuresHost } from "./shell";

export class RecordingShell extends TauriMeasuresHost {
  /** Every command the page gave the shell, with its arguments, in order. */
  calls: { command: string; args: unknown }[] = [];
  /** What the shell answers a command with; an `Error` is thrown as the shell's refusal. */
  answer: (command: string) => unknown = () => null;
  protected override async core() {
    return {
      invoke: (async (command: string, args?: unknown) => {
        this.calls.push({ command, args });
        const out = this.answer(command);
        if (out instanceof Error) throw out;
        return out;
      }) as never,
    };
  }
}
