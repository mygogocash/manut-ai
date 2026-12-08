// Item 240's spikes (docs/ios-design.md, "If the owner says yes: the first steps"), run inside the iOS web view that
// Tauri 2 gives the app. Each check answers one question the design left marked *spike*, with the channel's own code
// rather than a copy of it, so a pass here means the code the app ships runs there:
//
// - Web Crypto's `crypto.subtle` is there, and the page's own scheme (`tauri://localhost`) counts as a secure context.
// - The channel's handshake: a whole pairing (the code's offer, the commit, the proofs, the four digits, the grant over
//   the pairing channel), then a session opened with K and records sealed and opened both ways, then one decision
//   answered with a passkey laid out as WebAuthn lays one out, which the Mac's side checks. The Mac's side is the
//   channel package's own (`macPairing`, `acceptSession`, `DecisionChallenges`), in the page, as a pretend Mac.
// - The shared client (`@manut/machine-client`) against Practice mode's pretend Mac (packages/mobile-ui/src/mac/practice.ts):
//   pair, see the chats, open one, Allow once with the pretend passkey, and see the ask settle.
//
// The same checks run in Node under vitest (test/spike.test.ts), so a failure in the web view is the platform's and not
// the check's. `spike/main.ts` runs them in the app and reports each result to the shell (src-tauri, feature `spike`).
import {
  type Bytes,
  DecisionChallenges,
  type StoredPasskey,
  acceptSession,
  decisionChallenge,
  decodePairingGrant,
  encodePairingGrant,
  importSharedSecret,
  macPairing,
  newPairingGrant,
  newPairingOffer,
  pairingLink,
  readPairingLink,
  startPairing,
  startSession,
  toBase64Url,
} from "@manut/remote-channel";
import { Machines, systemTimers, type MacRemote, type MacView, type Timers } from "@manut/machine-client";
import { practiceBackend } from "@manut/mobile-ui";

export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

// Copied into this page's own Uint8Array: under jsdom (test/spike.test.ts) TextEncoder answers with another realm's,
// which the channel's `instanceof Uint8Array` checks on a decoded answer refuse as they should.
const enc = (text: string): Bytes => Uint8Array.from(new TextEncoder().encode(text)) as Bytes;
const dec = (bytes: Uint8Array | null): string | null => (bytes === null ? null : new TextDecoder().decode(bytes));

function cat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out as Bytes;
}

// A raw `r || s` signature as DER, as WebAuthn's ES256 answers are (the channel's test passkey, test/passkey.ts).
function derFromRaw(raw: Uint8Array): Bytes {
  const integer = (bytes: Uint8Array) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    let body = bytes.slice(start);
    if ((body[0] ?? 0) & 0x80) body = cat(Uint8Array.of(0), body);
    return cat(Uint8Array.of(0x02, body.length), body);
  };
  const body = cat(integer(raw.slice(0, 32)), integer(raw.slice(32, 64)));
  return cat(Uint8Array.of(0x30, body.length), body);
}

// A host id of the right form: base64url of a SHA-256 digest, 43 characters, as a Mac's is.
async function pretendHostId(): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", crypto.getRandomValues(new Uint8Array(32)))));
}

// The secure context and Web Crypto, as the page sees them.
async function platform(): Promise<string> {
  const where = typeof location === "undefined" ? "no location" : location.origin;
  if (typeof window !== "undefined" && window.isSecureContext !== true) throw new Error(`isSecureContext is ${String(window.isSecureContext)} at ${where}`);
  if (typeof crypto === "undefined" || typeof crypto.subtle?.importKey !== "function") throw new Error(`no crypto.subtle at ${where}`);
  if (typeof crypto.randomUUID !== "function") throw new Error("no crypto.randomUUID");
  const secure = typeof window === "undefined" ? "no window" : `isSecureContext ${String(window.isSecureContext)}`;
  return `${where}, ${secure}, crypto.subtle and crypto.randomUUID present`;
}

// One whole pairing and one session, the phone's side against the channel package's own Mac side.
async function handshake(): Promise<{ detail: string; deviceId: string; phone: Awaited<ReturnType<typeof startSession>>; secret: Uint8Array; hostId: string }> {
  const hostId = await pretendHostId();
  const offer = newPairingOffer(hostId);
  // The phone reads the code from the link the Mac shows, as the Your Mac page does.
  const phoneOffer = readPairingLink(pairingLink("https://dev.manut.xyz/app/", offer));
  const now = Date.now();
  const mac = macPairing(offer, now);
  const started = await startPairing(phoneOffer);
  const key = await mac.receiveCommit(started.commit, now);
  const proof = await started.phone.receiveKey(key);
  const { confirm } = await mac.receiveProof(proof, now);
  const phone = await started.phone.receiveConfirm(confirm);
  if (!/^\d{4}$/.test(phone.checkCode)) throw new Error(`the check code is ${phone.checkCode}`);
  const macChannel = mac.allow(phone.checkCode, now);
  const grant = newPairingGrant();
  const kept = { deviceId: grant.deviceId, secret: grant.secret.slice(), doorToken: grant.doorToken.slice() };
  const frames = await macChannel.seal(encodePairingGrant(grant));
  let opened: Uint8Array | null = null;
  for (const frame of frames) opened = (await phone.channel.open(frame)) ?? opened;
  if (!opened) throw new Error("the grant did not open on the phone");
  const received = decodePairingGrant(opened);
  if (received.deviceId !== kept.deviceId) throw new Error("the grant's device id changed on the way");
  const session = await startSession({ hostId, deviceId: received.deviceId, secret: received.secret });
  return { detail: `four digits ${phone.checkCode.replace(/\d/g, "#")}, grant for device ${received.deviceId.slice(0, 8)}`, deviceId: received.deviceId, phone: session, secret: kept.secret, hostId };
}

async function sessionRecords(made: Awaited<ReturnType<typeof handshake>>): Promise<string> {
  const accepted = await acceptSession(made.phone.hello, { hostId: made.hostId, secretFor: () => made.secret });
  const { finish, channel: phone } = await made.phone.phone.receiveWelcome(accepted.welcome);
  const mac = await accepted.mac.receiveFinish(finish);
  // A long record, split into frames that fit the relay, both ways.
  const long = "รายการ ".repeat(4_000);
  let atMac: string | null = null;
  for (const frame of await phone.seal(enc(long))) atMac = dec(await mac.open(frame)) ?? atMac;
  let atPhone: string | null = null;
  for (const frame of await mac.seal(enc("{\"t\":\"chats\"}"))) atPhone = dec(await phone.open(frame)) ?? atPhone;
  if (atMac !== long || atPhone !== "{\"t\":\"chats\"}") throw new Error("a record did not arrive whole");
  // K as the vault keeps it: a key that cannot be read back.
  const k = await importSharedSecret(made.secret);
  if (k.extractable) throw new Error("K came back extractable");
  let readBack = false;
  try {
    await crypto.subtle.exportKey("raw", k);
    readBack = true;
  } catch {
    readBack = false;
  }
  if (readBack) throw new Error("K could be exported");
  return `session opened with K, ${long.length} characters to the Mac and a reply back, K not extractable`;
}

// One decision: the Mac issues a challenge bound to this device and choice, the phone recomputes it and answers with a
// passkey's assertion laid out as WebAuthn Level 3 does (ES256 over authenticatorData || SHA-256(clientDataJSON)), and the
// Mac's side checks it with the verifier it uses for any passkey.
async function decision(deviceId: string): Promise<string> {
  const rp = { id: "dev.manut.xyz", origin: "https://dev.manut.xyz" };
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const passkey: StoredPasskey = { credentialId: new Uint8Array(16).fill(0xc1), publicKey: new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)), signCount: 0 };
  const challenges = new DecisionChallenges();
  const binding = { deviceId, requestId: "broadcast", revision: 1, optionId: "once" };
  const issued = await challenges.issue(binding, Date.now());
  const mine = await decisionChallenge(issued.nonce, binding);
  if (toBase64Url(mine) !== toBase64Url(issued.challenge)) throw new Error("the phone's challenge is not the Mac's");
  const clientDataJSON = enc(JSON.stringify({ type: "webauthn.get", challenge: toBase64Url(mine), origin: rp.origin, crossOrigin: false }));
  const authenticatorData = cat(new Uint8Array(await crypto.subtle.digest("SHA-256", enc(rp.id))), Uint8Array.of(0x05), new Uint8Array(4));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataJSON));
  const signature = derFromRaw(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, cat(authenticatorData, hash))));
  const result = await challenges.verify(
    { challengeId: issued.id, requestId: binding.requestId, revision: binding.revision, optionId: binding.optionId, credentialId: passkey.credentialId, clientDataJSON, authenticatorData, signature },
    { deviceId, passkey, rp, now: Date.now() },
  );
  if (!result.ok) throw new Error(`the Mac refused the answer: ${result.refused}`);
  return "challenge recomputed by the phone, ES256 assertion checked by the Mac's verifier";
}

// The parts of a view that say where a flow stands, for a timeout's message: never the digits or a chat's words.
function where(view: MacView): string {
  if (view.phase === "pairing") return `pairing, step ${view.step.step}`;
  if (view.phase === "paired") return `paired, link ${view.link}, ${view.chats?.length ?? "no"} chats, open ${view.open?.view.chat ?? "none"}`;
  return view.phase;
}

// Waits until `ready` holds for the remote's view, checking whenever it changes, or fails after `ms` naming what it
// waited for and where the view stood.
function until(remote: MacRemote, ready: (view: MacView) => boolean, waitingFor: string, ms = 8_000): Promise<MacView> {
  return new Promise((resolve, reject) => {
    let off = () => {};
    const timer = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for ${waitingFor}; the view was ${where(remote.view)}`));
    }, ms);
    const look = () => {
      const view = remote.view;
      if (!ready(view)) return;
      clearTimeout(timer);
      off();
      resolve(view);
    };
    off = remote.subscribe(look);
    look();
  });
}

// The shared client the Your Mac pages are drawn from, against Practice mode's pretend Mac. `practiceTimers` lets Node
// unit tests eliminate the pretend Mac's simulated delays while keeping real `systemTimers` for `Machines` and for iOS runs.
async function practice(practiceTimers?: Timers): Promise<string> {
  const pretend = practiceBackend(practiceTimers ? { relay: "on", timers: practiceTimers } : { relay: "on" });
  const backend = practiceTimers ? { ...pretend, timers: systemTimers } : pretend;
  const machines = new Machines(backend);
  try {
    await machines.start();
    const pairing = machines.current;
    if (!pairing) throw new Error("no pairing was offered");
    // The pairing remote opens on its own after `start` returns (it reads the relay and the vault first), and `pair`
    // does nothing until the code form shows, as a person can only type a code into the form.
    await until(pairing, (v) => v.phase === "unpaired", "the code form");
    void pairing.pair("any text pairs in practice");
    await until(pairing, (v) => v.phase === "pairing" && v.step.step === "digits", "the four digits");
    pretend.typeDigits();
    const passkey = await until(pairing, (v) => v.phase === "pairing" && v.step.step === "passkey", "the passkey step");
    if (passkey.phase === "pairing" && passkey.step.step === "passkey") passkey.step.make();
    await until(pairing, (v) => v.phase === "paired" && v.link === "live" && (v.chats?.length ?? 0) > 0, "a live link with chats");
    const remote = machines.current;
    if (!remote) throw new Error("the paired Mac is not selected");
    await remote.openChat("launch");
    await until(remote, (v) => v.phase === "paired" && v.open?.view.chat === "launch", "the chat to open");
    await remote.allowOnce("broadcast");
    const settled = await until(remote, (v) => v.phase === "paired" && v.open?.view.asks.find((a) => a.id === "broadcast")?.open === false, "the ask to settle");
    const ask = settled.phase === "paired" ? settled.open?.view.asks.find((a) => a.id === "broadcast") : undefined;
    if (ask?.outcome !== "allowed") throw new Error(`the ask settled as ${String(ask?.outcome)}`);
    const chats = settled.phase === "paired" ? settled.chats?.length ?? 0 : 0;
    return `paired with the pretend Mac, ${chats} chats, Allow once settled as allowed`;
  } finally {
    machines.dispose();
  }
}

export async function runChecks(options?: { practiceTimers?: Timers }): Promise<Check[]> {
  const checks: Check[] = [];
  const check = async <T>(name: string, run: () => Promise<T>, detail: (value: T) => string): Promise<T | null> => {
    try {
      const value = await run();
      checks.push({ name, ok: true, detail: detail(value) });
      return value;
    } catch (error) {
      checks.push({ name, ok: false, detail: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
      return null;
    }
  };
  await check("secure context and Web Crypto", platform, (d) => d);
  const made = await check("pairing handshake", handshake, (m) => m.detail);
  if (made) {
    await check("session and records", () => sessionRecords(made), (d) => d);
    await check("decision with a passkey's answer", () => decision(made.deviceId), (d) => d);
  }
  await check("practice mode's pretend Mac", () => practice(options?.practiceTimers), (d) => d);
  return checks;
}
