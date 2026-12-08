// The phone's pipe to the API (item 341a, docs/decisions/341a-phone-api.md): the page's side of the API plugin
// (src-tauri/api). The page's own fetch cannot reach the API, which answers no CORS, so it asks the plugin, which sends
// the request over URLSession to the one API this build reaches and keeps the owner's session cookies on its side. The
// page speaks the web app's `/v1/web/*` contract (docs/pilot-api.md, "The web app's session") and reads a status and a
// body; it never names a host or a header, and never sees a cookie. Item 341c hands it to the shared cloud client
// (`phoneTransport`), whose account card signs in through it.
import type { CloudTransport } from "@manut/mobile-ui";
import { invoke } from "@tauri-apps/api/core";

/** Tauri's `invoke`, or a test's stand-in. */
export type PluginCall = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** The methods the plugin sends. */
export type ApiMethod = "GET" | "POST" | "PUT";

/** An answer, whatever its status: a 401 or a 503 is read as a 200 is. */
export interface ApiAnswer {
  readonly status: number;
  readonly body: string;
}

/** Why there is no answer: the network was not there, the answer exceeded the phone's 16 MiB cap, or anything else. */
export type ApiFailure = "offline" | "failed" | "too_large";

export type ApiResult = ApiAnswer | { readonly error: ApiFailure };

export interface PhoneApi {
  /** One request. `path` is under `/v1/web/`, or one of the sign-in's open routes (`POST /v1/auth/email/code`) or
   *  `GET /v1/health`, with a query only on a GET; `body`, when given, is sent as JSON. Anything else the plugin refuses
   *  as `failed` before it leaves the phone. */
  request(method: ApiMethod, path: string, body?: unknown): Promise<ApiResult>;
  /** Empties the plugin's jar, after the server's sign-out answered or when the session is in a state the page cannot
   *  use. False when the jar's item could not be removed. */
  clear(): Promise<boolean>;
  /** Whether the jar holds a live sign-in, which is all the page may know of it. It rejects when the jar could not be
   *  asked, so a failed question is never mistaken for a confirmed empty jar (the client then asks the server). */
  signedIn(): Promise<boolean>;
}

const PLUGIN = "manut-api";
const command = (name: string) => `plugin:${PLUGIN}|${name}`;
const failed = { error: "failed" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

/** The plugin's answer as the page reads it: a status and a body, `offline`, `too_large`, or `failed` for anything else. */
function resultOf(answer: unknown): ApiResult {
  if (!isRecord(answer)) return failed;
  if (answer.error === "offline" || answer.error === "failed" || answer.error === "too_large") return { error: answer.error };
  const { status, body } = answer;
  if (typeof status !== "number" || !Number.isInteger(status) || status < 100 || status > 599) return failed;
  if (typeof body !== "string") return failed;
  return { status, body };
}

export function phoneApi(call: PluginCall = invoke): PhoneApi {
  return {
    request: async (method, path, body) => {
      try {
        // Inside the try because `body` is unknown: a bigint or a circular object throws here, and the page is told
        // `failed` as for any other request that could not leave the phone.
        const args: Record<string, unknown> = { method, path };
        if (body !== undefined) {
          const text: string | undefined = JSON.stringify(body);
          // A function or a symbol serializes to undefined without throwing; it is no JSON body, so nothing is sent.
          if (text === undefined) return failed;
          args.body = text;
        }
        return resultOf(await call(command("request"), args));
      } catch {
        // No plugin (a browser preview of the app) or a refused call: nothing reached the API.
        return failed;
      }
    },
    clear: async () => {
      try {
        await call(command("clear"));
        return true;
      } catch {
        return false;
      }
    },
    signedIn: async () => {
      // No catch: a plugin that is missing or refuses leaves the question unanswered, and only a jar that said it holds
      // no sign-in may end the session and delete the offline copy with it.
      const answer = await call(command("signed_in"));
      return isRecord(answer) && answer.signedIn === true;
    },
  };
}

/** Whether a result is an answer rather than a failure. */
export function answered(result: ApiResult): result is ApiAnswer {
  return "status" in result;
}

/** The phone's way to Manut AI's cloud (item 341c): the shared cloud client's transport over the plugin. A request's query
 *  goes on its path (the plugin takes one only on a GET); the answer's body is read as JSON, and one that is not JSON is
 *  `failed`, as on the web. Forgetting the session empties the plugin's jar, and the jar's own word on whether it holds a
 *  sign-in spares a phone that never signed in a request to the API. The cookies stay in the plugin throughout. */
export function phoneTransport(api: PhoneApi = phoneApi()): CloudTransport {
  return {
    send: async (request) => {
      const query = request.query && request.method === "GET" ? `?${new URLSearchParams(request.query).toString()}` : "";
      const result = await api.request(request.method, `${request.path}${query}`, request.body);
      if (!answered(result)) return { error: result.error };
      try {
        return { status: result.status, body: JSON.parse(result.body) as unknown };
      } catch {
        return { error: "failed" };
      }
    },
    forget: () => api.clear(),
    mayHaveSession: () => api.signedIn(),
  };
}
