// The tabs (one stop for Tab, the arrows choosing as they move, the panel named by the chosen tab) and the link (a real
// link with an address, a button that looks like one without, focusable with its reason when it can't go).
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { TabPanel, Tabs } from "../src/Tabs";
import { TextLink } from "../src/TextLink";

const OPTIONS = [
  { value: "memory", label: "Memory" },
  { value: "skills", label: "Skills" },
  { value: "keys", label: "Keys", disabled: true },
  { value: "rules", label: "Rules" },
];

function Member({ onChange = () => {} }: { onChange?: (v: string) => void }) {
  const [value, setValue] = useState("memory");
  return (
    <>
      <Tabs
        label="Mali's pages"
        idBase="mali"
        value={value}
        options={OPTIONS}
        onChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      />
      <TabPanel idBase="mali" value={value}>
        {value}
      </TabPanel>
    </>
  );
}

describe("Tabs", () => {
  it("is a tab list whose chosen tab is its one stop for Tab, and whose panel is named by it", () => {
    render(<Member />);
    expect(screen.getByRole("tablist", { name: "Mali's pages" })).toBeTruthy();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => [t.textContent, t.getAttribute("aria-selected"), t.tabIndex])).toEqual([
      ["Memory", "true", 0],
      ["Skills", "false", -1],
      ["Keys", "false", -1],
      ["Rules", "false", -1],
    ]);
    expect(screen.getByRole("tabpanel", { name: "Memory" }).textContent).toBe("memory");
    expect(tabs[0]?.getAttribute("aria-controls")).toBe("mali-panel");
  });

  it("chooses as the arrows move, past a tab that can't be chosen, wrapping, with Home and End", () => {
    const onChange = vi.fn();
    render(<Member onChange={onChange} />);
    const tab = (name: string) => screen.getByRole("tab", { name });
    fireEvent.keyDown(tab("Memory"), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("skills");
    expect(document.activeElement).toBe(tab("Skills"));
    fireEvent.keyDown(tab("Skills"), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("rules");
    fireEvent.keyDown(tab("Rules"), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("memory");
    fireEvent.keyDown(tab("Memory"), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("rules");
    fireEvent.keyDown(tab("Rules"), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("memory");
    fireEvent.keyDown(tab("Memory"), { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("rules");
    expect(screen.getByRole("tabpanel", { name: "Rules" })).toBeTruthy();
  });

  it.each([["ArrowRight", "skills", "Skills"], ["ArrowLeft", "rules", "Rules"]])(
    "moves from the Tab stop on %s when the chosen value is missing",
    (key, value, label) => {
      const onChange = vi.fn();
      render(<Tabs label="Pages" idBase="p" value="gone" options={OPTIONS} onChange={onChange} />);
      expect(screen.getAllByRole("tab").filter((t) => t.tabIndex === 0).map((t) => t.textContent)).toEqual(["Memory"]);
      fireEvent.keyDown(screen.getByRole("tablist", { name: "Pages" }), { key });
      expect(onChange).toHaveBeenCalledWith(value);
      expect(document.activeElement).toBe(screen.getByRole("tab", { name: label }));
    },
  );

  it("moves from the focused tab when the selection has not updated", () => {
    const onChange = vi.fn();
    render(<Tabs label="Pages" idBase="p" value="memory" options={OPTIONS} onChange={onChange} />);
    const memory = screen.getByRole("tab", { name: "Memory" });
    memory.focus();
    fireEvent.keyDown(memory, { key: "ArrowRight" });
    const skills = screen.getByRole("tab", { name: "Skills" });
    expect(document.activeElement).toBe(skills);
    fireEvent.keyDown(skills, { key: "ArrowRight" });
    expect(onChange.mock.calls).toEqual([["skills"], ["rules"]]);
  });
});

describe("TextLink", () => {
  it("is a link with an address, and a button that looks like one without", () => {
    const onClick = vi.fn();
    render(
      <p>
        <TextLink href="https://manut.ai/help">Help</TextLink> <TextLink onClick={onClick}>Open chat</TextLink>
      </p>,
    );
    expect(screen.getByRole("link", { name: "Help" }).className).toBe("k-link");
    const open = screen.getByRole("button", { name: "Open chat" });
    expect(open.className).toBe("k-link");
    fireEvent.click(open);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("stays focusable with its reason when it can't go, and goes nowhere", () => {
    const onClick = vi.fn();
    render(
      <TextLink onClick={onClick} why="Only Fronk can open this chat.">
        Open chat
      </TextLink>,
    );
    const link = screen.getByRole("button", { name: "Open chat" });
    expect(link.getAttribute("aria-disabled")).toBe("true");
    expect(link.title).toBe("Only Fronk can open this chat.");
    fireEvent.click(link);
    expect(onClick).not.toHaveBeenCalled();
  });
});
