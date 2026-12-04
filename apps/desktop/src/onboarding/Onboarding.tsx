// The first-run setup: the design canvas's Welcome.dc.html, then three steps in its Onboarding.dc.html look (1 About you,
// 2 What Buddy helps with, 3 Your team), then Home. It fills the window on a first run until the person presses Open
// Manut AI on the last step or Skip for now on any step, and Settings › General opens it again on About you. Its rules
// are in flow.ts and shop.ts; this file draws them, and the store moves, keeps and ends the setup (store.ts, firstRunDo
// and firstRunEnd).
//
// Item 300 (the owner, 4 Dec 2026): the app is for anyone who works with ChatGPT and for small and medium businesses of
// any kind, so nothing here talks about a shop. The canvas's look stays; its words and the second step changed.
//
// Where the canvas draws what the app cannot do yet, the setup says what happens instead rather than show a button that
// does nothing or a state that is not true:
// - Welcome's sign-in (item 231): two ways in. Connected is the email sign-in of Settings › Developer and Settings ›
//   General, the one component (settings/SignInPanel.tsx). It is real only while the app runs a Connected API, and no API
//   origin is built in, so on a fresh install it says signing in is not set up yet and Practice, on this computer, is the
//   way in. Where the app does run a Connected API, Practice is not offered, since the button would not take the person
//   to it. The canvas's LINE and Google buttons stay out: the pilot signs in by a code sent by email
//   (docs/sign-in-options.md).
// - Channels: the setup asks for none. Connecting LINE, Facebook and the rest stays in Customize › Connections, for
//   whoever needs it.
// - Your team: nobody is added for the person (item 237e). The step offers the members' templates that fit the kinds of
//   work picked, each added only when the person presses its Add, and the store adds those when the setup ends, where
//   the runtime lets the person choose the team (createStore.ts, firstRunEnd).
// - The person's name: the canvas takes it from sign-in, so About you asks for it, and it may stay empty.
// The language choice offers the app's own languages; Thai, which the canvas offers beside English, is not one yet.
import { useEffect, useRef, type FormEvent } from "react";
import "./onboarding.css";
import { LANG_NAMES, LANG_TAG, LANGS, t, type Key, type Lang } from "../i18n";
import { holdImeEnter } from "../lib/ime";
import { startedOrigin } from "../runtime/link";
import { MEMBER_TEMPLATES } from "../runtime/mission";
import { SignInPanel } from "../settings/SignInPanel";
import { useStore } from "../state/store";
import { BrandMark } from "../sidebar/menuIcons";
import { Avatar } from "../ui";
import { KINDS, SHOP_LIMITS, templatesFor, type Kind, type ShopProfile } from "./shop";
import { problemsOf, stepMark, STEPS, type FlowEvent, type FlowState, type Problem, type Step, type TextField } from "./flow";

const STEP_LABEL: Record<Step, Key> = { about: "onb.step.about", help: "onb.step.help", team: "onb.step.team" };
const TITLE: Record<Step, Key> = { about: "onb.about.title", help: "onb.help.title", team: "onb.team.title" };
const LEAD: Record<Step, Key> = { about: "onb.about.lead", help: "onb.help.lead", team: "onb.team.lead" };

/** Each kind of work in the person's words. */
const KIND_WORDS: Record<Kind, Key> = {
  writing: "onb.kind.writing",
  research: "onb.kind.research",
  documents: "onb.kind.documents",
  customers: "onb.kind.customers",
  marketing: "onb.kind.marketing",
  planning: "onb.kind.planning",
  coding: "onb.kind.coding",
};

/** The control a refused Next sends the keyboard to, for each problem, so the person lands on what is missing. */
function problemTarget(p: Problem): string {
  return p === "kinds" ? `frun-kind-${KINDS[0]}` : "frun-title";
}

export interface OnboardingViewProps {
  flow: FlowState;
  /** the language the app speaks now, which Welcome's choice shows pressed */
  lang: Lang;
  /** the app runs a Connected API, so Practice is not a way in here and Welcome leaves its card out (item 231) */
  connected?: boolean;
  onEvent: (e: FlowEvent) => void;
  onLang: (l: Lang) => void;
  /** Skip for now, and Open Manut AI on the last step */
  onEnd: () => void;
}

/** A field's label, with the canvas's quiet "Optional" after it where the field may stay empty. The label is one text
 *  node and a span, so its name reads "Your name Optional" with the space a screen reader needs. */
function FieldLabel({ id, label, optional }: { id: string; label: Key; optional?: boolean }) {
  return (
    <label htmlFor={id}>
      {optional ? `${t(label)} ` : t(label)}
      {optional && <span className="mut">{t("onb.optional")}</span>}
    </label>
  );
}

/** Welcome: the brand, then the two ways in, each with its name and what it means in one line (the same words every
 *  place that offers the choice says, src/i18n/en/signin.ts): Connected, the person's real account, which signs in with
 *  the one sign-in the app has (SignInPanel.tsx, as Settings › General and Developer draw it), and Practice, a sample
 *  workspace on this computer, whose button goes on to About you. */
export function Welcome({ lang, connected, onEvent, onLang }: Pick<OnboardingViewProps, "lang" | "connected" | "onEvent" | "onLang">) {
  const go = (
    <>
      <button type="button" className="btn dark big" onClick={() => onEvent({ type: "next" })} data-testid="frun-continue">
        {t("onb.welcome.continue")}
      </button>
      <p className="fnote">{t("onb.welcome.stays")}</p>
    </>
  );
  return (
    <div className="hero">
      <h1 className="wlock" id="frun-title" tabIndex={-1}>
        <BrandMark size={56} />
        Manut AI
      </h1>
      <p className="tagline">{t("onb.welcome.tagline")}</p>
      <div className="ways">
        <section className="way" aria-labelledby="frun-way-connected" data-testid="frun-way-connected">
          <h2 id="frun-way-connected">{t("dev.connected")}</h2>
          <p>{t("signin.connected")}</p>
          <SignInPanel noApi="onb.welcome.noApi" />
          {/* Where the app runs a Connected API, this is the only way in, so the button to go on is here. */}
          {connected && go}
        </section>
        {!connected && (
          <section className="way" aria-labelledby="frun-way-practice" data-testid="frun-way-practice">
            <h2 id="frun-way-practice">{t("dev.practice")}</h2>
            <p>{t("signin.practice")}</p>
            {go}
          </section>
        )}
      </div>
      <div className="langs" role="group" aria-label={t("lang.title")}>
        {LANGS.map((l) => (
          // Each language is written in its own words and marked as that language, so a screen reader says it right.
          <button key={l} type="button" className="fchip" aria-pressed={l === lang} lang={LANG_TAG[l]} onClick={() => onLang(l)} data-testid={`frun-lang-${l}`}>
            {LANG_NAMES[l]}
          </button>
        ))}
      </div>
      <p className="fnote">{t("onb.welcome.promise")}</p>
    </div>
  );
}

/** One text field of About you: its label, the input and the line of help under it. Every field here may stay empty. */
function TextRow({ field, d, onEvent, label, help, placeholder, autoComplete }: {
  field: TextField;
  d: ShopProfile;
  onEvent: (e: FlowEvent) => void;
  label: Key;
  help: Key;
  placeholder?: Key;
  autoComplete?: string;
}) {
  const id = `frun-${field}`;
  return (
    <div className="field">
      <FieldLabel id={id} label={label} optional />
      <input
        id={id}
        className="input"
        type="text"
        autoComplete={autoComplete ?? "off"}
        maxLength={SHOP_LIMITS[field]}
        placeholder={placeholder ? t(placeholder) : undefined}
        value={d[field]}
        onChange={(e) => onEvent({ type: "edit", field, value: e.target.value })}
        aria-describedby={`${id}-help`}
        data-testid={id}
      />
      <span className="help" id={`${id}-help`}>
        {t(help)}
      </span>
    </div>
  );
}

function AboutStep({ d, onEvent }: { d: ShopProfile; onEvent: (e: FlowEvent) => void }) {
  return (
    <>
      <TextRow field="person" d={d} onEvent={onEvent} label="onb.about.person" help="onb.about.personHelp" autoComplete="name" />
      <TextRow field="shop" d={d} onEvent={onEvent} label="onb.about.work" help="onb.about.workHelp" placeholder="onb.about.workPh" autoComplete="organization" />
      <TextRow field="does" d={d} onEvent={onEvent} label="onb.about.does" help="onb.about.doesHelp" placeholder="onb.about.doesPh" />
      <TextRow field="role" d={d} onEvent={onEvent} label="onb.about.role" help="onb.about.roleHelp" placeholder="onb.about.rolePh" autoComplete="organization-title" />
    </>
  );
}

function HelpStep({ d, bad, onEvent }: { d: ShopProfile; bad: (p: Problem) => boolean; onEvent: (e: FlowEvent) => void }) {
  return (
    <div className="field" role="group" aria-labelledby="frun-kinds" aria-describedby="frun-kinds-help">
      <span className="lab" id="frun-kinds">
        {t("onb.help.band")}
      </span>
      <div className="fchips">
        {KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className="fchip"
            aria-pressed={d.kinds.includes(k)}
            id={`frun-kind-${k}`}
            onClick={() => onEvent({ type: "kind", kind: k })}
            data-testid={`frun-kind-${k}`}
          >
            {t(KIND_WORDS[k])}
          </button>
        ))}
      </div>
      {/* Live, as the canvas's note under the chips is: the error a refused Next puts here is read out where it
          appears, because the keyboard lands on the first chip, not on this line. */}
      <span className={bad("kinds") ? "help err" : "help"} id="frun-kinds-help" aria-live="polite">
        {bad("kinds") ? t("onb.help.err") : t("onb.help.hint")}
      </span>
    </div>
  );
}

/** Your team: the members' templates that fit the kinds picked, each with its own Add, which the person presses to
 *  choose it. Nobody is on by default (item 237e), and each starts in practice mode. */
function TeamStep({ d, onEvent }: { d: ShopProfile; onEvent: (e: FlowEvent) => void }) {
  const offered = templatesFor(d.kinds);
  const who = d.shop.trim() || d.person.trim() || t("onb.team.you");
  return (
    <>
      <div className="part">
        <div className="band">
          <span>{t("onb.team.band", { name: who })}</span>
          <span>{t("onb.team.drafts")}</span>
        </div>
        {offered.length ? (
          <ul className="rows">
            {offered.map((name) => {
              const m = MEMBER_TEMPLATES[name];
              const on = d.members.includes(name);
              return (
                <li key={name} className="rowl" data-testid={`frun-team-${name}`}>
                  {/* The app's own avatars, as the Team page draws them: the canvas's drawn faces are not in the app yet. */}
                  <Avatar bot={name} size={40} />
                  <span className="grow">
                    <span className="l1">{m.name}</span>
                    <span className="l2">{t(m.role)}</span>
                  </span>
                  <span className="tag">{t("onb.team.practice")}</span>
                  {/* A toggle whose name stays the same pressed or not, so a screen reader says "Add Nam, pressed". */}
                  <button
                    type="button"
                    className="btn"
                    aria-pressed={on}
                    aria-label={t("onb.team.addName", { name: m.name })}
                    onClick={() => onEvent({ type: "member", name })}
                    data-testid={`frun-add-${name}`}
                  >
                    {on ? t("onb.team.added") : t("onb.team.add")}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="none" data-testid="frun-team-none">
            {t("onb.team.none")}
          </p>
        )}
      </div>
      <p className="fnote">{t("onb.team.hint")}</p>
    </>
  );
}

export function OnboardingView({ flow, lang, connected, onEvent, onLang, onEnd }: OnboardingViewProps) {
  const { screen, draft: d, problems } = flow;
  const bad = (p: Problem) => problems.includes(p);
  // A new screen takes the keyboard to its heading, so a screen reader reads where the person now is and Tab starts
  // from the top. The first screen keeps the page's own start.
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    document.getElementById("frun-title")?.focus();
  }, [screen]);

  if (screen === "welcome") {
    return (
      <div className="frun welcome" data-testid="first-run" data-screen="welcome" lang={lang}>
        <Welcome lang={lang} connected={connected} onEvent={onEvent} onLang={onLang} />
      </div>
    );
  }

  const next = (e: FormEvent) => {
    e.preventDefault();
    const missing = problemsOf(screen, d);
    onEvent({ type: "next" });
    // A refused Next leaves the person on what is missing first; its error is that control's description.
    if (missing.length) document.getElementById(problemTarget(missing[0]))?.focus();
  };
  const at = STEPS.indexOf(screen);
  return (
    <div className="frun" data-testid="first-run" data-screen={screen} lang={lang}>
      <header className="top">
        <div className="fbrand">
          <BrandMark size={28} />
          <span>Manut AI</span>
        </div>
        <ol className="stepper" aria-label={t("onb.steps")}>
          {STEPS.map((st, i) => {
            const mark = stepMark(st, screen);
            return (
              <li key={st} className={mark ? `stp ${mark}` : "stp"} aria-current={mark === "now" ? "step" : undefined}>
                <i>{i + 1}</i>
                {t(STEP_LABEL[st])}
              </li>
            );
          })}
        </ol>
        <div className="acts">
          <span className="count">{t("onb.stepOf", { n: at + 1, total: STEPS.length })}</span>
        </div>
      </header>
      {/* One form per step, so Enter in a field is the step's Next, as the browser does for any form. */}
      <form className="col" noValidate onKeyDown={holdImeEnter} onSubmit={next}>
        <div>
          <h1 id="frun-title" tabIndex={-1}>
            {t(TITLE[screen])}
          </h1>
          <p className="lead">{t(LEAD[screen])}</p>
        </div>
        {screen === "about" ? (
          <AboutStep d={d} onEvent={onEvent} />
        ) : screen === "help" ? (
          <HelpStep d={d} bad={bad} onEvent={onEvent} />
        ) : (
          <TeamStep d={d} onEvent={onEvent} />
        )}
        {/* The canvas's row: Back on the left, then Skip for now and Next on the right, and Open Manut AI on the last
            step. Back on About you returns to Welcome. Skip for now ends the setup and lands on Home, keeping what was
            typed; it is left off the last step, where Open Manut AI does the same. */}
        <div className="foot" data-testid="frun-foot">
          <button type="button" className="btn" onClick={() => onEvent({ type: "back" })} data-testid="frun-back">
            {t("onb.back")}
          </button>
          <span className="sp" />
          {screen === "team" ? (
            <button type="button" className="btn dark" onClick={onEnd} data-testid="frun-open">
              {t("onb.open")}
            </button>
          ) : (
            <>
              <button type="button" className="lk" onClick={onEnd} data-testid="frun-skip">
                {t("onb.skip")}
              </button>
              <button type="submit" className="btn dark" data-testid="frun-next">
                {t("onb.next")}
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}

/** The setup on the app's store. App.tsx draws it in place of the window while the store holds a setup. */
export function Onboarding() {
  const s = useStore();
  const flow = s.ui.firstRun;
  if (!flow) return null;
  return (
    <OnboardingView
      flow={flow}
      lang={s.ui.lang}
      connected={startedOrigin() !== null}
      onEvent={s.firstRunDo}
      onLang={s.setLanguage}
      onEnd={s.firstRunEnd}
    />
  );
}
