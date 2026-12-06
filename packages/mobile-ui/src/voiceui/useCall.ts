// Call, and Home's Voice that opens it (item 346b): voice mode bound to one conversation. The shell's top-right button lives
// outside the chat, so the screen keeps one `on` flag the button sets and the chat reads; this turns that flag into voice mode
// on the chat once it has loaded and may be answered, and ends the flag again when voice mode ends by itself (Stop, a
// refusal, an error), so the button always shows what is true.
import { useEffect, useRef } from "react";
import { useVoiceMode, type Mode, type VoiceChat } from "./useVoice";

export interface Call {
  on: boolean;
  set: (on: boolean) => void;
}

export function useCall(call: Call | undefined, chat: VoiceChat, ready: boolean): Mode {
  const mode = useVoiceMode(chat);
  const on = call?.on ?? false;
  const set = useRef(call?.set);
  set.current = call?.set;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const asked = useRef(false);
  // Each start holds a number. Stop, readiness lost, a new start and leaving the screen move it on, so a start that was still
  // waiting (on the status read or the question) and then comes back cancelled does not turn off a newer Call, whose flag it
  // shares. Only the current start's own refusal clears the flag.
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );
  // The flag asks for voice mode; it starts once the conversation is ready, and stops with the flag. Stopping also cancels a
  // start still waiting on the question before audio leaves, whether or not voice mode is on yet, so a "yes" given after Call
  // went off starts nothing.
  useEffect(() => {
    if (!on) {
      run.current += 1;
      asked.current = false;
      modeRef.current.stop();
      return;
    }
    // Readiness lost while Call is on (the Mac or the connection went away, the chat can no longer be answered): what is heard
    // must not be sent, so voice mode stops. Before it was first asked for, the wait for the chat to load goes on instead.
    if (!ready) {
      if (asked.current) {
        run.current += 1;
        // The flag goes off with it, as when voice mode returns to off after running: a start still pending was cancelled and
        // can no longer clear it, and a flag left on would block the restart and show End Call over a silent screen.
        asked.current = false;
        set.current?.(false);
        modeRef.current.stop();
      }
      return;
    }
    if (asked.current) return;
    asked.current = true;
    const mine = ++run.current;
    const refused = () => {
      if (run.current === mine) set.current?.(false);
    };
    // A start that failed outright (the status read threw) is settled as a refused one: Call goes back to off.
    void modeRef.current.start().then((started) => {
      if (!started) refused();
    }, refused);
  }, [on, ready]);
  // Voice mode ended by itself: the button goes back to Call.
  const began = useRef(false);
  const phase = mode.state.phase;
  useEffect(() => {
    if (phase !== "off") began.current = true;
    else if (began.current) {
      began.current = false;
      asked.current = false;
      set.current?.(false);
    }
  }, [phase]);
  return mode;
}
