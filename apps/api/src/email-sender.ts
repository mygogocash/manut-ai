/// Sending a sign-in code by email (email-code.ts; docs/pilot-api.md, "Signing in by email"). Sending is a small port
/// with two implementations, so the routes and their tests never depend on which one runs:
///
/// - Resend, through its HTTP API (the owner's choice, 2 Dec 2026, in place of Cloudflare Email Service;
///   docs/decisions/2026-12-02-resend-email.md). Its API is the one Resend documents on
///   https://resend.com/docs/api-reference/emails/send-email and https://resend.com/docs/api-reference/introduction
///   (read 2 Dec 2026): `POST https://api.resend.com/emails` with `Authorization: Bearer <key>`, a `User-Agent` (a
///   request without one is refused with a 403) and a JSON body of `from` ("Name <address>"), `to`, `subject` and
///   `text`, answered 200 with the email's `id`. An `Idempotency-Key` header of at most 256 characters makes Resend
///   answer a repeat of a request it took in the last 24 hours with the first answer, instead of sending again. The key
///   is the Worker secret RESEND_API_KEY, one with sending access only. No environment sets it yet: turning sign-in on
///   is the owner's (docs/turning-on.md).
/// - A test-only outbox that the workerd tests read the code from. Only `TEST_EMAIL_OUTBOX`, which wrangler.test.json
///   sets and no deploy config may (.github/scripts/check-dev-deploys.mjs refuses every `TEST_` var), reaches it, as
///   `TEST_JWKS_JSON` is the only way to the test Apple key, and only on a test Worker (test-origin.ts).

import { normalizeEmail } from "./auth";
import type { FetchImpl } from "./connectors/types";
import { testWorker } from "./test-origin";

/// One email: a plain subject and body to one address, and the idempotency key that makes it one send however often
/// it is handed to the service. Each code's email has a key of its own (email-code.ts, `codeEmail`).
export type CodeEmail = { to: string; subject: string; text: string; idempotencyKey: string };

/// Who the email comes from, as the person's mail app shows it.
export type Sender = { email: string; name: string };

export interface EmailSender {
  /// Hands one email to the service. It throws when the service refuses it; `deliver` below decides what anyone learns.
  send(email: CodeEmail): Promise<void>;
}

export type SenderEnv = {
  /// Resend's API key, a Wrangler secret (`wrangler secret put RESEND_API_KEY`), never a var in a config. Unset in
  /// every environment until the owner sets up sending.
  RESEND_API_KEY?: string;
  /// The address and name codes come from: Worker vars the owner fills in, both unset today. The address must be on a
  /// domain verified in Resend; without it nothing is sent.
  EMAIL_FROM_ADDRESS?: string;
  EMAIL_FROM_NAME?: string;
  /// TEST-ONLY: "on" sends every email to the in-memory outbox below, on a test Worker only (test-origin.ts). Only
  /// wrangler.test.json sets it.
  TEST_EMAIL_OUTBOX?: string;
  /// This Worker's public origin, which says whether it is a test Worker.
  PUBLIC_API_ORIGIN?: string;
};

/// The name an email comes from when the owner sets an address but no name: the product's own.
const DEFAULT_SENDER_NAME = "Manut AI";
const SENDER_NAME_MAX = 64;
/// Characters that end or reshape an address in a mail header, where Resend reads `from` and `to`.
const ADDRESS_BREAKERS = /[<>()[\]\\,;:"]/;

/// An address as it may stand alone as one mailbox in a header: normalized as Apple's verified email is (auth.ts), and
/// holding none of the characters above, as normalizeEmail already refuses a blank or a second `@`. Null for anything
/// else. Resend reads `to` and `from` as header text, where "x<victim@example.org>" is a name and someone else's mailbox,
/// so both the sender's address and every address a code goes to must pass this (email-code.ts, `codeRequestAddress`
/// and `emailExchange`). Cloudflare's binding took the address as a field of its own, so this had no need to exist.
export function plainAddress(value: unknown): string | null {
  const email = normalizeEmail(value);
  return email && !ADDRESS_BREAKERS.test(email) ? email : null;
}

/// Who codes come from, or null until the owner's address is an address. An unset name is the product's; a name that is
/// too long or holds a control character (a line break would end a mail header) leaves sending unconfigured rather than
/// sending under a name nobody chose.
export function senderOf(env: SenderEnv): Sender | null {
  const email = plainAddress(env.EMAIL_FROM_ADDRESS);
  if (!email) return null;
  if (env.EMAIL_FROM_NAME === undefined) return { email, name: DEFAULT_SENDER_NAME };
  const name = env.EMAIL_FROM_NAME.trim();
  if (!name || name.length > SENDER_NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return { email, name };
}

/// RFC 5322's specials: in a display name, each of them means something to a mail program reading the header.
const SPECIALS = /[()<>[\]:;@\\,."]/;

/// The sender as Resend's `from` takes it, "Name <address>". A name holding a special is sent as a quoted string, with
/// any quote or backslash in it escaped, so no name the owner chooses (a shop's "Northlight Studio, Chiang Mai", say) can read
/// as a second address or change the first. `senderOf` has already refused a name with a line break.
export function fromField(from: Sender): string {
  const name = SPECIALS.test(from.name) ? `"${from.name.replace(/[\\"]/g, "\\$&")}"` : from.name;
  return `${name} <${from.email}>`;
}

/// Why Resend did not take an email: a code of the shape `deliver` logs, `E_` and capitals, as Cloudflare's were.
export type SendFailure =
  | "E_RESEND_UNAUTHORIZED"
  | "E_RESEND_FORBIDDEN"
  | "E_RESEND_INVALID"
  | "E_RESEND_RATE_LIMITED"
  | "E_RESEND_UNAVAILABLE"
  | "E_RESEND_REFUSED"
  | "E_RESEND_UNREACHABLE";

/// A send Resend did not take. The code is all it carries: never Resend's own message, which can quote the addresses;
/// never the request, whose header holds the key; and never the error underneath as a cause, since a runtime's message
/// about a header it refused can quote the header. So nothing the key or the email holds reaches a log through one.
export class EmailSendError extends Error {
  readonly code: SendFailure;

  constructor(code: SendFailure) {
    super(code);
    this.name = "EmailSendError";
    this.code = code;
  }
}

/// What an answer that is not a success means, from Resend's table of errors (https://resend.com/docs/api-reference/errors,
/// read 2 Dec 2026). A 401 is a key Resend does not know (`validation_error`, "API key is invalid") or none at all
/// (`missing_api_key`). A 403 is a key that is not active (`restricted_api_key`), a sender's address not on a domain
/// verified in Resend (`validation_error`), or a request with no User-Agent. A 400 or 422 is a field Resend refused,
/// such as the sender's address (`invalid_from_address`). A 429 is Resend's limit of requests a second
/// (`rate_limit_exceeded`) or the plan's quota for the day or the month (`daily_quota_exceeded`,
/// `monthly_quota_exceeded`). A 5xx is Resend's own failure. Anything else (a 409, a 451, a redirect) is a refusal of
/// no kind this code expects.
export function failureOf(status: number): SendFailure {
  if (status === 401) return "E_RESEND_UNAUTHORIZED";
  if (status === 403) return "E_RESEND_FORBIDDEN";
  if (status === 400 || status === 422) return "E_RESEND_INVALID";
  if (status === 429) return "E_RESEND_RATE_LIMITED";
  if (status >= 500 && status <= 599) return "E_RESEND_UNAVAILABLE";
  return "E_RESEND_REFUSED";
}

export const RESEND_EMAILS_URL = "https://api.resend.com/emails";
/// A Worker's fetch sends no User-Agent of its own, and Resend refuses a request without one. This names the service,
/// as `GET /v1/health` does, and nothing about the person or the shop.
const USER_AGENT = "manut-api";
/// Resend usually answers in well under a second. Ten seconds keeps a hung connection from holding the auth object
/// awake for long, and a send that runs out is not tried again, so it can never go out twice.
const RESEND_TIMEOUT_MS = 10_000;

/// The key to send, or null when there is none. A key is one run of visible ASCII characters, as a header carries it;
/// blanks around it (a pasted line's newline) are dropped, and anything else, an empty value among them, counts as no
/// key, so the routes answer `email_not_configured` rather than send a request nobody could authorize.
function resendKey(value: string | undefined): string | null {
  const key = value?.trim();
  return key && /^[\x21-\x7e]+$/.test(key) ? key : null;
}

/// Resend through its HTTP API, with the one request the docs page above names. It is made once: nothing here or in
/// `deliver` tries again, and the email's idempotency key makes any repeat one send at Resend.
function resendSender(apiKey: string, from: Sender, fetchImpl: FetchImpl): EmailSender {
  return {
    async send(email) {
      let response: Response;
      try {
        response = await fetchImpl(RESEND_EMAILS_URL, {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
            "idempotency-key": email.idempotencyKey,
            "user-agent": USER_AGENT,
          },
          body: JSON.stringify({ from: fromField(from), to: [email.to], subject: email.subject, text: email.text }),
          // A redirect is answered as a refusal rather than followed, so the key goes to Resend's host and nowhere else.
          redirect: "manual",
          signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
        });
      } catch {
        // No answer arrived: the network failed or the time ran out. The error itself is dropped (EmailSendError).
        throw new EmailSendError("E_RESEND_UNREACHABLE");
      }
      // The body is never read: a success needs nothing from it, and a refusal's message can quote the addresses.
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) throw new EmailSendError(failureOf(response.status));
    },
  };
}

/// TEST-ONLY. What the outbox sender has been handed, newest last, so a workerd test can read the code it sent. It lives
/// in this module's memory, never in storage, and keeps the newest 200 emails, so a long run cannot grow it.
const outbox: (CodeEmail & { from: Sender })[] = [];
const OUTBOX_MAX = 200;

/// TEST-ONLY. The emails the outbox holds. Nothing outside the tests reads it: no route returns it.
export function testOutbox(): readonly (CodeEmail & { from: Sender })[] {
  return outbox;
}

function outboxSender(from: Sender): EmailSender {
  return {
    // The email is in the outbox when `send` returns, before any await, so a test that has its answer can read it.
    send(email) {
      outbox.push({ from, ...email });
      if (outbox.length > OUTBOX_MAX) outbox.splice(0, outbox.length - OUTBOX_MAX);
      return Promise.resolve();
    },
  };
}

/// The sender email sign-in uses, or null when there is none: no address to send from, or no Resend key. On a test
/// Worker (test-origin.ts) a configuration that names the test outbox gets it even beside a real key, as the test Apple
/// key wins over Apple's endpoint, so a test run can never send real mail. Anywhere else the switch does nothing: Resend
/// is the sender, or there is none. `fetchImpl` is the global fetch; only a test passes another.
export function senderFor(env: SenderEnv, fetchImpl: FetchImpl = (url, init) => fetch(url, init)): EmailSender | null {
  const from = senderOf(env);
  if (!from) return null;
  if (env.TEST_EMAIL_OUTBOX === "on" && testWorker(env)) return outboxSender(from);
  const apiKey = resendKey(env.RESEND_API_KEY);
  return apiKey ? resendSender(apiKey, from, fetchImpl) : null;
}

/// Sends one email and keeps every failure to itself. The person's answer never depends on the send: a refusal of the
/// sender's address, or Resend's quota running out, is not theirs to know, and telling one refusal from another could
/// say something about the address. The log line names only the sender's error code (`EmailSendError`'s, `E_` and
/// capitals), never the error's message, which may name the address, never the email, which holds the code, and never
/// the key, which no error carries.
export async function deliver(sender: EmailSender, email: CodeEmail): Promise<void> {
  try {
    await sender.send(email);
  } catch (error) {
    const code = error !== null && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
    console.error("email code not sent", typeof code === "string" && /^E_[A-Z_]{1,64}$/.test(code) ? code : "unknown");
  }
}
