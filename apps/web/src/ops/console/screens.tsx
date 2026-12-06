import type { ReactNode } from "react";
import { BrandMark, CloudOffIcon } from "../../ui/marks";
import "./console.css";
import { consoleStrings } from "./strings";

const W = consoleStrings;

/// A full-page state, with nothing else drawn: the brand, one heading and one line, and the one or two things to do. The page
/// around it (`.r`, the colour scheme) is the console's.
function Solo({ children }: { children: ReactNode }) {
  return (
    <main className="con-solo">
      <div className="con-solo-in">
        <header className="con-brand">
          <BrandMark />
          <span>Manut AI</span>
        </header>
        {children}
      </div>
    </main>
  );
}

/// Signed in, but the API says this is not a staff key (or this browser is not signed in to Cloudflare Access): the console draws
/// no shop, no number and no menu, only this. It is announced as an alert, since it replaces the page the person was loading.
export function NotStaff({ onEnterAnother }: { onEnterAnother: () => void }) {
  return (
    <Solo>
      <div role="alert">
        <h1 className="big">{W.notStaff.title}</h1>
        <p>{W.notStaff.body}</p>
      </div>
      <div className="con-solo-acts">
        <button type="button" className="btn dark" onClick={onEnterAnother}>
          {W.notStaff.enterAnother}
        </button>
        {/* The owner's own app is a page of its own (app/index.html), so this is a plain link that loads it. */}
        <a className="btn" href="/app/">
          {W.notStaff.goToMyShop}
        </a>
      </div>
    </Solo>
  );
}

/// Staff sessions end after 30 minutes without use, and the key kept for the tab was forgotten when they did.
export function SessionEnded({ onSignIn }: { onSignIn: () => void }) {
  return (
    <Solo>
      <div role="alert">
        <h1 className="big">{W.sessionEnded.title}</h1>
        <p>{W.sessionEnded.body}</p>
      </div>
      <div className="con-solo-acts">
        <button type="button" className="btn dark" onClick={onSignIn}>
          {W.sessionEnded.signInAgain}
        </button>
      </div>
    </Solo>
  );
}

/// One thin banner above the page while the browser is offline. It is a status, not an alert: nothing went wrong that a person
/// should be interrupted for, and it goes by itself when the network is back.
export function OfflineBanner({ children }: { children: ReactNode }) {
  return (
    <div className="banner warn" role="status">
      <CloudOffIcon />
      <span className="grow">{children}</span>
    </div>
  );
}

/// A read that could not be made, or only in part, said in words with what is safe and the one thing to do, never left out in
/// silence. `err` is for a page that could not be drawn at all, and is announced at once, as an alert. `warn` is for one drawn
/// without a part of it, and is said politely, as a status, so it does not cut across what the person is reading. `disabled` is
/// for while offline, when trying again would only fail.
export function ReadBanner({ tone, children, tryAgain, onTryAgain, disabled }: {
  tone: "err" | "warn";
  children: ReactNode;
  tryAgain: string;
  onTryAgain: () => void;
  disabled?: boolean;
}) {
  return (
    <div className={`banner ${tone}`} role={tone === "err" ? "alert" : "status"}>
      <span className="grow">{children}</span>
      <button type="button" className="btn" disabled={disabled} onClick={onTryAgain}>
        {tryAgain}
      </button>
    </div>
  );
}
