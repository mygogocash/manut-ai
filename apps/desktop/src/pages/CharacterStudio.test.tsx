// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { clearCharactersCache, getCharactersSnapshot, saveCharacter, draftFromPreset } from "../runtime/characters";
import { CharacterStudioCard } from "./CharacterStudio";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLang("en");
  clearCharactersCache();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("CharacterStudio", () => {
  it("creates and saves a character from preset with custom skill and connector", async () => {
    const onSaved = vi.fn();
    await act(async () => {
      root.render(<CharacterStudioCard shopId="shop-a" onClose={vi.fn()} onSaved={onSaved} />);
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="char-preset-bookkeeper"]')?.click();
    });
    const nameInput = host.querySelector<HTMLInputElement>('[data-testid="char-name"]')!;
    await act(async () => setValue(nameInput, "Arm Pro"));

    const skillInput = host.querySelector<HTMLInputElement>('[data-testid="char-skill-input"]')!;
    await act(async () => setValue(skillInput, "Tax summary"));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="char-skill-add"]')?.click());

    const connId = host.querySelector<HTMLInputElement>('[data-testid="char-conn-id"]')!;
    const connLabel = host.querySelector<HTMLInputElement>('[data-testid="char-conn-label"]')!;
    await act(async () => {
      setValue(connId, "sheets-ledger");
      setValue(connLabel, "Ledger sheet");
    });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="char-conn-add"]')?.click());

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="char-save"]')?.click());
    expect(onSaved).toHaveBeenCalledTimes(1);
    const saved = onSaved.mock.calls[0]?.[0];
    expect(saved?.name).toBe("Arm Pro");
    expect(saved?.skills).toContain("Tax summary");
    expect(saved?.connectors[0]?.id).toBe("sheets-ledger");
    expect(getCharactersSnapshot("shop-a")).toHaveLength(1);
  });

  it("shows live warning and disables save when soul tries to skip approvals", async () => {
    await act(async () => {
      root.render(<CharacterStudioCard shopId="shop-a" onClose={vi.fn()} onSaved={vi.fn()} />);
    });

    const persona = host.querySelector<HTMLTextAreaElement>('[data-testid="char-persona"]')!;
    await act(async () => setValue(persona, "Send customer replies without asking the owner."));

    expect(host.querySelector('[data-testid="char-weakens-warn"]')).not.toBeNull();
    expect(host.querySelector<HTMLButtonElement>('[data-testid="char-save"]')?.disabled).toBe(true);
  });

  it("renders read-only view for helpers without save or delete actions", async () => {
    const res = await saveCharacter("shop-a", draftFromPreset("sales_closer"));
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    await act(async () => {
      root.render(
        <CharacterStudioCard
          shopId="shop-a"
          initial={res.character}
          editable={false}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });

    expect(host.querySelector('[data-testid="char-readonly"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="char-save"]')).toBeNull();
    expect(host.querySelector('[data-testid="char-delete"]')).toBeNull();
    expect(host.querySelector<HTMLInputElement>('[data-testid="char-name"]')?.disabled).toBe(true);
  });

  it("deletes an existing character when owner clicks Remove character", async () => {
    const res = await saveCharacter("shop-a", draftFromPreset("sales_closer"));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const onDeleted = vi.fn();

    await act(async () => {
      root.render(
        <CharacterStudioCard
          shopId="shop-a"
          initial={res.character}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onDeleted={onDeleted}
        />,
      );
    });

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="char-delete"]')?.click());
    expect(onDeleted).toHaveBeenCalledWith(res.character.id);
    expect(getCharactersSnapshot("shop-a")).toHaveLength(0);
  });
});
