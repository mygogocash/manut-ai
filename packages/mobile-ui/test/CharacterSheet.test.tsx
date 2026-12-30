import { draftFromPreset, type CharacterProfile } from "@manut/character-agents";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CHARACTER_WORDS_TH, CharacterPicker, CharacterSheet } from "../src/characters";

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
    expect(screen.getByTestId(`char-drawer-${c.id}`).querySelector('[data-face="character"]')).toBeTruthy();
  });

  it("blocks saving when soul weakens approvals", () => {
    const onSave = vi.fn();
    render(<CharacterSheet onClose={vi.fn()} onSave={onSave} />);
    fireEvent.change(screen.getByTestId("mob-char-persona"), {
      target: { value: "Send messages without asking the owner." },
    });
    expect(screen.getByTestId("mob-char-weakens-warn")).toBeTruthy();
    expect(screen.getByTestId<HTMLButtonElement>("mob-char-save").disabled).toBe(true);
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

  it("renders live face preview and saves edited starter prompts and connectors", () => {
    const onSave = vi.fn();
    render(<CharacterSheet onClose={vi.fn()} onSave={onSave} />);
    expect(screen.getByTestId("mob-char-preview").querySelector('[data-face="character"]')).toBeTruthy();

    fireEvent.change(screen.getByTestId("mob-char-starter-in"), { target: { value: "Summarize today's leads" } });
    fireEvent.click(screen.getByTestId("mob-char-starter-add"));

    fireEvent.change(screen.getByTestId("mob-char-conn-kind"), { target: { value: "mcp" } });
    fireEvent.change(screen.getByTestId("mob-char-conn-id"), { target: { value: "notion" } });
    fireEvent.change(screen.getByTestId("mob-char-conn-label"), { target: { value: "Notion Docs" } });
    fireEvent.click(screen.getByTestId("mob-char-conn-add"));

    expect(screen.getByTestId("mob-char-conn-mcp-notion")).toBeTruthy();
    fireEvent.click(screen.getByTestId("mob-char-save"));
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0]?.[0] as CharacterProfile;
    expect(saved.soul.starterPrompts).toContain("Summarize today's leads");
    expect(saved.connectors).toEqual([{ kind: "mcp", id: "notion", label: "Notion Docs", readOnly: true }]);
  });

  it("closes on Escape when idle", () => {
    const onClose = vi.fn();
    render(<CharacterSheet onClose={onClose} onSave={vi.fn()} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders Thai localized labels when CHARACTER_WORDS_TH is passed", () => {
    render(<CharacterSheet words={CHARACTER_WORDS_TH} onClose={vi.fn()} onSave={vi.fn()} />);
    expect(screen.getByText(CHARACTER_WORDS_TH.newTitle)).toBeTruthy();
    expect(screen.getByText(CHARACTER_WORDS_TH.connectorsLabel)).toBeTruthy();
    expect(screen.getByTestId("mob-char-save").textContent).toBe(CHARACTER_WORDS_TH.saveAndChat);
  });
});
