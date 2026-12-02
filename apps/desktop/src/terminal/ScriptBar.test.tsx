import { renderToString } from "react-dom/server";
import { beforeEach, expect, it } from "vitest";
import { setLang } from "../i18n";
import { ScriptBarView, ScriptSheet } from "./ScriptBar";
import type { TerminalScript } from "./scriptTypes";
import { defaultKeys } from "../app/keys";
const scripts: TerminalScript[] = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, name: `Script ${i}`, mode: "sequence", folder: { kind: "focused" }, commands: ["pwd"] }));
const noop = () => {};
beforeEach(() => setLang("en"));
it("shows saved order, the first nine Control keys, and an edit entry point", () => {
  const html = renderToString(<ScriptBarView scripts={scripts} error="" onRun={noop} onManage={noop} mac />);
  expect([...html.matchAll(/data-script="(s\d+)"/g)].map((m) => m[1])).toEqual(scripts.map((s) => s.id));
  expect(html.match(/aria-keyshortcuts="Control\+[1-9]"/g)).toHaveLength(9);
  expect(html).toContain('<kbd class="kcap">⌃</kbd>'); expect(html).toContain('data-testid="script-manage"');
  expect(html).not.toContain("Meta+");
});
it("shows the key the person set for the scripts on each button, and none when they gave the scripts none (item 99)", () => {
  const alt = { code: "Digit1", ctrl: false, meta: false, alt: true, shift: false };
  const html = renderToString(<ScriptBarView scripts={scripts} error="" onRun={noop} onManage={noop} mac keys={{ ...defaultKeys(true), script: [alt] }} />);
  expect(html.match(/aria-keyshortcuts="Alt\+[1-9]"/g)).toHaveLength(9);
  expect(html).toContain('<kbd class="kcap">⌥</kbd>');
  expect(html).not.toContain("Control+");
  expect(html).toContain('title="Run Script 0 (⌥1)"');
  const none = renderToString(<ScriptBarView scripts={scripts} error="" onRun={noop} onManage={noop} mac keys={{ ...defaultKeys(true), script: [] }} />);
  expect(none).not.toContain("aria-keyshortcuts");
  expect(none).not.toContain('class="kcap"');
});
it("shows a refusal visibly, and the small sheet has a folder picker rather than a path field", () => {
  const html = renderToString(<ScriptBarView scripts={[]} error="Refused by shell" onRun={noop} onManage={noop} mac />);
  expect(html).toContain('role="alert"'); expect(html).toContain("Refused by shell");
  const sheet = renderToString(<ScriptSheet scripts={scripts} folders={["/project", "/lane"]} onClose={noop} />);
  expect(sheet).toContain('<select aria-label="Folder"');
  expect(sheet).toContain('<option value="/lane">/lane</option>');
  expect(sheet).toContain('value="split"'); expect(sheet).toContain('value="sequence"');
  expect(sheet).toContain('<textarea'); expect(sheet).not.toContain('<input aria-label="Folder"');
});
