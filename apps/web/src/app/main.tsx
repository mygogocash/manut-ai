import "@manut/ui-kit/app.css";
import "../app.css";
import { webTransport } from "@manut/mobile-ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiProvider } from "../api";
import { ApiGate } from "../api/ApiGate";
import { ErrorBoundary } from "../ErrorBoundary";
import { loadBrandFonts } from "../fonts";
import { OwnerApp } from "./OwnerApp";
import { registerWorker } from "./register";

/// The owner's web app's own page (app/index.html), apart from the other pages' (index.html), so only this page names the
/// app's manifest and icons, and its service worker caches this app's shell and nothing of the console or the links'
/// pages.

const root = document.getElementById("root");
if (!root) throw new Error("app/index.html has no #root");

loadBrandFonts();

// The fake API behind practice mode is a chunk of its own, fetched only when practice starts (api/ApiGate.tsx); the live
// app's API is made at once, so the deployed app draws in its first frame.
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <ApiGate>
        {(setup) => {
          // The live app signs in, signs out and lists its workspaces through the shared cloud client on the browser's fetch (item
          // 341c); practice mode has no API to fetch, and the app answers those calls from its practice world.
          const cloud = setup.mode === "live" && setup.origin ? webTransport({ origin: setup.origin }) : undefined;
          return (
            <ApiProvider value={setup}>
              <OwnerApp {...(cloud ? { cloud } : {})} />
            </ApiProvider>
          );
        }}
      </ApiGate>
    </ErrorBoundary>
  </StrictMode>,
);

// The service worker is the build's (src/app/sw.ts, built to /app/sw.js); the dev server has none to register.
if (import.meta.env.PROD && "serviceWorker" in navigator) registerWorker();
