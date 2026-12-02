// The real encrypted host path, with a native-window stand-in. No window or permission prompt is created.
import { expect, it, vi } from "vitest";
import { decisionChallenge, fromBase64Url, toBase64Url } from "@manut/remote-channel";
import { MachineViews } from "./views";
import { ManualClock } from "./testkit/clock";
import { RP, macHarness, pairPhone, turnOn, waitFor } from "./testkit/harness";

it("carries only a raster across the encrypted channel and closes on narrowing, disconnect, unpair and switch", async () => {
  for (const end of ["level", "drop", "unpair", "off"] as const) {
    const clock = new ManualClock();
    const id = crypto.randomUUID();
    const host = { open: vi.fn(async () => ({ view: id })), picture: vi.fn(async () => ({ mime: "image/png", data: toBase64Url(Uint8Array.of(137,80,78,71,13,10,26,10)), width: 1, height: 1 })),
      control: vi.fn(async () => {}), input: vi.fn(async () => true), close: vi.fn(async () => {}) };
    const h = macHarness({ views: new MachineViews(host, clock, () => clock.now) });
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const device = phone.deviceId!;
    const session = await phone.connect();
    const open = { t: "view_open", port: 3000 };
    expect(await session.request(open)).toMatchObject({ t: "refused", reason: "level" });
    await h.remote.setLevel(device, "work");
    const c = await session.request(open);
    const signed = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: device, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const a = await phone.authenticator.get(RP, signed);
    const opened = await session.request({ ...open, passkey: { challengeId: c.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) } });
    expect(opened).toMatchObject({t:"done", view:expect.stringMatching(/^[0-9a-f-]{36}$/)});
    const view = opened.view;
    expect(host.open).toHaveBeenCalledWith({ port: 3000 });
    // Typing with no hold is refused across the real channel, as the machine's half refuses it, and nothing reaches the window.
    expect(await session.request({ t: "view_input", view, action: { kind: "text", text: "ignored" } })).toMatchObject({ t: "refused", reason: "not_taken" });
    expect(host.input).not.toHaveBeenCalled();
    expect(await session.request({ t: "view_input", view, action: { kind: "picture", frame: null, offset: 0 } })).toMatchObject({ t: "done", picture: { mime: "image/png", total: 8 } });
    if (end === "level") await h.remote.setLevel(device, "answer");
    if (end === "drop") session.close();
    if (end === "unpair") await h.remote.unpair(device);
    if (end === "off") h.remote.turnOff();
    await waitFor(() => host.close.mock.calls.length > 0);
    expect(host.close).toHaveBeenCalledWith(id);
    h.remote.turnOff();
  }
});
