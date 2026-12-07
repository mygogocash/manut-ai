import { useEffect } from "react";
import { ApiProvider, type ApiSetup } from "./api";
import { ApiGate } from "./api/ApiGate";
import { APP_SIGN_IN_OFF, DEMO_DELETION_TOKENS, DEMO_JOIN_TOKENS, DEMO_SHARED_TOKENS, DEMO_TOKENS, PRACTICE_OWNER_CODES } from "./api/practiceConstants";
import { OwnerApp } from "./app/OwnerApp";
import { ApprovePage } from "./approve/ApprovePage";
import { DeletePage } from "./delete/DeletePage";
import { loadBrandFonts } from "./fonts";
import { JoinPage } from "./join/JoinPage";
import { DEMO_OPEN_TOKENS } from "./open/demo";
import { OpenChatPage, OpenPage } from "./open/OpenPage";
import { PRACTICE_CHAT, PRACTICE_HELPED_CHAT } from "./api/practiceChatLink";
import { openPath } from "./open/chatLink";
import { OpsConsole } from "./ops/OpsConsole";
import { PaidPage } from "./paid/PaidPage";
import { DEMO_RECEIPT_TOKENS } from "./receipt/demo";
import { ReceiptPage } from "./receipt/ReceiptPage";
import { Link, matchRoute, usePathname } from "./router";
import { SharedChatPage } from "./shared/SharedChatPage";
import { BrandMark, useColorScheme } from "./ui/marks";

export function App({ setup }: { setup?: ApiSetup }) {
  // Practice mode's fake API is a chunk of its own, so the pages wait for it there and only there (api/ApiGate.tsx).
  return <ApiGate {...(setup ? { setup } : {})}>{(api) => <Pages api={api} />}</ApiGate>;
}

function Pages({ api }: { api: ApiSetup }) {
  const route = matchRoute(usePathname());
  // The join page asks no other origin for anything, its fonts included (fonts.ts); every other page has the brand's.
  const joining = route.name === "join";
  useEffect(() => {
    if (!joining) loadBrandFonts();
  }, [joining]);
  return (
    <ApiProvider value={api}>
      {route.name === "approve" ? (
        <ApprovePage key={route.token} token={route.token} />
      ) : route.name === "delete" ? (
        <DeletePage key={route.token} token={route.token} />
      ) : route.name === "join" ? (
        <JoinPage key={route.token} token={route.token} />
      ) : route.name === "shared" ? (
        <SharedChatPage key={route.token} token={route.token} />
      ) : route.name === "ops" ? (
        <OpsConsole />
      ) : route.name === "app" ? (
        <OwnerApp />
      ) : route.name === "openChat" ? (
        // A chat link's hand-off page (item 331b), live and in practice: it reads nothing and opens the chat only where the
        // API lets the visitor see it.
        <OpenChatPage key={route.ref ? openPath(route.ref) : "none"} chat={route.ref} />
      ) : route.name === "paid" ? (
        <PaidPage />
      ) : route.name === "receipt" && api.mode === "fake" ? (
        // The receipt and the hand-off to the app are previews of the drawn pages, with sample data only: no live link opens
        // them, and a live environment answers their paths as any other that does not exist (receipt/demo.ts, open/OpenPage.tsx).
        <ReceiptPage key={route.token} token={route.token} />
      ) : route.name === "open" && api.mode === "fake" ? (
        <OpenPage key={route.token} token={route.token} />
      ) : (
        <Home setup={api} notFound={route.name !== "home"} />
      )}
    </ApiProvider>
  );
}

const DEMO_LINKS: { href: string; label: string }[] = [
  { href: `/approve/${DEMO_TOKENS.waiting}`, label: "Waiting for you, with the one-time permission step" },
  { href: `/approve/${DEMO_TOKENS.failed}`, label: "Approve, then the send fails" },
  { href: `/approve/${DEMO_TOKENS.unknown}`, label: "Approve, then nobody can tell if it was sent" },
  { href: `/approve/${DEMO_TOKENS.sent}`, label: "Already sent" },
  { href: `/approve/${DEMO_TOKENS.declined}`, label: "Already declined" },
  { href: `/approve/${DEMO_TOKENS.expiredRequest}`, label: "Nobody answered in time" },
  { href: `/approve/${DEMO_TOKENS.expiredLink}`, label: "Link expired" },
  { href: "/approve/not-a-real-link", label: "Link that does not work" },
  { href: `/approve/${DEMO_TOKENS.longThai}`, label: "A long Thai message and reply, in a workspace with a long Thai name" },
  { href: `/approve/${DEMO_TOKENS.longLink}`, label: "A long order id and link, which cannot break across lines" },
  { href: `/approve/${DEMO_TOKENS.offline}`, label: "No connection: the request cannot be loaded" },
  { href: `/delete/${DEMO_DELETION_TOKENS.waiting}`, label: "Delete a workspace's data: waiting for you" },
  { href: `/delete/${DEMO_DELETION_TOKENS.deleting}`, label: "Delete a workspace's data: being deleted" },
  { href: `/delete/${DEMO_DELETION_TOKENS.deleted}`, label: "Delete a workspace's data: already deleted" },
  { href: `/delete/${DEMO_DELETION_TOKENS.kept}`, label: "Delete a workspace's data: data kept" },
  { href: `/delete/${DEMO_DELETION_TOKENS.unanswered}`, label: "Delete a workspace's data: nobody answered in time" },
  { href: `/delete/${DEMO_DELETION_TOKENS.expiredLink}`, label: "Delete a workspace's data: link expired" },
  { href: `/delete/${DEMO_DELETION_TOKENS.longName}`, label: "Delete a workspace's data: a long Thai workspace name and counts in the millions" },
  { href: `/delete/${DEMO_DELETION_TOKENS.offline}`, label: "Delete a workspace's data: no connection, the request cannot be loaded" },
  { href: `/join/${DEMO_JOIN_TOKENS.joined}`, label: "Join a workspace: the invite works" },
  { href: `/join/${DEMO_JOIN_TOKENS.wrongEmail}`, label: "Join a workspace: the invite is for another email" },
  { href: `/join/${DEMO_JOIN_TOKENS.wrongLine}`, label: "Join a workspace: the invite is for a LINE account" },
  { href: `/join/${DEMO_JOIN_TOKENS.expired}`, label: "Join a workspace: invite expired" },
  { href: `/join/${DEMO_JOIN_TOKENS.used}`, label: "Join a workspace: invite already used" },
  { href: `/join/${DEMO_JOIN_TOKENS.revoked}`, label: "Join a workspace: invite cancelled" },
  { href: "/join/not-a-real-invite", label: "Join a workspace: invite link that does not work" },
  { href: `/join/${DEMO_JOIN_TOKENS.signInOff}`, label: "Join a workspace: signing in by email is off" },
  { href: `/join/${DEMO_JOIN_TOKENS.checking}`, label: "Join a workspace: checking the link, which never answers" },
  { href: `/join/${DEMO_JOIN_TOKENS.offline}`, label: "Join a workspace: no connection, the invite cannot be checked" },
  { href: "/paid", label: "The page Stripe sends an owner to after paying" },
  { href: `/receipt/${DEMO_RECEIPT_TOKENS.paid}`, label: "A payment's receipt: paid" },
  { href: `/receipt/${DEMO_RECEIPT_TOKENS.pending}`, label: "A payment's receipt: still settling, no PDF yet" },
  { href: `/receipt/${DEMO_RECEIPT_TOKENS.refunded}`, label: "A payment's receipt: refunded" },
  { href: `/receipt/${DEMO_RECEIPT_TOKENS.signedOut}`, label: "A payment's receipt: signed out, so only a sign-in" },
  { href: `/receipt/${DEMO_RECEIPT_TOKENS.error}`, label: "A payment's receipt: no connection, it cannot be loaded" },
  { href: `/receipt/${DEMO_RECEIPT_TOKENS.loading}`, label: "A payment's receipt: loading, which never answers" },
  { href: `/open/${DEMO_OPEN_TOKENS.chat}`, label: "A link to a chat: opening Manut AI" },
  { href: `/open/${DEMO_OPEN_TOKENS.missing}`, label: "A link to a chat: it does not exist or is not yours" },
  { href: `/open/${DEMO_OPEN_TOKENS.mac}`, label: "A link to a terminal: open on your Mac" },
  { href: openPath(PRACTICE_CHAT), label: "A chat link: opening, then the browser after two seconds, then the chat" },
  { href: openPath(PRACTICE_HELPED_CHAT), label: "A chat link to a chat you can't see: the browser, then one message" },
  { href: `/shared/${DEMO_SHARED_TOKENS.live}`, label: "A shared chat: read only" },
  { href: `/shared/${DEMO_SHARED_TOKENS.stopped}`, label: "A shared chat: the link was switched off" },
  { href: `/shared/${DEMO_SHARED_TOKENS.expired}`, label: "A shared chat: the link expired" },
  { href: "/shared/not-a-real-link", label: "A shared chat: a link that does not work" },
  { href: `/shared/${DEMO_SHARED_TOKENS.offline}`, label: "A shared chat: no connection, it cannot be loaded" },
];

/// The codes an owner's app might show, for linking an owner's account on a workspace's People page in practice mode: what each one does.
const DEMO_CODES: { code: string; what: string }[] = [
  { code: PRACTICE_OWNER_CODES.dao, what: "Dao's account. It links Willow Tutoring." },
  { code: PRACTICE_OWNER_CODES.fon, what: "Fon's account, which Northlight Studio already has. Nothing changes." },
  { code: PRACTICE_OWNER_CODES.guest, what: "another account. It links a workspace with no account, and is refused for one that has one." },
  { code: PRACTICE_OWNER_CODES.ranOut, what: "a code that has run out." },
];

/// What anyone who lands outside a link sees. In practice mode it also lists a link for every state of the
/// owner's page, the console, and the codes that link an owner's account.
function Home({ setup, notFound }: { setup: ApiSetup; notFound: boolean }) {
  const scheme = useColorScheme();
  return (
    <div className="r" data-t={scheme} style={{ minHeight: "100vh" }}>
      <main className="col" style={{ maxWidth: 560, padding: "24px 16px 40px" }}>
        <header style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <BrandMark />
          <span style={{ fontWeight: 600 }}>Manut AI</span>
        </header>
        <h1 className="big">{notFound ? "This page does not exist" : "Manut AI pilot"}</h1>
        <p style={{ margin: 0 }}>To answer a request, open the link from your LINE message.</p>
        {setup.mode === "fake" && (
          <section className="box" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 className="h2">Practice mode</h2>
            <p className="hint" style={{ margin: 0 }}>
              No API is set (VITE_API_ORIGIN), so the pages run on sample data kept in this browser.
            </p>
            <ul style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
              <li>
                <Link className="lk" href="/ops">
                  Operator console
                </Link>
              </li>
              {/* The owner's app is a page of its own (app/index.html), so these are plain links that load it. */}
              <li>
                <a className="lk" href="/app/">
                  The owner's app: sign in with any email and the code it shows
                </a>
              </li>
              <li>
                <a className="lk" href={`/app/?${APP_SIGN_IN_OFF}`}>
                  The owner's app: signing in by email is off
                </a>
              </li>
              {DEMO_LINKS.map((demo) => (
                <li key={demo.href}>
                  <Link className="lk" href={demo.href}>
                    {demo.label}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="hint" style={{ margin: 0 }}>
              A join page sends no email in practice: it shows the code to type once you ask for one. An invite link from a
              workspace's People page works there too, for the email it names.
            </p>
            <h3 className="h2">Owner link codes</h3>
            <p className="hint" style={{ margin: 0 }}>
              On a workspace's People page in the console, type one of these to link an owner's account. Each code works once, and is
              used up the first time it is tried.
            </p>
            <ul aria-label="Link codes for a workspace's People page"
              style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
              {DEMO_CODES.map((demo) => (
                <li key={demo.code}>
                  <code>{demo.code}</code>: {demo.what}
                </li>
              ))}
            </ul>
            {setup.reset && (
              <div>
                <button type="button" className="btn" onClick={() => setup.reset?.()}>
                  Reset the sample data
                </button>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
