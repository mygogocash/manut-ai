// The app's one screen (items 240 and 330): the chat-first frame (@manut/mobile-ui/frame, inside this app's host in
// src/host.tsx) over the shared client the web app's Your Mac pages use, in the web app's tokens (the kit's variables
// under `.r`, light or dark as the phone is set), with what the app adds around it: Practice mode from the pairing screen
// ("Try without a Mac", so App Review needs no Mac, docs/ios-design.md question 9), and a way to ask for Face ID again
// after the person closed it.
import { Button } from "@manut/ui-kit";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { classifyMobileRoute, type AppStrings, type MobileLang } from "@manut/mobile-ui";
import { useColorScheme } from "@manut/ui-kit";
import { BareFrame, PhoneFrame } from "./host";
import { createPhonePrefsStore } from "./prefs";
import type { PhoneSetup, VaultWatch } from "./setup";
import { phoneStrings, phoneWordsFor, type PhoneWords } from "./strings";

type Practice = ReturnType<PhoneSetup["practice"]>;

function readInitialUnsupportedRoute(initialRoute?: string | null): string | null {
  if (initialRoute !== undefined) {
    if (!initialRoute) return null;
    return classifyMobileRoute(initialRoute).supported ? null : initialRoute;
  }
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (hash && !classifyMobileRoute(hash).supported) return hash;
  return null;
}

export function PhoneApp({ s, words, setup, watch, clock, initialRoute }: { s: AppStrings; words: PhoneWords; setup: PhoneSetup; watch: VaultWatch; clock?: () => number; initialRoute?: string | null }) {
  const initialLang: MobileLang = s.locale === "th" ? "th" : "en";
  const [lang, setLang] = useState<MobileLang>(initialLang);
  const activeS = useMemo(() => (lang === initialLang ? s : phoneStrings(lang)), [lang, initialLang, s]);
  const activeWords = useMemo(() => (lang === initialLang ? words : phoneWordsFor(lang)), [lang, initialLang, words]);
  const languageControl = useMemo(() => ({ current: lang, choose: setLang }), [lang]);
  useEffect(() => {
    if (typeof document !== "undefined" && (lang === "th" || document.documentElement.lang === "th")) {
      document.documentElement.lang = lang;
    }
  }, [lang]);
  const scheme = useColorScheme();
  const vault = useSyncExternalStore(watch.subscribe, watch.get);
  const live = setup.live;
  // A build with no API to reach is practice only, from the start, with nothing to leave it for.
  const [practice, setPractice] = useState<Practice | null>(() => (live ? null : setup.practice()));
  // Each Unlock, and each new practice, is a new mount of the frame: the live frame then reads the vault again, which asks
  // for Face ID again, and a new pretend Mac starts from its pairing screen.
  const [round, setRound] = useState(0);
  // Explicit unsupported-route tracking keeps deferred deep links (#1006, #1007, #1012) calm and visible without activating them.
  const [unsupportedRoute, setUnsupportedRoute] = useState<string | null>(() => readInitialUnsupportedRoute(initialRoute));
  useEffect(() => {
    if (initialRoute !== undefined) {
      setUnsupportedRoute(readInitialUnsupportedRoute(initialRoute));
      return;
    }
    const onHash = () => setUnsupportedRoute(readInitialUnsupportedRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [initialRoute]);
  const dismissUnsupportedRoute = () => {
    setUnsupportedRoute(null);
    if (typeof window !== "undefined" && window.location.hash && !classifyMobileRoute(window.location.hash).supported) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  };
  const same = {
    ...(clock ? { clock } : {}),
    ...(unsupportedRoute !== null ? { unsupportedRoute, onDismissUnsupportedRoute: dismissUnsupportedRoute } : {}),
    language: languageControl,
  };
  const routeCheck = classifyMobileRoute(unsupportedRoute);
  // The pins: kept on this phone for a real session, and in memory only in Practice mode, which writes nothing (src/prefs.ts).
  const livePrefs = useMemo(() => createPhonePrefsStore(), []);
  const practicePrefs = useMemo(() => createPhonePrefsStore({ practice: true }), []);

  let body: ReactNode;
  if (practice) {
    // Practice says so for as long as it lasts, at the top of every page, as the shell's compact "Practice · Exit" pill
    // (item 336), with the way out of it where there is one. A screen reader hears the whole sentence.
    const note = live
      ? { note: activeWords.frame["phone.practiceNote"], exit: () => setPractice(null) }
      : { note: activeWords.practiceOnly, testId: "phone-practice-only" };
    body = <PhoneFrame key={`practice-${round}`} s={activeS} words={activeWords} backend={practice.backend} practice={practice.practice} practiceNote={note} prefs={practicePrefs} {...same} />;
  } else if (live && (vault.refusal === "cancelled" || vault.refusal === "locked")) {
    // The vault was not opened, so the pages would only say the Macs could not be read. This says why, and asks again.
    body = (
      <BareFrame>
        {!routeCheck.supported && (
          <section className="pf-card-box" data-testid="phone-unsupported-route" role="alert">
            <p>{routeCheck.kind === "deferred_link" ? activeWords.unsupportedLink : activeWords.unsupportedRoute}</p>
            {routeCheck.label && <p className="hint">{routeCheck.label}</p>}
            <Button kind="secondary" onClick={dismissUnsupportedRoute}>
              {activeWords.frame["phone.home"]}
            </Button>
          </section>
        )}
        <section className="pf-card-box" data-testid="phone-locked">
          <p role="alert">{vault.refusal === "locked" ? activeWords.vaultLocked : activeWords.vaultCancelled}</p>
          <Button
            kind="primary"
            onClick={() => {
              watch.retry();
              setRound((n) => n + 1);
            }}
          >
            {activeWords.unlock}
          </Button>
        </section>
      </BareFrame>
    );
  } else if (live) {
    body = (
      <PhoneFrame
        key={`live-${round}`}
        s={activeS}
        words={activeWords}
        backend={live}
        practice={null}
        cloud={setup.cloud}
        offline={setup.offline}
        prefs={livePrefs}
        unpaired={
          vault.machines === 0 ? (
            <section className="pf-card-box" aria-labelledby="phone-try-title" data-testid="phone-try">
              <h2 id="phone-try-title">{activeWords.tryWithoutMac}</h2>
              <p className="hint">{activeWords.tryWithoutMacBody}</p>
              <Button
                kind="secondary"
                onClick={() => {
                  setRound((n) => n + 1);
                  setPractice(setup.practice());
                }}
              >
                {activeWords.tryWithoutMac}
              </Button>
            </section>
          ) : null
        }
        {...same}
      />
    );
  }

  return (
    <div className="r" data-t={scheme} style={{ minHeight: "100dvh", background: "var(--main)" }}>
      {body}
    </div>
  );
}
