// The mobile chat screen (item 338) in a real browser engine at phone sizes: the shell's floating top over its one blur, and
// the real `ChatPage` over a stand-in Mac whose view the page sets from its address. Nothing here talks to a relay or writes
// anywhere. `?chat=companion` is Manut's own conversation (bubbled answers), `?chat=task` a coding lane (full-width answers,
// Stop and the composer); `?lang=th` fills the thread with Thai, as the practice replies are; `?link=down` puts the Mac away;
// `?send=fail` makes the Mac not answer a send; `?reads=1` is a Mac that lists `send_file` and acknowledges a read (item 343b): a
// message sent lands in the chat Queued, and a moment later its agent takes it and the chat says Seen.
import "@manut/ui-kit/app.css";
import "@manut/ui-kit/controls.css";
import "@manut/ui-kit/motion.css";
import type { ApprovalAsk, MacRemote, MacView, MessageView } from "@manut/machine-client";
import { MobileHostProvider, macEn, shellWordsOf, type MobileStrings } from "@manut/mobile-ui";
import { ChatTitle, MobileShell } from "@manut/mobile-ui/shell";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { phone as frameEn } from "../../desktop/src/i18n/en/phone";
import { ChatPage } from "../../../packages/mobile-ui/src/frame/ChatPage";

const params = new URLSearchParams(location.search);
const companion = params.get("chat") !== "task";
const thai = params.get("lang") === "th";
const down = params.get("link") === "down";
const fail = params.get("send") === "fail";
const reads = params.get("reads") === "1";
const practice = params.get("practice") === "1";
const chat = companion ? "buddy" : "agent:7";
const now = Date.parse("2026-12-05T03:00:00Z");
const sec = now / 1000;

document.documentElement.dataset.t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

const words = {
  en: {
    ask: "How did the weekend go? Did the new menu sell?",
    short: "Forty orders on Saturday, and the green curry sold out by two.",
    long: Array.from({ length: 16 }, (_, i) => `${i + 1}. A step of the plan for next week, with what it needs and who does it.`).join("\n"),
    title: "Launch the new menu at the weekend market stall",
  },
  th: {
    ask: "สุดสัปดาห์เป็นอย่างไรบ้าง เมนูใหม่ขายดีไหม",
    short: "วันเสาร์มีออเดอร์สี่สิบรายการ และแกงเขียวหวานหมดก่อนบ่ายสองโมง ขออภัยที่พัสดุล่าช้า",
    long: Array.from({ length: 16 }, (_, i) => `${i + 1}. ขั้นตอนของแผนสัปดาห์หน้า พร้อมสิ่งที่ต้องใช้และผู้รับผิดชอบ`).join("\n"),
    title: "เปิดตัวเมนูใหม่ที่ร้านตลาดนัดสุดสัปดาห์",
  },
}[thai ? "th" : "en"];

const messages: MessageView[] = [
  { id: "m1", role: "user", text: words.ask, ts: sec - 900 },
  { id: "m2", role: "assistant", text: words.short, ts: sec - 840 },
  { id: "m3", role: "assistant", text: words.long, ts: sec - 600 },
];
const ask: ApprovalAsk = { kind: "approval", id: "a1", revision: 1, open: true, ts: sec - 300, title: "Send a LINE broadcast", command: "line push --all", offers: ["once", "deny"] };

const view = {
  phase: "paired",
  link: down ? "down" : "live",
  down: down ? "lost" : null,
  confirmedAt: now - 120_000,
  cleared: false,
  forgotten: false,
  chats: [],
  listed: true,
  open: {
    view: { chat, title: words.title, state: companion ? "needs_you" : "working", step: null, messages, asks: [ask] },
    asks: new Map(),
    stopping: false,
    stopNote: null,
    loaded: true,
    current: true,
    asOf: now,
    slow: false,
  },
  chatGone: false,
  forgetting: false,
  notify: null,
  machine: null,
  projects: [],
  operation: { busy: false, note: null, confirm: null },
} as unknown as MacView;

/// The page draws again when the stand-in Mac's view changes, as the frame redraws on every change.
let redrawPage: () => void = () => undefined;
/// The stand-in Mac puts a message in the chat as its catch-up would: Queued at once, and Seen once its agent takes it.
function land(text: string, file: { name: string } | undefined) {
  const open = (remote.view as unknown as { open: { view: { messages: MessageView[] } } }).open;
  const id = `u${open.view.messages.length}`;
  const put = (m: MessageView) => { open.view = { ...open.view, messages: [...open.view.messages.filter((x) => x.id !== id), m] }; redrawPage(); };
  const base: MessageView = { id, role: "user", text, ts: Math.floor(Date.now() / 1000), ...(file ? { files: [{ name: file.name }] } : {}) };
  setTimeout(() => put({ ...base, queued: true }), 100);
  setTimeout(() => put({ ...base, seenAt: Date.now() }), 900);
}

const remote = {
  view,
  may: (name: string) => ["allow", "reply", "stop", "send", ...(reads ? ["send_file"] : [])].includes(name),
  sendMessage: async (text: string, file?: { name: string }) => {
    if (fail) return null;
    if (reads) land(text, file);
    return { t: "done" };
  },
  allowOnce: async () => undefined,
  no: async () => undefined,
  answer: async () => undefined,
  stop: async () => undefined,
} as unknown as MacRemote;

const s: MobileStrings = { locale: "en-GB", whenToday: (c) => `${c} today`, whenTomorrow: (c) => `${c} tomorrow`, whenOn: (c, d) => `${c} on ${d}`, mac: macEn };

function Screen() {
  const [, redraw] = useState(0);
  useEffect(() => {
    redrawPage = () => redraw((n) => n + 1);
  }, []);
  return (
    <MobileHostProvider host={{ YourMac: () => null }}>
      <MobileShell
        words={shellWordsOf(frameEn)}
        tab="manut"
        onTab={() => redraw((n) => n + 1)}
        title={<ChatTitle companion={companion} name={frameEn["phone.manut"]} title={words.title} />}
        float
        menu={practice ? { open: false, controls: "drawer", onOpen: () => undefined } : null}
        practice={practice ? { note: frameEn["phone.practiceNote"], exit: () => undefined } : null}
        keyboard={0}
        wide={false}
        modal={false}
      >
        <ChatPage s={s} words={frameEn} remote={remote} place={{ host: "mac", chat }} now={now} companion={companion} />
      </MobileShell>
    </MobileHostProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Screen />
  </StrictMode>,
);
