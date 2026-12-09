// "What {name} may do" on a member's page in Settings (item 237m): each power with its answer, and for a write a choice of Asks first
// or Never. The rules are in powerRules.ts; this draws them and keeps one read and one change at a time, each dropped when the
// member or the workspace has changed by the time it answers.
import { useEffect, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import { createRuntime, type RuntimeAdapter } from "../runtime";
import { MEMBER_TEMPLATES, type PowerChoice } from "../runtime/mission";
import type { PowerAnswer } from "@manut/member-grants";
import { useStore } from "../state/store";
import { Row } from "./DevRow";
import { changePower, powerLines, readPowers, type PowersRead } from "./powerRules";

const ANSWER_WORDS: Record<PowerAnswer, Key> = { allowed: "addm.allowed", ask: "addm.ask", never: "powers.never" };

/** Whether a member's page offers its powers: the members made from a template, whose writes the owner chooses. */
export const choosesPowers = (member: string): boolean => Object.hasOwn(MEMBER_TEMPLATES, member);

export function MemberPowers({ member, name, client }: { member: string; name: string; client?: Pick<RuntimeAdapter, "request"> }) {
  const s = useStore();
  const shop = s.shops.current;
  const role = s.shops.list.find((r) => r.id === shop)?.role ?? null;
  const [read, setRead] = useState<PowersRead>({ kind: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ power: string; text: string } | null>(null);
  const [again, setAgain] = useState(0);
  // The newest read or change: an answer for an older member, workspace or read is dropped (rule 1).
  const gen = useRef(0);
  const own = useRef<Pick<RuntimeAdapter, "request"> | null>(client ?? null);

  useEffect(() => {
    if (client) {
      own.current = client;
      return;
    }
    const made = createRuntime();
    own.current = made;
    return () => {
      own.current = null;
      made.close();
    };
  }, [client]);

  useEffect(() => {
    const mine = ++gen.current;
    setRead({ kind: "loading" });
    setBusy(null);
    setProblem(null);
    const c = own.current;
    if (!c || role === "helper") return;
    void (async () => {
      const opened = c as Partial<RuntimeAdapter>;
      if (opened.status && opened.status !== "open") await opened.connect?.().catch(() => undefined);
      const got = await readPowers(c, member, shop);
      if (mine === gen.current) setRead(got);
    })();
    return () => {
      gen.current += 1;
    };
  }, [member, shop, role, again]);

  // A choice made in another window of the app is kept in the store they share, and this window shows the answer it read. Coming back
  // to this window (focus) or the store changing (storage) reads again, quietly: what is shown is replaced only by a newer read of a
  // list already shown, never while a change of ours is out, and an older refresh never overwrites a newer result (CodeRabbit on #852).
  const touch = useRef(0);
  const changing = useRef(false);
  useEffect(() => {
    if (role === "helper") return;
    const refresh = async () => {
      const c = own.current;
      if (!c || changing.current) return;
      const mine = gen.current;
      const sent = ++touch.current;
      const got = await readPowers(c, member, shop);
      if (mine !== gen.current || sent !== touch.current || changing.current) return;
      if (got.kind === "ready") setRead((was) => (was.kind === "ready" ? got : was));
    };
    const onChange = () => void refresh();
    window.addEventListener("focus", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("focus", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [member, shop, role]);

  // Where the focus goes when the control that held it goes away: to Try again after an unsure change removed the select, and to the
  // group while Try again's read replaces the button.
  const groupRef = useRef<HTMLDivElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const focusRetry = useRef(false);
  useEffect(() => {
    if (focusRetry.current && retryRef.current) {
      focusRetry.current = false;
      retryRef.current.focus();
    }
  });
  const focusInside = () => !!groupRef.current && groupRef.current.contains(document.activeElement);

  // A helper never sees what a member may do: it is the owner's to choose (the runtime refuses it too).
  if (role === "helper" || read.kind === "hidden") return null;

  const choose = async (power: string, answer: PowerChoice) => {
    const c = own.current;
    if (!c || read.kind !== "ready" || busy) return;
    const mine = gen.current;
    // a refresh on its way is out of date the moment a change is sent
    touch.current += 1;
    changing.current = true;
    setBusy(power);
    setProblem(null);
    try {
      const out = await changePower(c, member, shop, power, answer);
      if (mine !== gen.current) return;
      if (out.kind === "done") setRead({ kind: "ready", never: out.never });
      else if (out.kind === "refused") {
        // Known to have changed nothing: what was shown stays, or what the read after it said.
        if (out.never) setRead({ kind: "ready", never: out.never });
        setProblem({ power, text: out.message });
      } else {
        // Not known either way: nothing is shown as chosen until the powers are read again.
        focusRetry.current = focusInside();
        setRead({ kind: "failed" });
        setProblem({ power, text: t("powers.unsure") });
      }
    } finally {
      changing.current = false;
      if (mine === gen.current) setBusy(null);
    }
  };

  const lines = read.kind === "ready" ? powerLines(member, read.never) : [];
  return (
    <>
      <div className="st-gh" id={`powers-${member}`}>{t("powers.title", { name })}</div>
      <div
        className="st-grp"
        ref={groupRef}
        tabIndex={-1}
        data-testid="member-powers"
        aria-labelledby={`powers-${member}`}
        aria-busy={read.kind === "loading" || busy !== null}
      >
        {read.kind === "loading" && (
          <Row title={t("powers.reading")}>
            <span />
          </Row>
        )}
        {read.kind === "failed" && (
          <Row title={problem?.text ?? t("powers.readFailed", { name })} testId="member-powers-failed">
            <button
              type="button"
              className="st-btn"
              ref={retryRef}
              onClick={() => {
                // The button goes while the read is out, so the focus moves to the group first.
                if (focusInside()) groupRef.current?.focus();
                setAgain((n) => n + 1);
              }}
            >
              {t("powers.readAgain")}
            </button>
          </Row>
        )}
        {lines.map((p) => {
          const choosable = p.choices.filter((c) => c.may).length > 1;
          return (
            <Row key={p.id} title={p.label} hint={problem?.power === p.id ? problem.text : undefined} testId={`power-${p.id}`}>
              {choosable ? (
                <select
                  className="dev-in"
                  aria-label={p.label}
                  value={p.answer}
                  // Held, not disabled, while a change is out: a disabled select would lose the focus it has. A change made while
                  // held is not sent (`choose`), and the select shows the answer it had.
                  aria-disabled={busy !== null}
                  onChange={(e) => void choose(p.id, e.target.value as PowerChoice)}
                  data-testid={`power-${p.id}-answer`}
                >
                  {p.choices.map((c) => (
                    <option key={c.answer} value={c.answer} disabled={!c.may}>
                      {t(ANSWER_WORDS[c.answer])}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="st-val" data-testid={`power-${p.id}-answer`}>
                  {t(ANSWER_WORDS[p.answer])}
                </span>
              )}
            </Row>
          );
        })}
      </div>
      {read.kind === "ready" && (
        <p className="st-note" data-testid="member-powers-why">
          {t("powers.why", { name })}
        </p>
      )}
      <span className="vh" role="status" aria-live="polite">
        {/* a failed read is said here as well as drawn, once per change (CodeRabbit on #852) */}
        {problem?.text ?? (read.kind === "failed" ? t("powers.readFailed", { name }) : "")}
      </span>
    </>
  );
}
