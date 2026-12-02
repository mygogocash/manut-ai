// Browser proof of the page's side of the 153e compatibility fixture. Native S5/S13, SCM_RIGHTS and process death
// belong to Rust's headless tests; this spec drives the same replay helper on a fresh, opened xterm.
import { expect, test } from "@playwright/test";
import type { Terminal } from "@xterm/xterm";
import fixture from "../src-tauri/test-data/term-daemon/handover-0.1.1-v1.json" with { type: "json" };
import { mock, newTerminal, openApp } from "./term-find-helpers";

test("a successor's retained screen and modes restore without answering replay, then accept one fresh input", async ({ page }) => {
  await mock("mock.reset");
  await openApp(page);
  await newTerminal(page);
  const result = await page.evaluate(async (saved) => {
    const { attachFromDaemon } = (await import("/src/sessions/term/daemon-attach.ts" as string)) as typeof import("../src/sessions/term/daemon-attach");
    // the dev page's own set of live terminals (sessions/term/look.ts); the one newTerminal opened lends its class
    const terms = [...((globalThis as unknown as { __manutTerms?: Set<Terminal> }).__manutTerms ?? [])];
    const Constructor = terms.at(-1)!.constructor as new (options: object) => Terminal;
    const entry = saved.sessions[0]!;
    const term = new Constructor({ cols: entry.session.size.cols, rows: entry.session.size.rows, allowProposedApi: true, vtExtensions: { kittyKeyboard: true } });
    const element = document.createElement("div");
    document.body.append(element);
    term.open(element);
    const input: string[] = [];
    const sizes: { cols: number; rows: number }[] = [];
    const subscription = term.onData((bytes) => input.push(bytes));
    try {
      await attachFromDaemon({ term, el: element,
        modes: JSON.parse(new TextDecoder().decode(new Uint8Array(entry.modes.bytes))),
        replay: [new TextEncoder().encode("\x1b[0mold\n\x1b[5n\x1b[6n\x1b[c\x1b[?200")],
        realSize: () => ({ cols: 80, rows: 24 }), resize: async (size) => { sizes.push(size); },
      });
      const beforeInput = [...input];
      await new Promise<void>((done) => term.write("4lLIVE", done));
      const lines = [0, 1, 2].map((n) => term.buffer.active.getLine(n)?.translateToString(true)).join("\n");
      term.input("answer\r", true);
      return { beforeInput, input, sizes, lines, paste: term.modes.bracketedPasteMode, disabled: term.options.disableStdin };
    } finally { subscription.dispose(); term.dispose(); element.remove(); }
  }, fixture);
  expect(result.beforeInput).toEqual([]);
  expect(result.input).toEqual(["answer\r"]);
  expect(result.sizes).toEqual([{ cols: 79, rows: 24 }, { cols: 80, rows: 24 }]);
  expect(result.lines).toContain("old");
  expect(result.lines).toContain("LIVE");
  expect(result.paste).toBe(false);
  expect(result.disabled).toBe(false);
});
