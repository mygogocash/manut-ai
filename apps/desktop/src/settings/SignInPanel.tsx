// Signing in where an owner looks for it (item 231, issue #211, from item 220's coverage audit): the sign-in of Settings ›
// Developer on the first run's Welcome and in Settings › General, and Practice and Connected named in an owner's words
// wherever the person chooses between them.
//
// The sign-in is the one Developer has: `EmailSignIn` (a code sent by email), its session in the keychain, its signed-in row.
// This file does not draw any of it again. It decides which state of it a place shows, and the three places (Welcome in
// onboarding/Onboarding.tsx, General in Settings.slot.tsx, Developer in DeveloperPage.tsx) draw the same pieces:
//
// - `SignInPanel`: the session with the API this computer runs, as Welcome and General show it. With no API, which is Practice,
//   it says that in one line instead of showing Developer's pretend flow: an owner who "signed in" there would sign in to
//   nothing, and the pretend code is for trying the screens, which is what Developer is for.
// - `SignedInRow`, `RestartRow`, `signedInTitle` and `signedOutNotice`: the rows and words Developer already had, moved here so
//   that every place says the same thing in the same way.
// - `RuntimeWords`: Practice and Connected, each with what it means for the shop in one line (signin.practice, signin.connected).
//
// The API an owner signs in to is the one the app started on (startedOrigin), as the account row under General's group asks
// about the same session. A choice saved in Developer that the running app is not on waits for a restart, so the panel offers
// one rather than sign in to an API the app is not talking to.
//
// `SignInPanelView` draws a given state and uses no hooks, so a test calls it as a plain function (SignInPanel.test.tsx);
// `SignInPanel` keeps the session and the sign-out and acts.
import { useEffect, useRef, useState, type ReactNode } from "react";
import "./settings.css";
import { t, type Key } from "../i18n";
import { runtimeKind, startedRuntime } from "../runtime";
import { sessionFor } from "../runtime/http";
import type { SignInState } from "../runtime/http/session";
import { movesOnto, pendingRestart, restartApp, saveRuntimeChoice, signInOrigin, useSignIn } from "../runtime/link";
import { readRuntimeSetting } from "../runtime/setting";
import { Row } from "./DevRow";
import { EmailSignIn } from "./EmailSignIn";

/** Who is signed in. An email sign-in's tenant is `email:` and a hash of the address, which says nothing to a person,
 *  so it is not shown; Apple's is shown as it always was. */
export function signedInTitle(tenant: string): string {
  return tenant.startsWith("email:") ? t("dev.signedInEmail") : t("dev.signedIn", { tenant });
}

/** Why the sign-in is not what the person left: the API ended the session, a sign-out could not reach it, or the keychain did
 *  not keep a session just made. Null when there is nothing to say beyond how to sign in. */
export function signedOutNotice(state: SignInState, notTold: boolean): Key | null {
  if (state.kind === "signed_out" && state.ended) return "dev.ended";
  if (notTold) return "dev.notTold";
  if (state.kind === "signed_out" && state.failure === "keychain") return "dev.fail.keychain";
  return null;
}

/** The signed-in row: who, and Sign out. */
export function SignedInRow({ tenant, onSignOut }: { tenant: string; onSignOut: () => void }) {
  return (
    <Row title={signedInTitle(tenant)}>
      <button type="button" className="st-btn" onClick={onSignOut} data-testid="dev-sign-out">
        {t("dev.signOut")}
      </button>
    </Row>
  );
}

/** The row that offers the restart a saved runtime choice waits for. `opens` when that choice is the person's own workspace,
 *  saved by signing in at the build's address (item 305), so the row says what the restart does for them. */
export function RestartRow({ onRestart, opens = false }: { onRestart: () => void; opens?: boolean }) {
  return (
    <Row hint={t(opens ? "signup.openHint" : "dev.restartHint")}>
      <button type="button" className="st-btn" onClick={onRestart} data-testid="dev-restart">
        {t(opens ? "signup.open" : "dev.restart")}
      </button>
    </Row>
  );
}

/** Practice and Connected, each with what it means for the shop in one line. `on` marks the one the app runs now; Developer
 *  leaves it out, since its own control above these rows shows the choice. */
export function RuntimeWords({ on }: { on?: "practice" | "connected" }) {
  const tag = (
    <span className="st-tag" data-testid="signin-on">
      {t("signin.on")}
    </span>
  );
  return (
    <>
      <Row title={t("dev.practice")} hint={t("signin.practice")} testId="signin-practice">
        {on === "practice" ? tag : undefined}
      </Row>
      <Row title={t("dev.connected")} hint={t("signin.connected")} testId="signin-connected">
        {on === "connected" ? tag : undefined}
      </Row>
    </>
  );
}

export interface SignInPanelViewProps {
  /** the session with the API this computer runs; null when it runs none (Practice) */
  signIn: SignInState | null;
  /** what to say when there is no API to sign in to: Welcome and General each say it in their own words */
  noApi: Key;
  /** the last sign-out could not reach the API */
  notTold: boolean;
  /** the choice saved in Developer is not the one running, so it waits for a restart */
  restart: boolean;
  /** that choice is the build's own API, saved by signing in there from Practice: the restart opens the person's workspace */
  opens?: boolean;
  /** the sign-in by email (EmailSignIn.tsx), drawn while the person is signed out */
  email: ReactNode;
  onSignOut: () => void;
  onRestart: () => void;
}

function Body(p: SignInPanelViewProps): ReactNode {
  const s = p.signIn;
  // With no API there is nothing to sign in to. When a Connected choice is waiting for its restart, that is the thing to say.
  if (!s) return p.restart ? null : <Row hint={t(p.noApi)} testId="signin-noapi" />;
  if (s.kind === "loading") return null;
  if (s.kind === "no_keychain") return <Row title={t("dev.signedOut")} hint={t("dev.noKeychain")} />;
  if (s.kind === "signed_in") return <SignedInRow tenant={s.tenant} onSignOut={p.onSignOut} />;
  const notice = signedOutNotice(s, p.notTold);
  return (
    <>
      {notice && <Row hint={t(notice)} />}
      {p.email}
    </>
  );
}

export function SignInPanelView(p: SignInPanelViewProps) {
  return (
    <>
      <Body {...p} />
      {p.restart && <RestartRow onRestart={p.onRestart} opens={p.opens} />}
    </>
  );
}

/** Whether the restart row still says "Open your workspace" (`opens`): only while the person stays signed in. Once they sign
 *  out, a restart would start the build's API signed out, which that wording would not be true of. */
export function keepsOpens(was: boolean, kind: SignInState["kind"] | undefined): boolean {
  return kind === "signed_in" && was;
}

/** The sign-in for the API this computer runs, or on Practice for the API the build carries (item 305), with its session read
 *  from the keychain and its sign-out. `noApi` is what the place says when there is no API to sign in to. */
export function SignInPanel({ noApi }: { noApi: Key }) {
  const origin = signInOrigin();
  const signIn = useSignIn(origin);
  const signingIn = signIn?.kind === "signing_in";
  const [notTold, setNotTold] = useState(false);
  const [opens, setOpens] = useState(false);
  const sawSignIn = useRef(false);
  // A sign-out that the API was not told of is said until the next sign-in starts.
  useEffect(() => {
    if (signingIn) setNotTold(false);
  }, [signingIn]);
  // A sign-in made here, at the build's own API while the app runs Practice, is the person asking for the real thing: the
  // choice moves to that API for the next start, and the row offers that start as opening their workspace. Only a sign-in
  // seen happening here moves it, never a session the keychain already held, so someone who chose Practice in Developer
  // while signed in stays on Practice.
  useEffect(() => {
    if (signingIn) sawSignIn.current = true;
    else if (signIn?.kind === "signed_in" && sawSignIn.current && origin && movesOnto(origin)) {
      sawSignIn.current = false;
      saveRuntimeChoice(startedRuntime(), { mode: "connected", origin });
      setOpens(true);
    } else setOpens((was) => keepsOpens(was, signIn?.kind));
  }, [signingIn, signIn?.kind, origin]);
  return (
    <SignInPanelView
      signIn={signIn}
      noApi={noApi}
      notTold={notTold}
      restart={pendingRestart(readRuntimeSetting())}
      opens={opens}
      email={origin ? <EmailSignIn key={origin} origin={origin} held={signingIn} /> : null}
      onSignOut={() => {
        if (!origin) return;
        void sessionFor(origin)
          .signOut()
          .then(({ revoked }) => setNotTold(!revoked));
      }}
      onRestart={restartApp}
    />
  );
}

/** Settings › General's group: Practice and Connected in the owner's words with the one running marked, then the sign-in. */
export function SignInGroup() {
  const kind = runtimeKind();
  return (
    <>
      <div className="st-gh">{t("signin.group")}</div>
      <div className="st-grp" data-testid="set-signin">
        <RuntimeWords on={kind === "mock" ? "practice" : kind === "http" ? "connected" : undefined} />
        <SignInPanel noApi="signin.noApi" />
      </div>
    </>
  );
}
