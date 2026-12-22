import { useEffect, useId, useLayoutEffect, useRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { BrandMark, useColorScheme } from "./marks";
import { LINK_LANG_TAG, type LinkLocale } from "./locale";
import { Pulse } from "./owner";

/// The pieces of the pages a link opens (item 331; docs/design/redesign/flows/weblinks.md): join, approve, delete, the
/// payment's thanks and receipt, and the hand-off to the app. Each is one centred card with one job: the Manut mark, one
/// heading, the facts, one primary button, and a page of its own for each ending. The look is the ui-kit's (`box`, `btn`,
/// `tag`, `banner`, `skel` and the tokens behind them) and this file adds only the layout, in `link.css`, so the cards follow
/// the ui-kit when its controls change. The owner's app keeps `ui/owner.tsx`, which these pages used before.

/// The product's name, written the same in every language ("Manut AI").
export const BRAND = "Manut AI";

/// The page: the colour scheme, the tab's title, the page's language, and the one column the card sits in. `title` is the
/// tab's title, which each ending changes so tabs can be told apart. `practice` is the sample-data banner's words, in
/// practice mode only. What `children` hold is announced politely as it changes, so a result is read out without moving
/// the person's place.
export function LinkPage({
  title,
  locale,
  practice,
  children,
}: {
  title: string;
  locale: LinkLocale;
  practice?: string | null | undefined;
  children: ReactNode;
}) {
  const scheme = useColorScheme();
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    // `index.html` says `en`; the page is in the person's own language, and the tag picks the glyphs and the voice.
    const root = document.documentElement;
    const before = root.lang;
    root.lang = LINK_LANG_TAG[locale];
    return () => {
      root.lang = before;
    };
  }, [locale]);
  return (
    <div className="r lp" data-t={scheme}>
      <main className="lp-main">
        {practice ? (
          <div className="banner info" role="note">
            <span className="grow">{practice}</span>
          </div>
        ) : null}
        <div className="lp-live" aria-live="polite">
          {children}
        </div>
      </main>
    </div>
  );
}

/// The brand's row at the top of every card: the mark, unchanged, and the name. A card that is about one shop (an approval)
/// says whose it is here, as the owner's pages always have: the shop's name first and the brand under it.
function Brand({ shop }: { shop?: string | undefined }) {
  return (
    <div className="lc-brand">
      <BrandMark />
      {shop ? (
        <div className="lc-brand-text">
          <span>{shop}</span>
          <span className="lc-brand-sub">{BRAND}</span>
        </div>
      ) : (
        <span>{BRAND}</span>
      )}
    </div>
  );
}

/// A ring that turns while something is being checked. Work in progress is the one thing that may loop (the design
/// system's motion rules); under reduced motion the ui-kit stops it and it stays a still ring.
export function Ring() {
  return <span className="lc-ring" aria-hidden="true" />;
}

/// The card. `title` is the page's one heading (an `h1`), which names the card for a screen reader; `tag` is the small
/// status word at the end of the brand's row, when there is one ("Joined", "Sent"); `shop` names the shop a card is about, in
/// the brand's row; `ring` puts a turning ring before the heading for a card that is waiting on something. Everything else a
/// card says goes in `children`. `focusTitle` puts the focus on the heading as the card appears, for a card that replaces
/// the buttons a person just pressed: the focus does not fall to the page when they go, and a screen reader reads the
/// card's status line first (the redesign's approvals flow: ended cards read their status line first).
export function LinkCard({
  title,
  tag,
  shop,
  ring = false,
  focusTitle = false,
  children,
}: {
  title: ReactNode;
  tag?: ReactNode;
  shop?: string | undefined;
  ring?: boolean;
  focusTitle?: boolean;
  children?: ReactNode;
}) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  // A layout effect, as `ActionLink`'s `autoFocus`, so the focus is on the heading in the commit that draws the card.
  useLayoutEffect(() => {
    if (focusTitle) titleRef.current?.focus();
  }, [focusTitle]);
  return (
    <article className="box lc" aria-labelledby={titleId}>
      <div className="lc-top">
        <Brand shop={shop} />
        {tag ? <div className="lc-tag">{tag}</div> : null}
      </div>
      <h1
        ref={titleRef}
        className={ring ? "big lc-title lc-wait" : "big lc-title"}
        id={titleId}
        {...(focusTitle ? { tabIndex: -1 } : {})}
      >
        {ring ? <Ring /> : null}
        {ring ? <span>{title}</span> : title}
      </h1>
      {children}
    </article>
  );
}

/// The card's shape while what it will say is loading, so the page is never blank. `label` is for a screen reader.
export function LinkSkeleton({ label }: { label: string }) {
  return (
    <article className="box lc" role="status" aria-busy="true">
      <span className="vh">{label}</span>
      <div className="lc-top">
        <Brand />
      </div>
      <div className="skel" style={{ width: "70%", height: 22 }} />
      <div className="skel" style={{ width: "100%", height: 56 }} />
      <div className="skel" style={{ width: "100%", height: 44 }} />
    </article>
  );
}

/// The buttons under a card's words. The first is the primary one; each is as wide as the card and 44px tall, which a thumb
/// needs (apps/web/e2e/layout.ts).
export function LinkActions({ children }: { children: ReactNode }) {
  return <div className="lc-actions">{children}</div>;
}

export type ActionKind = "primary" | "secondary" | "danger" | "quiet";

const ACTION_CLASS: Record<ActionKind, string> = {
  primary: "btn dark",
  secondary: "btn",
  danger: "btn danger solid",
  quiet: "btn ghost",
};

/// A thumb needs 44px (apps/web/e2e/layout.ts measures it in a browser for every state). It is written on the element, as
/// the owner's pages have always written it, so a test that reads the markup (test/ownerTouch.test.tsx) sees it without a
/// stylesheet, and a button outside a card's own button row is never shorter.
const TOUCH = { minHeight: 44 } as const;

/// A button of one kind, with the working state every one of these pages shows: while `busy` it says `busyLabel` after a
/// pulse and does nothing more. `describedBy` names the words that say why a button is off.
export function ActionButton({
  kind = "secondary",
  busy = false,
  busyLabel,
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "style"> & {
  kind?: ActionKind;
  busy?: boolean;
  busyLabel?: string;
}) {
  return (
    <button type="button" className={ACTION_CLASS[kind]} style={TOUCH} aria-busy={busy ? true : undefined} {...rest}>
      {busy ? (
        <>
          <Pulse />
          {busyLabel ?? children}
        </>
      ) : (
        children
      )}
    </button>
  );
}

/// Accepts a same-origin relative path (`/app/...`, never `//host` or backslash tricks) or a credential-free `http(s)` URL
/// with no whitespace or control characters. Rejects `javascript:`, `data:`, `file:`, `vbscript:`, and protocol-relative links.
export function safeActionHref(href: string): string | null {
  if (!href || /[\s\u0000-\u001f\u007f-\u009f]/.test(href)) return null;
  if (href.startsWith("/")) {
    if (href.startsWith("//") || href.includes("\\")) return null;
    return href;
  }
  const rest = href.startsWith("https://")
    ? href.slice("https://".length)
    : href.startsWith("http://")
      ? href.slice("http://".length)
      : null;
  if (!rest) return null;
  const authority = rest.split(/[/?#]/, 1)[0] ?? "";
  if (!authority || authority.includes("@") || authority.includes("\\")) return null;
  try {
    const parsed = new URL(href);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !!parsed.hostname && !parsed.username && !parsed.password ? href : null;
  } catch {
    return null;
  }
}

/// A link that looks like a button, for going somewhere: a page of its own (the owner's app is one, so it is a plain link
/// and never the in-page router), never an answer to anything. `autoFocus` puts the focus on it as it appears: React does
/// that for a button and a field but not for a link, so this does it.
export function ActionLink({
  kind = "secondary",
  autoFocus = false,
  children,
  ...rest
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "style" | "autoFocus"> & {
  kind?: ActionKind;
  href: string;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const { href, onClick, ...anchorRest } = rest;
  const safeHref = safeActionHref(href);
  // A layout effect, not a passive one: React focuses an autoFocus button or field in the commit that draws it, and a
  // passive effect runs after that, so a person (or a test) who saw the card could still find the focus not yet there.
  useLayoutEffect(() => {
    if (autoFocus && safeHref !== null) ref.current?.focus();
  }, [autoFocus, safeHref]);
  return (
    <a
      ref={ref}
      className={ACTION_CLASS[kind]}
      style={TOUCH}
      {...anchorRest}
      {...(safeHref !== null ? { href: safeHref, onClick } : { "aria-disabled": "true" as const })}
    >
      {children}
    </a>
  );
}

/// A small line under the buttons, as the drawings have it ("Not you? Just close this page.").
export function LinkNote({ children }: { children: ReactNode }) {
  return <p className="hint lc-note">{children}</p>;
}
