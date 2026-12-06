// What a turn or a chat used, in words (item 247): the money first, in baht from integer satang, then the tokens, each only when
// the runtime reported it. The job page writes its trace the same way (pages/job.ts), so a cost reads alike everywhere.
import type { TurnUsage } from "../../lib/protocol";
import { satangText, tokensText } from "../../pages/job";
import type { ChatSpent } from "../../state/usage";
import { usageTokens } from "../../state/usage";

/** "฿0.05 · 1,240 tokens" for a chat's tally; "" when it reported neither. */
export function spentWords(spent: ChatSpent | undefined): string {
  if (!spent) return "";
  return [spent.costSatang === undefined ? null : satangText(spent.costSatang), spent.tokens === undefined ? null : tokensText(spent.tokens)].filter(Boolean).join(" · ");
}

/** The same for one turn's usage, as its activity line ends with it. */
export function usageWords(usage: TurnUsage | undefined): string {
  if (!usage) return "";
  const tokens = usageTokens(usage);
  return spentWords({ turns: 1, ...(usage.cost_satang === undefined ? {} : { costSatang: usage.cost_satang }), ...(tokens === null ? {} : { tokens }) });
}
