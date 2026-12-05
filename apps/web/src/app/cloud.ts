// The owner's web app on the shared cloud client (item 341c, docs/decisions/341c-phone-signin.md). The live app reaches
// the API through `webTransport` from @manut/mobile-ui (the browser's fetch on this origin, with its cookies and the app's
// header), which main.tsx hands to `OwnerApp`. Practice mode, and a test's stand-in API, have no HTTP to speak, so
// `pilotTransport` answers the client's moved calls from the `PilotApi` the page already has: the same answers and
// refusals the API would give, so `OwnerApp` reads both alike.
//
// Item 341c moved sign-in, sign-out and the list of workspaces onto the client; the approvals stay on the `PilotApi` until a
// later item moves them, and this transport answers any other route `failed`.
import type { CloudRefusal, CloudReply, CloudRequest, CloudTransport } from "@manut/mobile-ui";
import { ApiError, type PilotApi } from "../api";

/** What a `PilotApi` rejection would have been on the wire: no answer for a network failure, else its status and the
 *  fields the client reads. */
function replyOf(err: unknown): CloudReply {
  if (!(err instanceof ApiError)) return { error: "failed" };
  if (err.status === 0) return { error: "offline" };
  return {
    status: err.status,
    body: {
      error: err.code,
      ...(err.triesLeft !== undefined ? { triesLeft: err.triesLeft } : {}),
      ...(err.retryAfter !== undefined ? { retryAfter: err.retryAfter } : {}),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The client's moved calls, answered by a `PilotApi`. */
export function pilotTransport(api: Pick<PilotApi, "webSignIn" | "webShops" | "webSignOut">): CloudTransport {
  async function answer(request: CloudRequest): Promise<CloudReply> {
    if (request.method !== "POST") return { error: "failed" };
    switch (request.path) {
      case "/v1/web/sign-in": {
        const body = isRecord(request.body) ? request.body : {};
        const email = typeof body.email === "string" ? body.email : "";
        const code = typeof body.code === "string" ? body.code : "";
        await api.webSignIn({ email, code });
        return { status: 200, body: { signedIn: true } };
      }
      case "/v1/web/shops": {
        const session = await api.webShops();
        return session.signedIn
          ? { status: 200, body: { shops: session.shops } }
          : { status: 401, body: { error: "signed_out", emailSignIn: session.emailSignIn } };
      }
      case "/v1/web/sign-out":
        await api.webSignOut();
        return { status: 200, body: { signedOut: true } };
      default:
        return { error: "failed" };
    }
  }
  return {
    send: async (request) => {
      try {
        return await answer(request);
      } catch (err) {
        return replyOf(err);
      }
    },
    // The practice world's sign-in lives in the fake's closure, which its sign-out ends; there is nothing else to forget.
    forget: async () => true,
  };
}

/** A refusal as the page's sign-in steps read one (`useCodeSignIn`), which speak `ApiError`. */
export function apiErrorOf(refusal: CloudRefusal): ApiError {
  if (refusal.kind === "offline") return new ApiError(0, "network");
  // An answer the client could not use. Status 0 is reserved for no answer at all, which the steps call offline, so this
  // one is said as a bad gateway's: the API not answering as it should.
  if (refusal.kind === "failed") return new ApiError(502, "bad_response");
  return new ApiError(refusal.status, refusal.code, undefined, {
    ...(refusal.triesLeft !== undefined ? { triesLeft: refusal.triesLeft } : {}),
    ...(refusal.retryAfter !== undefined ? { retryAfter: refusal.retryAfter } : {}),
  });
}
