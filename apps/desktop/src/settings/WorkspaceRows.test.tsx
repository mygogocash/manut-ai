// @vitest-environment jsdom
// The owner's workspace in Settings › General and its delete page (WorkspaceRows.tsx, item 237u), drawn in a real DOM over a
// fake runtime whose answers the test releases: the group shown only at a workspace the person owns; the name saved on Enter,
// counted down near the limit and refused past it with nothing sent; a refused rename putting the name back and a lost one saying
// it could not confirm; the delete page offering the copy before the link; "We sent the link" only once the API said so, a lost
// answer as could not confirm with Ask again, and a press after a switch to another workspace changing nothing there.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { MAX_WORKSPACE_NAME } from "../runtime/workspace";
import { clearSettingsQuery, scopeTo, setSettingsQuery } from "./search/state";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Pending = { op: string; params: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const pending: Pending[] = [];
vi.mock("../runtime", () => ({
  createRuntime: () => ({
    status: "open",
    connect: async () => undefined,
    close: () => undefined,
    request: (op: string, params: unknown) => new Promise((resolve, reject) => pending.push({ op, params, resolve, reject })),
  }),
}));

const saved: { name: string; text: string }[] = [];
let saveAnswer: "saved" | "cancelled" | "failed" | "not_yet" = "saved";
vi.mock("../pages/saveFile", () => ({
  saveJson: async (name: string, text: string) => {
    saved.push({ name, text });
    return saveAnswer;
  },
}));

const store = {
  shops: { list: [] as ShopRow[], current: null as string | null, switching: null as unknown },
  opened: [] as string[],
  openSettings(page: string) {
    store.opened.push(page);
  },
};
vi.mock("../state/store", () => ({ useStore: () => store, getStore: () => ({ getState: () => store }) }));

const { WorkspaceRows, WorkspaceDeletePage, lengthNote, renameCheck, sendResult, sendText, untilText, WS_DELETE_PAGE } = await import("./WorkspaceRows");

const A: ShopRow = { id: "pilot:northlight", name: "Northlight Studio", owner: "Fon", role: "owner" };
const B: ShopRow = { id: "pilot:second", name: "Second", owner: "Fon", role: "owner" };
const HELPED: ShopRow = { id: "pilot:other", name: "Other", owner: "Nok", role: "helper" };

let root: Root;
let box: HTMLDivElement;
const at = (row: ShopRow, list: ShopRow[] = [A, B, HELPED]) => {
  store.shops = { list, current: row.id, switching: null };
};
const draw = (what: "rows" | "delete") => act(() => root.render(h(what === "rows" ? WorkspaceRows : WorkspaceDeletePage)));
const q = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const field = () => q("workspace-name") as HTMLInputElement;
const next = (op: string): Pending => {
  const i = pending.findIndex((p) => p.op === op);
  if (i < 0) throw new Error(`no ${op} waiting`);
  return pending.splice(i, 1)[0]!;
};
const press = (el: HTMLElement | null) => act(() => el!.click());
/** Types as React reads a change: through the input's own value setter, then an input event. */
const type = (text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const enter = () => act(() => field().form!.requestSubmit());

beforeEach(() => {
  setLang("en");
  pending.length = 0;
  saved.length = 0;
  saveAnswer = "saved";
  store.opened = [];
  at(A);
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
});

afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe("the name's limit", () => {
  it("counts down only near the limit and says how far over it is, in code points", () => {
    expect(lengthNote("a".repeat(MAX_WORKSPACE_NAME - 11))).toEqual({ kind: "none" });
    expect(lengthNote("a".repeat(MAX_WORKSPACE_NAME - 10))).toEqual({ kind: "left", count: 10 });
    expect(lengthNote("🌸".repeat(MAX_WORKSPACE_NAME))).toEqual({ kind: "left", count: 0 });
    expect(lengthNote("🌸".repeat(MAX_WORKSPACE_NAME + 1))).toEqual({ kind: "over", count: 1 });
  });

  it("sends a new name, refuses an empty or long one, and sends nothing for the same name", () => {
    expect(renameCheck("  New  ", "Old")).toEqual({ kind: "send", name: "New" });
    expect(renameCheck("   ", "Old")).toEqual({ kind: "refuse", phase: "empty" });
    expect(renameCheck("a".repeat(MAX_WORKSPACE_NAME + 1), "Old")).toEqual({ kind: "refuse", phase: "tooLong" });
    expect(renameCheck(" Old", "Old")).toEqual({ kind: "same" });
  });
});

describe("Settings › General's workspace group", () => {
  it("is shown at a workspace the person owns and not at one they help at", () => {
    draw("rows");
    expect(q("workspace-group")).not.toBeNull();
    at(HELPED);
    draw("rows");
    expect(q("workspace-group")).toBeNull();
  });

  it("saves on Enter, to the workspace the switcher shows, and says Saved once it is", async () => {
    draw("rows");
    type("Northlight Studio Lab");
    enter();
    const sent = next("workspace.rename");
    expect(sent.params).toEqual({ shop: A.id, name: "Northlight Studio Lab" });
    expect(q("workspace-name-save")?.getAttribute("aria-disabled")).toBe("true");
    expect(q("workspace-name-note")?.textContent).toBe("");
    await act(async () => sent.resolve({ shop: A.id, name: "Northlight Studio Lab" }));
    expect(q("workspace-name-note")?.textContent).toBe(t("wsx.saved"));
    expect(field().value).toBe("Northlight Studio Lab");
  });

  it("refuses the limit plus one with nothing sent", async () => {
    draw("rows");
    type("a".repeat(MAX_WORKSPACE_NAME + 1));
    expect(q("workspace-name-note")?.textContent).toBe(t("wsx.nameTooLong", { count: 1 }));
    enter();
    expect(pending).toHaveLength(0);
    type("a".repeat(MAX_WORKSPACE_NAME));
    expect(q("workspace-name-note")?.textContent).toBe(t("wsx.nameLeft", { count: 0 }));
  });

  it("puts the name back after a refusal, and says it could not confirm a lost answer", async () => {
    draw("rows");
    type("Taken");
    enter();
    await act(async () => next("workspace.rename").reject({ code: "owner_only", message: "" }));
    expect(field().value).toBe("Northlight Studio");
    expect(q("workspace-name-note")?.textContent).toBe(t("wsx.renameFailed"));
    type("Lost");
    enter();
    await act(async () => next("workspace.rename").reject({ code: "unavailable", message: "" }));
    expect(q("workspace-name-note")?.textContent).toBe(t("wsx.renameUnknown"));
    // The switcher's read brought the name the workspace has now, and the untouched field follows it.
    const renamed = { ...A, name: "Lost" };
    at(renamed, [renamed, B, HELPED]);
    draw("rows");
    expect(field().value).toBe("Lost");
  });

  it("drops a rename's answer after a switch to another workspace", async () => {
    draw("rows");
    type("For A");
    enter();
    const sent = next("workspace.rename");
    at(B);
    draw("rows");
    await act(async () => sent.resolve({ shop: A.id, name: "For A" }));
    expect(field().value).toBe("Second");
    expect(q("workspace-name-note")?.textContent).toBe("");
  });

  it("opens the delete page from its row", () => {
    draw("rows");
    press(q("workspace-delete-open"));
    expect(store.opened).toEqual([WS_DELETE_PAGE]);
  });
});

describe("the delete page", () => {
  it("says what goes and what stays, and offers the copy before the link", () => {
    draw("delete");
    expect(q("workspace-delete-goes")?.querySelectorAll("li")).toHaveLength(3);
    const copy = q("workspace-copy")!;
    const send = q("workspace-send")!;
    expect(copy.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).toBe(q("workspace-delete-keep"));
  });

  it("saves the copy of this workspace through the shell", async () => {
    draw("delete");
    press(q("workspace-copy-save"));
    await act(async () => next("workspace.export").resolve({ shop: A.id, text: "{}" }));
    expect(saved).toEqual([{ name: "Northlight Studio.json", text: "{}" }]);
    expect(q("workspace-copy-said")?.textContent).toBe(t("wsx.del.copied"));
  });

  it("never saves a copy the runtime says is another workspace's", async () => {
    draw("delete");
    press(q("workspace-copy-save"));
    await act(async () => next("workspace.export").resolve({ shop: B.id, text: "{}" }));
    expect(saved).toEqual([]);
    expect(q("workspace-copy-said")?.textContent).toBe(t("wsx.del.copyFailed"));
  });

  it("says We sent the link only once the API said so, and offers no second send", async () => {
    draw("delete");
    press(q("workspace-send-link"));
    const sent = next("workspace.askDeletion");
    expect(sent.params).toEqual({ shop: A.id });
    expect(q("workspace-send-said")?.textContent).toBe("");
    press(q("workspace-send-link"));
    expect(pending).toHaveLength(0);
    const expiresAt = Date.UTC(2026, 11, 9, 4, 0);
    await act(async () => sent.resolve({ status: "sent", expiresAt }));
    expect(q("workspace-send-said")?.textContent).toBe(t("wsx.del.sent", { time: untilText(expiresAt) }));
    expect(q("workspace-send-link")).toBeNull();
  });

  it("says a lost answer could not be confirmed and offers Ask again", async () => {
    draw("delete");
    press(q("workspace-send-link"));
    await act(async () => next("workspace.askDeletion").reject({ code: "unconfirmed", message: "" }));
    expect(q("workspace-send-said")?.textContent).toBe(t("wsx.del.unconfirmed"));
    expect(q("workspace-send-link")?.textContent).toBe(t("wsx.del.again"));
  });

  it("moves focus from Send to Keep before an answer takes Send away, and keeps it on Send for Ask again (#880)", async () => {
    draw("delete");
    q("workspace-send-link")!.focus();
    press(q("workspace-send-link"));
    await act(async () => next("workspace.askDeletion").reject({ code: "unconfirmed", message: "" }));
    expect(document.activeElement).toBe(q("workspace-send-link"));
    press(q("workspace-send-link"));
    await act(async () => next("workspace.askDeletion").resolve({ status: "sent", expiresAt: Date.UTC(2026, 11, 9, 4, 0) }));
    expect(q("workspace-send-link")).toBeNull();
    expect(document.activeElement).toBe(q("workspace-delete-keep"));
  });

  it("gives focus back to Delete workspace… when Keep returns to General (#880)", () => {
    draw("delete");
    q("workspace-delete-keep")!.focus();
    press(q("workspace-delete-keep"));
    expect(store.opened).toEqual(["general"]);
    draw("rows");
    expect(document.activeElement).toBe(q("workspace-delete-open"));
    // drawn again later, with no Keep pressed, General takes no focus
    act(() => root.render(h("div")));
    draw("rows");
    expect(document.activeElement).not.toBe(q("workspace-delete-open"));
  });

  it("gives focus to the name field when a search on General hides Delete workspace… as Keep returns (#880, #909)", () => {
    draw("delete");
    q("workspace-delete-keep")!.focus();
    press(q("workspace-delete-keep"));
    // "name" finds the name row and not the Delete row, so there is no opener to give focus back to
    act(() => {
      scopeTo("general");
      setSettingsQuery("name");
    });
    try {
      draw("rows");
      expect(q("workspace-delete-open")).toBeNull();
      expect(document.activeElement).toBe(q("workspace-name"));
    } finally {
      act(() => {
        scopeTo(null);
        clearSettingsQuery();
      });
    }
  });

  it("never says nothing was saved when the copy's write failed: a chosen file may hold part of it (#880)", async () => {
    saveAnswer = "failed";
    draw("delete");
    press(q("workspace-copy-save"));
    await act(async () => next("workspace.export").resolve({ shop: A.id, text: "{}" }));
    expect(q("workspace-copy-said")?.textContent).toBe("Couldn't save the copy. A file you chose may hold only part of it.");
  });

  it("goes back to General at a workspace the person does not own", () => {
    at(HELPED);
    draw("delete");
    expect(q("workspace-delete")).toBeNull();
    expect(store.opened).toEqual(["general"]);
  });

  it("drops the ask's answer after a switch to another workspace", async () => {
    draw("delete");
    press(q("workspace-send-link"));
    const sent = next("workspace.askDeletion");
    at(B);
    draw("delete");
    await act(async () => sent.resolve({ status: "sent", expiresAt: Date.now() + 3_600_000 }));
    expect(q("workspace-delete")?.dataset.send).toBe("idle");
    expect(q("workspace-delete")?.textContent).toContain(t("wsx.del.title", { name: "Second" }));
  });
});

describe("what the ask came to", () => {
  it("reads every refusal known to have sent nothing, and anything else as could not confirm", () => {
    expect(sendResult({ code: "no_email" })).toEqual({ kind: "noEmail" });
    expect(sendResult({ code: "send_refused" })).toEqual({ kind: "refused" });
    expect(sendResult({ code: "practice" })).toEqual({ kind: "practice" });
    expect(sendResult({ code: "deletion_waiting" })).toEqual({ kind: "waiting" });
    expect(sendResult({ code: "already_confirmed" })).toEqual({ kind: "confirmed" });
    expect(sendResult({ code: "something_new" })).toEqual({ kind: "unconfirmed" });
    expect(sendResult({ ok: { status: "already_sent", expiresAt: 0 } })).toEqual({ kind: "already", expiresAt: 0 });
  });

  it("writes the time in the zone it is given, so the words never depend on the host's zone", () => {
    const ms = Date.UTC(2026, 11, 9, 4, 30);
    expect(sendText({ kind: "sent", expiresAt: ms }, "UTC")).toBe(t("wsx.del.sent", { time: untilText(ms, "UTC") }));
    expect(untilText(ms, "UTC")).toBe("4:30 AM");
    expect(untilText(ms, "Asia/Bangkok")).toBe("11:30 AM");
  });
});
