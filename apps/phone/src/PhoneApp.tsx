// The app's one screen (item 240): the web app's Your Mac pages (apps/web/src/app/mac/MacTab.tsx) as they are, in the
// web app's frame (the kit's variables under `.r`, light or dark as the phone is set), with what the app adds around
// them: Practice mode from the pairing screen ("Try without a Mac", so App Review needs no Mac, docs/ios-design.md
// question 9), and a way to ask for Face ID again after the person closed it.
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { MacTab } from "../../web/src/app/mac/MacTab";
import type { AppStrings } from "../../web/src/app/strings";
import { BrandMark, useColorScheme } from "../../web/src/ui/marks";
import type { PhoneSetup, VaultWatch } from "./setup";
import type { PhoneWords } from "./strings";
import "./phone.css";

type Practice = ReturnType<PhoneSetup["practice"]>;

export function PhoneApp({ s, words, setup, watch }: { s: AppStrings; words: PhoneWords; setup: PhoneSetup; watch: VaultWatch }) {
  const scheme = useColorScheme();
  const vault = useSyncExternalStore(watch.subscribe, watch.get);
  const live = setup.live;
  // A build with no API to reach is practice only, from the start, with nothing to leave it for.
  const [practice, setPractice] = useState<Practice | null>(() => (live ? null : setup.practice()));
  // Each Unlock, and each new practice, is a new mount of the pages: the live pages then read the vault again, which asks
  // for Face ID again, and a new pretend Mac starts from its pairing screen.
  const [round, setRound] = useState(0);

  let body: ReactNode;
  if (practice) {
    body = (
      <>
        {live ? (
          <button type="button" className="btn phone-tap" style={{ alignSelf: "flex-start" }} data-testid="phone-leave-practice" onClick={() => setPractice(null)}>
            {words.leavePractice}
          </button>
        ) : (
          <p className="banner info" role="note" style={{ margin: 0 }} data-testid="phone-practice-only">
            {words.practiceOnly}
          </p>
        )}
        <MacTab key={`practice-${round}`} s={s} backend={practice.backend} practice={practice.practice} />
      </>
    );
  } else if (live && (vault.refusal === "cancelled" || vault.refusal === "locked")) {
    // The vault was not opened, so the pages would only say the Macs could not be read. This says why, and asks again.
    body = (
      <section className="box phone-card" data-testid="phone-locked">
        <p role="alert">{vault.refusal === "locked" ? words.vaultLocked : words.vaultCancelled}</p>
        <button
          type="button"
          className="btn dark phone-tap"
          style={{ alignSelf: "flex-start" }}
          onClick={() => {
            watch.retry();
            setRound((n) => n + 1);
          }}
        >
          {words.unlock}
        </button>
      </section>
    );
  } else if (live) {
    body = (
      <>
        <MacTab key={`live-${round}`} s={s} backend={live} />
        {vault.machines === 0 && (
          <section className="box phone-card" aria-labelledby="phone-try-title" data-testid="phone-try">
            <h2 id="phone-try-title" style={{ fontSize: 16 }}>
              {words.tryWithoutMac}
            </h2>
            <p className="hint">{words.tryWithoutMacBody}</p>
            <button
              type="button"
              className="btn phone-tap"
              style={{ alignSelf: "flex-start" }}
              onClick={() => {
                setRound((n) => n + 1);
                setPractice(setup.practice());
              }}
            >
              {words.tryWithoutMac}
            </button>
          </section>
        )}
      </>
    );
  }

  return (
    <div className="r" data-t={scheme} style={{ minHeight: "100dvh", background: "var(--main)" }}>
      <main className="col phone">
        <header className="phone-head">
          <BrandMark />
          <span>Manut AI</span>
        </header>
        {body}
      </main>
    </div>
  );
}
