import { renderToString } from "react-dom/server";
import { beforeEach, expect, it } from "vitest";
import { setLang } from "../i18n";
import { ScriptBarView, ScriptSheet, ScriptsButton } from "./ScriptBar";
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
it("draws no bar while no script is saved, and keeps the bar, with Scripts… in it, once one is (item 358)", () => {
  const none = renderToString(<ScriptBarView scripts={[]} error="" onRun={noop} onManage={noop} mac />);
  // a row of its own for one button was 45px of the dock: Scripts… stands in the tab row then, and nothing is drawn here
  expect(none).toBe("");
  expect(none).not.toContain('data-testid="script-bar"');
  const some = renderToString(<ScriptBarView scripts={scripts.slice(0, 1)} error="" onRun={noop} onManage={noop} mac />);
  expect(some).toContain('data-testid="script-bar"');
  expect(some).toContain('data-testid="script-run"');
  expect(some).toContain('data-testid="script-manage"');
});
it("draws Scripts… for the tab row as a small button that says whether its sheet is open", () => {
  const shut = renderToString(<ScriptsButton open={false} onManage={noop} />);
  expect(shut).toContain('data-testid="script-manage"');
  expect(shut).toContain("Scripts…");
  // the row's own small button, as wide as its words
  expect(shut).toContain('class="termpanel-ib termpanel-text"');
  expect(shut).toContain('aria-haspopup="dialog"');
  expect(shut).toContain('aria-expanded="false"');
  expect(renderToString(<ScriptsButton open onManage={noop} />)).toContain('aria-expanded="true"');
  // the bar's own Scripts… says the same
  expect(renderToString(<ScriptBarView scripts={scripts.slice(0, 1)} error="" open onRun={noop} onManage={noop} mac />)).toContain('aria-expanded="true"');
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
