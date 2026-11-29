import { t } from "../i18n";
import { taskHost } from "./host";
import { stackVerdict, useStack, type StackHost } from "./pullStack";
import type { PullRequestStack } from "./stack/pull-request-stack";
export function StackChip({ stack }: { stack: PullRequestStack | null }) {
  if (!stack) return null;
  const verdict = stackVerdict(stack);
  return <span className="tag prs-stack-chip" data-testid="prs-stack-chip" data-verdict={verdict}>{t("prs.stack.chip", { n: stack.layers.length, verdict: t(`prs.stack.${verdict}`) })}</span>;
}
/** A lane and a request row share the same bounded read and verdict. */
export function RequestStackChip({ repo, number, host = taskHost(), revision = 0 }: { repo: string; number: number; host?: StackHost; revision?: number | null }) {
  const { stack } = useStack(host, repo, number, revision);
  return <StackChip stack={stack} />;
}
