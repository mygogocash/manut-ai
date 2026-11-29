import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { MacTab } from "../src/app/mac/MacTab";
import type { MacBackend } from "../src/app/mac/remote";
import type { Message } from "../src/app/mac/session";
import { memoryVault } from "../src/app/mac/vault";
import { en as s } from "../src/app/strings";
import { ManualClock, StandInPasskeys } from "./macKit";
const m = s.mac;
async function setup(delayed = false) {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys();
  for (const hostId of ["one", "two"]) await vault.save({ hostId, deviceId: crypto.randomUUID().toUpperCase(), k: await importSharedSecret(new Uint8Array(32)), doorToken: new Uint8Array(32), credentialId: passkeys.credentialId, rpId: "phone.manut.test", pairedAt: 0 });
  let release: () => void = () => {};
  const ready = delayed ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve();
  const grant: Grant = { level: "work", terminal: false, manage: false };
  const backend: MacBackend = { vault, passkeys, timers: clock, now: () => clock.now, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async (mac) => ({ ok: true, link: {
    onEvent: null, onEnd: null, close: () => {}, request: async (request) => {
      switch (request.t) {
        case "status": return { t: "status", grant, binding: "binding", requests: ["status", "list", "open", "projects", "start", "send", "picture", "revoke"], status: { name: mac.hostId, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [{ id: "claude", name: "Claude", ready: true }] } };
        case "projects": await ready; return { t: "projects", projects: [{ id: "p", name: "Shop", identity: null }] };
        case "list": return { t: "chats", chats: [{ chat: "agent:same", title: "Same chat", state: "done", updatedAt: 1 }] };
        case "open": return { t: "chat", cursor: { journal: "j", seq: 0 }, view: { chat: "agent:same", title: "Same chat", state: "done", step: null, messages: [{ id: "same", role: "assistant", text: mac.hostId, ts: 1, pictures: [{ index: 0, name: "same.png" }] }], asks: [] } };
        case "picture": return { t: "picture", picture: { mime: "image/png", total: 8, offset: 0, data: toBase64Url(new Uint8Array(8).fill(mac.hostId === "one" ? 1 : 2)) } };
        default: return { t: "done" };
      }
    },
  } }) };
  render(<MacTab s={s} backend={backend} scanner={{ available: false, scan: async () => null }} />);
  await screen.findByRole("button", { name: m.newThread });
  return { clock, release, passkeys };
}
it("selects the first project when a delayed list arrives after opening New thread", async () => {
  const f = await setup(true);
  fireEvent.click(screen.getByRole("button", { name: m.newThread }));
  fireEvent.change(screen.getByLabelText(m.agent), { target: { value: "claude" } });
  expect(screen.getByTestId("machine-chip").textContent).toBe(m.noMachine);
  await act(async () => { f.release(); });
  await waitFor(() => expect(screen.getByTestId("machine-chip").textContent).toBe("Freest: one"));
  expect((screen.getByLabelText(m.project) as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("Shop");
});
it("switching hosts discards a picture, message draft and open confirmation even when their chat ids match", async () => {
  await setup();
  const create = vi.fn(() => "blob:stand-in-one"), revoke = vi.fn();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
  const list = screen.getByRole("complementary", { name: m.machineList });
  fireEvent.click(within(list).getByRole("button", { name: /^one/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Same chat/ }));
  fireEvent.click(await screen.findByRole("button", { name: m.showPicture("same.png") }));
  expect((await screen.findByRole("img", { name: "same.png" })).getAttribute("src")).toBe("blob:stand-in-one");
  fireEvent.change(screen.getByLabelText(m.messageLabel), { target: { value: "private draft for one" } });
  fireEvent.click(screen.getAllByRole("button", { name: m.forget }).at(-1)!);
  expect(screen.getByText(m.forgetBody)).toBeTruthy();
  fireEvent.click(within(list).getByRole("button", { name: /^two/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Same chat/ }));
  await screen.findByRole("button", { name: m.showPicture("same.png") });
  expect(screen.queryByRole("img", { name: "same.png" })).toBeNull();
  expect((screen.getByLabelText(m.messageLabel) as HTMLTextAreaElement).value).toBe("");
  expect(screen.queryByText(m.forgetBody)).toBeNull();
  expect(revoke).toHaveBeenCalledWith("blob:stand-in-one");
  vi.unstubAllGlobals();
});
