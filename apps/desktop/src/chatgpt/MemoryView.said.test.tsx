// @vitest-environment jsdom
// The reasons in the check of what ChatGPT remembered (item 364, CodeRabbit on #1168): a fact's reason is tied to its box, and an
// edit that changes what is wrong with that fact is said once in one polite line, never again at each key that leaves it the same.
// The number is made up.
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import { MemoryView } from "./Chatgpt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Check({ first }: { first: string[] }) {
  const [facts, setFacts] = useState(first);
  const noop = () => {};
  return (
    <MemoryView
      step={{ at: "review", text: "", facts }}
      onText={noop}
      onNext={noop}
      onFact={(i, text) => setFacts((now) => now.map((f, j) => (j === i ? text : f)))}
      onRemove={noop}
      onBack={noop}
      onSave={noop}
      onClose={noop}
    />
  );
}

/** Types into a box as a person does: React reads the value through the native setter and an input event. */
function type(box: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("the check of what ChatGPT remembered", () => {
  afterEach(() => {
    document.body.replaceChildren();
    setLang("en");
  });

  it("ties each fact's reason to its box, and says a change in it once in one polite line, with the fact's number", async () => {
    setLang("en");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<Check first={["Runs a bakery", "Pays by transfer"]} />));
    const said = host.querySelector<HTMLElement>('[data-testid="gpt-mem-said"]')!;
    expect(host.querySelectorAll('[role="status"][aria-live="polite"][data-testid="gpt-mem-said"]')).toHaveLength(1);
    expect(said.textContent).toBe("");
    // Every change to what the line says, counted, so a line said again at a key that changes nothing would show.
    let changes = 0;
    new MutationObserver((records) => (changes += records.length)).observe(said, { childList: true, characterData: true, subtree: true });
    const box = () => host.querySelectorAll<HTMLTextAreaElement>('[data-testid="gpt-mem-fact"]')[1]!;
    const save = () => host.querySelector<HTMLButtonElement>('[data-testid="gpt-mem-save"]')!;

    await act(async () => type(box(), "Pays with card 4111 1111 1111 1111"));
    const reason = t("memory.refuse.looks_like_card_number");
    expect(said.textContent).toBe(t("gpt.memSaid", { n: 2, reason }));
    expect(said.textContent).toBe(`Thing 2: ${reason}`);
    const tied = box().getAttribute("aria-describedby");
    expect(tied).toBeTruthy();
    expect(document.getElementById(tied!)?.textContent).toBe(reason);
    expect(box().getAttribute("aria-invalid")).toBe("true");
    expect(save().disabled).toBe(true);
    const once = changes;
    expect(once).toBeGreaterThan(0);

    // Another key that leaves the same reason says nothing again.
    await act(async () => type(box(), "Pays with card 4111 1111 1111 1111 "));
    expect(said.textContent).toBe(`Thing 2: ${reason}`);
    expect(changes).toBe(once);

    // Another fact taking the same reason is said too, by its own number.
    const first = () => host.querySelectorAll<HTMLTextAreaElement>('[data-testid="gpt-mem-fact"]')[0]!;
    await act(async () => type(first(), "Runs a bakery, card 5555 5555 5555 4444"));
    expect(said.textContent).toBe(`Thing 1: ${reason}`);
    expect(changes).toBeGreaterThan(once);
    const twice = changes;
    await act(async () => type(first(), "Runs a bakery"));
    expect(said.textContent).toBe("");
    expect(changes).toBeGreaterThan(twice);

    // The number taken out: the line goes quiet, the box has no reason, and Keep is back.
    await act(async () => type(box(), "Pays with card"));
    expect(said.textContent).toBe("");
    expect(box().hasAttribute("aria-describedby")).toBe(false);
    expect(box().hasAttribute("aria-invalid")).toBe(false);
    expect(save().disabled).toBe(false);
    await act(async () => root.unmount());
  });
});
