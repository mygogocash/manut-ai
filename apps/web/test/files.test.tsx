// A remote lane's files on the phone (item 278h, src/app/mac/Files.tsx): offered only with Work, listed on the person's tap, a
// file opened only through the shared client and only while nothing else waits, and what a machine sends shown, never run
// (R13): markdown as plain text with no link to tap, a picture only as an image's data, nothing of a binary file.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AskNote, FilesView, MacRemote, RemoteFile } from "@manut/machine-client";
import { MachineDrafts, MachineFilesPanel } from "../src/app/mac/Files";
import { en } from "../src/app/strings";

const m = en.mac;
afterEach(cleanup);

const listed = (paths: string[], changes: Partial<FilesView> = {}): FilesView => ({ list: { paths, cut: false }, listing: false, file: null, reading: null, note: null, ...changes });
const CART: RemoteFile = { path: "src/cart.ts", kind: "text", content: "export const total = 0;\n", cut: false, hash: "a".repeat(64) };

/// A stand-in for the shared client: what it may send and whether an operation waits.
function stand() {
  const state = { allowed: new Set(["files_list", "file_read"]), busy: false };
  const remote = {
    may: (name: string) => state.allowed.has(name),
    get view() { return { phase: "paired", operation: { busy: state.busy, confirm: null } }; },
    listFiles: vi.fn(async () => {}),
    openFile: vi.fn(async () => {}),
    closeFile: vi.fn(),
  };
  const note = (n: AskNote) => <p role="alert">{n}</p>;
  const panel = (files?: FilesView) => <MachineFilesPanel m={m} remote={remote as unknown as MacRemote} files={files} note={note} />;
  return { state, remote, panel };
}
const names = () => within(screen.getByTestId("machine-files-list")).getAllByRole("button");

it("offers Files only with the machine's Work grant, and lists on the person's tap", () => {
  const s = stand();
  s.state.allowed.clear();
  const { rerender } = render(s.panel());
  expect(screen.queryByTestId("machine-files")).toBeNull();
  s.state.allowed = new Set(["files_list", "file_read"]);
  rerender(s.panel());
  // Nothing is asked of the machine until the person shows the files.
  expect(s.remote.listFiles).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: m.files.open }));
  expect(s.remote.listFiles).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: m.files.refresh }));
  expect(s.remote.listFiles).toHaveBeenCalledTimes(2);
  // Hiding them lets go of the file shown.
  fireEvent.click(screen.getByRole("button", { name: m.files.close }));
  expect(s.remote.closeFile).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: m.files.open })).toBeTruthy();
});

it("lists the machine's paths, finds among them, and opens one only while nothing else waits", () => {
  const s = stand();
  const { rerender } = render(s.panel(listed(["src/cart.ts", "README.md", "src/cart.test.ts"])));
  fireEvent.click(screen.getByRole("button", { name: m.files.open }));
  expect(names().map((b) => b.textContent)).toEqual(["src/cart.ts", "README.md", "src/cart.test.ts"]);
  fireEvent.change(screen.getByLabelText(m.files.find), { target: { value: "CART" } });
  expect(names().map((b) => b.textContent)).toEqual(["src/cart.ts", "src/cart.test.ts"]);
  fireEvent.click(screen.getByRole("button", { name: "src/cart.ts" }));
  expect(s.remote.openFile).toHaveBeenCalledWith("src/cart.ts");
  // A file on its way, an operation waiting on its passkey, or a level without reads: no file can be tapped.
  rerender(s.panel(listed(["src/cart.ts"], { reading: "src/cart.ts" })));
  expect(names().every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  expect(screen.getByTestId("machine-file-reading").textContent).toBe(m.files.reading);
  s.state.busy = true;
  rerender(s.panel(listed(["src/cart.ts"])));
  expect(names().every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  s.state.busy = false;
  s.state.allowed.delete("file_read");
  rerender(s.panel(listed(["src/cart.ts"])));
  expect(names().every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  s.state.allowed.add("file_read");
  rerender(s.panel(listed(["src/cart.ts"])));
  expect(names().some((b) => (b as HTMLButtonElement).disabled)).toBe(false);
  fireEvent.change(screen.getByLabelText(m.files.find), { target: { value: "nothing-like-it" } });
  expect(screen.getByText(m.files.noMatch)).toBeTruthy();
});

it("draws 100 paths at a time", () => {
  const s = stand();
  render(s.panel(listed(Array.from({ length: 250 }, (_, i) => `f${i}.ts`))));
  fireEvent.click(screen.getByRole("button", { name: m.files.open }));
  expect(names()).toHaveLength(100);
  fireEvent.click(screen.getByRole("button", { name: m.files.more(150) }));
  expect(names()).toHaveLength(200);
  fireEvent.click(screen.getByRole("button", { name: m.files.more(50) }));
  expect(names()).toHaveLength(250);
  expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
});

it("says when the list was cut or is empty, and shows why a list came to nothing", () => {
  const s = stand();
  const { rerender } = render(s.panel(listed(["src/cart.ts"], { list: { paths: ["src/cart.ts"], cut: true } })));
  fireEvent.click(screen.getByRole("button", { name: m.files.open }));
  expect(screen.getByTestId("machine-files-cut").textContent).toBe(m.files.cut);
  rerender(s.panel(listed([])));
  expect(screen.getByText(m.files.empty)).toBeTruthy();
  rerender(s.panel({ ...listed([]), list: null, note: "no_lane" }));
  expect(screen.getByRole("alert").textContent).toBe("no_lane");
});

it("shows what a machine sent and never runs it, with Back to the list", () => {
  const s = stand();
  const markdown: RemoteFile = { path: "README.md", kind: "markdown", content: "[pay](https://pay.test) <a href=\"https://pay.test\">x</a> <script>alert(1)</script>", cut: true };
  const { rerender } = render(s.panel(listed(["README.md"], { file: markdown })));
  fireEvent.click(screen.getByRole("button", { name: m.files.open }));
  // The list and its List again wait behind the file.
  expect(screen.queryByTestId("machine-files-list")).toBeNull();
  expect(screen.queryByRole("button", { name: m.files.refresh })).toBeNull();
  const view = screen.getByTestId("machine-file-view");
  expect(screen.getByTestId("machine-file-text").textContent).toBe(markdown.content);
  expect(view.querySelector("a, script")).toBeNull();
  expect(screen.getByTestId("machine-file-cut").textContent).toBe(m.files.fileCut);
  rerender(s.panel(listed(["logo.png"], { file: { path: "logo.png", kind: "image", content: "data:image/png;base64,AAAA", cut: false } })));
  expect(screen.getByTestId("machine-file-image").getAttribute("src")).toBe("data:image/png;base64,AAAA");
  rerender(s.panel(listed(["a.bin"], { file: { path: "a.bin", kind: "binary", content: "", cut: false } })));
  expect(screen.getByTestId("machine-file-binary").textContent).toBe(m.files.binary);
  expect(screen.getByTestId("machine-file-view").querySelector("pre, img")).toBeNull();
  rerender(s.panel(listed(["src/cart.ts"], { file: CART })));
  expect(screen.queryByTestId("machine-file-cut")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: m.files.back }));
  expect(s.remote.closeFile).toHaveBeenCalledTimes(1);
});

// Item 278j: the editor for a remote lane's file, the desktop's CodeMirror with the desktop's words.
import { act } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import type { RemoteDraft } from "@manut/machine-client";
import { files as desktopFiles } from "../../desktop/src/i18n/en/files";
import { machines as desktopMachines } from "../../desktop/src/i18n/en/machines";

// jsdom has no layout, which CodeMirror measures after each change; these empty answers let it draw nothing and carry on.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const LANE = "agent:lane-1";
const MACHINE = "Studio Mac";
const draft = (changes: Partial<RemoteDraft> = {}): RemoteDraft => ({ chat: LANE, path: "src/cart.ts", text: "export const total = 1;\n", base: "a".repeat(64), state: "editing", theirs: null, found: null, gone: false, ...changes });

/// A stand-in for the shared client that also holds the one draft and the calls made on it.
function editing(allowed: string[], current: RemoteDraft | null = null) {
  const state = { allowed: new Set(allowed), busy: false, draft: current };
  const remote = {
    may: (name: string) => state.allowed.has(name),
    get view() { return { phase: "paired", operation: { busy: state.busy, confirm: null } }; },
    listFiles: vi.fn(async () => {}), openFile: vi.fn(async () => {}), closeFile: vi.fn(),
    draftOf: () => state.draft,
    editFile: vi.fn(), saveFile: vi.fn(async () => {}), overwriteFile: vi.fn(async () => {}), keepEditing: vi.fn(),
    loadFromMachine: vi.fn(async () => {}), lookAgain: vi.fn(async () => {}), discardDraft: vi.fn(),
  };
  const open = (file: RemoteFile = CART) => {
    const view = render(<MachineFilesPanel m={m} remote={remote as unknown as MacRemote} files={listed([file.path], { file })} note={() => null} chat={LANE} machine={MACHINE} />);
    fireEvent.click(screen.getByRole("button", { name: m.files.open }));
    return view;
  };
  return { state, remote, open };
}
const editor = async () => EditorView.findFromDOM(await screen.findByRole("textbox", { name: m.files.editSource }))!;

it("says the desktop's words, letter for letter, in the editor and its banner", () => {
  const same = (word: string, key: keyof typeof desktopFiles | keyof typeof desktopMachines, args: Record<string, string> = {}) => {
    const source = ({ ...desktopFiles, ...desktopMachines } as Record<string, string>)[key]!;
    expect(word).toBe(source.replace(/\{(\w+)\}/g, (_, k: string) => args[k] ?? ""));
  };
  const w = m.files;
  same(w.editSource, "files.editSource"); same(w.save, "files.save"); same(w.saving, "files.saving"); same(w.keepEditing, "files.keepEditing");
  same(w.overwrite, "files.overwrite"); same(w.discard, "files.discard"); same(w.notEditable, "files.notEditable"); same(w.loadingEditor, "files.loadingEditor");
  same(w.copy, "machines.files.copy"); same(w.lookAgain, "machines.files.lookAgain"); same(w.looking, "machines.files.looking"); same(w.draftsHelp, "machines.files.draftsHelp");
  const named = { machine: MACHINE };
  same(w.needsTerminal(MACHINE), "machines.files.needsTerminal", named); same(w.notSaved(MACHINE), "machines.files.notSaved", named);
  same(w.load(MACHINE), "machines.files.load", named); same(w.unknown(MACHINE), "machines.files.unknown", named);
  same(w.foundEdits(MACHINE), "machines.files.foundEdits", named); same(w.foundOpened(MACHINE), "machines.files.foundOpened", named);
  same(w.foundChanged(MACHINE), "machines.files.foundChanged", named); same(w.conflict(MACHINE), "machines.files.conflict", named);
  same(w.laneGone(MACHINE), "machines.files.laneGone", named); same(w.drafts(MACHINE), "machines.files.drafts", named);
});

it("opens a whole text read only without Terminal and says why, and a masked file read only with its reason", () => {
  const s = editing(["files_list", "file_read"]);
  s.open();
  expect(screen.queryByTestId("machine-file-edit")).toBeNull();
  expect(screen.getByTestId("machine-file-needs-terminal").textContent).toBe(m.files.needsTerminal(MACHINE));
  expect(screen.getByTestId("machine-file-text").textContent).toBe(CART.content);
  cleanup();
  const t = editing(["files_list", "file_read", "file_save"]);
  t.open({ path: CART.path, kind: CART.kind, content: CART.content, cut: CART.cut });
  expect(screen.queryByTestId("machine-file-edit")).toBeNull();
  expect(screen.getByTestId("machine-file-not-editable").textContent).toBe(m.files.notEditable);
});

it("edits a whole text in CodeMirror with Terminal: typing becomes the client's draft, Mod-S saves, and nothing is sent by this page itself", async () => {
  const s = editing(["files_list", "file_read", "file_save"]);
  s.open();
  const view = await editor();
  expect(view.state.sliceDoc()).toBe(CART.content);
  expect(screen.getByTestId("machine-file-save").hasAttribute("disabled")).toBe(true);
  act(() => { view.dispatch({ changes: { from: 0, insert: "// edited\n" } }); });
  expect(s.remote.editFile).toHaveBeenCalledWith("// edited\n" + CART.content);
  // Mod-S is the person's own press of Save; no draft yet, so it asks for nothing.
  act(() => { view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); });
  expect(s.remote.saveFile).not.toHaveBeenCalled();
  s.state.draft = draft({ text: "// edited\n" + CART.content });
  cleanup();
  s.open();
  expect(screen.getByTestId("machine-file-unsaved").textContent).toBe(m.files.notSaved(MACHINE));
  fireEvent.click(screen.getByTestId("machine-file-save"));
  expect(s.remote.saveFile).toHaveBeenCalledTimes(1);
  const again = await editor();
  act(() => { again.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); });
  expect(s.remote.saveFile).toHaveBeenCalledTimes(2);
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  fireEvent.click(screen.getByTestId("machine-file-copy"));
  expect(writeText).toHaveBeenCalledWith("// edited\n" + CART.content);
  vi.unstubAllGlobals();
  fireEvent.click(screen.getByTestId("machine-file-discard"));
  expect(s.remote.discardDraft).toHaveBeenCalledWith(LANE, "src/cart.ts");
});

it("holds the editor still while a save is on its way, a passkey waits, or a conflict is shown", async () => {
  const s = editing(["files_list", "file_read", "file_save"], draft({ state: "saving" }));
  s.open();
  let view = await editor();
  act(() => { view.dispatch({ changes: { from: 0, insert: "x" } }); });
  expect(s.remote.editFile).not.toHaveBeenCalled();
  expect(view.state.sliceDoc()).toBe(draft().text);
  expect(screen.getByTestId("machine-file-save").textContent).toBe(m.files.saving);
  expect(screen.getByTestId("machine-file-save").hasAttribute("disabled")).toBe(true);
  expect(screen.getByTestId("machine-file-discard").hasAttribute("disabled")).toBe(true);
  cleanup();
  s.state.draft = draft(); s.state.busy = true;
  s.open();
  view = await editor();
  act(() => { view.dispatch({ changes: { from: 0, insert: "x" } }); });
  expect(s.remote.editFile).not.toHaveBeenCalled();
  cleanup();
  s.state.draft = draft({ state: "conflict", theirs: "b".repeat(64) }); s.state.busy = false;
  s.open();
  view = await editor();
  act(() => { view.dispatch({ changes: { from: 0, insert: "x" } }); });
  expect(s.remote.editFile).not.toHaveBeenCalled();
});

it("shows the desktop's conflict banner with Keep editing, Load and Overwrite, and Overwrite only when the file can still be saved", async () => {
  const s = editing(["files_list", "file_read", "file_save"], draft({ state: "conflict", theirs: "b".repeat(64) }));
  s.open();
  expect(screen.getByTestId("machine-file-conflict").getAttribute("role")).toBe("alert");
  expect(screen.getByTestId("machine-file-conflict").textContent).toContain(m.files.conflict(MACHINE));
  fireEvent.click(screen.getByRole("button", { name: m.files.keepEditing }));
  expect(s.remote.keepEditing).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: m.files.load(MACHINE) }));
  expect(s.remote.loadFromMachine).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: m.files.overwrite }));
  expect(s.remote.overwriteFile).toHaveBeenCalledTimes(1);
  // Nothing in a banner saves by itself: Save is not offered while it is shown.
  expect(screen.getByTestId("machine-file-save").hasAttribute("disabled")).toBe(true);
  cleanup();
  // Look again found a different file that cannot be saved from afar: Keep editing and Load only.
  s.state.draft = draft({ state: "conflict", theirs: null, found: "changed" });
  s.open();
  expect(screen.getByTestId("machine-file-conflict").textContent).toContain(m.files.foundChanged(MACHINE));
  expect(screen.queryByRole("button", { name: m.files.overwrite })).toBeNull();
  cleanup();
  s.state.busy = true;
  s.state.draft = draft({ state: "conflict", theirs: "b".repeat(64) });
  s.open();
  for (const name of [m.files.keepEditing, m.files.load(MACHINE), m.files.overwrite]) expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
});

it("offers only Look again for a save the link cut, and says what it found, never that the save landed", async () => {
  const s = editing(["files_list", "file_read", "file_save"], draft({ state: "unknown" }));
  s.open();
  expect(screen.getByTestId("machine-draft-unknown").textContent).toBe(m.files.unknown(MACHINE));
  expect(screen.queryByTestId("machine-file-save")).toBeNull();
  fireEvent.click(screen.getByTestId("machine-file-look"));
  expect(s.remote.lookAgain).toHaveBeenCalledWith("src/cart.ts");
  expect(s.remote.saveFile).not.toHaveBeenCalled();
  cleanup();
  s.state.draft = draft({ found: "edits" });
  s.open();
  expect(screen.getByTestId("machine-draft-found").textContent).toBe(m.files.foundEdits(MACHINE));
  cleanup();
  s.state.draft = draft({ found: "opened" });
  s.open();
  expect(screen.getByTestId("machine-draft-found").textContent).toBe(m.files.foundOpened(MACHINE));
  cleanup();
  s.state.draft = draft({ gone: true });
  s.open();
  expect(screen.getByTestId("machine-draft-gone").textContent).toBe(m.files.laneGone(MACHINE));
  expect(screen.getByTestId("machine-file-save").hasAttribute("disabled")).toBe(true);
  await editor();
});

it("lists edits not open in the editor with Copy and Discard, and leaves out the one shown", () => {
  const remote = { discardDraft: vi.fn() } as unknown as MacRemote;
  const other = draft({ path: "src/other.ts", state: "unknown" });
  const shown = draft();
  const { rerender } = render(<MachineDrafts m={m} remote={remote} drafts={[shown, other]} machine={MACHINE} shown={{ chat: LANE, path: "src/cart.ts" }} />);
  expect(screen.getAllByTestId("machine-draft")).toHaveLength(1);
  expect(screen.getByTestId("machine-draft").textContent).toContain("src/other.ts");
  expect(screen.getByTestId("machine-draft-unknown").textContent).toBe(m.files.unknown(MACHINE));
  fireEvent.click(screen.getByTestId("machine-draft-discard"));
  expect((remote.discardDraft as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(LANE, "src/other.ts");
  rerender(<MachineDrafts m={m} remote={remote} drafts={[shown]} machine={MACHINE} shown={{ chat: LANE, path: "src/cart.ts" }} />);
  expect(screen.queryByTestId("machine-drafts")).toBeNull();
  rerender(<MachineDrafts m={m} remote={remote} drafts={[shown]} machine={MACHINE} shown={null} />);
  expect(screen.getByTestId("machine-drafts")).toBeTruthy();
});
