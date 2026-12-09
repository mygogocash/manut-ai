// The person's name at the foot of the sidebar, which opens the account menu (account.md, "The Settings window" step 1;
// item 323): Settings, Language, Help and Sign out. The row opened Settings in one press before; Settings is now the menu's
// first item, and ⌘, still opens it from anywhere.
//
// Language and Help each open a second step in the same menu, as a row menu's Snooze does (RowMenu.tsx): Language lists the
// app's languages with a tick on the one in use and changes it at once (Settings › General has the same choice); Help offers
// the keyboard sheet (⌘/) and Report a problem…, the two kinds of help the app has. Sign out… is offered while a sign-in is held
// (the connected runtime): it opens Settings › Developer, where the sign-out is today, so there is still one way to sign out.
import { useEffect, useRef, useState } from "react";
import { LANG_NAMES, LANGS, preloadLangs, t, type Lang } from "../i18n";
import { keyShown, useKeys } from "../app/keyHints";
import { isMacHere, type KeyAction } from "../app/keys";
import { Icon, type IconName } from "../ui/icons";
import { KeyCaps } from "../ui/KeyCaps";
import { SidePop } from "./SidePop";
import { accountName, UpdateDot, useUpdateReady } from "./UpdateDot";

export interface AccountMenuProps {
  /** Who the row names, and the initial in its circle (onboarding/shop.ts `accountLabel`). */
  account: { name: string; initial: string };
  /** Settings is open: the row is lit, as the Settings window's own row is. */
  settings: boolean;
  lang: Lang;
  /** A sign-in is held, so Sign out… is offered. */
  signedIn: boolean;
  onSettings: () => void;
  onLanguage: (lang: Lang) => void;
  onKeySheet: () => void;
  onReport: () => void;
  onSignOut: () => void;
  /** For the unit tests: drawn open, at a step. */
  startOpen?: boolean;
  startStep?: Step;
}

type Step = "main" | "lang" | "help";

/** One item of the menu: its icon, its words, and the key that does the same from anywhere, at its tail. */
function Item({ icon, words, testId, onPress, keyAction, aria }: { icon: IconName; words: string; testId: string; onPress: () => void; keyAction?: KeyAction; aria?: { haspopup?: boolean } }) {
  const keys = useKeys();
  const shown = keyAction ? keyShown(keys, keyAction, isMacHere()) : null;
  return (
    <button type="button" role="menuitem" className="sb-mi" aria-haspopup={aria?.haspopup ? "menu" : undefined} {...(shown ? { "aria-keyshortcuts": shown.aria } : {})} onClick={onPress} data-testid={testId}>
      <Icon name={icon} />
      <span className="sb-mi-n">{words}</span>
      {shown && <KeyCaps shown={shown} className="sb-mi-k" />}
      {aria?.haspopup && <Icon name="chevron-right" className="sb-mi-on" />}
    </button>
  );
}

/** The menu's items, one step at a time. A new step puts the focus on its first item, as the menu's opening does. */
function AccountItems({ p, close }: { p: AccountMenuProps; close: (back?: boolean) => void }) {
  const [step, setStep] = useState<Step>(p.startStep ?? "main");
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    // the opening's focus is the menu's own (SidePop); only a change of step moves it here
    if (first.current) {
      first.current = false;
      return;
    }
    const items = box.current?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]');
    const ticked = box.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    (ticked ?? items?.[0])?.focus();
  }, [step]);
  const run = (f: () => void) => () => {
    close(false);
    f();
  };
  return (
    <div ref={box} role="none" className="sb-pop-step">
      {step === "main" && (
        <>
          <Item icon="gear" words={t("nav.settings")} testId="acct-settings" keyAction="settings" onPress={run(p.onSettings)} />
          <Item icon="globe" words={t("lang.title")} testId="acct-lang" aria={{ haspopup: true }} onPress={() => {
            // The languages load while the person reads the list, so the one they pick switches at once.
            preloadLangs();
            setStep("lang");
          }} />
          <Item icon="circle-question" words={t("menu.help")} testId="acct-help" aria={{ haspopup: true }} onPress={() => setStep("help")} />
          {p.signedIn && (
            <>
              <div className="sb-sep" role="separator" />
              <Item icon="log-out" words={t("menu.signOut")} testId="acct-signout" onPress={run(p.onSignOut)} />
            </>
          )}
        </>
      )}
      {step === "lang" && (
        <>
          <Item icon="chevron-left" words={t("row.snooze.back")} testId="acct-back" onPress={() => setStep("main")} />
          <div className="sb-sep" role="separator" />
          {LANGS.map((l) => (
            <button
              key={l}
              type="button"
              role="menuitemradio"
              aria-checked={l === p.lang}
              className="sb-mi"
              lang={l}
              onClick={() => {
                close(true);
                // Every pick goes through, the one already in use too: `switchLang` lets the newest pick win, so choosing the shown
                // language while an earlier pick is still loading cancels that pick (CodeRabbit on #733).
                p.onLanguage(l);
              }}
              data-testid={`acct-lang-${l}`}
            >
              <span className="sb-mi-tick" aria-hidden="true">
                {l === p.lang ? <Icon name="check" /> : null}
              </span>
              <span className="sb-mi-n">{LANG_NAMES[l]}</span>
            </button>
          ))}
        </>
      )}
      {step === "help" && (
        <>
          <Item icon="chevron-left" words={t("row.snooze.back")} testId="acct-back" onPress={() => setStep("main")} />
          <div className="sb-sep" role="separator" />
          <Item icon="keyboard" words={t("key.sheet")} testId="acct-keys" keyAction="key-sheet" onPress={run(p.onKeySheet)} />
          <Item icon="flag" words={t("menu.report")} testId="acct-report" onPress={run(p.onReport)} />
        </>
      )}
    </div>
  );
}

export function AccountMenu(p: AccountMenuProps) {
  // a quiet dot after the name, and "update ready" in its name, while a version is ready (UpdateDot.tsx, item 326)
  const ready = useUpdateReady();
  return (
    <SidePop
      className="acct"
      // the row's own test id from when it opened Settings in one press, so what names or measures the row still finds it
      testId="nav-settings"
      label={accountName(t("menu.accountLabel", { name: p.account.name }), ready)}
      current={p.settings}
      menuLabel={t("menu.account")}
      menuTestId="acct-menu"
      side="up"
      startOpen={p.startOpen}
      button={
        <>
          <span className="av" aria-hidden="true">
            {p.account.initial}
          </span>
          <span className="acct-n">{p.account.name}</span>
          <UpdateDot ready={ready} />
        </>
      }
    >
      {(close) => <AccountItems p={p} close={close} />}
    </SidePop>
  );
}
