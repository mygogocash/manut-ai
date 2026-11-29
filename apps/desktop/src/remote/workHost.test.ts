import { decisionChallenge, fromBase64Url, toBase64Url } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { macHarness, pairPhone, RP, turnOn, waitFor } from "./testkit/harness";
import { TestAuthenticator, type TestPhone } from "./testkit/phone";
import type { MachineWork } from "./work";

async function proof(phone: TestPhone, challenge: Record<string, unknown>) {
  const signed = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: phone.deviceId!, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
  const got = await phone.authenticator.get(RP, signed);
  return { challengeId: challenge.nonce, credentialId: toBase64Url(got.credentialId), clientDataJSON: toBase64Url(got.clientDataJSON), authenticatorData: toBase64Url(got.authenticatorData), signature: toBase64Url(got.signature) };
}

it("a revoke request uses Unpair immediately, closes the target, drops its challenges and refuses its next hello", async () => {
  const h = macHarness();
  await turnOn(h);
  const a = (await pairPhone(h, { authenticator: new TestAuthenticator(1) })).phone;
  const b = (await pairPhone(h, { authenticator: new TestAuthenticator(2) })).phone;
  const as = await a.connect(), bs = await b.connect();
  await bs.request({ t: "open", chat: "buddy" });
  await bs.request({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 });
  const request = { t: "revoke", device: b.deviceId };
  const challenge = await as.request(request);
  expect(challenge.t).toBe("challenge");
  expect(h.remote.snapshot().phones).toHaveLength(2);
  expect(await as.request({ ...request, passkey: await proof(a, challenge) })).toMatchObject({ t: "done" });
  expect(h.remote.snapshot().phones.map((p) => p.id)).toEqual([a.deviceId]);
  expect(h.remote.challenges.size).toBe(0);
  await bs.inbox.whenClosed();
  await expect(b.connect()).rejects.toThrow();
  expect(h.relay.fromMacText.some((m) => m.t === "revoke" && m.id === b.deviceId)).toBe(true);
  h.remote.turnOff();
});

it("Work travels over the existing encrypted channel and needs a fresh passkey on a second channel", async () => {
  const start = vi.fn<MachineWork["start"]>(async () => ({ ok: true, chat: "agent:s1" }));
  const work: MachineWork = { start, status: async () => ({ name: "Mini", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] }), projects: async () => [], send: async () => null, picture: async () => null };
  const h = macHarness({ work });
  await turnOn(h);
  const a = (await pairPhone(h)).phone;
  await h.remote.setLevel(a.deviceId!, "work");
  const session = await a.connect();
  const request = { t: "start", project: "p1", agent: "claude", title: "Receipt", message: "private-machine-work-marker" };
  const challenge = await session.request(request);
  expect(start).not.toHaveBeenCalled();
  expect(await session.request({ ...request, passkey: await proof(a, challenge) })).toMatchObject({ t: "done", chat: "agent:s1" });
  expect(await session.request(request)).toMatchObject({ t: "done" });
  const other = await a.connect();
  expect(await other.request(request)).toMatchObject({ t: "challenge" });
  session.close();
  await waitFor(() => h.remote.snapshot().phones[0].connected);
  const third = await a.connect();
  expect(await third.request(request)).toMatchObject({ t: "challenge" });
  expect(start).toHaveBeenCalledTimes(2);
  const bytes = h.relay.carried.flatMap((f) => f.data instanceof Uint8Array ? [...f.data] : [...new TextEncoder().encode(f.data)]);
  expect(new TextDecoder().decode(Uint8Array.from(bytes))).not.toContain(request.message);
  h.remote.turnOff();
});
