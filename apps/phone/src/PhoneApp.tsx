// The app's one screen (items 240 and 330): the chat-first frame (@manut/mobile-ui/frame, inside this app's host in
// src/host.tsx) over the shared client the web app's Your Mac pages use, in the web app's tokens (the kit's variables
// under `.r`, light or dark as the phone is set), with what the app adds around it: Practice mode from the pairing screen
// ("Try without a Mac", so App Review needs no Mac, docs/ios-design.md question 9), and a way to ask for Face ID again
// after the person closed it.
import { Banner, Button } from "@manut/ui-kit";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import type { AppStrings } from "../../web/src/app/strings";
import { useColorScheme } from "../../web/src/ui/marks";
import { BareFrame, PhoneFrame } from "./host";
import type { PhoneSetup, VaultWatch } from "./setup";
import type { PhoneWords } from "./strings";

type Practice = ReturnType<PhoneSetup["practice"]>;

export function PhoneApp({ s, words, setup, watch, clock }: { s: AppStrings; words: PhoneWords; setup: PhoneSetup; watch: VaultWatch; clock?: () => number }) {
  const scheme = useColorScheme();
  const vault = useSyncExternalStore(watch.subscribe, watch.get);
  const live = setup.live;
  // A build with no API to reach is practice only, from the start, with nothing to leave it for.
  const [practice, setPractice] = useState<Practice | null>(() => (live ? null : setup.practice()));
  // Each Unlock, and each new practice, is a new mount of the frame: the live frame then reads the vault again, which asks
  // for Face ID again, and a new pretend Mac starts from its pairing screen.
  const [round, setRound] = useState(0);
  const same = clock ? { clock } : {};

  let body: ReactNode;
  if (practice) {
    // Practice says so for as long as it lasts, at the top of every page, with the way out of it where there is one.
    const note = live ? (
      <Banner
        tone="info"
        action={
          <Button kind="secondary" testId="phone-leave-practice" onClick={() => setPractice(null)}>
            {words.leavePractice}
          </Button>
        }
        testId="phone-practice-note"
      >
        {words.frame["phone.practiceNote"]}
      </Banner>
    ) : (
      <Banner tone="info" testId="phone-practice-only">
        {words.practiceOnly}
      </Banner>
    );
    body = <PhoneFrame key={`practice-${round}`} s={s} words={words} backend={practice.backend} practice={practice.practice} bar={<div className="pf-notes">{note}</div>} {...same} />;
  } else if (live && (vault.refusal === "cancelled" || vault.refusal === "locked")) {
    // The vault was not opened, so the pages would only say the Macs could not be read. This says why, and asks again.
    body = (
      <BareFrame>
        <section className="pf-card-box" data-testid="phone-locked">
          <p role="alert">{vault.refusal === "locked" ? words.vaultLocked : words.vaultCancelled}</p>
          <Button
            kind="primary"
            onClick={() => {
              watch.retry();
              setRound((n) => n + 1);
            }}
          >
            {words.unlock}
          </Button>
        </section>
      </BareFrame>
    );
  } else if (live) {
    body = (
      <PhoneFrame
        key={`live-${round}`}
        s={s}
        words={words}
        backend={live}
        practice={null}
        cloud={setup.cloud}
        unpaired={
          vault.machines === 0 ? (
            <section className="pf-card-box" aria-labelledby="phone-try-title" data-testid="phone-try">
              <h2 id="phone-try-title">{words.tryWithoutMac}</h2>
              <p className="hint">{words.tryWithoutMacBody}</p>
              <Button
                kind="secondary"
                onClick={() => {
                  setRound((n) => n + 1);
                  setPractice(setup.practice());
                }}
              >
                {words.tryWithoutMac}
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
