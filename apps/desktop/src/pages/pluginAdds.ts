// Formats a plugin's tool, hook and channel chips. Split out of Plugins.tsx so chat cards (ChatCards.tsx) can render
// plugin-added cards on startup without pulling the entire Plugins page into the initial bundle (Perf Plan #9).
import { t } from "../i18n";

const toolsWord = (n: number) => (n === 1 ? t("plug.tool1") : t("plug.tools", { n }));
const hooksWord = (n: number) => (n === 1 ? t("plug.hook1") : t("plug.hooks", { n }));

/** "4 tools · 1 hook" for a card's chips; a messaging platform says so. */
export function addsOf(p: { tools: number; hooks: number; category: string }): string[] {
  const out: string[] = [];
  if (p.tools) out.push(toolsWord(p.tools));
  if (p.hooks) out.push(hooksWord(p.hooks));
  if (p.category === "platform") out.push(t("plug.channel"));
  return out;
}
