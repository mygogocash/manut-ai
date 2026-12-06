// What keeps running, kept terminals the page has no row for (item 153f): only programs that run and that the page has no row for are
// offered, in the project asked for, each with Open and Stop, and nothing is drawn when there is none to offer.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DaemonHeld } from "../sessions/term/daemon";
import { KeptTerminalsView, keptToOffer, type KeptItem } from "./KeptTerminals";

const held = (id: string, over: Partial<DaemonHeld> = {}): DaemonHeld => ({ id, label: "shell", folder: "/w/shop", startedAtMs: 1, cols: 80, rows: 24, running: true, exitCode: null, attached: false, local: null, ...over });
const A = "s1-0123456789abcdef";
const B = "s2-0123456789abcdef";
const C = "s3-0123456789abcdef";
const D = "s4-0123456789abcdef";

describe("which kept programs are offered", () => {
  it("those that run and that the page has no row for, and never a row's own program", () => {
    const all = [held(A), held(B, { running: false, exitCode: 0 }), held(C), held(D, { label: "claude" })];
    expect(keptToOffer(all, new Set([C])).map((h) => h.id)).toEqual([A, D]);
    expect(keptToOffer(all, new Set(all.map((h) => h.id)))).toEqual([]);
  });

  it("never one some app holds now, the bottom panel's shells and a row's terminal before its name is learned included", () => {
    const all = [held(A, { attached: true, local: 4 }), held(B, { attached: true }), held(C, { local: 7 }), held(D)];
    expect(keptToOffer(all, new Set()).map((h) => h.id)).toEqual([D]);
  });

  it("only those of the project asked for, when one is", () => {
    const all = [held(A), held(B, { folder: "/w/other" })];
    expect(keptToOffer(all, new Set(), "/w/shop").map((h) => h.id)).toEqual([A]);
    expect(keptToOffer(all, new Set()).map((h) => h.id)).toEqual([A, B]);
  });
});

describe("the list", () => {
  const item = (id: string, over: Partial<KeptItem> = {}): KeptItem => ({ held: held(id), name: "Shell", folder: "shop", stopping: false, failed: false, ...over });
  const html = (items: KeptItem[]) => renderToString(createElement(KeptTerminalsView, { items, onOpen: vi.fn(), onStop: vi.fn() }));

  it("draws nothing where none is kept", () => {
    expect(html([])).toBe("");
  });

  it("has Open and Stop for each program, named for a screen reader", () => {
    const out = html([item(A), item(B, { name: "Claude Code" })]);
    expect(out.match(/data-testid="kept-row"/g)).toHaveLength(2);
    expect(out).toContain("Kept terminals that are not on your list");
    expect(out).toContain('aria-label="Open Shell"');
    expect(out).toContain('aria-label="Stop Claude Code"');
  });

  it("says a press of Stop is under way, and that one could not stop", () => {
    expect(html([item(A, { stopping: true })])).toContain("Stopping");
    // and Open does nothing while it is being stopped, as the kit's other button of a busy group: the helper will not hand over a
    // program it is hanging up. Stop itself is the kit's busy button, which keeps the focus and takes no second press.
    const stopping = html([item(A, { stopping: true })]);
    expect(stopping).toMatch(/<button[^>]*aria-label="Open Shell"[^>]*disabled=""[^>]*data-testid="kept-open"/);
    expect(stopping).toMatch(/<button[^>]*aria-label="Stop Shell"[^>]*aria-disabled="true"[^>]*aria-busy="true"[^>]*data-testid="kept-stop"/);
    const idle = html([item(A)]);
    expect(idle).not.toContain("aria-disabled");
    expect(idle).not.toContain("aria-busy");
    expect(idle).not.toMatch(/disabled=""/);
    // both are the kit's buttons
    expect(idle).not.toContain('class="btn"');
    expect(idle.match(/class="k-btn"/g)).toHaveLength(2);
    expect(html([item(A, { failed: true })])).toContain("Could not stop it.");
  });
});
