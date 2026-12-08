// Formats where an automation's result is delivered. Split out of Automations.tsx so chat cards (ChatCards.tsx) can
// render routine-added cards on startup without pulling the entire Automations page into the initial bundle (Perf Plan #9).
import { t } from "../i18n";
import { memberName } from "../lib/lead";
import type { Automation, Bot } from "../lib/protocol";

const PLATFORM: Record<string, string> = { discord: "Discord", slack: "Slack", telegram: "Telegram", whatsapp: "WhatsApp", signal: "Signal" };

/** Where a job's result goes, as one or more `{icon, text}` parts (Hermes' `deliver` may combine targets). */
export function deliverParts(a: Automation, bots: Bot[]): { source: string | null; bot: string | null; text: string }[] {
  const nameOf = (n: string) => memberName(bots, n);
  return (a.deliver || "local").split(",").map((raw) => {
    const d = raw.trim();
    const low = d.toLowerCase();
    if (low === "bot-chat" || low.startsWith("bot-chat:")) {
      const who = d.slice(9).trim() || a.bot;
      return { source: null, bot: who, text: t("auto.dl.chat", { bot: nameOf(who) }) };
    }
    if (low === "local" || !low) return { source: null, bot: null, text: t("auto.dl.local") };
    if (low === "all") return { source: null, bot: null, text: t("auto.dl.all") };
    if (low === "origin") {
      if (!a.origin) return { source: null, bot: null, text: t("auto.dl.origin") };
      const p = a.origin.platform;
      return { source: p, bot: null, text: t("auto.dl.place", { platform: PLATFORM[p] ?? p, place: a.origin.place }).trim() };
    }
    const p = low.split(":")[0];
    return { source: p, bot: null, text: PLATFORM[p] ?? p };
  });
}
