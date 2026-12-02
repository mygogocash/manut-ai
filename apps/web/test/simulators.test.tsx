// A machine's phone simulators on the phone (item 110, docs/phone-simulators.md): offered only with Work, listed once the
// person opens the card, Start and Shut down through the machine, a screen on 108g's picture screen with control only for
// an Android device, and no Erase anywhere.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MachinePreview, type MacRemote, type SimListing } from "@manut/machine-client";
import { MachineSimulatorsPanel } from "../src/app/mac/Simulators";
import { en } from "../src/app/strings";

const m = en.mac;
const ID = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
const IPHONE = "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
const PIXEL = "android:Pixel_Test_API_36";
const LISTING: SimListing = { ios: "ready", android: "ready", devices: [
  { id: IPHONE, name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "on" },
  { id: PIXEL, name: "Pixel_Test_API_36", platform: "android", system: "Android", state: "off" },
] };

beforeEach(() => {
  vi.stubGlobal("URL", class extends URL {
    static override createObjectURL() { return "blob:sim"; }
    static override revokeObjectURL() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function stand(listing: SimListing | null = LISTING) {
  const state = { allowed: true };
  const preview = new MachinePreview(ID, async () => ({ t: "done" }));
  vi.spyOn(preview, "nextPicture").mockResolvedValue(new Blob(["picture"], { type: "image/png" }));
  const remote = {
    may: (name: string) => state.allowed && name === "sim_list",
    get view() { return { phase: "paired", operation: { busy: false, confirm: null } }; },
    listSimulators: vi.fn(async () => listing),
    powerSimulator: vi.fn(async () => ({ t: "done" })),
    openSimulator: vi.fn(async () => preview),
  } as unknown as MacRemote & { listSimulators: ReturnType<typeof vi.fn>; powerSimulator: ReturnType<typeof vi.fn>; openSimulator: ReturnType<typeof vi.fn> };
  return { state, remote, preview };
}

it("is offered only with Work on a machine that has simulators to offer, and asks nothing until opened", () => {
  const s = stand();
  s.state.allowed = false;
  const { container } = render(<MachineSimulatorsPanel m={m} remote={s.remote} />);
  expect(container.innerHTML).toBe("");
  cleanup();
  s.state.allowed = true;
  render(<MachineSimulatorsPanel m={m} remote={s.remote} />);
  expect(screen.getByRole("heading", { name: m.sims.title })).toBeTruthy();
  expect(s.remote.listSimulators).not.toHaveBeenCalled();
});

it("lists the machine's simulators with Start, Show and Shut down by state, and never Erase", async () => {
  const s = stand();
  render(<MachineSimulatorsPanel m={m} remote={s.remote} />);
  fireEvent.click(screen.getByRole("button", { name: m.sims.open }));
  const rows = await screen.findAllByTestId("machine-simulator");
  expect(rows).toHaveLength(2);
  expect(rows[0]!.textContent).toContain("iPhone 18 Pro");
  expect(rows[0]!.querySelectorAll("button")).toHaveLength(2);
  expect(rows[1]!.textContent).toContain(m.sims.start);
  expect(document.body.textContent?.toLowerCase()).not.toContain("erase");
  fireEvent.click(screen.getByRole("button", { name: m.sims.start }));
  await waitFor(() => expect(s.remote.powerSimulator).toHaveBeenCalledWith(PIXEL, "boot"));
  fireEvent.click(screen.getByRole("button", { name: m.sims.stop }));
  await waitFor(() => expect(s.remote.powerSimulator).toHaveBeenLastCalledWith(IPHONE, "shutdown"));
});

it("shows an iPhone simulator's screen as pictures only, with no Take control or typing", async () => {
  const s = stand();
  render(<MachineSimulatorsPanel m={m} remote={s.remote} />);
  fireEvent.click(screen.getByRole("button", { name: m.sims.open }));
  fireEvent.click(await screen.findByRole("button", { name: m.sims.show }));
  await waitFor(() => expect(s.remote.openSimulator).toHaveBeenCalledWith(IPHONE));
  expect(await screen.findByRole("img")).toBeTruthy();
  expect(screen.getByText(m.sims.screenOnly)).toBeTruthy();
  expect(screen.queryByRole("button", { name: m.preview.take })).toBeNull();
  expect(screen.queryByLabelText(m.preview.text)).toBeNull();
});

it("offers Take control and typing on an Android device's screen", async () => {
  const s = stand({ ...LISTING, devices: [{ ...LISTING.devices[1]!, state: "on" }] });
  render(<MachineSimulatorsPanel m={m} remote={s.remote} />);
  fireEvent.click(screen.getByRole("button", { name: m.sims.open }));
  fireEvent.click(await screen.findByRole("button", { name: m.sims.show }));
  await waitFor(() => expect(s.remote.openSimulator).toHaveBeenCalledWith(PIXEL));
  expect(await screen.findByRole("button", { name: m.preview.take })).toBeTruthy();
  expect(screen.getByLabelText(m.preview.text)).toBeTruthy();
  expect(screen.queryByText(m.sims.screenOnly)).toBeNull();
  // Thai cannot be typed into the device, so the phone says so and sends nothing, rather than leave the machine to refuse it.
  const text = vi.spyOn(s.preview, "text");
  fireEvent.change(screen.getByLabelText(m.preview.text), { target: { value: "สวัสดี" } });
  fireEvent.submit(screen.getByLabelText(m.preview.text).closest("form")!);
  expect(await screen.findByText(m.sims.ascii)).toBeTruthy();
  expect(text).not.toHaveBeenCalled();
  // More than seven %s is more than one typing into the device takes (item 110a): said by its own words, and nothing is sent.
  fireEvent.change(screen.getByLabelText(m.preview.text), { target: { value: "100%sure ".repeat(8) } });
  fireEvent.submit(screen.getByLabelText(m.preview.text).closest("form")!);
  expect(await screen.findByText(m.sims.tooLong)).toBeTruthy();
  expect(screen.queryByText(m.sims.ascii)).toBeNull();
  expect(text).not.toHaveBeenCalled();
});

it("says plainly when the machine has no simulators, or did not list them", async () => {
  const none = stand({ ios: "missing", android: "missing", devices: [] });
  render(<MachineSimulatorsPanel m={m} remote={none.remote} />);
  fireEvent.click(screen.getByRole("button", { name: m.sims.open }));
  expect(await screen.findByText(m.sims.none)).toBeTruthy();
  cleanup();
  const failed = stand(null);
  render(<MachineSimulatorsPanel m={m} remote={failed.remote} />);
  fireEvent.click(screen.getByRole("button", { name: m.sims.open }));
  expect(await screen.findByText(m.sims.failed)).toBeTruthy();
  await act(async () => {});
});
