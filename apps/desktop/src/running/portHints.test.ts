// Hint cases ported from Paradev's port-manager.test.ts #3372 block, at
// 3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c (MIT, Copyright (c) 2025-2026 Superset Inc.).
import { expect, it, vi } from "vitest";
import { containsPortHint, createPortHintReader } from "./portHints";

it.each(["listening on port 3000", "server running at http://localhost:3000", "ready on http://localhost:5173", "  Local:   http://localhost:5173/", "Starting development server at http://127.0.0.1:8000/"])("requests a read for %s", line => expect(containsPortHint(line)).toBe(true));
it.each(["connection reached port 22", "commit abc123def:12345"])("ignores routine noise %s", line => expect(containsPortHint(line)).toBe(false));
it("reads an escaped Local banner split across chunks, once, without retaining its port", () => {
  const hint = vi.fn();
  const read = createPortHintReader(hint);
  read(new TextEncoder().encode("\x1b[32mLoc")); read("al\x1b[0m: http://");
  expect(hint).toHaveBeenCalledTimes(1);
  read("localhost:3000/\n");
  expect(hint).toHaveBeenCalledTimes(1);
});
