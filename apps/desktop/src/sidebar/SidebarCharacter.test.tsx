// @vitest-environment jsdom
// Which row of the connected side menu is lit, drawn in a page over the store. With a character answering (item 381a): which character is
// chosen is this computer's own to know (runtime/characters.ts) and server rendering has none, so Sidebar.test.tsx cannot see it. The lead's
// chat lights the character's row while they answer, and Manut's again once Manut does. And with a chat of its own open (item 383c4b).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setLang } from "../i18n";
import { clearCharactersCache, draftFromPreset, getChatCharacterId, saveCharacter, setActiveCharacterId } from "../runtime/characters";
import { getStore } from "../state/store";
import { threadKey } from "../threads/types";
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

// Item 383c4b: with a chat for each thing asked, the chat a person is in is one row of many, so the menu says which.
it("lights the open chat's own row under Recents and nobody's in the team, until another place is opened", async () => {
  const store = getStore();
  await store.actions.init();
  store.actions.firstRunEnd();
  await act(async () => root.render(<Sidebar />));
  const lines = () => [...host.querySelectorAll<HTMLElement>('[aria-current="page"]')].map((r) => `${r.dataset.testid}: ${r.title}`);
  const started = async (bot: string, words: string) => {
    let made: string | undefined;
    await act(async () => {
      made = (await store.actions.newThreadWith(bot, words))?.thread;
    });
    if (!made) throw new Error("the chat was not made");
    return made;
  };
  const first = await started("buddy", "What sold best this week?");
  expect(lines()).toEqual(["menu-recent: What sold best this week?"]);
  await started("nam", "Tell Ploy her order is on its way");
  expect(lines()).toEqual(["menu-recent: Tell Ploy her order is on its way"]);
  await act(async () => store.actions.openThread("buddy", first));
  expect(lines()).toEqual(["menu-recent: What sold best this week?"]);
  // a chat's id is its member's own, so another member's of that id is another chat
  const row = store.getState().threads.buddy.find((r) => r.thread === first)!;
  await act(async () => store.dispatch({ type: "thread.upsert", bot: "nam", row: { ...row, title: "Nam's of that id" } }));
  expect([...host.querySelectorAll(".rec")].map((r) => r.getAttribute("title"))).toContain("Nam's of that id");
  expect(lines()).toEqual(["menu-recent: What sold best this week?"]);
  // a page is another place, and so is the main chat of whoever the open chat was with
  await act(async () => store.actions.openPage("home"));
  expect(lit()).toEqual(["menu-new"]);
  await act(async () => store.actions.openThread("buddy", first));
  await act(async () => store.actions.selectBot("buddy"));
  expect(lit()).toEqual(["menu-manut"]);
});

it("binds each new Manut own chat to the active character at creation and keeps it when switching characters (item 383m)", async () => {
  const store = getStore();
  await store.actions.init();
  store.actions.firstRunEnd();
  const shop = store.getState().shops.current!;
  const fah = await saveCharacter(shop, { ...draftFromPreset("sales_closer"), name: "Fah" });
  const mali = await saveCharacter(shop, { ...draftFromPreset("bookkeeper"), name: "Mali" });
  if (!fah.ok || !mali.ok) throw new Error("save failed");

  setActiveCharacterId(shop, fah.character.id);
  const fahThread = (await store.actions.newThread("buddy"))!;
  setActiveCharacterId(shop, mali.character.id);
  const maliThread = (await store.actions.newThread("buddy"))!;
  setActiveCharacterId(shop, null);
  const manutThread = (await store.actions.newThread("buddy"))!;

  // Changing active character afterwards leaves each own chat bound to the character it started with.
  setActiveCharacterId(shop, mali.character.id);
  expect(getChatCharacterId(shop, threadKey("buddy", fahThread))).toBe(fah.character.id);
  expect(getChatCharacterId(shop, threadKey("buddy", maliThread))).toBe(mali.character.id);
  expect(getChatCharacterId(shop, threadKey("buddy", manutThread))).toBeNull();
});
