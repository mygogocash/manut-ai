import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Globals are off, so testing-library cannot register its own cleanup. A test that stubs matchMedia (reduced motion) or
// takes over the clock gives both back here, so the next test starts from a page with neither.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
