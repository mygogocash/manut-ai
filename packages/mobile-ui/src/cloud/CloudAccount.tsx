// The cloud account card (item 341c, docs/decisions/341c-phone-signin.md): signing in to Manut AI with a code sent by
// email, the person's workspaces once signed in, and signing out. The frame draws it beside the Your Mac page, on the
// pairing screen and on More, so signing in is beside pairing and practice and never in place of them; a host with no
// cloud (`MobileHost.cloud` null: a build with no API, or practice) draws nothing.
//
// What it keeps, it keeps in memory: the address being typed, the code until it has signed someone in, and the workspaces
// as the API named them. The session itself is the transport's (the web's cookies, the phone's Keychain jar) and never
// reaches this card. Apple sign-in waits for item 243. Once the device holds no session (a sign-out, or the API's word that
// it ended), the phone's sealed offline copy is deleted and its key wiped (item 345, `MobileHost.offline`).
import { Banner, Button, Field } from "@manut/ui-kit";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMobileHost } from "../host";
import { cloudEn, type CloudWords } from "../strings/cloud";
import { offlineErasing, type OfflineStore } from "../offline/model";
import { cloudClient, type CloudClient, type CloudRefusal, type CloudWorkspace } from "./client";
import { clearCompanionDrafts, COMPANION_SIGN_OUT_EVENT } from "./companion";

/** A sign-in code is exactly six digits. */
export const CODE_LENGTH = 6;

/** An address as the API keeps it (apps/api/src/auth.ts `normalizeEmail`, and apps/web/src/api/email.ts): trimmed and
 *  lower-cased, at most 254 characters, one `@` between two parts with no spaces. Null for anything else. */
export function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
}

/** The code in what was typed or pasted, as the web's sign-in reads it (apps/web/src/join/code.ts `codeFrom`): Thai and
 *  full-width digits as digits, a pasted sentence's six-digit run, else the digits, at most six. */
export function codeFrom(text: string): string {
  const plain = text.normalize("NFKC").replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));
  for (const run of plain.matchAll(/\d+/g)) if (run[0].length === CODE_LENGTH) return run[0];
  return plain.replace(/\D/g, "").slice(0, CODE_LENGTH);
}

/** Where the card stands. */
export type CloudPhase =
  | { name: "checking" }
  | { name: "out" }
  | { name: "email" }
  | { name: "code"; sentTo: string }
  /** Signing in by email is off where this app runs (`email_not_configured`). */
  | { name: "off" }
  | { name: "unreachable"; offline: boolean }
  | { name: "in"; workspaces: readonly CloudWorkspace[] };

type Busy = null | "send" | "signIn" | "resend" | "signOut";

/** What the line under the code box says, and whether the code can no longer be tried. */
type CodeError = { text: string; ended: boolean };

const offline = (r: CloudRefusal) => r.kind === "offline";
const isOff = (r: CloudRefusal) => r.kind === "refused" && r.code === "email_not_configured";

/** What a refusal of asking for a code says. */
function sendWords(w: CloudWords, r: CloudRefusal): string {
  if (r.kind === "offline") return w.offline;
  if (r.kind === "refused") {
    if (r.code === "too_many_codes") return w.tooManyCodes(r.retryAfter ?? 60);
    if (r.code === "rate_limited") return w.tooManyTries(r.retryAfter ?? 60);
    if (r.code === "invalid_request") return w.badAddress;
  }
  return w.failed;
}

/** What a refusal of a code says, and whether that code has ended. */
function codeWords(w: CloudWords, r: CloudRefusal): CodeError {
  if (r.kind === "offline") return { text: w.offline, ended: false };
  if (r.kind === "refused") {
    if (r.code === "wrong_code") {
      const left = r.triesLeft ?? null;
      return { text: w.wrongCode(left), ended: left !== null && left <= 0 };
    }
    if (r.code === "code_ended") return { text: w.codeEnded, ended: true };
    if (r.code === "rate_limited") return { text: w.tooManyTries(r.retryAfter ?? 60), ended: false };
    if (r.code === "invalid_request") return { text: w.badCode, ended: false };
  }
  return { text: w.failed, ended: false };
}

/** Erases the offline copy for a session that is over: whatever shows it hides first and any read still on its way will
 *  not write, then the store deletes the copy and its key. */
function forgetOffline(store: OfflineStore): Promise<unknown> {
  offlineErasing(store);
  return store.clear();
}

/** The card's state and what each press does, apart from the drawing, so a test can read it whole. */
export function useCloudAccount(client: CloudClient, w: CloudWords, clock: () => number = Date.now, forgetCopy?: () => Promise<unknown>) {
  /** Deletes the phone's offline copy and wipes its key (item 345) once the device holds no session: after a sign-out, and
   *  when the API says the session has ended. The copy was read under that session and is nobody's to read after it. */
  async function signedOut(): Promise<void> {
    try {
      const result = await forgetCopy?.();
      // A refused wipe (the native file removal failed) leaves the copy and its key where they were: it is asked again at the
      // next check, and at the next sign-out, and not taken for done.
      wipePending.current = typeof result === "object" && result !== null && "ok" in result && result.ok === false;
    } catch {
      // The store answers every call; a throw is a store that is not there, which keeps nothing.
      wipePending.current = false;
    }
  }
  const [phase, setPhase] = useState<CloudPhase>({ name: "checking" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<CodeError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [now, setNow] = useState(clock);
  // The first press wins: state lands after a render, and this closes the gap for a second press in the same moment.
  const inFlight = useRef(false);
  // A check that answers after the card has gone, or after a newer one began, changes nothing.
  const seq = useRef(0);
  // Whether the last wipe of the offline copy was refused and so still has to be done.
  const wipePending = useRef(false);
  const live = useRef(true);
  // Whether the code now asked for has already been typed in full once. After that, a correction is sent only by Sign in.
  const hadFull = useRef(false);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // The wait before a new code may be asked for counts down each second.
  useEffect(() => {
    if (resendAt === null) return;
    setNow(clock());
    const timer = setInterval(() => {
      const at = clock();
      setNow(at);
      if (at >= resendAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendAt, clock]);
  const waitLeft = resendAt === null ? 0 : Math.max(0, Math.ceil((resendAt - now) / 1000));

  /** Answers whether this check found the person still signed in: false for a sign-out, an unreachable API, or a newer check
   *  that took over, so a page waiting on it resumes only on a confirmed recovery (CodeRabbit on #759). */
  async function check(): Promise<boolean> {
    const mine = ++seq.current;
    setPhase({ name: "checking" });
    // A sign-out the server ended but this device could not forget is finished here, before the session is read.
    await client.retryForget();
    const result = await client.workspaces();
    // A newer check owns the answer; an old one must not wipe a copy the newer one may find signed in.
    if (mine !== seq.current) return false;
    // Signed out on the API's word (a session it ended, or none on this device): no copy outlives it, and that holds
    // whether or not the card is still on the screen to say so.
    // A wipe that was refused is retried here, on the API's word only: asked before the read, it could erase the copy a
    // newer sign-in has just saved. Signed in again means the old copy was replaced, so nothing is left pending.
    if (result.ok && !result.value.signedIn) void signedOut();
    else if (result.ok) wipePending.current = false;
    const signedIn = result.ok && result.value.signedIn;
    if (!live.current) return signedIn;
    if (!result.ok) setPhase({ name: "unreachable", offline: offline(result.refusal) });
    else if (result.value.signedIn) {
      setSignOutError(null);
      setPhase({ name: "in", workspaces: result.value.workspaces });
    } else {
      setSignOutError(result.value.jarCleanupFailed ? w.signOutEnded : null);
      setPhase(result.value.emailSignIn ? { name: "out" } : { name: "off" });
    }
    return signedIn;
  }

  // Reads who is signed in once, when the card first shows.
  // The check runs once per card: a new transport is a new client, and `CloudAccount` draws a new card for it (keyed below).
  // oxlint-disable-next-line react/exhaustive-deps
  useEffect(() => void check(), []);

  async function once(kind: Busy, work: () => Promise<void>): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    try {
      await work();
    } finally {
      inFlight.current = false;
      if (live.current) setBusy(null);
    }
  }

  function startWait(seconds: number): void {
    const at = clock();
    setNow(at);
    setResendAt(at + seconds * 1000);
  }

  function sendCode(): Promise<void> {
    const address = normalizeEmail(email);
    if (!address) {
      setEmailError(w.badAddress);
      return Promise.resolve();
    }
    return once("send", async () => {
      setEmailError(null);
      const sent = await client.requestCode(address);
      if (!live.current) return;
      if (!sent.ok) {
        if (isOff(sent.refusal)) setPhase({ name: "off" });
        else setEmailError(sendWords(w, sent.refusal));
        return;
      }
      setCode("");
      hadFull.current = false;
      setCodeError(null);
      setNotice(null);
      startWait(sent.value.resendIn);
      setPhase({ name: "code", sentTo: address });
    });
  }

  function resend(): Promise<void> {
    if (phase.name !== "code") return Promise.resolve();
    const address = phase.sentTo;
    return once("resend", async () => {
      setNotice(null);
      const sent = await client.requestCode(address);
      if (!live.current) return;
      if (!sent.ok) {
        if (isOff(sent.refusal)) return setPhase({ name: "off" });
        if (sent.refusal.kind === "refused" && sent.refusal.code === "too_many_codes" && sent.refusal.retryAfter !== undefined) {
          startWait(sent.refusal.retryAfter);
        }
        const text = sendWords(w, sent.refusal);
        // A resend that went unanswered may still have reached the server, which replaces the code and emails the new one,
        // so the card takes a code again; it stays ended only where the server has refused (CodeRabbit on #529).
        const unclear = sent.refusal.kind === "offline" || sent.refusal.kind === "failed";
        setCodeError((current) => ({ text, ended: unclear ? false : (current?.ended ?? false) }));
        return;
      }
      // A new code replaces the one before, so the box empties and the old answer goes with it.
      setCode("");
      hadFull.current = false;
      setCodeError(null);
      setNotice(w.newCodeSent);
      startWait(sent.value.resendIn);
    });
  }

  function signIn(typed: string = code): Promise<void> {
    if (phase.name !== "code" || typed.length !== CODE_LENGTH || codeError?.ended) return Promise.resolve();
    const address = phase.sentTo;
    let signedIn = false;
    // The workspaces a recovered sign-in already read, so the card shows them and does not read again.
    let recovered: readonly CloudWorkspace[] | null = null;
    return once("signIn", async () => {
      setCodeError(null);
      setNotice(null);
      // The old session is forgotten first: after the sign-in it would forget the new one.
      await client.retryForget();
      if (!live.current) return;
      const result = await client.signIn(address, typed);
      if (!live.current) return;
      if (!result.ok) {
        if (isOff(result.refusal)) {
          setPhase({ name: "off" });
          return;
        }
        // A dropped connection after the sign-in's headers arrived can still have saved the session while the code is
        // used up, so retrying would only say the code ended. Where the session is there, the card moves on as after a
        // sign-in that answered; where it is not, the failure is said as before.
        if (result.refusal.kind === "offline" || result.refusal.kind === "failed") {
          const saved = await client.workspaces();
          if (!live.current) return;
          if (saved.ok && saved.value.signedIn) {
            setCode("");
            setResendAt(null);
            signedIn = true;
            recovered = saved.value.workspaces;
            return;
          }
        }
        setCodeError(codeWords(w, result.refusal));
        return;
      }
      // The code is used up: it is never kept once it has signed someone in.
      setCode("");
      setResendAt(null);
      signedIn = true;
    }).then(() => {
      if (!signedIn || !live.current) return undefined;
      // The read that recovered the sign-in is the answer: a second one failing would show unreachable over a session that
      // was just found (CodeRabbit on #529). It invalidates any older check, as a new one would.
      if (recovered) {
        seq.current += 1;
        setPhase({ name: "in", workspaces: recovered });
        return undefined;
      }
      return check().then(() => undefined);
    });
  }

  /** Typing or pasting in the code box. The sixth digit signs in with no extra press, as on the web; a box that was full and
   *  is changed waits for Sign in, so fixing one digit never spends a try by surprise. */
  function typeCode(text: string): void {
    const next = codeFrom(text);
    const completed = next.length === CODE_LENGTH && code.length !== CODE_LENGTH && !hadFull.current;
    if (next.length === CODE_LENGTH) hadFull.current = true;
    setCode(next);
    if (next !== code) setCodeError((current) => (current?.ended ? current : null));
    if (completed && !codeError?.ended) void signIn(next);
  }

  function typeEmail(text: string): void {
    setEmail(text);
    setEmailError(null);
  }

  /** Into the address step from the signed-out card. */
  function start(): void {
    setSignOutError(null);
    setEmailError(null);
    setPhase({ name: "email" });
  }

  /** Back to the signed-out card, forgetting the code. */
  function cancel(): void {
    setCode("");
    setCodeError(null);
    setNotice(null);
    setEmailError(null);
    setPhase({ name: "out" });
  }

  /** Back to the address, keeping what was typed there. */
  function anotherEmail(): void {
    setCode("");
    setCodeError(null);
    setNotice(null);
    setPhase({ name: "email" });
  }

  function signOut(): Promise<void> {
    return once("signOut", async () => {
      setSignOutError(null);
      const result = await client.signOut();
      // The copy goes with the session, whether or not the card is still on the screen to say so.
      // The server ending the session is what ends the copy, even when this device could not forget its own cookie.
      const over = result.ok || (result.refusal.kind === "failed" && result.refusal.sessionEnded);
      // The session is over from here on, so a check that began before it and answers signed in (from an older cookie the
      // jar has since dropped) is not allowed to put the card back. A check begun after a later sign-in is a newer one.
      if (over) {
        seq.current += 1;
        // Clear tab-scoped drafts synchronously before state transitions unmount ManutThread.
        clearCompanionDrafts();
        if (typeof window !== "undefined") window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
        await signedOut();
      }
      // A connection that dropped after the server's answer can have emptied the jar already, so the card is made to match
      // the jar and not left offering Sign out for a session that is gone. The copy goes with an empty jar even when the
      // card has been closed meanwhile.
      if (!result.ok && offline(result.refusal) && (await client.jarEmpty())) {
        seq.current += 1;
        clearCompanionDrafts();
        if (typeof window !== "undefined") window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
        await signedOut();
        if (live.current) setPhase({ name: "out" });
        return;
      }
      if (!live.current) return;
      // The check this sign-out just invalidated can never answer now, so a card still on "Checking your account" would
      // stay there for good. The server has ended the session, so the card leaves it for the signed-out one; the cleanup
      // error below is still said where the card shows it, and the next check finishes the cleanup.
      // A card still on "in" leaves it too: the server ended the session, and the frame keeps the workspace list while the
      // phase is "in" (CodeRabbit on #571).
      if (over) setPhase((was) => (was.name === "checking" || was.name === "in" ? { name: "out" } : was));
      if (!result.ok) {
        // Both other messages begin "You're still signed in", which is false once the server has ended the session: the card
        // is on the signed-out one then, and says what is left to do.
        setSignOutError(over ? w.signOutEnded : offline(result.refusal) ? w.signOutOffline : w.signOutFailed);
        return;
      }
      setCode("");
      setPhase({ name: "out" });
    });
  }

  /** Leaves the signed-in phase in memory immediately and wipes the sealed offline copy, invalidating any in-flight
   *  workspace check and never clobbering a newer sign-in if cleanup finishes late. Only deliberate account deletion
   *  (`clearDrafts = true`) wipes tab-scoped companion drafts; recoverable session expiry keeps them scoped for the
   *  same person to restore after signing back in. */
  async function endLocalSession(clearDrafts: boolean): Promise<void> {
    const mine = ++seq.current;
    if (clearDrafts) {
      // Clear tab-scoped companion drafts synchronously before leaving the signed-in phase or unmounting ManutThread.
      clearCompanionDrafts();
      if (typeof window !== "undefined") window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
    }
    if (live.current) {
      setCode("");
      setEmailError(null);
      setCodeError(null);
      setNotice(null);
      setSignOutError(null);
      setPhase({ name: "out" });
    }
    await signedOut();
    if (!live.current || mine !== seq.current) return;
  }

  /** Ends the signed-in session in memory immediately and wipes the sealed offline copy and tab drafts after
   *  `POST /v1/web/account/deletion` answered 200. */
  function accountDeleted(): Promise<void> {
    return endLocalSession(true);
  }

  /** Ends the signed-in session in memory immediately and wipes the sealed offline copy after a recoverable
   *  `401 signed_out` API refusal, preserving tab-scoped companion drafts for the same person. */
  function sessionExpired(): Promise<void> {
    return endLocalSession(false);
  }

  /** Says that the deletion went through but this device could not clear its session, once the card is signed out. */
  function deletionCleanupFailed(): void {
    if (live.current) setSignOutError(w.signOutEnded);
  }

  return {
    phase, email, code, busy, emailError, codeError, notice, signOutError, waitLeft,
    check, start, cancel, sendCode, resend, signIn, typeCode, typeEmail, anotherEmail, signOut, accountDeleted, sessionExpired, deletionCleanupFailed,
  };
}

export type CloudAccountState = ReturnType<typeof useCloudAccount>;

/** The one session a frame's screens share (item 341e): the client and the account's state, so the Manut tab, Home and the
 *  chat list read under the session the card shows, and a read that finds the session ended asks the card to check it. */
export interface CloudSessionValue {
  client: CloudClient;
  account: CloudAccountState;
}

const CloudSessionContext = createContext<CloudSessionValue | null>(null);

/** The frame's session, or null where the host has no cloud or nothing provides one. */
export const useCloudSession = (): CloudSessionValue | null => useContext(CloudSessionContext);

/** Holds the account's state for everything under it, from the host's cloud transport; with no transport, provides nothing. */
export function CloudSessionProvider({ words = cloudEn, clock, children }: { words?: CloudWords; clock?: () => number; children: ReactNode }) {
  const { cloud, offline: copy } = useMobileHost();
  const client = useMemo(() => (cloud ? cloudClient(cloud) : null), [cloud]);
  if (!client) return <>{children}</>;
  const forgetCopy = copy ? () => forgetOffline(copy) : undefined;
  return (
    <SessionHolder key={keyOf(client)} client={client} w={words} {...(clock ? { clock } : {})} {...(forgetCopy ? { forgetCopy } : {})}>
      {children}
    </SessionHolder>
  );
}

function SessionHolder({ client, w, clock, forgetCopy, children }: { client: CloudClient; w: CloudWords; clock?: () => number; forgetCopy?: () => Promise<unknown>; children: ReactNode }) {
  const account = useCloudAccount(client, w, clock, forgetCopy);
  // The account's state is a new object each render, as its hook builds it; the value follows it and nothing else.
  const value = useMemo(() => ({ client, account }), [client, account]);
  return <CloudSessionContext.Provider value={value}>{children}</CloudSessionContext.Provider>;
}

/** The card, drawn from the frame's session where one is provided, else from the host's cloud transport, or nothing when
 *  the host has none. */
export function CloudAccount({ words = cloudEn, clock }: { words?: CloudWords; clock?: () => number }) {
  const session = useCloudSession();
  const { cloud, offline: copy } = useMobileHost();
  // One client for as long as the host keeps its transport.
  const client = useMemo(() => (cloud && !session ? cloudClient(cloud) : null), [cloud, session]);
  if (session) return <AccountView a={session.account} w={words} />;
  // Keyed by the client, so a host that changes its transport gets a card that checks again from the start.
  if (!client) return null;
  const forgetCopy = copy ? () => forgetOffline(copy) : undefined;
  return <AccountCard key={keyOf(client)} client={client} w={words} {...(clock ? { clock } : {})} {...(forgetCopy ? { forgetCopy } : {})} />;
}

const keys = new WeakMap<CloudClient, number>();
let nextKey = 0;

/** A number of each client's own, for the card's key. */
function keyOf(client: CloudClient): number {
  let key = keys.get(client);
  if (key === undefined) {
    key = ++nextKey;
    keys.set(client, key);
  }
  return key;
}

function AccountCard({ client, w, clock, forgetCopy }: { client: CloudClient; w: CloudWords; clock?: () => number; forgetCopy?: () => Promise<unknown> }) {
  return <AccountView a={useCloudAccount(client, w, clock, forgetCopy)} w={w} />;
}

function AccountView({ a, w }: { a: CloudAccountState; w: CloudWords }) {
  const { phase, busy } = a;
  const submitEmail = (event: FormEvent) => {
    event.preventDefault();
    void a.sendCode();
  };
  const submitCode = (event: FormEvent) => {
    event.preventDefault();
    void a.signIn();
  };

  let content;
  switch (phase.name) {
    case "checking":
      content = (
        <p className="hint" role="status">
          {w.checking}
        </p>
      );
      break;
    case "out":
      content = (
        <>
          <p className="hint">{w.body}</p>
          {a.signOutError ? <p role="alert">{a.signOutError}</p> : null}
          <Button kind="secondary" testId="cloud-start" onClick={a.start}>
            {w.start}
          </Button>
        </>
      );
      break;
    case "off":
      content = <p role="status">{w.emailOff}</p>;
      break;
    case "unreachable":
      content = (
        <>
          <p role="alert">{phase.offline ? w.offline : w.failed}</p>
          <Button kind="secondary" onClick={() => void a.check()}>
            {w.tryAgain}
          </Button>
        </>
      );
      break;
    case "email":
      content = (
        <form noValidate onSubmit={submitEmail} className="pf-cloud-form" data-testid="cloud-email">
          <Field
            label={w.emailLabel}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={a.email}
            onChange={a.typeEmail}
            help={w.emailHelp}
            error={a.emailError ?? undefined}
            showError={a.emailError !== null}
            testId="cloud-email-input"
          />
          <Button kind="primary" type="submit" busy={busy === "send"} busyLabel={w.sendingCode} disabled={busy !== null && busy !== "send"}>
            {w.sendCode}
          </Button>
          <Button kind="quiet" disabled={busy !== null} onClick={a.cancel}>
            {w.cancel}
          </Button>
        </form>
      );
      break;
    case "code": {
      const ended = a.codeError?.ended ?? false;
      content = (
        <form noValidate onSubmit={submitCode} className="pf-cloud-form" data-testid="cloud-code">
          <p>{w.codeSentTo(phase.sentTo)}</p>
          {a.notice ? (
            <Banner tone="info" say={a.notice} testId="cloud-notice">
              {a.notice}
            </Banner>
          ) : null}
          <Field
            label={w.codeLabel}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={a.code}
            onChange={a.typeCode}
            error={a.codeError?.text}
            showError={a.codeError !== null}
            testId="cloud-code-input"
          />
          {ended ? (
            <Button kind="primary" busy={busy === "resend"} busyLabel={w.resending} why={a.waitLeft > 0 ? w.resendIn(a.waitLeft) : undefined}
              disabled={busy !== null && busy !== "resend"} onClick={() => void a.resend()}>
              {w.resend}
            </Button>
          ) : (
            <>
              <Button kind="primary" type="submit" busy={busy === "signIn"} busyLabel={w.signingIn}
                disabled={(busy !== null && busy !== "signIn") || a.code.length !== CODE_LENGTH}>
                {w.confirm}
              </Button>
              {a.waitLeft > 0 ? (
                <p className="hint" role="timer" aria-live="off">
                  {w.resendIn(a.waitLeft)}
                </p>
              ) : (
                <Button kind="quiet" busy={busy === "resend"} busyLabel={w.resending} disabled={busy !== null && busy !== "resend"}
                  onClick={() => void a.resend()}>
                  {w.resend}
                </Button>
              )}
            </>
          )}
          <Button kind="quiet" disabled={busy !== null} onClick={a.anotherEmail}>
            {w.anotherEmail}
          </Button>
        </form>
      );
      break;
    }
    case "in":
      content = (
        <>
          <h3 className="pf-cloud-sub">{w.workspaces}</h3>
          {phase.workspaces.length === 0 ? (
            <p className="hint">{w.noWorkspaces}</p>
          ) : (
            <ul className="pf-cloud-list" data-testid="cloud-workspaces">
              {phase.workspaces.map((ws) => (
                <li key={ws.id}>
                  <span className="pf-cloud-name">{ws.name}</span>
                  <span className="hint">
                    {ws.role === "owner" ? w.owner : w.helperOf(ws.ownerName)}
                    {ws.ready ? "" : ` · ${w.notReady}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {a.signOutError ? <p role="alert">{a.signOutError}</p> : null}
          <Button kind="secondary" testId="cloud-sign-out" busy={busy === "signOut"} busyLabel={w.signingOut} onClick={() => void a.signOut()}>
            {w.signOut}
          </Button>
        </>
      );
      break;
  }

  return (
    <section className="pf-card-box pf-cloud" aria-labelledby="pf-cloud-title" data-testid="cloud-account">
      <h2 id="pf-cloud-title">{w.title}</h2>
      {content}
    </section>
  );
}
