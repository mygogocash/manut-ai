// Open on that machine, in an editor there, on the page (items 278o and 278p, packages/mobile-ui/src/mac/Editor.tsx and
// MacTab.tsx): offered only with the editors the shared client names (which it does only with Work and Terminal), for an open
// coding chat's lane or a project the machine listed (never home, never an empty picker), opened only through `openInEditor`,
// held while another operation waits, and "Opened" said only for the latest opening's answer matching the shown pick.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { memoryVault, systemTimers, type MacBackend, type MacLink, type MacRemote, type Message } from "@manut/machine-client";
import type { RemoteEditorId } from "@manut/remote-channel";
import { MachineEditorPanel, MacTab, appEn as en } from "@manut/mobile-ui";

const m = en.mac;
afterEach(cleanup);

type Project = { id: string; name: string; identity: null };
const PROJECTS: Project[] = [
  { id: "p-site", name: "Studio website", identity: null },
  { id: "p-till", name: "Checkout till", identity: null },
];

function stand(editors: RemoteEditorId[] = ["vscode", "zed"], options: { chat?: string; projects?: Project[] } = { chat: "agent:fix-cart" }) {
  const state = {
    editors,
    projects: options.projects ?? PROJECTS,
    busy: false,
    confirm: null as unknown,
    phase: "paired",
  };
  const pending: Array<{ resolve: (answer: { t: string } | null) => void; reject: (err: Error) => void }> = [];
  const remote = {
    get view() { return { phase: state.phase, projects: state.projects, operation: { busy: state.busy, confirm: state.confirm } }; },
    editors: () => state.editors,
    openInEditor: vi.fn(() => new Promise<{ t: string } | null>((resolve, reject) => pending.push({ resolve, reject }))),
  };
  const panel = (props?: { chat?: string; name?: string }) => (
    <MachineEditorPanel
      m={m}
      remote={remote as unknown as MacRemote}
      name={props?.name ?? "Studio Mac"}
      {...(props && "chat" in props ? (props.chat !== undefined ? { chat: props.chat } : {}) : options.chat !== undefined ? { chat: options.chat } : {})}
    />
  );
  return { state, remote, pending, panel };
}

it("is not drawn when the machine names no editor, the client is not paired, or the chat is not a coding chat", () => {
  const s = stand([]);
  const { rerender } = render(s.panel());
  expect(screen.queryByTestId("machine-editor")).toBeNull();
  s.state.editors = ["zed"];
  s.state.phase = "unpaired";
  rerender(s.panel());
  expect(screen.queryByTestId("machine-editor")).toBeNull();
  s.state.phase = "paired";
  rerender(s.panel({ chat: "site" }));
  expect(screen.queryByTestId("machine-editor")).toBeNull();
});

it("opens the open chat's lane in the editor picked, and says only where it opened", async () => {
  const s = stand();
  render(s.panel());
  expect(screen.getByTestId("machine-editor").textContent).toContain(m.editor.title("Studio Mac"));
  expect(screen.getByTestId("machine-editor").textContent).toContain(m.editor.help("Studio Mac"));
  expect(screen.queryByTestId("machine-editor-project")).toBeNull();
  fireEvent.change(screen.getByTestId("machine-editor-pick"), { target: { value: "zed" } });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  expect(s.remote.openInEditor).toHaveBeenCalledWith({ chat: "agent:fix-cart" }, "zed");
  // Nothing is said until the machine answers.
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  await act(async () => s.pending[0]!.resolve({ t: "done" }));
  expect(screen.getByTestId("machine-editor-opened").textContent).toBe(m.editor.opened("Zed", "Studio Mac"));
});

it("says nothing opened for a refusal or a closed sheet", async () => {
  const s = stand();
  render(s.panel());
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  await act(async () => s.pending[0]!.resolve(null));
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
  await act(async () => s.pending[1]!.resolve(null));
  await act(async () => s.pending[0]!.resolve({ t: "done" }));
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
  await act(async () => s.pending[0]!.resolve({ t: "done" }));
  expect(document.activeElement).toBe(button);
});

it("returns focus to Open once busy clears after a disabled commit, and also after a rejected opening", async () => {
  const s = stand(["vscode", "zed"], {});
  const { rerender } = render(s.panel());
  const button = screen.getByTestId("machine-editor-open") as HTMLButtonElement;
  button.focus();
  fireEvent.submit(button.closest("form")!);
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor"));
  s.state.busy = true;
  rerender(s.panel());
  expect(button.disabled).toBe(true);
  // The promise resolves while the button is still disabled in the DOM, then busy clears on the next commit.
  await act(async () => s.pending[0]!.resolve({ t: "done" }));
  s.state.busy = false;
  rerender(s.panel());
  expect(document.activeElement).toBe(button);

  // A rejected opening clears Opened and still returns focus cleanly.
  fireEvent.submit(button.closest("form")!);
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor"));
  await act(async () => s.pending[1]!.reject(new Error("link dropped")));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  expect(document.activeElement).toBe(button);
});

it("returns focus to Open when a pending opening loses its editor or project but the card stays", async () => {
  const s = stand(["vscode", "zed"], {});
  const { rerender } = render(s.panel());
  const button = screen.getByTestId("machine-editor-open") as HTMLButtonElement;

  // The pending editor vanishes while another remains: the stale answer is dropped, and focus must not be left on the card.
  fireEvent.change(screen.getByTestId("machine-editor-pick"), { target: { value: "zed" } });
  button.focus();
  fireEvent.submit(button.closest("form")!);
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor"));
  s.state.busy = true;
  s.state.editors = ["vscode"];
  rerender(s.panel());
  s.state.busy = false;
  rerender(s.panel());
  await act(async () => s.pending[0]!.resolve({ t: "done" }));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  expect(document.activeElement).toBe(button);

  // The same for a pending project that vanishes while another stays listed.
  s.state.editors = ["vscode", "zed"];
  rerender(s.panel());
  fireEvent.change(screen.getByTestId("machine-editor-project"), { target: { value: "p-till" } });
  button.focus();
  fireEvent.submit(button.closest("form")!);
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor"));
  s.state.busy = true;
  s.state.projects = [PROJECTS[0]!];
  rerender(s.panel());
  s.state.busy = false;
  rerender(s.panel());
  await act(async () => s.pending[1]!.resolve({ t: "done" }));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  expect(document.activeElement).toBe(button);
});

it("moves focus to an enabled control beside the card when the editor list empties under the focused select", () => {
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
  await act(async () => s.pending[0]!.resolve({ t: "done" }));
  expect(screen.getByTestId("machine-editor-opened").getAttribute("role")).toBeNull();
});

it("in project mode lists only the machine's projects, never home, and hides when the project list is empty", async () => {
  const s = stand(["vscode", "zed"], { projects: [] });
  const { rerender } = render(s.panel());
  expect(screen.queryByTestId("machine-editor")).toBeNull();

  s.state.projects = PROJECTS;
  rerender(s.panel());
  const card = screen.getByTestId("machine-editor");
  expect(card.textContent).toContain(m.editor.projectHelp("Studio Mac"));
  const picker = screen.getByTestId("machine-editor-project") as HTMLSelectElement;
  expect([...picker.options].map((o) => [o.value, o.textContent])).toEqual([
    ["p-site", "Studio website"],
    ["p-till", "Checkout till"],
  ]);
  expect(card.textContent).not.toContain(m.terminalHome);

  // Opens the first listed project by default, then another once picked.
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  expect(s.remote.openInEditor).toHaveBeenLastCalledWith({ project: "p-site" }, "vscode");
  await act(async () => s.pending[0]!.resolve({ t: "done" }));
  expect(screen.getByTestId("machine-editor-opened").textContent).toBe(m.editor.opened("VS Code", "Studio Mac"));

  // Switching project clears the previous Opened confirmation immediately.
  fireEvent.change(picker, { target: { value: "p-till" } });
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  fireEvent.change(screen.getByTestId("machine-editor-pick"), { target: { value: "zed" } });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  expect(s.remote.openInEditor).toHaveBeenLastCalledWith({ project: "p-till" }, "zed");
  await act(async () => s.pending[1]!.resolve({ t: "done" }));
  expect(screen.getByTestId("machine-editor-opened").textContent).toBe(m.editor.opened("Zed", "Studio Mac"));
});

it("falls back to the first remaining project or editor when the picked one disappears, and moves focus if all projects go", async () => {
  const s = stand(["vscode", "zed"], {});
  const { rerender } = render(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  const projectSelect = screen.getByTestId("machine-editor-project") as HTMLSelectElement;
  const editorSelect = screen.getByTestId("machine-editor-pick") as HTMLSelectElement;
  fireEvent.change(projectSelect, { target: { value: "p-till" } });
  fireEvent.change(editorSelect, { target: { value: "zed" } });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  await act(async () => s.pending[0]!.resolve({ t: "done" }));
  expect(screen.getByTestId("machine-editor-opened")).toBeTruthy();

  // Removing the picked project falls back to the remaining listed project and hides the vanished project's Opened line.
  s.state.projects = [PROJECTS[0]!];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  expect(projectSelect.value).toBe("p-site");
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();

  // Restoring that project later neither jumps the picker back to it nor resurrects the stale Opened confirmation.
  s.state.projects = PROJECTS;
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  expect(projectSelect.value).toBe("p-site");
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();

  fireEvent.click(screen.getByTestId("machine-editor-open"));
  expect(s.remote.openInEditor).toHaveBeenLastCalledWith({ project: "p-site" }, "zed");
  await act(async () => s.pending[1]!.resolve({ t: "done" }));
  expect(screen.getByTestId("machine-editor-opened")).toBeTruthy();

  // Removing a different, unselected project keeps the current Opened line intact.
  s.state.projects = [PROJECTS[0]!];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  expect(screen.getByTestId("machine-editor-opened").textContent).toBe(m.editor.opened("Zed", "Studio Mac"));
  s.state.projects = PROJECTS;
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  expect(screen.getByTestId("machine-editor-opened").textContent).toBe(m.editor.opened("Zed", "Studio Mac"));

  // Removing the picked editor falls back to the remaining editor, and restoring it never resurrects the old pick or Opened line.
  s.state.editors = ["vscode"];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  expect(editorSelect.value).toBe("vscode");
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  s.state.editors = ["vscode", "zed"];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  expect(editorSelect.value).toBe("vscode");
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();

  // An in-flight opening for a project that vanishes and then returns is invalidated and never writes a late Opened line.
  fireEvent.change(projectSelect, { target: { value: "p-till" } });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  s.state.projects = [PROJECTS[0]!];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  s.state.projects = PROJECTS;
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  await act(async () => s.pending[2]!.resolve({ t: "done" }));
  expect(projectSelect.value).toBe("p-site");
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();

  // Hiding the card while an opening is in flight also invalidates it before the card comes back.
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  s.state.editors = [];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  s.state.editors = ["vscode", "zed"];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  await act(async () => s.pending[3]!.resolve({ t: "done" }));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();

  // Emptying the project list while the project picker is focused hides the card and moves focus beside it.
  const currentProjectSelect = screen.getByTestId("machine-editor-project") as HTMLSelectElement;
  currentProjectSelect.focus();
  expect(document.activeElement).toBe(currentProjectSelect);
  s.state.projects = [];
  rerender(<div><button type="button" data-testid="beside">Beside</button>{s.panel()}</div>);
  expect(screen.queryByTestId("machine-editor")).toBeNull();
  expect(document.activeElement).toBe(screen.getByTestId("beside"));
});

it("returns focus to Open when a machine switch drops a pending opening and the card stays", async () => {
  const first = stand(["vscode", "zed"], { projects: PROJECTS });
  const second = stand(["vscode", "zed"], { projects: PROJECTS });
  const { rerender } = render(<MachineEditorPanel m={m} remote={first.remote as unknown as MacRemote} name="First Mac" />);
  const button = screen.getByTestId("machine-editor-open") as HTMLButtonElement;
  button.focus();
  fireEvent.submit(button.closest("form")!);
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor"));
  first.state.busy = true;
  rerender(<MachineEditorPanel m={m} remote={first.remote as unknown as MacRemote} name="First Mac" />);
  // The second machine lists the same project and editor ids, so the card stays; the first machine's answer is now ignored.
  rerender(<MachineEditorPanel m={m} remote={second.remote as unknown as MacRemote} name="Second Mac" />);
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor-open"));
  await act(async () => first.pending[0]!.resolve({ t: "done" }));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor-open"));
});

it("keeps a focus recovery already pending when the machine switches before busy clears", async () => {
  const first = stand(["vscode", "zed"], { projects: PROJECTS });
  const second = stand(["vscode", "zed"], { projects: PROJECTS });
  const view = (s: typeof first, name: string) => <MachineEditorPanel m={m} remote={s.remote as unknown as MacRemote} name={name} />;
  const { rerender } = render(view(first, "First Mac"));
  fireEvent.change(screen.getByTestId("machine-editor-project"), { target: { value: "p-till" } });
  const button = screen.getByTestId("machine-editor-open") as HTMLButtonElement;
  button.focus();
  fireEvent.submit(button.closest("form")!);
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor"));
  // The project is removed while busy holds: the opening is dropped and recovery is scheduled.
  first.state.busy = true;
  first.state.projects = [PROJECTS[0]!];
  rerender(view(first, "First Mac"));
  // The machine switches before busy clears, with no opening pending: the scheduled recovery must survive.
  second.state.busy = true;
  rerender(view(second, "Second Mac"));
  second.state.busy = false;
  rerender(view(second, "Second Mac"));
  expect(document.activeElement).toBe(screen.getByTestId("machine-editor-open"));
  await act(async () => first.pending[0]!.resolve({ t: "done" }));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
});

it("drops a late answer when switching machines without remounting or unmounting, and resets picks to the new machine", async () => {
  const first = stand(["vscode", "zed"], { projects: PROJECTS });
  const second = stand(["cursor"], { projects: [{ id: "p-other", name: "Other project", identity: null }] });
  const { rerender, unmount } = render(<MachineEditorPanel m={m} remote={first.remote as unknown as MacRemote} name="First Mac" />);
  fireEvent.change(screen.getByTestId("machine-editor-project"), { target: { value: "p-till" } });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  rerender(<MachineEditorPanel m={m} remote={second.remote as unknown as MacRemote} name="Second Mac" />);
  await act(async () => first.pending[0]!.resolve({ t: "done" }));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();
  expect((screen.getByTestId("machine-editor-project") as HTMLSelectElement).value).toBe("p-other");
  expect((screen.getByTestId("machine-editor-pick") as HTMLSelectElement).value).toBe("cursor");

  // Unmounting while an opening is in flight drops the late answer cleanly.
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  unmount();
  await act(async () => second.pending[0]!.resolve({ t: "done" }));
  expect(screen.queryByTestId("machine-editor")).toBeNull();
});

it("keeps the project and editor picks across a refresh of the same machine that blanks its lists", async () => {
  const s = stand(["vscode", "zed"], { projects: PROJECTS });
  const { rerender } = render(s.panel());
  fireEvent.change(screen.getByTestId("machine-editor-project"), { target: { value: "p-till" } });
  fireEvent.change(screen.getByTestId("machine-editor-pick"), { target: { value: "zed" } });
  // A reconnect blanks the lists before the machine answers again; the card goes and comes back with new elements.
  const lists = { projects: s.state.projects, editors: s.state.editors };
  s.state.projects = [];
  s.state.editors = [];
  rerender(s.panel());
  expect(screen.queryByTestId("machine-editor")).toBeNull();
  s.state.projects = lists.projects;
  s.state.editors = lists.editors;
  rerender(s.panel());
  expect((screen.getByTestId("machine-editor-project") as HTMLSelectElement).value).toBe("p-till");
  expect((screen.getByTestId("machine-editor-pick") as HTMLSelectElement).value).toBe("zed");
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  expect(s.remote.openInEditor).toHaveBeenCalledWith({ project: "p-till" }, "zed");
});

it("on MacTab shows the project picker on the machine overview and only the lane card inside an open coding chat", async () => {
  const sent: Message[] = [];
  let refuseProject = false;
  const grant: Grant = { level: "work", terminal: true, manage: false };
  const vault = memoryVault();
  await vault.save({
    hostId: "H".repeat(43),
    deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D",
    k: await importSharedSecret(new Uint8Array(32)),
    doorToken: new Uint8Array(32),
    credentialId: new Uint8Array(16),
    rpId: "localhost",
    pairedAt: Date.now(),
  });
  const backend: MacBackend = {
    vault,
    relay: async () => "on",
    timers: systemTimers,
    now: Date.now,
    pair: async () => ({ ok: false, why: "bad_link" }),
    passkeys: {
      available: true,
      create: async () => { throw new Error("not pairing"); },
      get: async () => ({
        credentialId: new Uint8Array(16),
        clientDataJSON: new Uint8Array(),
        authenticatorData: new Uint8Array(),
        signature: new Uint8Array(),
      }),
    },
    connect: async () => {
      const link: MacLink = {
        onEvent: null,
        onEnd: null,
        close() {},
        request: async (request) => {
          sent.push(request);
          if (request.t === "status") {
            return {
              t: "status",
              grant,
              binding: "tab-test",
              requests: ["status", "list", "open", "projects", "editor_open"],
              status: { name: "Studio Mac", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [], editors: ["vscode", "zed"] },
            };
          }
          if (request.t === "projects") return { t: "projects", projects: PROJECTS };
          if (request.t === "list") {
            return {
              t: "chats",
              chats: [
                { chat: "agent:fix-cart", title: "Fix cart total", state: "done", updatedAt: Math.floor(Date.now() / 1000) },
                { chat: "site", title: "Studio notes", state: "done", updatedAt: Math.floor(Date.now() / 1000) },
              ],
            };
          }
          if (request.t === "open") {
            const chat = String(request.chat);
            return {
              t: "chat",
              cursor: 1,
              view: { chat, title: chat === "agent:fix-cart" ? "Fix cart total" : "Studio notes", state: "done", step: null, messages: [], asks: [] },
            };
          }
          if (request.t === "editor_open") {
            if (refuseProject) return { t: "refused", reason: "no_project" };
            if (!request.passkey) {
              const payload = "chat" in request ? { chat: request.chat, editor: request.editor } : { project: request.project, editor: request.editor };
              return {
                t: "challenge",
                binding: "tab-test",
                revision: 1,
                nonce: toBase64Url(new Uint8Array(32).fill(5)),
                expiresAt: Date.now() + 60_000,
                option: await answerOption(JSON.stringify(["editor_open", payload])),
              };
            }
            return { t: "done" };
          }
          return { t: "done" };
        },
      };
      return { ok: true, link };
    },
  };

  render(<MacTab s={en} backend={backend} scanner={{ available: false, scan: async () => null }} />);
  await screen.findByLabelText(m.editor.project);
  expect(screen.getByLabelText(m.editor.editor)).toBe(screen.getByTestId("machine-editor-pick"));
  expect(screen.getAllByTestId("machine-editor")).toHaveLength(1);
  // A reconnect on a slow runner blanks the lists and replaces the card's selects, so the pick is made on the element that is
  // there now, and again until the card holds it (the pick itself survives a refresh: see the panel test above).
  await waitFor(() => {
    fireEvent.change(screen.getByLabelText(m.editor.project), { target: { value: "p-till" } });
    fireEvent.change(screen.getByTestId("machine-editor-pick"), { target: { value: "zed" } });
    expect((screen.getByLabelText(m.editor.project) as HTMLSelectElement).value).toBe("p-till");
    expect((screen.getByTestId("machine-editor-pick") as HTMLSelectElement).value).toBe("zed");
  });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  await waitFor(() => expect(screen.getByTestId("machine-editor-opened").textContent).toBe(m.editor.opened("Zed", "Studio Mac")));
  expect(screen.getByRole("status").textContent).toBe(m.actionDone);
  const signed = sent.find((r) => r.t === "editor_open" && "passkey" in r);
  expect(signed).toMatchObject({ t: "editor_open", project: "p-till", editor: "zed" });
  expect("chat" in (signed ?? {})).toBe(false);

  // Refusal surfaces through OperationNote and never says Opened.
  refuseProject = true;
  fireEvent.change(screen.getByLabelText(m.editor.project), { target: { value: "p-site" } });
  fireEvent.click(screen.getByTestId("machine-editor-open"));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe(m.notes.no_project));
  expect(screen.queryByTestId("machine-editor-opened")).toBeNull();

  // Opening a coding chat shows only its lane card (no duplicate editor card and no project picker).
  refuseProject = false;
  fireEvent.click(screen.getByRole("button", { name: /Fix cart total/ }));
  await waitFor(() => expect(screen.queryByTestId("machine-editor-project")).toBeNull());
  expect(screen.getAllByTestId("machine-editor")).toHaveLength(1);
  expect(screen.getByTestId("machine-editor").textContent).toContain(m.editor.help("Studio Mac"));

  // Going back to All chats restores the project-picker card on the machine overview.
  fireEvent.click(screen.getByRole("button", { name: m.allChats }));
  expect(await screen.findByTestId("machine-editor-project")).toBeTruthy();
  expect(screen.getAllByTestId("machine-editor")).toHaveLength(1);

  // Opening a non-coding chat hides the machine overview's project card and shows no lane card either.
  fireEvent.click(screen.getByRole("button", { name: /Studio notes/ }));
  await waitFor(() => expect(screen.queryByTestId("machine-editor")).toBeNull());
});
