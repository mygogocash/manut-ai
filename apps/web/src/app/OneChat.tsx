import { ChatMarkdown, type MarkdownWords } from "@manut/chat-markdown";
import "@manut/chat-markdown/markdown.css";
import { highlightCode } from "@manut/code-editor/highlight";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type PilotApi } from "../api";
import { openPath, type ChatRef } from "../open/chatLink";
import { Link } from "../router";
import { ChatIcon, CloudOffIcon } from "../ui/marks";
import { Loading, Notice, whenText } from "../ui/owner";
import { givenMemberName, isGivenMessage, parseMessageJob, type AppStrings, type MessageJob } from "@manut/mobile-ui";

const MD_WORDS: MarkdownWords = {
  code: "Code",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Failed",
  wrap: "Wrap",
  unwrap: "Unwrap",
};

/// One chat in the owner's web app, the page a chat link opens in the browser (item 331b, `/app/chat/<workspace>/<chat>`,
/// docs/decisions/331b-chat-link.md). It reads the chat through `GET /v1/web/chat/link`, which checks, as reading any chat
/// does, that the person is signed in and may see it. A chat that does not exist and one the person may not see are one
/// card with one message, so nothing leaks; a link of the wrong shape shows the same card. It only reads: nothing here
/// sends, asks or approves. Back goes to the app's own pages, and "Copy link" copies the link to this chat (the hand-off
/// page's address), which grants nothing.

type Message = { id: string; from: "owner" | "buddy"; text: string; at: string; cut: boolean; job?: MessageJob };
type Read = { title: string; messages: Message[]; next: string | null };

type State =
  | { name: "loading" }
  | { name: "chat"; read: Read }
  /// Not there, or not this person's to see: one state, one card.
  | { name: "refused" }
  | { name: "failed"; offline: boolean };

/// A chat read's body, field by field, or null for one this page cannot read. A message it cannot read is left out.
export function chatReadOf(body: unknown): Read | null {
  if (!isRecord(body) || !isRecord(body.thread) || typeof body.thread.title !== "string" || !Array.isArray(body.messages)) {
    return null;
  }
  const messages: Message[] = [];
  for (const one of body.messages) {
    if (!isRecord(one) || typeof one.id !== "string" || (one.from !== "owner" && one.from !== "buddy") ||
        typeof one.text !== "string" || typeof one.at !== "string") continue;
    const job = one.from === "buddy" ? parseMessageJob(one.job) : undefined;
    messages.push({ id: one.id, from: one.from, text: one.text, at: one.at, cut: one.stopReason === "max_tokens", ...(job ? { job } : {}) });
  }
  return { title: body.thread.title, messages, next: typeof body.next === "string" ? body.next : null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Props = {
  api: PilotApi;
  /// The chat the address names, or null for an address under `/app/chat/` that names none.
  chat: ChatRef | null;
  s: AppStrings;
  /// The sign-in ended: the app shows its sign-in, and the address, which still names this chat, brings the person back.
  onSignedOut: () => void;
  /// Copies text, for tests; the browser's clipboard by default.
  copy?: (text: string) => Promise<void>;
};

export function OneChat({ api, chat, s, onSignedOut, copy = copyText }: Props) {
  const w = s.oneChat;
  const [state, setState] = useState<State>(chat ? { name: "loading" } : { name: "refused" });
  const [older, setOlder] = useState(false);
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const seq = useRef(0);
  const signedOut = useRef(onSignedOut);
  signedOut.current = onSignedOut;

  /// One read of the chat (`before`: the page before that message), as the state it comes to.
  const readOnce = useCallback(async (ref: ChatRef, before?: string): Promise<State | "signedOut"> => {
    try {
      let answer = await api.webChatByLink(ref.workspace, ref.chat, before);
      if (answer.status === 401) {
        // A 401 can come from overlapping with another request that refreshed the same cookie, while the session is still
        // valid. As `readNeeds` does, read the person's shops again (which reopens the session) and sign out only when that
        // also says so; otherwise read the chat once more.
        const session = await api.webShops();
        if (!session.signedIn) return "signedOut";
        answer = await api.webChatByLink(ref.workspace, ref.chat, before);
        // The session was just confirmed, so a second 401 is a failed read and not a sign-out.
        if (answer.status === 401) return { name: "failed", offline: false };
      }
      if (answer.status === 200) {
        const read = chatReadOf(answer.body);
        return read ? { name: "chat", read } : { name: "failed", offline: false };
      }
      if (answer.status === 404) return { name: "refused" };
      return { name: "failed", offline: false };
    } catch (err) {
      return { name: "failed", offline: err instanceof ApiError && err.status === 0 };
    }
  }, [api]);

  const load = useCallback(async () => {
    if (!chat) return;
    const mine = ++seq.current;
    setState({ name: "loading" });
    const next = await readOnce(chat);
    if (mine !== seq.current) return;
    if (next === "signedOut") signedOut.current();
    else setState(next);
  }, [chat, readOnce]);

  useEffect(() => {
    if (chat) void load();
    else setState({ name: "refused" });
    // A read still in flight when this page goes (the person was signed out by another read and signed in again) is stale:
    // without this its late 401 would call the parent's sign-out over the chat they opened since.
    return () => {
      seq.current += 1;
    };
  }, [chat, load]);

  async function showOlder(read: Read): Promise<void> {
    if (!chat || !read.next || older) return;
    setOlder(true);
    const mine = seq.current;
    const page = await readOnce(chat, read.next);
    setOlder(false);
    if (mine !== seq.current) return;
    if (page === "signedOut") return signedOut.current();
    // A chat that is gone or no longer shared answers 404 on an earlier page too: show the same refusal as the first read.
    if (page.name === "refused") return setState(page);
    // A page that fails in passing is left out: the messages already shown stay, and the button stays to try again.
    if (page.name !== "chat") return;
    setState({ name: "chat", read: { ...read, messages: [...page.read.messages, ...read.messages], next: page.read.next } });
  }

  async function copyLink(ref: ChatRef): Promise<void> {
    try {
      await copy(`${window.location.origin}${openPath(ref)}`);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  const back = (
    <Link className="lk" href="/app/" style={{ display: "inline-flex", alignItems: "center", alignSelf: "flex-start", minHeight: 44, minWidth: 44 }}>
      {w.back}
    </Link>
  );

  if (state.name === "loading") {
    return (
      <>
        {back}
        <Loading label={w.loading} />
      </>
    );
  }
  if (state.name === "refused") {
    return (
      <>
        {back}
        <Notice icon={<ChatIcon />} title={w.refusedTitle} body={w.refusedBody}>
          <Link className="btn dark" href="/app/" style={{ minHeight: 44 }}>
            {w.goToChats}
          </Link>
        </Notice>
      </>
    );
  }
  if (state.name === "failed") {
    return (
      <>
        {back}
        <Notice icon={<CloudOffIcon />} title={w.failedTitle} body={state.offline ? w.offlineBody : w.failedBody}>
          <button type="button" className="btn" style={{ minHeight: 44 }} onClick={() => void load()}>
            {s.tryAgain}
          </button>
        </Notice>
      </>
    );
  }
  const { read } = state;
  const link = chat ? `${window.location.origin}${openPath(chat)}` : "";
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {back}
        {chat && (
          <button type="button" className="btn" style={{ marginLeft: "auto", minHeight: 44 }} onClick={() => void copyLink(chat)}>
            {w.copyLink}
          </button>
        )}
      </div>
      <h1 className="big" style={{ margin: 0 }}>{read.title}</h1>
      <p role="status" aria-live="polite" className="hint" style={{ margin: 0 }}>
        {copied === "done" ? w.copied : copied === "failed" ? `${w.copyFailed} ${link}` : ""}
      </p>
      {read.next && (
        <button type="button" className="btn" style={{ minHeight: 44, alignSelf: "center" }} disabled={older}
          onClick={() => void showOlder(read)}>
          {w.earlier}
        </button>
      )}
      <ol className="pf-thread" aria-label={w.messages} style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {read.messages.map((message) => {
          const isOwner = message.from === "owner";
          if (isGivenMessage(message)) {
            return (
              <li
                key={message.id}
                className="pf-given"
                data-testid="one-chat-given"
                data-member={message.job.member}
                style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 4 }}
              >
                <span className="hint" style={{ fontSize: 13 }}>
                  {w.manut} · {whenText(s, message.at)}
                </span>
                <span>{w.gaveTo(givenMemberName(message.job.member))}</span>
              </li>
            );
          }
          return (
            <li
              key={message.id}
              className={isOwner ? "pf-you" : "pf-reply pc-bubbled"}
              style={{ display: "flex", flexDirection: "column", gap: 4 }}
            >
              <span className="hint" style={{ fontSize: 13 }}>
                {isOwner ? w.you : w.manut} · {whenText(s, message.at)}
              </span>
              {isOwner ? (
                <span style={{ whiteSpace: "pre-wrap" }}>{message.text}</span>
              ) : (
                <ChatMarkdown text={message.text} words={MD_WORDS} highlight={highlightCode} />
              )}
              {message.cut && <span className="hint" style={{ fontSize: 13 }}>{w.cut}</span>}
            </li>
          );
        })}
      </ol>
    </>
  );
}

async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}
