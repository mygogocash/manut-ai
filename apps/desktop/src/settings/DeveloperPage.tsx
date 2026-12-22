// Settings › Developer: which runtime this computer runs, and signing in to the API when it is Connected.
//
// - Runtime: Practice (the in-process demo team, the default) or Connected (the runtime over apps/api at one
//   origin). The choice is saved on this computer (runtime/setting.ts) and applies at the next start, which the page
//   offers when the saved choice is not the one running. What each means for the shop is said under the control, in an
//   owner's words, as it is wherever else the person chooses (SignInPanel.tsx `RuntimeWords`, item 231).
// - Sign-in: with a code sent by email (EmailSignIn.tsx), or with Apple. Until the app can ask Apple itself
//   (docs/runtime-adapter.md), an identity token and its nonce are pasted here; either way the session then lives in the
//   keychain, never on the page. The API answers "not on yet" to the email way until the owner turns it on. In Practice
//   there is no API, so the email way runs on a pretend code that it says aloud and sends nothing: this page is the one
//   place for that, to try the screens. The first run's Welcome and Settings › General sign in with the same
//   EmailSignIn and the same rows (SignInPanel.tsx), but with no API they say so instead of pretending (item 231).
//
// - Lanes and terminals in their own window (item 163n): the second window's switch, off by default, which the owner turns on once the
//   checks in docs/second-window-checks.md are done (windows/secondWindowSetting.ts). While it is off nothing else in the app changes.
//
// `DeveloperView` draws a given state, so the tests draw every one; `DeveloperPage` keeps the form's state and acts.
// The markup is Settings' own row (DevRow.tsx, as Settings.slot.tsx `Row` draws it), so the page looks like the rest of
// Settings.
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { usePlace } from "../palette/places";
import { Modes } from "../ui/Modes";
import { t, type Key } from "../i18n";
import { runtimeKind } from "../runtime";
import { sessionFor } from "../runtime/http";
import { useStore } from "../state/store";
import type { SignInState } from "../runtime/http/session";
import { pendingRestart, restartApp, saveRuntimeChoice, useSignIn } from "../runtime/link";
import { builtInOrigin, parseOrigin, readRuntimeSetting, type OriginRefusal, type RuntimeSetting } from "../runtime/setting";
import { Row } from "./DevRow";
import { EmailSignIn, SignInLive } from "./EmailSignIn";
import { RestartRow, RuntimeWords, SignedInRow, SignOutConfirm, signedOutNotice, useSignInAnnouncement, useSignOutAsk } from "./SignInPanel";
import { MakeShop, makeShopOffer } from "./MakeShop";
import { EditorSetting } from "./EditorSetting";
import { getHost } from "../sessions/host";
import { Toggle } from "../pages/kit";
import { setSecondWindowOn, useSecondWindowOn } from "../windows/secondWindowSetting";

type Mode = RuntimeSetting["mode"];

export interface DeveloperViewProps {
  /** the choice saved on this computer, which the next start runs */
  saved: RuntimeSetting;
  /** the saved choice is not the one this page started with */
  restart: boolean;
  /** the segment shown: Connected can be picked before its origin is saved */
  mode: Mode;
  originText: string;
  originError: OriginRefusal | null;
  /** the saved origin's session; null in Practice */
  signIn: SignInState | null;
  /** the last sign-out could not reach the API */
  notTold: boolean;
  token: string;
  nonce: string;
  onMode: (mode: Mode) => void;
  onOriginText: (text: string) => void;
  onSave: () => void;
  onRestart: () => void;
  onToken: (text: string) => void;
  onNonce: (text: string) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  /** a sign-in just landed on this page, so the mounted polite live region announces "Signed in" */
  announced?: boolean;
  /** ref for the Sign out button so closing the ask on Stay/Escape returns focus to it */
  signOutRef?: Ref<HTMLButtonElement>;
  /** the sign-in by email, drawn above Apple's rows when signed out and alone in Practice (EmailSignIn.tsx); none when absent */
  email?: ReactNode;
  /** Make your shop (MakeShop.tsx), drawn in a group of its own below the sign-in where `makeShopOffer` offers it */
  make?: ReactNode;
  /** Settings › Developer › Editor (EditorSetting.tsx), drawn in a group of its own; none when absent */
  editor?: ReactNode;
  /** the second window's switch (`SecondWindowRow`, item 163n), drawn in a group of its own; none when absent */
  secondWindow?: ReactNode;
}

/** What the top row says under "Not signed in", for either way in: that the API ended the session, that a sign-out could
 *  not reach the API, that the keychain did not keep a session just made, or how to sign in. */
function signedOutHint(state: SignInState, notTold: boolean): string {
  return t(signedOutNotice(state, notTold) ?? "dev.signInLead");
}

/** What Apple's row says: why the last try with an identity token failed, or how to use it. A failure of the keychain is
 *  the top row's, since either way in can meet it. */
function appleHint(state: SignInState): string {
  if (state.kind === "signed_out" && state.failure && state.failure !== "keychain") return t(`dev.fail.${state.failure}` as Key);
  return t("dev.signInHint");
}

function SignIn(p: DeveloperViewProps & { signIn: SignInState }) {
  const { signIn } = p;
  if (signIn.kind === "loading") return null;
  if (signIn.kind === "no_keychain") return <Row title={t("dev.signedOut")} hint={t("dev.noKeychain")} />;
  if (signIn.kind === "signed_in") return <SignedInRow tenant={signIn.tenant} onSignOut={p.onSignOut} buttonRef={p.signOutRef} />;
  const busy = signIn.kind === "signing_in";
  return (
    <>
      <Row title={t("dev.signedOut")} hint={signedOutHint(signIn, p.notTold)} />
      {p.email}
      <Row title={t("dev.apple")} hint={appleHint(signIn)} />
      <Row title={t("dev.token")}>
        {/* A password field, so the token is not on the screen for anyone looking over a shoulder. */}
        <input
          type="password"
          className="dev-in"
          value={p.token}
          onChange={(e) => p.onToken(e.target.value)}
          aria-label={t("dev.token")}
          autoComplete="off"
          spellCheck={false}
          data-testid="dev-token"
        />
      </Row>
      <Row title={t("dev.nonce")}>
        <input
          type="text"
          className="dev-in"
          value={p.nonce}
          onChange={(e) => p.onNonce(e.target.value)}
          aria-label={t("dev.nonce")}
          autoComplete="off"
          spellCheck={false}
          data-testid="dev-nonce"
        />
      </Row>
      <Row>
        <button type="button" className="st-btn" disabled={busy} onClick={p.onSignIn} data-testid="dev-sign-in">
          {busy ? t("dev.signingIn") : t("dev.signIn")}
        </button>
      </Row>
    </>
  );
}

export function DeveloperView(p: DeveloperViewProps) {
  return (
    <div className="st-page">
      <div className="st-gh st-gh0">{t("dev.runtime")}</div>
      <div className="st-grp">
        <Row title={t("dev.runtime")}>
          <Modes
            label={t("dev.runtime")}
            value={p.mode}
            options={[
              { value: "practice", label: t("dev.practice") },
              { value: "connected", label: t("dev.connected") },
            ]}
            onChange={(v) => p.onMode(v as Mode)}
            testId="dev-runtime"
          />
        </Row>
        {/* what each segment means for the shop, as every place that offers the choice says it (item 231) */}
        <RuntimeWords />
        {p.mode === "connected" && (
          <Row title={t("dev.origin")} hint={p.originError ? t(`dev.originBad.${p.originError}` as Key) : t("dev.originHint")}>
            <span className="st-pair">
              <input
                type="url"
                className="dev-in"
                value={p.originText}
                onChange={(e) => p.onOriginText(e.target.value)}
                aria-label={t("dev.origin")}
                autoComplete="off"
                spellCheck={false}
                data-testid="dev-origin"
              />
              <button type="button" className="st-btn" onClick={p.onSave} data-testid="dev-save">
                {t("dev.save")}
              </button>
            </span>
          </Row>
        )}
        {p.restart && <RestartRow onRestart={p.onRestart} />}
      </div>
      {p.saved.mode === "connected" && p.signIn && (
        <>
          <div className="st-gh">{t("dev.signInTitle")}</div>
          <div className="st-grp" data-testid="dev-sign">
            <SignIn {...p} signIn={p.signIn} />
            {p.signIn.kind !== "loading" && p.signIn.kind !== "no_keychain" && <SignInLive announced={p.announced ?? false} />}
          </div>
        </>
      )}
      {/* Practice has no API and no session, so the only sign-in to show is the pretend one by email, to try the screens. */}
      {p.saved.mode === "practice" && p.email && (
        <>
          <div className="st-gh">{t("dev.signInTitle")}</div>
          <div className="st-grp" data-testid="dev-sign">
            {p.email}
          </div>
        </>
      )}
      {p.editor && (
        <>
          <div className="st-gh">{t("editor.title")}</div>
          <div className="st-grp" data-testid="dev-editor-group">
            {p.editor}
          </div>
        </>
      )}
      {p.make && (
        <>
          <div className="st-gh">{t("make.title")}</div>
          <div className="st-grp" data-testid="dev-make">
            {p.make}
          </div>
        </>
      )}
      {p.secondWindow && (
        <>
          <div className="st-gh">{t("dev.secondWindow")}</div>
          <div className="st-grp" data-testid="dev-second-window-group">
            {p.secondWindow}
          </div>
        </>
      )}
    </div>
  );
}

/** The second window's switch (item 163n): off by default, and kept on this computer. */
function SecondWindowRow() {
  const on = useSecondWindowOn();
  return (
    <Row title={t("dev.secondWindow")} hint={t("dev.secondWindowHint")}>
      <Toggle on={on} label={t("dev.secondWindow")} onChange={setSecondWindowOn} testId="dev-second-window" />
    </Row>
  );
}

export function DeveloperPage() {
  const [saved, setSaved] = useState<RuntimeSetting>(() => readRuntimeSetting());
  const [mode, setMode] = useState<Mode>(saved.mode);
  // The build's own address (item 305) fills the field until another is saved: Developer is where it is overridden.
  const [originText, setOriginText] = useState(saved.mode === "connected" ? saved.origin : (builtInOrigin() ?? ""));
  const [originError, setOriginError] = useState<OriginRefusal | null>(null);
  const [token, setToken] = useState("");
  const [nonce, setNonce] = useState("");
  const [notTold, setNotTold] = useState(false);
  const origin = saved.mode === "connected" ? saved.origin : null;
  const signIn = useSignIn(origin);
  const signingIn = signIn?.kind === "signing_in";
  const announced = useSignInAnnouncement(signIn?.kind, origin);
  const signOut = useSignOutAsk(origin, signIn?.kind === "signed_in", (revoked) => setNotTold(!revoked));
  const shops = useStore().shops;
  // Once this page has made a shop it keeps saying so for as long as it shows, though the person is no longer in no shop.
  const [made, setMade] = useState(false);
  const offer = makeShopOffer({ kind: runtimeKind(), saved, restart: pendingRestart(saved), signIn, shops, made });

  // A sign-out that the API was not told of is said until the next sign-in starts, whichever way the person signs in.
  useEffect(() => {
    if (signingIn) setNotTold(false);
  }, [signingIn]);

  // Moving the choice off the shop (to Practice, or to another origin) also forgets the saved read of it.
  const save = (next: RuntimeSetting) => {
    saveRuntimeChoice(saved, next);
    setSaved(next);
  };

  const pick = (next: Mode) => {
    setMode(next);
    setOriginError(null);
    // Practice needs nothing more, so it is saved at once; Connected waits for its origin.
    if (next === "practice") save({ mode: "practice" });
  };
  // The command palette offers the other of Practice and Connected, and presses this segment's own function.
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const place = useMemo(() => ({ mode, set: (m: Mode) => pickRef.current(m) }), [mode]);
  usePlace("runtime", place);

  return (
    <>
      <DeveloperView
        saved={saved}
        restart={pendingRestart(saved)}
        mode={mode}
        originText={originText}
        originError={originError}
        signIn={signIn}
        notTold={notTold}
        token={token}
        nonce={nonce}
        announced={announced}
        signOutRef={signOut.openerRef}
        email={<EmailSignIn key={origin ?? "practice"} origin={origin} held={signingIn} />}
        editor={<EditorSetting host={getHost()} />}
        secondWindow={<SecondWindowRow />}
        make={offer ? <MakeShop key={origin ?? "practice"} practice={offer === "practice"} onMade={() => setMade(true)} /> : undefined}
        onMode={pick}
        onOriginText={setOriginText}
        onSave={() => {
          const parsed = parseOrigin(originText);
          if (!parsed.ok) return setOriginError(parsed.reason);
          setOriginError(null);
          setOriginText(parsed.origin);
          save({ mode: "connected", origin: parsed.origin });
        }}
        onRestart={restartApp}
        onToken={setToken}
        onNonce={setNonce}
        onSignIn={() => {
          if (!origin) return;
          setNotTold(false);
          void sessionFor(origin)
            .signIn(token, nonce)
            .then((state) => {
              // The token is spent once the API took it, so it leaves the page; a refused one stays to be corrected.
              if (state.kind === "signed_in") {
                setToken("");
                setNonce("");
              }
            });
        }}
        onSignOut={signOut.ask}
      />
      {signOut.asking && (
        <SignOutConfirm
          buildsOnThisMac={signOut.buildsOnThisMac}
          busy={signOut.busy}
          onStay={signOut.stay}
          onSignOut={signOut.confirm}
        />
      )}
    </>
  );
}
