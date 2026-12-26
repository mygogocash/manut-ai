// @vitest-environment jsdom
// The connected side menu with a character answering (item 381a), drawn in a page: which character is chosen is this computer's own to know
// (runtime/characters.ts) and server rendering has none, so Sidebar.test.tsx cannot see it. The lead's chat lights the character's row
// while they answer, and Manut's again once Manut does.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setLang } from "../i18n";
import { clearCharactersCache, draftFromPreset, saveCharacter, setActiveCharacterId } from "../runtime/characters";
import { getStore } from "../state/store";
import { Sidebar } from "./Sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const lit = () => [...host.querySelectorAll<HTMLElement>('[aria-current="page"]')].map((r) => r.dataset.testid);

beforeEach(() => {
  setLang("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearCharactersCache();
});

it("lights the character who answers in the lead's chat, and Manut once Manut answers there again", async () => {
  const store = getStore();
  await store.actions.init();
  store.actions.firstRunEnd();
  const shop = store.getState().shops.current!;
  const saved = await saveCharacter(shop, { ...draftFromPreset("sales_closer"), name: "Fah" });
  if (!saved.ok) throw new Error(saved.reason);
  await store.actions.selectBot("buddy");
  await act(async () => root.render(<Sidebar />));
  expect(lit()).toEqual(["menu-manut"]);
  await act(async () => setActiveCharacterId(shop, saved.character.id));
  expect(lit()).toEqual([`menu-character-${saved.character.id}`]);
  await act(async () => host.querySelector<HTMLElement>('[data-testid="menu-manut"]')!.click());
  expect(lit()).toEqual(["menu-manut"]);
});
