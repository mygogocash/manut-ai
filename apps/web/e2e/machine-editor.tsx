// The phone engines drive the real Your Mac tab, shared client and editor card, with no relay, real passkey or machine.
import "@manut/ui-kit/app.css";
import "../src/app.css";
import "../../../packages/mobile-ui/src/mac/machines.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { answerOption, importSharedSecret, toBase64Url, type Grant, type RemoteEditorId } from "@manut/remote-channel";
import { PasskeyCancelled, memoryVault, systemTimers, type MacBackend, type MacLink, type Message } from "@manut/machine-client";
import { MacTab, appEn as en } from "@manut/mobile-ui";
import { OWNER_MAIN } from "../src/ui/owner";

export interface Probe {
  sent: Message[];
  signed: number;
  narrow(): void;
}

const state = new URLSearchParams(location.search).get("state");
const probe: Probe = {
  sent: [],
  signed: 0,
  narrow: () => {
    grant = { ...grant, terminal: false };
    editors = [];
    link.onEvent?.(status());
  },
};
(window as unknown as { __editor: Probe }).__editor = probe;

let grant: Grant = { level: state === "watch" ? "watch" : "work", terminal: state !== "denied" && state !== "watch", manage: false };
let editors: RemoteEditorId[] = grant.terminal ? ["vscode", "zed"] : [];
let link!: MacLink;
const projects = state === "empty"
  ? []
  : [
      { id: "p-site", name: "Studio website", identity: null },
      { id: "p-till", name: "A long listed project name for narrow phones and web views", identity: null },
    ];
const status = () => ({
  t: "status",
  grant,
  binding: "phone-editor-test",
  requests: ["status", "list", "open", "projects", "editor_open"],
  status: { name: "Practice Mini", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [], ...(editors.length ? { editors } : {}) },
});

const vault = memoryVault();
await vault.save({
  hostId: "H".repeat(43),
  deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D",
  k: await importSharedSecret(new Uint8Array(32)),
  doorToken: new Uint8Array(32),
  credentialId: new Uint8Array(16),
  rpId: location.hostname,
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
    get: async () => {
      probe.signed++;
      if (state === "confirm" && probe.signed === 1) throw new PasskeyCancelled();
      return { credentialId: new Uint8Array(16), clientDataJSON: new Uint8Array(), authenticatorData: new Uint8Array(), signature: new Uint8Array() };
    },
  },
  connect: async () => {
    link = {
      onEvent: null,
      onEnd: null,
      close() {},
      request: async (request) => {
        probe.sent.push(request);
        if (request.t === "status") return status();
        if (request.t === "projects") return { t: "projects", projects };
        if (request.t === "list") {
          return {
            t: "chats",
            chats: [{ chat: "agent:fix-cart", title: "Fix cart total", state: "done", updatedAt: Math.floor(Date.now() / 1000) }],
          };
        }
        if (request.t === "open") {
          return {
            t: "chat",
            cursor: 1,
            view: { chat: "agent:fix-cart", title: "Fix cart total", state: "done", step: null, messages: [], asks: [] },
          };
        }
        if (request.t === "editor_open") {
          if (state === "refused") return { t: "refused", reason: "no_project" };
          if (!request.passkey) {
            const payload = "chat" in request ? { chat: request.chat, editor: request.editor } : { project: request.project, editor: request.editor };
            return {
              t: "challenge",
              binding: "phone-editor-test",
              revision: 1,
              nonce: toBase64Url(new Uint8Array(32).fill(7)),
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <main className="main" style={{ ...OWNER_MAIN, margin: "auto" }}>
      <MacTab s={en} backend={backend} scanner={{ available: false, scan: async () => null }} />
    </main>
  </StrictMode>,
);
