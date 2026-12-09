// @vitest-environment jsdom
// Item 263c: a registry row whose entry names variables, used in a document over a stand-in host whose every answer the
// test resolves by hand. The row shows Variables… until each name is kept and Add… only then; a failed read says so with
// a retry and never Add…; a value is sent once and the field emptied only once the shell kept it, kept as typed when it
// did not; the limit is the shell's, in bytes; a late read is dropped; Escape and Done give focus back to Variables….
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import mock from "./mockAcpRegistry.json";
import { ACP_ENV_VALUE_MAX, type RegistryList as List, type RegistryOffer } from "./acpRegistry";
import { RegistryList } from "./RegistryList";
import { useEnvKept } from "./RegistryEnv";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Pending<T> = { resolve: (v: T) => void; reject: (e: Error) => void };
const h = vi.hoisted(() => ({
  reads: [] as Pending<string[]>[],
  saves: [] as { entry: string; name: string; value: string; p: Pending<void> }[],
  removes: [] as { entry: string; name: string; p: Pending<void> }[],
}));
const pending = <T,>(list: Pending<T>[]) => new Promise<T>((resolve, reject) => list.push({ resolve, reject }));

vi.mock("../../sessions/host", () => ({
  getHost: () => ({
    acpEnvKept: () => pending(h.reads),
    acpEnvSave: (entry: string, name: string, value: string) =>
      new Promise<void>((resolve, reject) => h.saves.push({ entry, name, value, p: { resolve, reject } })),
    acpEnvRemove: (entry: string, name: string) => new Promise<void>((resolve, reject) => h.removes.push({ entry, name, p: { resolve, reject } })),
  }),
}));

const LIST = mock as List;
const auggie = LIST.agents.find((o) => o.id === "auggie")!;
const NAME = "AUGMENT_DISABLE_AUTO_UPDATE";

describe("a registry entry that names variables", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const input = () => q(`acpreg-env-input-${NAME}`) as HTMLInputElement;
  const render = (o: RegistryOffer = auggie) =>
    act(async () => {
      root.render(<RegistryList list={{ ...LIST, agents: [o] }} query="" onQuery={() => {}} busy={false} onAdd={() => {}} />);
    });
  const click = (testId: string) =>
    act(async () => {
      q(testId)!.click();
    });
  const type = (value: string) =>
    act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input(), value);
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const answer = async <T,>(p: Pending<T>, v: T) => act(async () => p.resolve(v));
  const fail = async <T,>(p: Pending<T>, word: string) => act(async () => p.reject(new Error(word)));

  beforeEach(() => {
    setLang("en");
    h.reads.length = 0;
    h.saves.length = 0;
    h.removes.length = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows Variables… until every name is kept, then Add…, and the page keeps only the name", async () => {
    await render();
    expect(q("acpreg-env-reading-auggie")?.textContent).toBe("Checking the keychain…");
    expect(q("acpreg-add-auggie")).toBeNull();
    await answer(h.reads[0], []);
    expect(q("acpreg-env-missing-auggie")?.textContent).toBe(`Needs a value for ${NAME}`);
    expect(q("acpreg-add-auggie")).toBeNull();
    await click("acpreg-keys-auggie");
    expect(q("acpreg-env-note")?.textContent).toBe(
      "Auggie CLI itself receives each value as an environment variable when it starts, and can use it as it likes. Add only a value you would give this agent. Manut AI keeps it in this Mac's keychain and never shows it again.",
    );
    expect(q(`acpreg-env-var-${NAME}`)?.textContent).toContain("The registry suggests 1");
    expect(input().type).toBe("password");
    expect(document.activeElement).toBe(input());
    await type("made-up-value");
    await click(`acpreg-env-save-${NAME}`);
    expect(h.saves.map((s) => [s.entry, s.name, s.value])).toEqual([["auggie", NAME, "made-up-value"]]);
    // not kept yet: the row says nothing has changed until the shell answers
    expect(q(`acpreg-env-state-${NAME}`)?.textContent).toBe("No value kept");
    expect(q("acpreg-add-auggie")).toBeNull();
    await answer(h.saves[0].p, undefined);
    expect(q(`acpreg-env-state-${NAME}`)?.textContent).toBe("Kept in the keychain");
    expect(input().value).toBe("");
    expect(host.innerHTML).not.toContain("made-up-value");
    expect(q("acpreg-add-auggie")).not.toBeNull();
    expect(q(`acpreg-env-save-${NAME}`)?.textContent).toBe("Replace");
  });

  it("says a read that failed, offers a retry and no Add…, and reads again", async () => {
    await render();
    await fail(h.reads[0], "keychain");
    expect(q("acpreg-env-unread-auggie")?.textContent).toBe("The keychain could not be read.");
    expect(q("acpreg-add-auggie")).toBeNull();
    expect(q("acpreg-keys-auggie")).toBeNull();
    await click("acpreg-env-retry-auggie");
    await answer(h.reads[1], [NAME]);
    expect(q("acpreg-add-auggie")).not.toBeNull();
  });

  it("drops a read that answers after a newer one started", async () => {
    function Probe({ entry }: { entry: string }) {
      const { read } = useEnvKept(entry, true);
      return <span data-testid="probe">{read.status === "read" ? read.kept.join(",") : read.status}</span>;
    }
    await act(async () => root.render(<Probe entry="first" />));
    await act(async () => root.render(<Probe entry="second" />));
    const [older, newer] = h.reads;
    await answer(newer, ["SECOND"]);
    await answer(older, ["FIRST"]);
    expect(q("probe")?.textContent).toBe("SECOND");
  });

  it("keeps a value the shell did not keep in its field, with why, for another try", async () => {
    await render();
    await answer(h.reads[0], []);
    await click("acpreg-keys-auggie");
    await type("made-up-value");
    await click(`acpreg-env-save-${NAME}`);
    expect((q(`acpreg-env-save-${NAME}`) as HTMLButtonElement).disabled).toBe(true);
    await fail(h.saves[0].p, "keychain");
    expect(q(`acpreg-env-err-${NAME}`)?.textContent).toBe("It was not kept. Try again.");
    expect(input().value).toBe("made-up-value");
    expect((q(`acpreg-env-save-${NAME}`) as HTMLButtonElement).disabled).toBe(false);
    expect(q("acpreg-add-auggie")).toBeNull();
  });

  it("sends a value of the limit in bytes and refuses one byte more without sending it", async () => {
    await render();
    await answer(h.reads[0], []);
    await click("acpreg-keys-auggie");
    // two-byte characters: half the limit plus one is over it in bytes, though under it in characters
    await type("é".repeat(ACP_ENV_VALUE_MAX / 2 + 1));
    await click(`acpreg-env-save-${NAME}`);
    expect(h.saves).toHaveLength(0);
    expect(q(`acpreg-env-err-${NAME}`)?.textContent).toBe(`Type a value of at most ${ACP_ENV_VALUE_MAX} bytes.`);
    for (const blank of ["", "   "]) {
      await type(blank);
      await click(`acpreg-env-save-${NAME}`);
      expect(h.saves).toHaveLength(0);
    }
    await type("x".repeat(ACP_ENV_VALUE_MAX));
    await click(`acpreg-env-save-${NAME}`);
    expect(h.saves).toHaveLength(1);
  });

  it("removes a kept value, and the row asks for it again", async () => {
    await render();
    await answer(h.reads[0], [NAME]);
    await click("acpreg-keys-auggie");
    await click(`acpreg-env-remove-${NAME}`);
    expect(h.removes.map((r) => [r.entry, r.name])).toEqual([["auggie", NAME]]);
    expect(q("acpreg-add-auggie")).not.toBeNull();
    await answer(h.removes[0].p, undefined);
    expect(q(`acpreg-env-state-${NAME}`)?.textContent).toBe("No value kept");
    expect(q(`acpreg-env-remove-${NAME}`)).toBeNull();
    expect(q("acpreg-add-auggie")).toBeNull();
  });

  it("a save that answers after the card closed still tells the row, and Escape and Done give focus back", async () => {
    await render();
    await answer(h.reads[0], []);
    await click("acpreg-keys-auggie");
    await type("made-up-value");
    await click(`acpreg-env-save-${NAME}`);
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(q("acpreg-env-auggie")).toBeNull();
    expect(document.activeElement).toBe(q("acpreg-keys-auggie"));
    await answer(h.saves[0].p, undefined);
    expect(q("acpreg-add-auggie")).not.toBeNull();
    await click("acpreg-keys-auggie");
    await click("acpreg-env-done");
    expect(q("acpreg-env-auggie")).toBeNull();
    expect(document.activeElement).toBe(q("acpreg-keys-auggie"));
  });

  it("keeps what was typed while a save was on its way, and empties the field only of the value it kept (#875)", async () => {
    await render();
    await answer(h.reads[0], []);
    await click("acpreg-keys-auggie");
    await type("first");
    await click(`acpreg-env-save-${NAME}`);
    await type("second");
    await answer(h.saves[0].p, undefined);
    expect(h.saves.map((s) => s.value)).toEqual(["first"]);
    expect(input().value).toBe("second");
  });

  it("hands focus from Save and Remove to their field before they are disabled or taken away (#875)", async () => {
    await render();
    await answer(h.reads[0], [NAME]);
    await click("acpreg-keys-auggie");
    await type("made-up-value");
    q(`acpreg-env-save-${NAME}`)!.focus();
    await click(`acpreg-env-save-${NAME}`);
    expect((q(`acpreg-env-save-${NAME}`) as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(input());
    await fail(h.saves[0].p, "keychain");
    expect(document.activeElement).toBe(input());
    q(`acpreg-env-remove-${NAME}`)!.focus();
    await click(`acpreg-env-remove-${NAME}`);
    expect(document.activeElement).toBe(input());
    await answer(h.removes[0].p, undefined);
    expect(q(`acpreg-env-remove-${NAME}`)).toBeNull();
    expect(document.activeElement).toBe(input());
  });

  it("drops a removal that answers after a newer save of the same name, though the card closed and opened between (#875)", async () => {
    await render();
    await answer(h.reads[0], [NAME]);
    await click("acpreg-keys-auggie");
    await click(`acpreg-env-remove-${NAME}`);
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await click("acpreg-keys-auggie");
    await type("made-up-value");
    await click(`acpreg-env-save-${NAME}`);
    await answer(h.saves[0].p, undefined);
    expect(q(`acpreg-env-state-${NAME}`)?.textContent).not.toBe("No value kept");
    await answer(h.removes[0].p, undefined);
    // The late removal is not applied as a snapshot: the row still shows the name kept, and Add… stays.
    expect(q(`acpreg-env-state-${NAME}`)?.textContent).not.toBe("No value kept");
    expect(q("acpreg-add-auggie")).not.toBeNull();
  });

  it("reads the names again when an older write answered after the latest began, and the latest then failed (#875)", async () => {
    await render();
    await answer(h.reads[0], [NAME]);
    await click("acpreg-keys-auggie");
    await click(`acpreg-env-remove-${NAME}`);
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await click("acpreg-keys-auggie");
    await type("made-up-value");
    await click(`acpreg-env-save-${NAME}`);
    await answer(h.removes[0].p, undefined);
    expect(h.reads).toHaveLength(1);
    await fail(h.saves[0].p, "keychain");
    // What the keychain holds is not known from the answers alone: the row asks it.
    expect(h.reads).toHaveLength(2);
    expect(q("acpreg-env-auggie")).not.toBeNull();
    await answer(h.reads[1], []);
    expect(q(`acpreg-env-state-${NAME}`)?.textContent).toBe("No value kept");
  });

  it("reads the names again when the latest write failed first and an older one answers last (#909)", async () => {
    await render();
    await answer(h.reads[0], [NAME]);
    await click("acpreg-keys-auggie");
    await click(`acpreg-env-remove-${NAME}`);
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await click("acpreg-keys-auggie");
    await type("made-up-value");
    await click(`acpreg-env-save-${NAME}`);
    // the latest fails while the older removal is still out: nothing is known yet, so nothing is read
    await fail(h.saves[0].p, "keychain");
    expect(h.reads).toHaveLength(1);
    await answer(h.removes[0].p, undefined);
    // the removal answered last: the keychain's names are read again, and the row shows what it says
    expect(h.reads).toHaveLength(2);
    await answer(h.reads[1], []);
    expect(q(`acpreg-env-state-${NAME}`)?.textContent).toBe("No value kept");
  });

  it("keeps the open card and its draft when the quiet reread fails (#909)", async () => {
    await render();
    await answer(h.reads[0], [NAME]);
    await click("acpreg-keys-auggie");
    await click(`acpreg-env-remove-${NAME}`);
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await click("acpreg-keys-auggie");
    await type("made-up-value");
    await click(`acpreg-env-save-${NAME}`);
    await answer(h.removes[0].p, undefined);
    await fail(h.saves[0].p, "keychain");
    expect(h.reads).toHaveLength(2);
    await fail(h.reads[1], "keychain");
    // the read failed: the row says so and offers a retry, no Add…, and the card is still there with what was typed
    expect(q("acpreg-env-unread-auggie")).not.toBeNull();
    expect(q("acpreg-add-auggie")).toBeNull();
    expect(q("acpreg-env-auggie")).not.toBeNull();
    expect(input().value).toBe("made-up-value");
  });

  it("a write from names no read confirmed reads again, and never promotes them to confirmed (CodeRabbit on #939)", async () => {
    await render();
    await answer(h.reads[0], [NAME]);
    await click("acpreg-keys-auggie");
    await click(`acpreg-env-remove-${NAME}`);
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await click("acpreg-keys-auggie");
    await type("made-up-value");
    await click(`acpreg-env-save-${NAME}`);
    await answer(h.removes[0].p, undefined);
    await fail(h.saves[0].p, "keychain");
    await fail(h.reads[1], "keychain");
    // the card still draws the last answered names, which the removal made stale; a save from it succeeds
    expect(q("acpreg-env-unread-auggie")).not.toBeNull();
    await click(`acpreg-env-save-${NAME}`);
    await answer(h.saves[1].p, undefined);
    // the row does not take those names as the keychain's: it reads again, and says the read failed until that answers
    expect(h.reads).toHaveLength(3);
    expect(q("acpreg-env-unread-auggie")).not.toBeNull();
    expect(q("acpreg-add-auggie")).toBeNull();
    await answer(h.reads[2], [NAME]);
    expect(q("acpreg-env-unread-auggie")).toBeNull();
  });

  it("an agent added by hand that runs the entry's program gets no Variables…, and says how to link it (#875)", async () => {
    await render({ ...auggie, state: "yours", note: "Auggie CLI", hand: true, env: [] });
    expect(h.reads).toHaveLength(0);
    expect(q("acpreg-keys-auggie")).toBeNull();
    expect(q("acpreg-why-auggie")?.textContent).toBe(
      "You added Auggie CLI yourself, so it won't get values saved here. To share values with it, remove it from your agent list, then add it again here.",
    );
  });

  it("the person's own agent keeps Variables… beside why it has no Add…, and an entry with none reads nothing", async () => {
    await render({ ...auggie, state: "yours", note: "Auggie CLI" });
    await answer(h.reads[0], [NAME]);
    expect(q("acpreg-why-auggie")?.textContent).toBe("Added as Auggie CLI");
    expect(q("acpreg-keys-auggie")).not.toBeNull();
    expect(q("acpreg-add-auggie")).toBeNull();
    const goose = LIST.agents.find((o) => o.id === "goose")!;
    await render(goose);
    expect(h.reads).toHaveLength(1);
    expect(q("acpreg-add-goose")).not.toBeNull();
    expect(q("acpreg-keys-goose")).toBeNull();
  });
});
