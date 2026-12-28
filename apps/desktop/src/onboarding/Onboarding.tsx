// The first run (item 329, the chat-first redesign; docs/design/redesign/flows/account.md, "Sign up and sign in" and "Name your
// workspace"): Welcome signs the person in, one page asks what the workspace is called, one page offers two optional rows of
// chips (what you do, where people write to you), and then Home says hello (pages/firstHello.ts). It fills the window on a first
// run until the workspace is made, and Settings › General opens it again on the name. Its rules are in flow.ts and shop.ts;
// this file draws them, and the store moves, keeps and ends the setup (createStore.ts, firstRunDo and firstRunMake).
//
// Where the flow draws what the app does differently, the look is the flow's and the behaviour is the app's:
// - Welcome's sign-in is a code sent by email (item 305), not the flow's link, and LINE is not offered (docs/sign-in-options.md).
//   Connected is the one sign-in component (settings/SignInPanel.tsx); it is real only while the app runs a Connected API, and
//   no API origin is built in, so on a fresh install it says signing in is not set up yet and Practice, on this computer, is
//   the way in (item 231). Where the app does run a Connected API, Practice is not offered.
// - The workspace profile is saved on this computer (`manut.shop`), and when an owned workspace is connected the typed name
//   is also sent through `workspace.rename` so the switcher shows the chosen name instead of a default placeholder (item 371).
// - The person's own name is not asked: the flow takes it from sign-in, which gives none here, so Manut greets the workspace.
// The language choice offers the app's own languages; Thai, which the canvas offers beside English, is not one yet.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FAMILY } from "@manut/faces";
import { Button, Spinner } from "@manut/ui-kit";
import "./onboarding.css";
import { LANG_NAMES, LANG_TAG, LANGS, preloadLangs, t, type Lang } from "../i18n";
import { holdImeEnter } from "../lib/ime";
import { useOnline } from "../lib/online";
import { startedOrigin } from "../runtime/link";
import { SignInPanel } from "../settings/SignInPanel";
import { useStore } from "../state/store";
import { BrandMark } from "../sidebar/menuIcons";
import { DrawnFace } from "../ui";
import { DOES_NAME, PLACE_NAME } from "../pages/firstHello";
import { CHANNELS, DOES, initialOf, NAME_LIMIT } from "./shop";
import { canTryPracticeRehearsal, namePlace, problemsOf, type FlowEvent, type FlowState } from "./flow";
import { FirstSafeCard } from "./FirstSafe";
import { PracticeRehearsal } from "./PracticeRehearsal";
import "./onboardingU2.css";

const WELCOME_CAST = [FAMILY.mali, FAMILY.ploy, FAMILY.manut, FAMILY.arm, FAMILY.nok, FAMILY.kit] as const;

export interface OnboardingViewProps {
  flow: FlowState;
  /** the language the app speaks now, which Welcome's choice shows pressed */
  lang: Lang;
  /** the app runs a Connected API, so Practice is not a way in here and Welcome leaves its card out (item 231) */
  connected?: boolean;
  /** this window has no connection. Only a Connected app needs one, so it is only set for one. */
  offline?: boolean;
  onEvent: (e: FlowEvent) => void;
  onLang: (l: Lang) => void;
  /** Continue or Skip on the chips' page: makes the workspace */
  onMake: () => void;
}

/** Welcome: the brand, then the two ways in, each with its name and what it means in one line (the same words every place that
 *  offers the choice says, src/i18n/en/signin.ts): Connected, which signs in with the one sign-in the app has
 *  (SignInPanel.tsx, as Settings › General and Developer draw it), and Practice, a sample on this computer, whose button goes
 *  on to the name. */
export function Welcome({
  lang,
  connected,
  offline,
  onEvent,
  onLang,
  onRehearse,
}: Pick<OnboardingViewProps, "lang" | "connected" | "offline" | "onEvent" | "onLang"> & { onRehearse?: () => void }) {
  const go = (
    <>
      <button type="button" className="btn dark big" onClick={() => onEvent({ type: "next" })} data-testid="frun-continue">
        {t("onb.welcome.continue")}
      </button>
      {canTryPracticeRehearsal(connected) && (
        <Button className="pr-entry" onClick={onRehearse} testId="frun-practice-rehearsal">
          {t("onb.practice.try")}
        </Button>
      )}
      <p className="fnote">{t("onb.welcome.stays")}</p>
    </>
  );
  return (
    <div className="frun-split">
      <div className="frun-aside">
        <h1 className="wlock" id="frun-title" tabIndex={-1}>
          <BrandMark size={36} />
          Manut AI
        </h1>
        <p className="tagline">{t("onb.welcome.tagline")}</p>
        <div className="frun-cast" aria-hidden="true">
          {WELCOME_CAST.map((look, i) => (
            <DrawnFace key={i} look={look} size={52} />
          ))}
        </div>
      </div>
      <div className="frun-main">
        <div className="frun-welcome-body">
          <div className="ways">
            <section className="way" aria-labelledby="frun-way-connected" data-testid="frun-way-connected">
              <h2 id="frun-way-connected">{t("dev.connected")}</h2>
              <p>{t("signin.connected")}</p>
              {/* The flow's Offline, said where the sign-in is: signing in needs the connection, and the form is not offered to type into. */}
              {connected && offline ? (
                <p className="help err" role="alert" data-testid="frun-offline">
                  {t("onb.welcome.offline")}
                </p>
              ) : (
                <SignInPanel noApi="onb.welcome.noApi" />
              )}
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
          {/* The other dictionaries (459 KiB gzip) are fetched only when a person reaches for the picker: focus (keyboard, and a
              tap or click, which focus a button) or a pointer over it. A pick that comes before they arrive still works, since
              `switchLang` loads and then switches, and a newer pick wins. `preloadLangs` skips what is in place, so a second
              reach fetches nothing more. */}
          <div className="langs" role="group" aria-label={t("lang.title")} onFocus={preloadLangs} onPointerEnter={preloadLangs}>
            {LANGS.map((l) => (
              // Each language is written in its own words and marked as that language, so a screen reader says it right.
              <button key={l} type="button" className="fchip" aria-pressed={l === lang} lang={LANG_TAG[l]} onClick={() => onLang(l)} data-testid={`frun-lang-${l}`}>
                {LANG_NAMES[l]}
              </button>
            ))}
          </div>
          <p className="fnote">{t("onb.welcome.promise")}</p>
        </div>
      </div>
    </div>
  );
}

/** The flow's one question: the name, with a live preview of the menu's top and the countdown over the last ten characters.
 *  Continue is off until there is one character, and offline for a Connected app, with the reason beside it. */
function NameStep({ flow, offline, onEvent }: { flow: FlowState; offline?: boolean; onEvent: (e: FlowEvent) => void }) {
  const name = flow.draft.shop;
  const bad = flow.problems.includes("name");
  const left = namePlace(name);
  // The counter and the error are one line under the field: the limit when it is reached, the count over the last ten.
  const note = bad ? t("onb.name.err") : left === null ? t("onb.name.help") : left === 0 ? t("onb.name.max", { n: NAME_LIMIT }) : t("onb.name.left", { n: left });
  const warn = bad || (left !== null && left <= 0);
  return (
    <>
      <div className="field">
        <label htmlFor="frun-name">{t("onb.name.label")}</label>
        <input
          id="frun-name"
          className="input"
          type="text"
          autoComplete="organization"
          autoFocus
          value={name}
          onChange={(e) => onEvent({ type: "name", value: e.target.value })}
          aria-invalid={bad || undefined}
          aria-describedby="frun-name-help"
          data-testid="frun-name"
        />
        <span className={warn ? "help err" : "help"} id="frun-name-help" aria-live="polite" data-testid="frun-name-help">
          {note}
        </span>
      </div>
      {/* The top of the menu as it will be: the workspace's initial and its name. A picture of what the field sets, so it is
          left out of the reading order, where the field already says the same words. */}
      {name.trim() && (
        <div className="fprev" aria-hidden="true" data-testid="frun-preview">
          <span className="fav">{initialOf(name)}</span>
          <span className="fname">{name.trim()}</span>
        </div>
      )}
      {offline && (
        <p className="help err" id="frun-offline" data-testid="frun-offline">
          {t("onb.makeOffline")}
        </p>
      )}
      <div className="foot" data-testid="frun-foot">
        <button type="button" className="btn" onClick={() => onEvent({ type: "back" })} data-testid="frun-back">
          {t("onb.back")}
        </button>
        <span className="sp" />
        <button type="submit" className="btn dark" disabled={!name.trim() || offline} aria-describedby={offline ? "frun-offline" : undefined} data-testid="frun-next">
          {t("onb.continue")}
        </button>
      </div>
    </>
  );
}

/** The two rows of chips, each a group of checkboxes, then Continue and Skip: both make the workspace, and skipping lands
 *  directly on the first task with the composer focused while keeping optional setup reachable from Settings (UX G01, #1110).
 *  Pressed again after an error, Skip or Continue tries again with what was typed. */
function AboutStep({ flow, offline, onEvent, onMake }: { flow: FlowState; offline?: boolean; onEvent: (e: FlowEvent) => void; onMake: () => void }) {
  const skipBtn = useRef<HTMLButtonElement>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);
  const lastAction = useRef<"skip" | "continue">("continue");
  const prevMaking = useRef(flow.making);
  useEffect(() => {
    // When a save attempt disables the pressed button and then fails, restore focus to that button if focus dropped to body.
    if (prevMaking.current === "making" && flow.making === "failed") {
      if (typeof document !== "undefined" && (document.activeElement === document.body || !document.activeElement)) {
        (lastAction.current === "skip" ? skipBtn.current : nextBtn.current)?.focus();
      }
    }
    prevMaking.current = flow.making;
  }, [flow.making]);
  const skip = () => {
    lastAction.current = "skip";
    onEvent({ type: "skip" });
    onMake();
  };
  const { draft: d, making } = flow;
  const busy = making === "making";
  return (
    <>
      <div className="field" role="group" aria-labelledby="frun-does-h">
        <span className="lab" id="frun-does-h">
          {t("onb.about.does")}
        </span>
        <div className="fchips">
          {DOES.map((k) => (
            <button key={k} type="button" role="checkbox" className="fchip" aria-checked={d.does.includes(k)} disabled={busy} onClick={() => onEvent({ type: "does", kind: k })} data-testid={`frun-does-${k}`}>
              {t(DOES_NAME[k])}
            </button>
          ))}
        </div>
      </div>
      <div className="field" role="group" aria-labelledby="frun-where-h">
        <span className="lab" id="frun-where-h">
          {t("onb.about.where")}
        </span>
        <div className="fchips">
          {CHANNELS.map((c) => (
            <button key={c} type="button" role="checkbox" className="fchip" aria-checked={d.places.includes(c)} disabled={busy} onClick={() => onEvent({ type: "place", channel: c })} data-testid={`frun-place-${c}`}>
              {t(PLACE_NAME[c])}
            </button>
          ))}
        </div>
      </div>
      <FirstSafeCard />
      {making === "failed" && (
        <p className="help err" role="alert" data-testid="frun-make-err">
          {t("onb.makeErr")}
        </p>
      )}
      {offline && (
        <p className="help err" id="frun-offline" data-testid="frun-offline">
          {t("onb.makeOffline")}
        </p>
      )}
      <div className="foot" data-testid="frun-foot">
        <button type="button" className="btn" disabled={busy} onClick={() => onEvent({ type: "back" })} data-testid="frun-back">
          {t("onb.back")}
        </button>
        <span className="sp" />
        {/* Skip leaves both rows unanswered, whatever was picked, and makes the workspace. */}
        <button ref={skipBtn} type="button" className="lk" disabled={busy || offline} onClick={skip} data-testid="frun-skip">
          {t("onb.skip")}
        </button>
        <button
          ref={nextBtn}
          type="submit"
          className="btn dark"
          disabled={busy || offline}
          aria-busy={busy || undefined}
          aria-describedby={offline ? "frun-offline" : undefined}
          onClick={() => {
            lastAction.current = "continue";
          }}
          data-testid="frun-next"
        >
          {busy ? (
            <>
              <Spinner tone="current" /> {t("onb.making")}
            </>
          ) : (
            t("onb.continue")
          )}
        </button>
      </div>
    </>
  );
}

export function OnboardingView({ flow, lang, connected, offline, onEvent, onLang, onMake }: OnboardingViewProps) {
  const { screen, draft: d } = flow;
  // Ephemeral offline sample rehearsal stays purely in local UI state so opening or exiting it never dispatches to the store or writes storage.
  const [rehearsing, setRehearsing] = useState(false);
  // A new screen takes the keyboard to its heading, so a screen reader reads where the person now is. The first screen keeps
  // the page's own start (the name field is focused on load, as the flow says of the sign-in's field).
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    setRehearsing(false);
    document.getElementById("frun-title")?.focus();
  }, [screen]);
  if (screen === "welcome") {
    if (rehearsing && canTryPracticeRehearsal(connected)) {
      return (
        <PracticeRehearsal
          lang={lang}
          onExit={() => {
            setRehearsing(false);
            // Restore keyboard focus to the Welcome button that opened the sample rehearsal.
            requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="frun-practice-rehearsal"]')?.focus());
          }}
          onContinueSetup={() => {
            setRehearsing(false);
            onEvent({ type: "next" });
          }}
        />
      );
    }
    return (
      <div className="frun frun-u2 welcome" data-testid="first-run" data-screen="welcome" lang={lang}>
        <Welcome lang={lang} connected={connected} offline={offline} onEvent={onEvent} onLang={onLang} onRehearse={() => setRehearsing(true)} />
      </div>
    );
  }

  // Continue and Skip are both the form's submit: Enter in the name is the name's Continue, and on the chips' page either
  // button makes the workspace. A refused Continue leaves the person in the field, whose error is its description.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (screen === "name") {
      const missing = problemsOf("name", d);
      onEvent({ type: "next" });
      if (missing.length) document.getElementById("frun-name")?.focus();
    } else if (!offline) onMake();
  };
  const stepNum = screen === "name" ? 1 : 2;
  return (
    <div className="frun frun-u2" data-testid="first-run" data-screen={screen} lang={lang}>
      <div className="frun-split">
        <aside className={screen === "about" ? "frun-aside frun-aside-work" : "frun-aside"}>
          <div className="frun-brand-row" aria-hidden="true">
            <BrandMark size={30} />
            <span>Manut AI</span>
          </div>
          <div className="frun-step-bar" data-testid="frun-step-bar">
            <span className="frun-step-label">{t("onb.step", { n: stepNum, total: 2 })}</span>
            <span className="frun-step-track" aria-hidden="true">
              <i className={screen === "name" ? "frun-step-fill frun-step-half" : "frun-step-fill frun-step-full"} />
            </span>
          </div>
          <p className="frun-aside-title" aria-hidden="true">{t(screen === "name" ? "onb.name.title" : "onb.safe.title")}</p>
          <p className="frun-aside-lead" aria-hidden="true">{t(screen === "name" ? "onb.name.help" : "onb.welcome.promise")}</p>
          <div className="frun-cast" aria-hidden="true">
            {WELCOME_CAST.map((look, i) => (
              <DrawnFace key={i} look={look} size={50} />
            ))}
          </div>
        </aside>
        <div className="frun-main">
          <form className="col" noValidate onKeyDown={holdImeEnter} onSubmit={submit}>
            <div>
              <h1 id="frun-title" tabIndex={-1}>
                {t(screen === "name" ? "onb.name.title" : "onb.about.title")}
              </h1>
              {screen === "about" && <p className="lead">{t("onb.about.lead")}</p>}
            </div>
            {screen === "name" ? <NameStep flow={flow} offline={offline} onEvent={onEvent} /> : <AboutStep flow={flow} offline={offline} onEvent={onEvent} onMake={onMake} />}
          </form>
        </div>
      </div>
    </div>
  );
}

/** The setup on the app's store. App.tsx draws it in place of the window while the store holds a setup. */
export function Onboarding() {
  const s = useStore();
  const online = useOnline();
  const flow = s.ui.firstRun;
  if (!flow) return null;
  const connected = startedOrigin() !== null;
  return (
    <OnboardingView
      flow={flow}
      lang={s.ui.lang}
      connected={connected}
      offline={connected && !online}
      onEvent={s.firstRunDo}
      onLang={s.setLanguage}
      onMake={() => void s.firstRunMake()}
    />
  );
}
