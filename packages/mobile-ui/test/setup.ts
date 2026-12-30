// The web app's test setup (apps/web/test/setup.ts), copied as it is, since the tests here came from the phone, which ran
// them with that file.
import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// `findBy…` and `waitFor` give up after this long. Testing-library's own second is less than a practice-world round trip
// takes on a loaded machine: on 25 Nov 2026 the Routines page's "pauses everyone in practice" test failed so while
// another gate ran beside it, and passed alone. Three seconds stays under vitest's five-second limit for a whole test, and
// a passing wait returns as soon as it holds, so only a wait that would fail anyway takes longer.
configure({ asyncUtilTimeout: 3_000 });

function defaultMatchMedia(query: string): MediaQueryList {
  return {
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  };
}

function resetMatchMedia(): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: defaultMatchMedia,
  });
}

// jsdom 31.3 added a default window.matchMedia evaluated at 1024x768, which puts PhoneFrame into tablet sidebar layout
// instead of the phone layout these tests expect. Defaulting every media query to non-matching preserves the phone
// default while letting individual tests stub matchMedia for tablet, dark, or reduced-motion cases.
resetMatchMedia();

// Node's built-in BroadcastChannel is process-wide across worker threads, so parallel Vitest vmThreads files posting
// "signed_out" on "manut-web-session" (e.g. webPhoneDraftSafety.test.tsx) leak into sibling files rendering ManutThread.
// Scope BroadcastChannel strictly to this VM realm and close any leftover channels after each test.
const realmChannels = new Map<string, Set<RealmBroadcastChannel>>();

class RealmBroadcastChannel extends EventTarget {
  readonly name: string;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  private closed = false;

  constructor(name: string) {
    super();
    this.name = String(name);
    let peers = realmChannels.get(this.name);
    if (!peers) {
      peers = new Set();
      realmChannels.set(this.name, peers);
    }
    peers.add(this);
  }

  postMessage(message: unknown): void {
    if (this.closed) {
      throw new DOMException("Channel is closed", "InvalidStateError");
    }
    const peers = realmChannels.get(this.name);
    if (!peers) return;
    const payload = typeof structuredClone === "function" ? structuredClone(message) : message;
    const targets = [...peers].filter((peer) => peer !== this && !peer.closed);
    queueMicrotask(() => {
      for (const peer of targets) {
        if (peer.closed) continue;
        const event = new MessageEvent("message", { data: payload });
        peer.onmessage?.(event);
        peer.dispatchEvent(event);
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const peers = realmChannels.get(this.name);
    if (peers) {
      peers.delete(this);
      if (peers.size === 0) realmChannels.delete(this.name);
    }
  }
}

function resetBroadcastChannels(): void {
  for (const peers of realmChannels.values()) {
    for (const peer of [...peers]) peer.close();
  }
  realmChannels.clear();
  Object.defineProperty(globalThis, "BroadcastChannel", {
    configurable: true,
    writable: true,
    value: RealmBroadcastChannel,
  });
}

resetBroadcastChannels();

// Globals are off, so testing-library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetMatchMedia();
  resetBroadcastChannels();
  try {
    window.getSelection()?.removeAllRanges();
  } catch {
    // ignore selection cleanup errors in headless environments
  }
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});
