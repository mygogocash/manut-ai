// @vitest-environment jsdom
// The characters of the workspace shown as the desktop shell keeps them on disk (characters.ts, item 381a). The side menu reads them as the
// app starts and at each switch, so a read is now often on its way when something else happens: a workspace never shows another's, a list
// saved or cleared meanwhile is not put back by an older answer, and a file that could not be read is said and never told as "none".
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeCharacterPowersToNever } from "@manut/member-grants";
import { capabilitiesForJobKind } from "@manut/shop-jobs";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { customMemberPowerRows } from "../pages/memberPowers";
import type { CharacterProfile } from "./characters";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the shell was asked, each answered by the test, so the order of the answers is the test's own. */
interface Asked {
  op: string;
  shop: string;
  answer: (list: unknown[]) => Promise<void>;
  fail: () => Promise<void>;
}
const shell = vi.hoisted(() => ({ asked: [] as unknown[] }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (op: string, args: { shop: string }) =>
    new Promise<unknown[]>((resolve, reject) => {
      const settled = (done: () => void) => act(async () => done());
      const one: Asked = { op, shop: args.shop, answer: (list) => settled(() => resolve(list)), fail: () => settled(() => reject(new Error("could not read characters"))) };
      shell.asked.push(one);
    }),
}));

const {
  clearCharactersCache,
  deleteCharacter,
  draftFromPreset,
  getCharactersSnapshot,
  listCharacters,
  sanitizeCharacter,
  saveCharacter,
  useCharacterList,
  validateCharacter,
} = await import("./characters");

const asked = () => shell.asked as Asked[];
/** A character as the shell keeps it. */
function kept(name: string): CharacterProfile {
  const checked = validateCharacter({ ...draftFromPreset("sales_closer"), name });
  if (!checked.ok) throw new Error(checked.reason);
  return checked.character;
}

let host: HTMLDivElement;
let root: Root;
function Names({ shop }: { shop: string }) {
  const { characters, failed, reload } = useCharacterList(shop);
  return (
    <button type="button" onClick={reload}>
      {failed ? "failed " : ""}
      {characters.map((c) => c.name).join()}
    </button>
  );
}
const show = (shop: string) => act(async () => root.render(<Names shop={shop} />));
const said = () => host.textContent?.trim();

beforeEach(() => {
  Object.assign(window, { __TAURI_INTERNALS__: {} });
  shell.asked.length = 0;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  clearCharactersCache();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("the characters of the workspace shown", () => {
  it("are read as it is shown, and are its own, whatever arrives late", async () => {
    await show("a");
    await show("b");
    expect(asked().map((q) => [q.op, q.shop])).toEqual([["characters_list", "a"], ["characters_list", "b"]]);
    await asked()[1].answer([kept("Mook")]);
    await asked()[0].answer([kept("Fah")]);
    expect(said()).toBe("Mook");
    await show("a");
    expect(said()).toBe("Fah");
  });

  it("keep one that was saved while the file was being read", async () => {
    await show("a");
    const saving = saveCharacter("a", { ...draftFromPreset("bookkeeper"), name: "Mook" });
    await asked()[1].answer([kept("Mook")]);
    expect((await saving).ok).toBe(true);
    // the read that began before the save had not seen Mook
    await asked()[0].answer([]);
    expect(said()).toBe("Mook");
  });

  it("are not put back by an answer that comes after a sign-out", async () => {
    await show("a");
    await act(async () => {
      raiseDraftGen();
      announceDraftGen();
    });
    await asked()[0].answer([kept("Fah")]);
    expect(said()).toBe("");
  });

  it("are not brought back by a save or a delete that was still running at the sign-out", async () => {
    await show("a");
    await asked()[0].answer([kept("Fah")]);
    const saving = saveCharacter("a", { ...draftFromPreset("bookkeeper"), name: "Mook" });
    const deleting = deleteCharacter("a", getCharactersSnapshot("a")[0].id);
    await act(async () => {
      raiseDraftGen();
      announceDraftGen();
    });
    await asked()[1].answer([kept("Fah"), kept("Mook")]);
    await asked()[2].answer([kept("Mook")]);
    expect((await saving).ok).toBe(true);
    expect(await deleting).toEqual([]);
    expect(said()).toBe("");
  });

  it("say nothing of a read that failed when a newer one had already worked", async () => {
    await show("a");
    await act(async () => host.querySelector("button")!.click());
    await asked()[1].answer([kept("Fah")]);
    await asked()[0].fail();
    expect(said()).toBe("Fah");
  });

  it("leave no failure behind at a sign-out, for the next person to read", async () => {
    await show("a");
    await asked()[0].fail();
    expect(said()).toBe("failed");
    await act(async () => {
      raiseDraftGen();
      announceDraftGen();
    });
    expect(said()).toBe("");
  });

  it("stop saying they could not be read once a save or a delete gives the whole list", async () => {
    await show("a");
    await asked()[0].fail();
    const saving = saveCharacter("a", { ...draftFromPreset("bookkeeper"), name: "Mook" });
    await asked()[1].answer([kept("Mook")]);
    await saving;
    expect(said()).toBe("Mook");
  });

  it("say that they could not be read, keep the ones read before, and are read again on asking", async () => {
    await show("a");
    await asked()[0].fail();
    expect(said()).toBe("failed");
    // another workspace's read is its own
    await show("b");
    expect(said()).toBe("");
    await show("a");
    await asked()[2].answer([kept("Fah")]);
    expect(said()).toBe("Fah");
    await act(async () => host.querySelector("button")!.click());
    await asked()[3].fail();
    expect(said()).toBe("failed Fah");
    await act(async () => host.querySelector("button")!.click());
    await asked()[4].answer([kept("Fah"), kept("Mook")]);
    expect(said()).toBe("Fah,Mook");
  });

  it("reconciles externalWrites=never with missing/empty neverPowers and drops unregistered snake_case jobKind records on native load", async () => {
    const base = kept("Mali");
    const rawMissingNever = {
      ...base,
      id: "ch-never-missing",
      name: "NoNeverField",
      jobKind: "reply",
      powers: { externalWrites: "never", shellCommands: "never", spendMoney: "never" },
    };
    const rawEmptyNever = {
      ...base,
      id: "ch-never-empty",
      name: "EmptyNeverField",
      jobKind: "post",
      powers: { externalWrites: "never", shellCommands: "never", spendMoney: "never" },
      neverPowers: [],
    };
    const rawBooksSheet = {
      ...base,
      id: "ch-books-sheet",
      name: "BooksBlocked",
      jobKind: "books_sheet",
      powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
    };
    const rawUnknownJob = {
      ...base,
      id: "ch-unknown-job",
      name: "UnknownBlocked",
      jobKind: "unknown_job",
      powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
    };

    expect(sanitizeCharacter(rawBooksSheet)).toBeNull();
    expect(sanitizeCharacter(rawUnknownJob)).toBeNull();

    const loading = listCharacters("shop-load");
    await asked()[0].answer([rawMissingNever, rawEmptyNever, rawBooksSheet, rawUnknownJob]);
    const loaded = await loading;

    expect(loaded.map((c) => c.id)).toEqual(["ch-never-missing", "ch-never-empty"]);

    const missingRec = loaded[0];
    expect(missingRec.neverPowers).toEqual(["reply_customers"]);
    expect(
      mergeCharacterPowersToNever(capabilitiesForJobKind("reply"), missingRec.powers, missingRec.neverPowers),
    ).toEqual(["reply_customers"]);
    const missingRows = customMemberPowerRows(missingRec.id, missingRec.name, missingRec.jobKind, missingRec.powers, missingRec.neverPowers);
    expect(missingRows.find((r) => r.id === "reply_customers")?.answer).toBe("never");

    const emptyRec = loaded[1];
    expect(emptyRec.neverPowers).toEqual(["publish_posts"]);
    expect(
      mergeCharacterPowersToNever(capabilitiesForJobKind("post"), emptyRec.powers, emptyRec.neverPowers),
    ).toEqual(["publish_posts"]);
    const emptyRows = customMemberPowerRows(emptyRec.id, emptyRec.name, emptyRec.jobKind, emptyRec.powers, emptyRec.neverPowers);
    expect(emptyRows.find((r) => r.id === "publish_posts")?.answer).toBe("never");
  });
});
