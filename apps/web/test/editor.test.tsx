// Open on that machine, in an editor there, on the page (item 278o, src/app/mac/Editor.tsx): offered only with the editors the
// shared client names (which it does only with Work and Terminal), opened only through its `openInEditor` for the open chat, held
// while another operation waits, and "Opened" said only for the latest opening's answer.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MacRemote } from "@manut/machine-client";
import type { RemoteEditorId } from "@manut/remote-channel";
import { MachineEditorPanel, appEn as en } from "@manut/mobile-ui";

const m = en.mac;
afterEach(cleanup);

function stand(editors: RemoteEditorId[] = ["vscode", "zed"]) {
  const state = { editors, busy: false, confirm: null as unknown, phase: "paired" };
  const pending: Array<(answer: { t: string } | null) => void> = [];
  const remote = {
    get view() { return { phase: state.phase, operation: { busy: state.busy, confirm: state.confirm } }; },
    editors: () => state.editors,
    openInEditor: vi.fn(() => new Promise<{ t: string } | null>((resolve) => pending.push(resolve))),
  };
  const panel = () => <MachineEditorPanel m={m} remote={remote as unknown as MacRemote} name="Studio Mac" chat="agent:fix-cart" />;
  return { state, remote, pending, panel };
}

it("is not drawn when the machine names no editor or the client is not paired", () => {
  const s = stand([]);
  const { rerender } = render(s.panel());
  expect(screen.queryByTestId("machine-editor")).toBeNull();
  s.state.editors = ["zed"];
  s.state.phase = "unpaired";
  rerender(s.panel());
  expect(screen.queryByTestId("machine-editor")).toBeNull();
});

it("opens the open chat's lane in the editor picked, and says only where it opened", async () => {
  const s = stand();
  render(s.panel());
  expect(screen.getByTestId("machine-editor").textContent).toContain(m.editor.title("Studio Mac"));
  fireEvent.change(screen.getByTestId("machine-editor-pick"), { target: { value: "zed" } });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  expect(s.remote.openInEditor).toHaveBeenCalledWith({ chat: "agent:fix-cart" }, "zed");
  // Nothing is said until the machine answers.
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  await act(async () => s.pending[0]!({ t: "done" }));
  expect(screen.getByTestId("machine-editor-opened").textContent).toBe(m.editor.opened("Zed", "Studio Mac"));
});

it("says nothing opened for a refusal or a closed sheet", async () => {
  const s = stand();
  render(s.panel());
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  await act(async () => s.pending[0]!(null));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
});

it("holds the button while another operation or a passkey sheet waits, and sends nothing", () => {
  const s = stand();
  s.state.busy = true;
  const { rerender } = render(s.panel());
  expect((screen.getByTestId("machine-editor-open") as HTMLButtonElement).disabled).toBe(true);
  s.state.busy = false;
  s.state.confirm = { waiting: true };
  rerender(s.panel());
  expect((screen.getByTestId("machine-editor-open") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.submit(screen.getByTestId("machine-editor-open").closest("form")!);
  expect(s.remote.openInEditor).not.toHaveBeenCalled();
});

it("drops a late answer of an older opening", async () => {
  const s = stand();
  render(s.panel());
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  fireEvent.change(screen.getByTestId("machine-editor-pick"), { target: { value: "zed" } });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  // The second opening is refused; the first, answering late, must not say it opened.
  await act(async () => s.pending[1]!(null));
  await act(async () => s.pending[0]!({ t: "done" }));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
});

it("moves focus to the card before the operation disables the button, and back after the answer", async () => {
  const s = stand();
  render(s.panel());
  const button = screen.getByTestId("machine-editor-open") as HTMLButtonElement;
  button.focus();
  fireEvent.submit(button.closest("form")!);
  // The button is about to be disabled by the operation, so focus has already left it.
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor"));
  await act(async () => s.pending[0]!({ t: "done" }));
  expect(document.activeElement).toBe(button);
});

it("moves focus to an enabled control beside the card when the list empties under the focused select", () => {
  const s = stand();
  const { rerender } = render(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  const select = screen.getByTestId("machine-editor-pick") as HTMLSelectElement;
  select.focus();
  expect(document.activeElement).toBe(select);
  s.state.editors = [];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  expect(screen.queryByTestId("machine-editor")).toBeNull();
  expect(document.activeElement).toBe(screen.getByTestId("beside"));
});

it("announces nothing itself: the page's one status region says Done", async () => {
  const s = stand();
  render(s.panel());
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  await act(async () => s.pending[0]!({ t: "done" }));
  expect(screen.getByTestId("machine-editor-opened").getAttribute("role")).toBeNull();
});
