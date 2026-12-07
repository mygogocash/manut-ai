import type { CSSProperties, FormEvent } from "react";
import { CODE_LENGTH, normalizeEmail } from "../api/email";
import { PRACTICE_SIGN_IN_CODE } from "../api/practiceConstants";
import { maskEmail, waitText, waitWords } from "../join/code";
import type { SignInStrings } from "../join/strings";
import { OWNER_CARD as CARD, Pulse } from "../ui/owner";
import type { CodeSignIn } from "./useCodeSignIn";

/// The two steps of signing in with a code sent by email, as the canvas draws them ("States: sign-in, files and forms"):
/// the address, then the code. The join page and the owner's app show them alike; each gives the first step its own
/// title and words, and its own ids for the titles and fields.
///
/// A step is a form and a frame. The form (`EmailForm`, `CodeForm`) is what both share. The frame is the card the form sits
/// in: the owner's app uses `EmailStep` and `CodeStep`, which draw the card with a heading of its own, and the join page
/// puts the same forms in its single card (`LinkCard`, whose heading is the page's one).

/// A button drawn as a link is still pressed with a thumb: 44px tall, as every button on the owner's phone pages
/// (apps/web/e2e/layout.ts).
const LINK_BUTTON: CSSProperties = { minHeight: 44 };

type EmailFormProps = {
  s: SignInStrings;
  flow: CodeSignIn;
  /// What signing in is for, said under the title.
  body: string;
  idPrefix: string;
  /// Puts the cursor in the address as the step opens, so a person can start typing.
  autoFocus?: boolean;
};

export function EmailForm({ s, flow, body, idPrefix, autoFocus = false }: EmailFormProps) {
  const busy = flow.busy === "send";
  const ready = normalizeEmail(flow.email) !== null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void flow.sendCode();
  };
  return (
    <>
      <p style={{ margin: 0 }}>{body}</p>
      {flow.note && (
        <div className="banner warn" role="status">
          <span className="grow">{flow.note}</span>
        </div>
      )}
      <form noValidate onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="field">
          <label htmlFor={`${idPrefix}-email`}>{s.emailLabel}</label>
          <input
            id={`${idPrefix}-email`}
            className="input"
            type="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={autoFocus}
            value={flow.email}
            // Read-only rather than disabled while the code is asked for, so the field keeps its focus and a phone its
            // keyboard.
            readOnly={busy}
            aria-invalid={flow.emailError ? true : undefined}
            aria-describedby={`${idPrefix}-email-help`}
            onChange={(event) => flow.typeEmail(event.target.value)}
            // 16px keeps a phone from zooming in on the field.
            style={{ fontSize: 16 }}
          />
          {flow.emailError ? (
            <span key="error" id={`${idPrefix}-email-help`} className="help err" role="alert">
              {flow.emailError}
            </span>
          ) : (
            <span key="help" id={`${idPrefix}-email-help`} className="help">
              {s.emailHelp}
            </span>
          )}
        </div>
        <button
          type="submit"
          className="btn dark"
          style={{ minHeight: 44, ...(busy ? { opacity: 0.75 } : {}) }}
          disabled={!ready || busy}
          aria-busy={busy || undefined}
        >
          {busy ? (
            <>
              <Pulse />
              {s.sendingCode}
            </>
          ) : (
            s.sendCode
          )}
        </button>
      </form>
    </>
  );
}

export function EmailStep({
  s,
  flow,
  title,
  body,
  titleId,
  idPrefix,
}: {
  s: SignInStrings;
  flow: CodeSignIn;
  title: string;
  body: string;
  titleId: string;
  idPrefix: string;
}) {
  return (
    <article className="box" style={CARD} aria-labelledby={titleId}>
      <h2 className="big" id={titleId}>
        {title}
      </h2>
      <EmailForm s={s} flow={flow} body={body} idPrefix={idPrefix} />
    </article>
  );
}

type CodeFormProps = { s: SignInStrings; flow: CodeSignIn; practice: boolean; idPrefix: string };

export function CodeForm({ s, flow, practice, idPrefix }: CodeFormProps) {
  if (flow.step.name !== "code") return null;
  const { sentTo, life } = flow.step;
  const { busy, code, codeError: error, notice, waitLeft } = flow;
  const ended = error?.ended ?? false;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void flow.signIn();
  };
  // A timer, so the page's live region does not read the count out every second.
  const waiting = waitLeft > 0 ? (
    <p className="hint" role="timer" aria-live="off" style={{ margin: 0 }}>
      {s.resendIn(waitText(waitLeft, s))}
    </p>
  ) : null;
  return (
    <>
      <p style={{ margin: 0 }}>{s.codeSentTo(maskEmail(sentTo), waitWords(life, s))}</p>
      {practice && (
        <div className="banner info" role="note">
          <span className="grow">{s.practiceCode(PRACTICE_SIGN_IN_CODE)}</span>
        </div>
      )}
      {notice && (
        <div className="banner info" role="status">
          <span className="grow">{notice}</span>
        </div>
      )}
      <form noValidate onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="field">
          <label htmlFor={`${idPrefix}-code`}>{s.codeLabel}</label>
          <input
            id={`${idPrefix}-code`}
            className="input mono"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            value={code}
            // Read-only rather than disabled while waiting, so after a wrong code the box still has the focus to fix a digit.
            readOnly={busy !== null}
            aria-invalid={error?.invalid ? true : undefined}
            aria-describedby={error ? `${idPrefix}-code-error` : undefined}
            onChange={(event) => flow.typeCode(event.target.value)}
            style={{ fontSize: 16, letterSpacing: ".3em" }}
          />
          {error && (
            <span id={`${idPrefix}-code-error`} className="help err" role="alert">
              {error.text}
            </span>
          )}
        </div>
        {ended ? (
          <button
            type="button"
            className="btn dark"
            style={{ minHeight: 44, ...(busy === "resend" ? { opacity: 0.75 } : {}) }}
            disabled={busy !== null || waitLeft > 0}
            aria-busy={busy === "resend" || undefined}
            onClick={() => void flow.resend()}
          >
            {busy === "resend" ? (
              <>
                <Pulse />
                {s.resending}
              </>
            ) : (
              s.resend
            )}
          </button>
        ) : (
          <button
            type="submit"
            className="btn dark"
            style={{ minHeight: 44, ...(busy === "signIn" ? { opacity: 0.75 } : {}) }}
            disabled={busy !== null || code.length !== CODE_LENGTH}
            aria-busy={busy === "signIn" || undefined}
          >
            {busy === "signIn" ? (
              <>
                <Pulse />
                {s.signingIn}
              </>
            ) : (
              s.signIn
            )}
          </button>
        )}
      </form>
      {waiting ??
        (!ended && (
          <div>
            <button type="button" className="lk" style={LINK_BUTTON} disabled={busy !== null} onClick={() => void flow.resend()}>
              {busy === "resend" ? s.resending : s.resend}
            </button>
          </div>
        ))}
      <div>
        <button type="button" className="lk" style={LINK_BUTTON} disabled={busy !== null} onClick={flow.anotherEmail}>
          {s.anotherEmail}
        </button>
      </div>
    </>
  );
}

export function CodeStep({ s, flow, practice, titleId, idPrefix }: CodeFormProps & { titleId: string }) {
  if (flow.step.name !== "code") return null;
  return (
    <article className="box rise" style={CARD} aria-labelledby={titleId}>
      <h2 className="big" id={titleId}>
        {s.codeTitle}
      </h2>
      <CodeForm s={s} flow={flow} practice={practice} idPrefix={idPrefix} />
    </article>
  );
}
