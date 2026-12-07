import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, useApiSetup, type JoinAnswer } from "../api";
import { CodeForm, EmailForm } from "../signin/CodeSteps";
import { useCodeSignIn } from "../signin/useCodeSignIn";
import { ActionButton, ActionLink, LinkActions, LinkCard, LinkPage } from "../ui/link";
import { joinLocale } from "../ui/locale";
import { CheckIcon } from "../ui/marks";
import { visitDeviceId } from "./code";
import { joinStrings, type JoinStrings } from "./strings";

/// The page an invite link opens (`/join/{token}`, docs/people.md, "Invites"). The person signs in with a code sent to
/// their email, the page accepts the invite with that sign-in, and it says what the answer means and what comes next. It is
/// one centred card at every step and for every ending (item 331, docs/design/redesign/flows/weblinks.md, "Join link"):
/// the Manut mark, one heading, the facts and one primary button, and a tab title of its own for each ending.
///
/// The first screen cannot name the shop: the API names it, and its owner, only to a signed-in accept, and never the
/// account an invite is for. So it says that someone invited the person to help, and asks them to sign in with the
/// address the invite went to. (The drawings name the inviter and the shop on the first screen, and offer Join there; that
/// is the redesign's look for an API that would name them to anyone holding the link, which would let a guessed link
/// reveal a shop. The page keeps the API's rule.)
///
/// What the page holds, it holds in memory for this visit only: the sign-in's access token lives in a ref, never in
/// `localStorage`, `sessionStorage`, a cookie or a URL, and a reload means signing in again. (The owner's app keeps a
/// sign-in that lasts, in cookies the page cannot read, docs/web-app.md; this page needs one for a single accept.) Once
/// the invite has its answer the page has no more use for the sign-in, or for the helper session a join gives, so it
/// ends both at once and forgets them. Signing in is the shared steps' (src/signin), as the owner's app signs in.
///
/// The invite token stays in the page's own path and goes in one place only: the accept's body. The page loads nothing
/// from another origin (App.tsx loads the brand's fonts on every other page) and sends no Referer (index.html and the
/// pages Worker both set `no-referrer`).

/// An answer as the page keeps it: a join without the helper session it carried, which the page ends at once.
type ShownAnswer = Exclude<JoinAnswer, { answer: "joined" }> | Omit<Extract<JoinAnswer, { answer: "joined" }>, "session">;

/// Where the page stands past signing in, which the shared sign-in steps keep (src/signin): signed in as `email`, with the
/// accept on its way or without an answer; signing in by email is off (`email_not_configured`); or the invite's answer.
type Step =
  | { name: "signIn" }
  | { name: "joining"; email: string }
  | { name: "joinError"; email: string }
  | { name: "off" }
  | { name: "answered"; answer: ShownAnswer; email: string };

/// The sign-in this visit made: the address it is for, and the access token the accept is sent with.
type HeldSignIn = { email: string; accessToken: string };

/// The owner's web app, where a helper can carry on in the browser: a page of its own, signed in there as the app does.
const APP_PATH = "/app/";

export function JoinPage({ token }: { token: string }) {
  const { api, mode } = useApiSetup();
  const locale = joinLocale();
  const s = joinStrings(locale);
  const [step, setStep] = useState<Step>({ name: "signIn" });
  const [deviceId] = useState(visitDeviceId);
  const held = useRef<HeldSignIn | null>(null);
  // The first press wins, as on the sign-in steps: the accept's Try again closes the gap a render leaves.
  const inFlight = useRef(false);
  const flow = useCodeSignIn(s, {
    api,
    exchange: async (address, code) => {
      const session = await api.exchangeEmailCode({ email: address, code, deviceId });
      held.current = { email: address, accessToken: session.accessToken };
    },
    onSignedIn: () => void accept(),
    onOff: () => setStep({ name: "off" }),
  });

  // Leaving the page while signed in ends the sign-in: nothing else would ever use it.
  useEffect(
    () => () => {
      const session = held.current;
      held.current = null;
      if (session) void api.signOut(session.accessToken).catch(() => undefined);
    },
    [api],
  );

  async function accept(): Promise<void> {
    const session = held.current;
    if (!session || inFlight.current) return;
    inFlight.current = true;
    setStep({ name: "joining", email: session.email });
    try {
      finish(await api.acceptInvite({ accessToken: session.accessToken, inviteToken: token }), session);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // The sign-in ended before the invite was answered (its hour passed, or it was ended elsewhere): forget it.
        held.current = null;
        flow.reset(s.sessionEnded);
        setStep({ name: "signIn" });
      } else {
        setStep({ name: "joinError", email: session.email });
      }
    } finally {
      inFlight.current = false;
    }
  }

  /// The invite has its answer, so the page ends the sign-in, and the helper session a join gave, and forgets both.
  /// Ending is best effort: one that fails leaves a session nobody holds, to run out by itself.
  function finish(answer: JoinAnswer, session: HeldSignIn): void {
    held.current = null;
    void api.signOut(session.accessToken).catch(() => undefined);
    if (answer.answer === "joined") {
      void api.endShopSession(answer.session.accessToken).catch(() => undefined);
      setStep({ name: "answered", answer: { answer: "joined", shop: answer.shop, helper: answer.helper }, email: session.email });
    } else {
      setStep({ name: "answered", answer, email: session.email });
    }
  }

  /// Switch account: whatever sign-in the page still holds is ended and forgotten, and the person signs in again.
  function switchAccount(): void {
    const session = held.current;
    held.current = null;
    if (session) void api.signOut(session.accessToken).catch(() => undefined);
    flow.reset();
    setStep({ name: "signIn" });
  }

  // The card, and the title of the tab it is in: the page's own while the person signs in, and each ending's heading.
  let title: string = s.documentTitle;
  let card: ReactNode;
  switch (step.name) {
    case "signIn":
      card =
        flow.step.name === "email" ? (
          <LinkCard key="email" title={s.inviteTitle}>
            <EmailForm s={s} flow={flow} body={s.inviteBody} idPrefix="join" autoFocus />
          </LinkCard>
        ) : (
          <LinkCard key="code" title={s.codeTitle}>
            <CodeForm s={s} flow={flow} practice={mode === "fake"} idPrefix="join" />
          </LinkCard>
        );
      break;
    case "joining":
      title = s.checking;
      card = (
        <LinkCard key="checking" title={s.checking} ring>
          <p className="mut">{s.signedInAs(step.email)}</p>
        </LinkCard>
      );
      break;
    case "joinError":
      title = s.joinFailedTitle;
      card = (
        <LinkCard key="error" title={s.joinFailedTitle}>
          <p className="mut">{s.signedInAs(step.email)}</p>
          <p>{s.joinFailed}</p>
          <LinkActions>
            <ActionButton kind="primary" autoFocus onClick={() => void accept()}>
              {s.tryAgain}
            </ActionButton>
          </LinkActions>
        </LinkCard>
      );
      break;
    case "off":
      title = s.offTitle;
      card = (
        <LinkCard key="off" title={s.offTitle}>
          <p>{s.offBody}</p>
        </LinkCard>
      );
      break;
    case "answered": {
      const view = answerView(s, step.answer, step.email, switchAccount);
      title = view.title;
      card = view.card;
      break;
    }
  }

  return (
    <LinkPage title={title} locale={locale} practice={mode === "fake" ? s.practiceMode : null}>
      {card}
    </LinkPage>
  );
}

/// What an invite's answer is: its heading, which is also its tab's title, and the card that says it.
function answerView(
  s: JoinStrings,
  answer: ShownAnswer,
  email: string,
  onSwitch: () => void,
): { title: string; card: ReactNode } {
  switch (answer.answer) {
    case "joined": {
      const title = s.joinedTitle(answer.shop.name);
      return {
        title,
        card: (
          <LinkCard
            key="joined"
            title={title}
            tag={
              <span className="tag ok">
                <CheckIcon />
                {s.joinedTag}
              </span>
            }
          >
            <p>{s.joinedBody(answer.shop.ownerName)}</p>
            <div>
              <h2 className="lc-sub">{s.nextTitle}</h2>
              <p>{s.nextBody(email, answer.shop.name)}</p>
            </div>
            <p className="hint">{s.joinedHint}</p>
            <LinkActions>
              <ActionLink kind="primary" href={APP_PATH} autoFocus>
                {s.continueInBrowser}
              </ActionLink>
            </LinkActions>
          </LinkCard>
        ),
      };
    }
    case "wrong_account": {
      const line = answer.invitedOn === "line";
      const title = line ? s.wrongLineTitle(answer.shop.name) : s.wrongEmailTitle(answer.shop.name);
      return {
        title,
        card: (
          <LinkCard key="wrong-account" title={title}>
            <p>{s.signedInAs(email)}</p>
            <p className="hint">{line ? s.wrongLineHint(answer.shop.ownerName) : s.wrongEmailHint(answer.shop.ownerName)}</p>
            <LinkActions>
              <ActionButton kind="primary" autoFocus onClick={onSwitch}>
                {s.switchAccount}
              </ActionButton>
            </LinkActions>
          </LinkCard>
        ),
      };
    }
    case "expired":
      return ending("expired", s.expiredTitle, s.expiredBody);
    case "revoked":
      return ending("revoked", s.revokedTitle, s.revokedBody);
    case "already_used":
      return ending(
        "already-used",
        s.usedTitle,
        s.usedBody,
        <LinkActions>
          <ActionLink kind="primary" href={APP_PATH} autoFocus>
            {s.openManut}
          </ActionLink>
        </LinkActions>,
      );
    case "helper_limit":
      return ending("full", s.fullTitle, s.fullBody);
    case "unknown":
      return ending("unknown", s.unknownTitle, s.unknownBody);
  }
}

/// An ending that names no shop and no one: its heading, one plain sentence, and what to do next when there is something.
function ending(key: string, title: string, body: string, actions?: ReactNode): { title: string; card: ReactNode } {
  return {
    title,
    card: (
      <LinkCard key={key} title={title}>
        <p>{body}</p>
        {actions}
      </LinkCard>
    ),
  };
}
