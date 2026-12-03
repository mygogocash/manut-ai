// The app on its own Connected runtime in a page, for the specs of signing in (email-sign-in.spec.ts, first-run-sign-in.spec.ts).
// The connected runtime reaches its API only through the desktop shell's commands, so the shell is stood in the page: the choice
// is saved as Connected at one origin, and `api_request` answers as an API that has signing in by email switched off, which is what
// every environment answers until the owner turns it on (docs/sign-in-options.md). Each request that reaches the stub is kept, for
// the spec to read back.
import type { Page } from "@playwright/test";

export const API_ORIGIN = "https://dev.manut.xyz";

/** Makes this page run Connected at `origin`, with an API that answers 400 `email_not_configured` to both of the email routes. */
export async function stubConnectedShell(page: Page, origin: string = API_ORIGIN): Promise<void> {
  await page.addInitScript((api) => {
    localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: api }));
    const w = window as unknown as { __sent: { path: string; body: unknown }[]; __TAURI_INTERNALS__: unknown };
    w.__sent = [];
    let n = 0;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string, args: { url: string; body: string | null }) => {
        if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
        if (cmd === "api_request") {
          const path = new URL(args.url).pathname;
          w.__sent.push({ path, body: args.body ? JSON.parse(args.body) : null });
          if (path === "/v1/auth/email/code" || path === "/v1/auth/exchange") return { status: 400, body: JSON.stringify({ error: "email_not_configured" }) };
          return { status: 404, body: JSON.stringify({ error: "not_found" }) };
        }
        return null;
      },
    };
  }, origin);
}

/** What the page asked the stubbed API's sign-in routes, in order. */
export function sentToSignIn(page: Page): Promise<{ path: string; body: unknown }[]> {
  return page.evaluate(() => (window as unknown as { __sent: { path: string; body: unknown }[] }).__sent.filter((s) => s.path.startsWith("/v1/auth")));
}

/** Every request this page makes to an API path, which Practice must make none of. */
export function apiRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url())) seen.push(`${r.method()} ${r.url()}`);
  });
  return seen;
}
