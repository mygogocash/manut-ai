// The small choosers and markers: the chip (a toggle only when it is a choice), the segmented control (the one segmented
// switch, Modes, with the radio group's arrow keys turned on, where the pages' own Modes keep them off) and the tag (a
// word and a dot, the dot moving only while working).
import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Chip } from "../src/Chip";
import { Modes } from "../src/Modes";
import { Segmented } from "../src/Segmented";
import { Tag } from "../src/Tag";

const SIZES = [
  { value: "short", label: "Short" },
  { value: "normal", label: "Normal" },
  { value: "long", label: "Long" },
];

function Sizes({ onChange = () => {}, disabled }: { onChange?: (v: string) => void; disabled?: boolean }) {
  const [value, setValue] = useState("short");
  return (
    <Segmented
      label="Reply length"
      value={value}
      options={SIZES}
      disabled={disabled ?? false}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
    />
  );
}

describe("Chip", () => {
  it("says it is on or off only when it is a choice, and calls its caller", () => {
    const onClick = vi.fn();
    render(
      <div>
        <Chip on onClick={onClick}>
          All
        </Chip>
        <Chip on={false} onClick={onClick}>
          Asks first
        </Chip>
        <Chip onClick={onClick}>Try “ทำโพสต์ปีใหม่”</Chip>
      </div>,
    );
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Asks first" }).getAttribute("aria-pressed")).toBe("false");
    const act = screen.getByRole("button", { name: "Try “ทำโพสต์ปีใหม่”" });
    expect(act.hasAttribute("aria-pressed")).toBe(false);
    fireEvent.click(act);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  // The Code pane's chips each have a key that does the same, said in the tooltip and to assistive technology (item 328).
  it("carries a tooltip, the key that does the same and the host's own marks, and draws and acts as it did without them", () => {
    const onClick = vi.fn();
    render(
      <Chip on onClick={onClick} testId="lane-chip-diff" title="Diff (Ctrl+1)" aria-keyshortcuts="Control+1" data-view="diff">
        Diff
      </Chip>,
    );
    const chip = screen.getByRole("button", { name: "Diff" });
    expect(chip.getAttribute("title")).toBe("Diff (Ctrl+1)");
    expect(chip.getAttribute("aria-keyshortcuts")).toBe("Control+1");
    expect(chip.getAttribute("data-view")).toBe("diff");
    expect(chip.getAttribute("data-testid")).toBe("lane-chip-diff");
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(chip.className).toBe("k-chip");
    fireEvent.click(chip);
    expect(onClick).toHaveBeenCalledTimes(1);
    // none of it is drawn when it is not given
    expect(renderToStaticMarkup(<Chip on={false} onClick={() => {}}>Asks first</Chip>)).toBe('<button type="button" class="k-chip" aria-pressed="false">Asks first</button>');
  });

  it("is still a button that cannot be pressed while it is disabled", () => {
    const onClick = vi.fn();
    render(
      <Chip on onClick={onClick} disabled>
        Diff
      </Chip>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Diff" }));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("Segmented", () => {
  it("is the one segmented switch with the board's states added, and Settings' switch is drawn as before", () => {
    expect(renderToStaticMarkup(<Segmented label="Reply length" value="short" options={SIZES} onChange={() => {}} />)).toContain(
      'class="ui-modes k-seg" role="radiogroup" aria-label="Reply length"',
    );
    expect(renderToStaticMarkup(<Modes label="Theme" value="dark" options={[{ value: "dark", label: "Dark" }]} onChange={() => {}} />)).toContain(
      'class="ui-modes" role="radiogroup" aria-label="Theme"',
    );
  });

  it("moves and chooses with the arrows, wraps at the ends, and goes to them with Home and End", () => {
    const onChange = vi.fn();
    render(<Sizes onChange={onChange} />);
    const radio = (name: string) => screen.getByRole("radio", { name });
    radio("Short").focus();
    fireEvent.keyDown(radio("Short"), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("normal");
    expect(document.activeElement).toBe(radio("Normal"));
    expect(radio("Normal").getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(radio("Normal"), { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("long");
    fireEvent.keyDown(radio("Long"), { key: "ArrowDown" });
    expect(onChange).toHaveBeenLastCalledWith("short");
    expect(document.activeElement).toBe(radio("Short"));
    fireEvent.keyDown(radio("Short"), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("long");
    fireEvent.keyDown(radio("Long"), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("short");
  });

  it("leaves other keys alone, and does nothing while disabled", () => {
    const onChange = vi.fn();
    render(<Sizes onChange={onChange} disabled />);
    fireEvent.keyDown(screen.getByRole("radio", { name: "Short" }), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("radio", { name: "Short" }), { key: "a" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps one choice off on its own, reachable and saying why, and never chooses it", () => {
    const onChange = vi.fn();
    const options = [
      { value: "chat", label: "Chat" },
      { value: "make", label: "Make with Kit", disabled: true, why: "Needs a connection" },
      { value: "plan", label: "Plan" },
    ];
    render(<Segmented label="What this chat is for" testId="nc-strip" value="chat" options={options} onChange={onChange} />);
    const make = screen.getByRole("radio", { name: /Make with Kit/ });
    // aria-disabled, not native disabled, so Tab still reaches it and the reason is read with it
    expect(make.hasAttribute("disabled")).toBe(false);
    expect(make.getAttribute("aria-disabled")).toBe("true");
    expect(make.getAttribute("title")).toBe("Needs a connection");
    expect(document.getElementById(make.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Needs a connection");
    fireEvent.click(make);
    expect(onChange).not.toHaveBeenCalled();
    // the arrows step over it, both ways, and End goes to the last choice that can be taken
    const chat = screen.getByRole("radio", { name: "Chat" });
    chat.focus();
    fireEvent.keyDown(chat, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("plan");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Plan" }));
    // back from Plan it lands on Chat (the value here stays "chat", so no change is called for it)
    fireEvent.keyDown(screen.getByRole("radio", { name: "Plan" }), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(chat);
    fireEvent.keyDown(chat, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Plan" }));
    expect(onChange).not.toHaveBeenCalledWith("make");
    // the others are not marked off
    expect(chat.hasAttribute("aria-disabled")).toBe(false);
  });

  // Settings draws Modes for switches that set a policy (the machine role, Remote), where choosing must not follow focus.
  it("keeps the keys off on the pages' own Modes, so moving focus there chooses nothing, and a click still chooses", () => {
    const onChange = vi.fn();
    render(<Modes label="What this machine is for" value="short" options={SIZES} onChange={onChange} />);
    const short = screen.getByRole("radio", { name: "Short" });
    short.focus();
    for (const key of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"]) fireEvent.keyDown(short, { key });
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(short);
    expect(short.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Long" }));
    expect(onChange).toHaveBeenCalledWith("long");
  });
});

describe("Tag", () => {
  it("says the state in a word, with a dot no screen reader reads, idle when no tone is named", () => {
    const html = renderToStaticMarkup(
      <>
        <Tag tone="work">Working</Tag>
        <Tag>Paused</Tag>
      </>,
    );
    expect(html).toBe('<span class="k-tag" data-tone="work"><i aria-hidden="true"></i>Working</span><span class="k-tag" data-tone="idle"><i aria-hidden="true"></i>Paused</span>');
  });

  // A lane's tag says what its row says under it, and the row's state is a mark its tests and its styles read (item 328).
  it("carries what the state means as its tooltip and the host's own marks, and the tone stays the tag's own", () => {
    const html = renderToStaticMarkup(
      <Tag tone="bad" testId="lane-state" title="1 of 14 tests failed." extra={{ "data-status": "tests_failed", "data-tone": "err" }}>
        Tests failed
      </Tag>,
    );
    expect(html).toContain('data-status="tests_failed"');
    expect(html).toContain('title="1 of 14 tests failed."');
    expect(html).toContain('data-testid="lane-state"');
    // a host cannot take the tone's name for its own: the tag's tone is what the stylesheet reads
    expect(html).toContain('data-tone="bad"');
    expect(html).not.toContain('data-tone="err"');
  });
});
