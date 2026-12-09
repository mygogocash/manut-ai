// @vitest-environment jsdom
// A row that saves, with the controls that report to it (item 326, the flow's "The Settings window", States): a change made in the row's
// control shows a ring while it goes out, "Saved" by the row for 2 seconds, and when it could not be saved the old value back with
// "Couldn't save" and the reason under the row's name. A control in a row that does not save makes its change and says nothing.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import { Row } from "../DevRow";
import { Modes, Toggle } from "./controls";
import { SavedRow } from "./SavedRow";
import { useRowSave } from "./rowSave";
import { doneOrFail, NO_CHANGE, SAVED_MS } from "./save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("a row that saves, with the controls inside it", () => {
  let host: HTMLDivElement;
  let root: Root;
  const mark = () => host.querySelector<HTMLElement>('[data-testid="row-save"]');
  const why = () => host.querySelector<HTMLElement>('[data-testid="row-why"]');
  const click = (testId: string) =>
    act(async () => {
      host.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!.click();
    });
  const show = (ui: React.ReactElement) =>
    act(() => {
      root.render(ui);
    });

  beforeEach(() => {
    vi.useFakeTimers();
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  /** A switch that keeps its own value, as the General page's switches do (a setting kept on this computer). */
  const Local = ({ run }: { run?: (on: boolean) => unknown }) => {
    const [on, setOn] = useState(false);
    return (
      <SavedRow title="Notify" hint="When something needs you">
        <Toggle
          on={on}
          label="Notify"
          testId="toggle"
          onChange={(v) => {
            setOn(v);
            return run?.(v);
          }}
        />
      </SavedRow>
    );
  };
  const checked = () => host.querySelector('[data-testid="toggle"]')?.getAttribute("aria-checked");

  it("is a polite live region that is there, empty, before anything is changed, so a screen reader is already on it", () => {
    show(<Local />);
    expect(mark()?.getAttribute("role")).toBe("status");
    expect(mark()?.textContent).toBe("");
    expect(mark()?.dataset.phase).toBe("idle");
    expect(why()).toBeNull();
  });

  it("says Saved by the row at once for a change kept on this computer, for 2 seconds, and then goes quiet", async () => {
    show(<Local />);
    await click("toggle");
    expect(checked()).toBe("true");
    expect(mark()?.textContent).toBe("Saved");
    expect(mark()?.dataset.phase).toBe("saved");
    act(() => void vi.advanceTimersByTime(SAVED_MS - 1));
    expect(mark()?.textContent).toBe("Saved");
    act(() => void vi.advanceTimersByTime(1));
    expect(mark()?.textContent).toBe("");
  });

  it("rings where the value is while a change goes out, then says Saved", async () => {
    let finish: () => void = () => undefined;
    show(<Local run={() => new Promise<void>((resolve) => (finish = resolve))} />);
    await click("toggle");
    expect(mark()?.dataset.phase).toBe("saving");
    expect(mark()?.textContent).toContain("Saving");
    expect(mark()?.textContent).not.toContain("Saved");
    await act(async () => finish());
    expect(mark()?.dataset.phase).toBe("saved");
  });

  it("says Couldn't save under the row's own name with the reason when the change is refused, and keeps it until the next try goes through", async () => {
    let refuse = true;
    show(<Local run={() => (refuse ? Promise.reject(new Error("Only the owner can change this.")) : Promise.resolve())} />);
    await click("toggle");
    expect(why()?.textContent).toBe("Couldn’t save. Only the owner can change this.");
    expect(why()?.getAttribute("role")).toBe("alert");
    // under the name and its note, in the name's column, and the control is still there for another try
    expect(why()?.closest(".st-k")).not.toBeNull();
    expect(host.querySelector('[data-testid="toggle"]')).not.toBeNull();
    // a refusal is not a flash: it stays until the person tries again, however long they read it
    act(() => void vi.advanceTimersByTime(60_000));
    expect(why()).not.toBeNull();
    refuse = false;
    await click("toggle");
    expect(why()).toBeNull();
    expect(mark()?.textContent).toBe("Saved");
  });

  it("says Try again when it is refused with no reason to give", async () => {
    show(<Local run={() => Promise.reject(new Error(""))} />);
    await click("toggle");
    expect(why()?.textContent).toBe("Couldn’t save. Try again.");
  });

  it("says Couldn't save, not Saved, when the writer answers false (a language whose dictionary could not be read)", async () => {
    show(<Local run={() => doneOrFail(Promise.resolve(false))} />);
    await click("toggle");
    expect(mark()?.dataset.phase).not.toBe("saved");
    expect(why()?.textContent).toMatch(/^Couldn’t save/);
  });

  it("says Saved when the writer answers true", async () => {
    show(<Local run={() => doneOrFail(Promise.resolve(true))} />);
    await click("toggle");
    expect(mark()?.dataset.phase).toBe("saved");
  });

  it("puts the old value back when a control that keeps its own value undoes its change on a refusal", async () => {
    const Optimistic = () => {
      const [on, setOn] = useState(false);
      const run = useRowSave();
      return (
        <button type="button" data-testid="flip" aria-pressed={on} onClick={() => (setOn(true), run(() => Promise.reject(new Error("No network.")), () => setOn(false)))}>
          flip
        </button>
      );
    };
    show(
      <SavedRow title="Time zone">
        <Optimistic />
      </SavedRow>,
    );
    await click("flip");
    expect(host.querySelector('[data-testid="flip"]')?.getAttribute("aria-pressed")).toBe("false");
    expect(why()?.textContent).toBe("Couldn’t save. No network.");
  });

  it("says nothing for a choice that only asked a question first, and keeps what it said before", async () => {
    const Asking = () => {
      const [value, setValue] = useState("stable");
      return (
        <SavedRow title="Channel">
          <Modes
            label="Channel"
            value={value}
            options={[
              { value: "stable", label: "Stable" },
              { value: "alpha", label: "Alpha" },
            ]}
            testId="channel"
            onChange={(v) => {
              // Alpha asks before it changes anything; Stable is set at once
              if (v === "alpha") return NO_CHANGE;
              setValue(v);
            }}
          />
        </SavedRow>
      );
    };
    show(<Asking />);
    const radio = (name: string) => [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === name)!;
    await act(async () => radio("Alpha").click());
    expect(mark()?.dataset.phase).toBe("idle");
    expect(mark()?.textContent).toBe("");
    // a real change after it says Saved as usual
    const second = () => [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Stable")!;
    expect(second().getAttribute("aria-checked")).toBe("true");
  });

  it("is told of a segmented choice by its row like a switch: the choice is made and the row says Saved", async () => {
    const Seg = () => {
      const [value, setValue] = useState("a");
      return (
        <SavedRow title="Size">
          <Modes
            label="Size"
            value={value}
            options={[
              { value: "a", label: "Small" },
              { value: "b", label: "Large" },
            ]}
            onChange={setValue}
          />
        </SavedRow>
      );
    };
    show(<Seg />);
    await act(async () => [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Large")!.click());
    expect([...host.querySelectorAll('[role="radio"]')].find((r) => r.textContent === "Large")?.getAttribute("aria-checked")).toBe("true");
    expect(mark()?.textContent).toBe("Saved");
  });

  it("leaves the same controls in a row that does not save to make their change and say nothing", async () => {
    const Plain = () => {
      const [on, setOn] = useState(false);
      return (
        <Row title="Connection">
          <Toggle on={on} label="Connection" onChange={setOn} testId="toggle" />
        </Row>
      );
    };
    show(<Plain />);
    await click("toggle");
    expect(checked()).toBe("true");
    expect(mark()).toBeNull();
  });

  it("keeps each row's saying to itself: Saved shows by the row that changed and by no other", async () => {
    const Two = () => {
      const [a, setA] = useState(false);
      const [b, setB] = useState(false);
      return (
        <>
          <SavedRow title="First">
            <Toggle on={a} label="First" onChange={setA} testId="first" />
          </SavedRow>
          <SavedRow title="Second">
            <Toggle on={b} label="Second" onChange={setB} testId="second" />
          </SavedRow>
        </>
      );
    };
    show(<Two />);
    await click("second");
    const marks = [...host.querySelectorAll<HTMLElement>('[data-testid="row-save"]')];
    expect(marks.map((m) => m.textContent)).toEqual(["", "Saved"]);
  });
});
