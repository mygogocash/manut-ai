import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { openRefOf, type ChatRef } from "./open/chatLink";

/// Nine pages need no router package: the path is read from `location`, `navigate` pushes history, and
/// back and forward arrive as `popstate`. The owner's web app has a page of its own (app/index.html, `/app/`), and is
/// also drawn here for any other path under `/app/`, which the pages Worker answers with this page.

export type Route =
  | { name: "approve"; token: string }
  | { name: "delete"; token: string }
  | { name: "join"; token: string }
  | { name: "receipt"; token: string }
  | { name: "open"; token: string }
  /// A link to one chat (item 331b): the hand-off page, live. `ref` is null for a path under `/open/chat/` that names no chat.
  | { name: "openChat"; ref: ChatRef | null }
  | { name: "shared"; token: string }
  | { name: "ops" }
  | { name: "app" }
  | { name: "paid" }
  | { name: "home" }
  | { name: "notFound" };

function trimTrailingSlashes(pathname: string): string {
  let end = pathname.length;
  while (end > 0 && pathname.charCodeAt(end - 1) === 47) end -= 1;
  return end === pathname.length ? pathname : pathname.slice(0, end);
}

export function matchRoute(pathname: string): Route {
  const path = trimTrailingSlashes(pathname) || "/";
  if (path === "/") return { name: "home" };
  if (path === "/ops") return { name: "ops" };
  if (path === "/app" || path.startsWith("/app/")) return { name: "app" };
  // Where Stripe sends a shop's owner once they have paid on its page (paid/PaidPage.tsx).
  if (path === "/paid") return { name: "paid" };
  // A chat link's hand-off page (open/chatLink.ts): the two ids, held to their shapes; any other path under it is a link
  // that opens nothing, which the page says as it says a chat that is not there.
  if (path.startsWith("/open/chat/")) return { name: "openChat", ref: openRefOf(path) };
  // The kinds of link with a token in their path: the owner's reply to approve, the owner's deletion of the shop's data to
  // confirm, an invite for a helper to join the shop, and the two practice-only pages (a receipt, and the hand-off to the app),
  // which App.tsx draws for sample data only, and a chat shared by link (shared/SharedChatPage.tsx).
  const linked = /^\/(approve|delete|join|receipt|open|shared)\/([^/]+)$/.exec(path);
  if (linked?.[1] && linked[2]) {
    try {
      const name = linked[1] as "approve" | "delete" | "join" | "receipt" | "open" | "shared";
      return { name, token: decodeURIComponent(linked[2]) };
    } catch {
      return { name: "notFound" };
    }
  }
  return { name: "notFound" };
}

/// Where a visitor asked to be sent back after signing in (item 331c): the `?next=` of an address, kept only when it is a path of
/// this origin that names one of the link pages a sign-in can lead back to (a receipt, or a chat link's hand-off). Anything
/// else, an absolute address, a `//host` path, a backslash, an encoded slash that changes the route or a path no page owns,
/// is ignored and the visitor stays where they signed in, so the parameter cannot send anyone to another site.
export function returnPathOf(search: string): string | null {
  const values = new URLSearchParams(search).getAll("next");
  const next = values.length === 1 ? values[0] : undefined;
  if (!next || next.length > 512 || !/^\/[A-Za-z0-9._~%:!'()*\-/]*$/.test(next) || next.startsWith("//")) return null;
  const route = matchRoute(next);
  const ok = route.name === "receipt" || (route.name === "openChat" && route.ref !== null);
  return ok ? next : null;
}

/// The sign-in address that leads back to `path` (`returnPathOf` reads it again).
export function signInThenReturn(appPath: string, path: string): string {
  return `${appPath}?next=${encodeURIComponent(path)}`;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

export function usePathname(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.pathname,
    () => "/",
  );
}

function navigate(to: string): void {
  window.history.pushState(null, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/// An in-app link: a plain click moves without a reload; a modified click opens a tab as usual.
export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={handle} {...rest} />;
}
