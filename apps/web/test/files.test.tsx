// A remote lane's files on the phone (item 278h, src/app/mac/Files.tsx): offered only with Work, listed on the person's tap, a
// file opened only through the shared client and only while nothing else waits, and what a machine sends shown, never run
// (R13): markdown as plain text with no link to tap, a picture only as an image's data, nothing of a binary file.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AskNote, FilesView, MacRemote, RemoteFile } from "@manut/machine-client";
import { MachineFilesPanel } from "../src/app/mac/Files";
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
