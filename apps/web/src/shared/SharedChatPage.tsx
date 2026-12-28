import "./shared.css";
import { givenMemberName, isGivenMessage, parseMessageJob } from "@manut/mobile-ui";
import { useEffect, useState } from "react";
import { ApiError, useApiSetup, type SharedChatView } from "../api";
import { ActionButton, LinkActions, LinkCard, LinkPage, LinkSkeleton } from "../ui/link";
import { linkLocale } from "../ui/locale";
import { sharedStrings, type SharedStrings } from "./strings";

/// The page a chat link opens (gap-share-chat; docs/design/redesign/flows/account.md, "Sharing a chat or an artifact"): the
/// frozen copy of the chat the API keeps, to read only. It needs no sign-in, since the key in the path is the only thing
/// that opens it, and it has nothing that can act: no reply box, no button that changes anything, no link drawn from what a
/// message says. Every message is drawn as text by React, never as HTML, so nothing in a chat can run or reach out.
///
/// A link that was stopped says "This link was switched off", one past its seven days says it expired, and every other key
/// gets one "Can't open this", so the page never confirms that a key was real. A read that got no answer offers Try again,
/// which only reads again.

type Phase =
  | { kind: "loading" }
  | { kind: "chat"; chat: SharedChatView }
  | { kind: "off" }
  | { kind: "expired" }
  | { kind: "missing" }
  | { kind: "error" };

/// What a refused read means for the page. Only a 410 says why the link ended; any other answer from the API is the one 404.
function phaseOfError(err: unknown): Phase {
  if (err instanceof ApiError && err.status === 410) return err.code === "switched_off" ? { kind: "off" } : { kind: "expired" };
  if (err instanceof ApiError && err.status > 0 && err.status < 500 && err.status !== 429) return { kind: "missing" };
  return { kind: "error" };
}

export function SharedChatPage({ token }: { token: string }) {
  const { api, mode } = useApiSetup();
  const locale = linkLocale();
  const s = sharedStrings(locale);
  const practice = mode === "fake" ? s.practiceMode : null;
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [retrying, setRetrying] = useState(false);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let live = true;
    api.getSharedChat(token).then(
      (chat) => live && setPhase({ kind: "chat", chat }),
      (err: unknown) => live && setPhase(phaseOfError(err)),
    ).finally(() => live && setRetrying(false));
    return () => {
      live = false;
    };
  }, [api, token, turn]);

  const retry = () => {
    setRetrying(true);
    setTurn((n) => n + 1);
  };

  if (phase.kind === "loading") {
    return (
      <LinkPage title={s.tag} locale={locale} practice={practice}>
        <LinkSkeleton label={s.loading} />
      </LinkPage>
    );
  }
  if (phase.kind === "chat") return <ChatCard s={s} chat={phase.chat} locale={locale} practice={practice} />;
  const [title, body] =
    phase.kind === "off" ? [s.offTitle, s.offBody]
    : phase.kind === "expired" ? [s.expiredTitle, s.expiredBody]
    : phase.kind === "missing" ? [s.missingTitle, s.missingBody]
    : [s.errorTitle, s.errorBody];
  return (
    <LinkPage title={title} locale={locale} practice={practice}>
      <LinkCard title={title}>
        <p>{body}</p>
        {phase.kind === "error" ? (
          <LinkActions>
            <ActionButton kind="primary" busy={retrying} busyLabel={s.retrying} disabled={retrying} onClick={retry}>
              {s.retry}
            </ActionButton>
          </LinkActions>
        ) : null}
      </LinkCard>
    </LinkPage>
  );
}

function ChatCard({ s, chat, locale, practice }: { s: SharedStrings; chat: SharedChatView; locale: ReturnType<typeof linkLocale>;
  practice: string | null }) {
  const day = new Intl.DateTimeFormat(s.locale, { day: "numeric", month: "short", year: "numeric" });
  return (
    <LinkPage title={s.tab(chat.title)} locale={locale} practice={practice}>
      <LinkCard title={chat.title} tag={<span className="tag">{s.tag}</span>}>
        <p className="sc-meta">{s.readOnly}</p>
        <p className="sc-meta">{s.until(day.format(new Date(chat.expiresAt)))}</p>
        {chat.cut ? <p className="sc-meta">{s.cut}</p> : null}
        <ol className="sc-list" data-testid="shared-messages">
          {chat.messages.map((message, i) => {
            const job = parseMessageJob(message.job);
            const { job: _rawJob, ...rest } = message;
            const parsed = job ? { ...rest, job } : rest;
            if (isGivenMessage(parsed)) {
              return (
                <li className="sc-msg sc-given" key={i} data-testid="shared-given" data-member={parsed.job.member}>
                  <span className="sc-who">{s.buddy}</span>
                  <p className="sc-text">{s.gaveTo(givenMemberName(parsed.job.member))}</p>
                </li>
              );
            }
            return (
              <li className="sc-msg" key={i}>
                <span className="sc-who">{message.from === "buddy" ? s.buddy : s.owner}</span>
                <p className="sc-text">{message.text}</p>
                {message.file ? <span className="sc-file">{s.file(message.file)}</span> : null}
              </li>
            );
          })}
        </ol>
      </LinkCard>
    </LinkPage>
  );
}
