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

// Globals are off, so testing-library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetMatchMedia();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});
