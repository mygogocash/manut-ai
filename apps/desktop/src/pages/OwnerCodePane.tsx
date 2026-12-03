// Settings › People › Link a shop to your account (docs/several-shops.md, "What links an owner's account to a pilot shop"): the owner
// asks for a one-time code, and the page shows its eight characters, when it ends, and the one way to send it to the operator: in the
// shop's own LINE chat with Manut AI, or read out on a call. A person who signed in by email and is in no shop is told why first
// (docs/sign-in-options.md, "The desktop"), since their shop, if it is linked at all, is linked to another sign-in. The rules, and
// what each answer does to the screen, are in ownerCode.ts; this file draws them in words.
//
// The code is a credential until it ends, so nothing here sends it anywhere: it is text on the page, never a link, an address, a
// log line, a stored value or a button's label, and it is gone from the page, not hidden, when it ends. There is no Copy button on
// purpose: a code on the clipboard would outlive the screen's.
//
// `OwnerCodeView` draws a given state and uses no hooks, so a test calls it as a plain function (OwnerCodePane.test.tsx).
// `OwnerCodePane` is the part with hooks: it owns the flow and a client of the runtime the page runs, and asks that runtime's
// `shops.ownerCode`: Practice's gives a pretend code with nothing sent; Connected's asks the API with the person's sign-in.
import { useEffect, useReducer, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { t } from "../i18n";
import { createRuntime, type RuntimeAdapter } from "../runtime";
import { endsWords, failureWords, leftWords, OwnerCodeFlow, type OwnerCodeState } from "./ownerCode";

export interface OwnerCodeViewProps {
  state: OwnerCodeState;
  /** the time now (ms), which the line that counts the code down is read from */
  now: number;
  /** the person signed in by email and is in no shop: the section says why they see none */
  why: boolean;
  /** the person is in a shop already, so the lead is about another one */
  more: boolean;
  /** Practice's pretend code: says so */
  practice: boolean;
  onAsk: () => void;
  onDone: () => void;
}

export function OwnerCodeView(p: OwnerCodeViewProps) {
  const s = p.state;
  // A code whose time has come is never drawn, even for the moment before the flow's own end reaches the screen.
  const shown = s.kind === "showing" && p.now < s.endsAt ? s : null;
  const kind = shown ? "showing" : s.kind === "showing" ? "ended" : s.kind;
  return (
    <section className="part" aria-labelledby="people-code-title" data-testid="people-code" data-state={kind}>
      <div className="band">
        <h2 id="people-code-title" className="bh">
          {t("linkcode.title")}
        </h2>
      </div>
      {p.why && (
        <p className="row" data-testid="people-code-why">
          {t("linkcode.whyEmail")}
        </p>
      )}
      {kind !== "ended" && !shown && (
        <p className="row" data-testid="people-code-lead">
          {t(p.more ? "linkcode.leadMore" : "linkcode.lead")}
        </p>
      )}
      {p.practice && (
        <p className="hint" data-testid="people-code-practice">
          {t("linkcode.practice")}
        </p>
      )}
      {shown && (
        <div className="codebox" role="group" aria-labelledby="people-code-label" tabIndex={-1} data-testid="people-code-box">
          <span id="people-code-label" className="mut sub">
            {t("linkcode.codeLabel")}
          </span>
          <code className="codeval" data-testid="people-code-value">
            {shown.code}
          </code>
          <p className="row" data-testid="people-code-ends">
            {endsWords(shown.endsAt, p.now)}
          </p>
          <p className="mut sub" data-testid="people-code-left">
            {leftWords(shown.endsAt - p.now)}
          </p>
          <p className="row" data-testid="people-code-send">
            {t("linkcode.send")}
          </p>
          <div className="chips">
            <button type="button" className="btn" onClick={p.onAsk} data-testid="people-code-again">
              {t("linkcode.again")}
            </button>
            <button type="button" className="btn ghost" onClick={p.onDone} data-testid="people-code-done">
              {t("linkcode.done")}
            </button>
          </div>
        </div>
      )}
      {kind === "ended" && (
        <p className="msg" role="status" data-testid="people-code-ended">
          {t("linkcode.ended")}
        </p>
      )}
      {s.kind === "failed" && (
        <p className="msg err" role="alert" data-testid="people-code-error" data-code={s.code}>
          {failureWords(s.code, s.message)}
        </p>
      )}
      {!shown && (
        <div className="chips">
          <button type="button" className="btn dark" disabled={s.kind === "asking"} onClick={p.onAsk} data-testid="people-code-ask">
            {s.kind === "asking" ? t("linkcode.asking") : t(kind === "ended" ? "linkcode.again" : "linkcode.button")}
          </button>
        </div>
      )}
    </section>
  );
}

/** Waits a moment at most for a client that is opening; one the runtime cannot open now is asked anyway, and its refusal says why
 *  (PeoplePane.tsx `opened`). */
async function opened(client: RuntimeAdapter): Promise<void> {
  if (client.status === "open") return;
  await Promise.race([client.connect().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 0))]);
}

/** Draws the screen again once a second while a code is on it, so the clock line counts down, and when the window comes back to the
 *  front, since a window the system slowed or put to sleep may have run the flow's own timer late: each look asks the flow to end a
 *  code whose time has come. */
function useClock(flow: OwnerCodeFlow, ticking: boolean): void {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!ticking) return;
    const look = () => {
      flow.check();
      draw();
    };
    const id = setInterval(look, 1000);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [flow, ticking]);
}

/** Puts the keyboard where the next thing is when the flow moves and the person was in this section (or nowhere: the button they
 *  pressed went, or is disabled while the code is asked for): on the code once it shows, and on the button that asks otherwise. It
 *  never takes the keyboard from something else, so a code that ends while the person types elsewhere takes nothing from them. */
function useFocusMoves(root: RefObject<HTMLElement | null>, kind: OwnerCodeState["kind"]): void {
  const before = useRef(kind);
  useEffect(() => {
    const was = before.current;
    before.current = kind;
    const section = root.current;
    if (!section || was === kind) return;
    const at = document.activeElement;
    if (at !== document.body && !section.contains(at)) return;
    const target = kind === "showing" ? "people-code-box" : kind === "asking" ? null : "people-code-ask";
    if (target) section.querySelector<HTMLElement>(`[data-testid="${target}"]`)?.focus();
  }, [root, kind]);
}

/** Link a shop to your account, with its own client of the runtime the page runs. `why`, `more` and `practice` are what the page
 *  knows and this section does not: how the person signed in and whether they are in a shop, and whether this is Practice. */
export function OwnerCodePane({ why, more, practice }: { why: boolean; more: boolean; practice: boolean }) {
  const client = useRef<RuntimeAdapter | null>(null);
  const section = useRef<HTMLDivElement>(null);
  const [flow] = useState(() => {
    const maker = {
      async ask() {
        const own = client.current;
        if (!own) throw { code: "disconnected", message: t("bot.offline") };
        await opened(own);
        return own.request("shops.ownerCode", {});
      },
    };
    return new OwnerCodeFlow(maker);
  });
  const state = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
  useEffect(() => {
    const own = createRuntime();
    client.current = own;
    return () => {
      client.current = null;
      own.close();
      // Leaving the page takes the code with it.
      flow.dispose();
    };
  }, [flow]);
  useClock(flow, state.kind === "showing");
  useFocusMoves(section, state.kind);
  return (
    <div ref={section}>
      <OwnerCodeView state={state} now={Date.now()} why={why} more={more} practice={practice} onAsk={() => void flow.ask()} onDone={flow.done} />
    </div>
  );
}
