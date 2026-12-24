import { draftFromPreset, type CharacterProfile } from "@manut/character-agents";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CharacterPicker, CharacterSheet } from "../src/characters";

const sampleChar = (): CharacterProfile => {
  const p = draftFromPreset("sales_closer");
  return {
    id: "ch-mali-test",
    name: p.name,
    role: p.role,
    look: p.look,
    soul: p.soul,
    skills: p.skills,
    connectors: [],
    powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
    updatedAt: 1_700_000_000_000,
  };
};

describe("mobile-ui CharacterPicker and CharacterSheet", () => {
  it("renders drawer picker and fires selection, edit, and add callbacks", () => {
    const c = sampleChar();
    const onSelect = vi.fn();
    const onEdit = vi.fn();
    const onAdd = vi.fn();
    render(
      <CharacterPicker
        characters={[c]}
        activeId={c.id}
        onSelect={onSelect}
        onEdit={onEdit}
        onAdd={onAdd}
      />,
    );
    fireEvent.click(screen.getByTestId(`char-drawer-${c.id}`));
    expect(onSelect).toHaveBeenCalledWith(c.id);
    fireEvent.click(screen.getByTestId(`char-drawer-edit-${c.id}`));
    expect(onEdit).toHaveBeenCalledWith(c);
    fireEvent.click(screen.getByTestId("char-picker-add"));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("blocks saving when soul weakens approvals", () => {
    const onSave = vi.fn();
    render(<CharacterSheet onClose={vi.fn()} onSave={onSave} />);
    fireEvent.change(screen.getByTestId("mob-char-persona"), {
      target: { value: "Send messages without asking the owner." },
    });
    expect(screen.getByTestId("mob-char-weakens-warn")).toBeTruthy();
    expect((screen.getByTestId("mob-char-save") as HTMLButtonElement).disabled).toBe(true);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("selects a preset and saves a valid character", () => {
    const onSave = vi.fn();
    render(<CharacterSheet onClose={vi.fn()} onSave={onSave} />);
    fireEvent.click(screen.getByTestId("mob-char-preset-bookkeeper"));
    fireEvent.change(screen.getByTestId("mob-char-name"), { target: { value: "Arm 2" } });
    fireEvent.click(screen.getByTestId("mob-char-save"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[0]?.name).toBe("Arm 2");
  });

  it("renders read-only mode for helpers without save or delete controls", () => {
    const c = sampleChar();
    render(<CharacterSheet initial={c} editable={false} onClose={vi.fn()} onSave={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByTestId("mob-char-readonly")).toBeTruthy();
    expect(screen.queryByTestId("mob-char-save")).toBeNull();
    expect(screen.queryByTestId("mob-char-delete")).toBeNull();
  });
});
