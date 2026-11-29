// Item 159 adapts the lifted Paradev inference to a bounded, read-only shell snapshot.
import { useEffect, useState } from "react";
import type { ApprovalRecord } from "@manut/approval-core";
import { t } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import { fillRepairDraft } from "./pullReview";
import { pullNumberOk } from "./pulls";
import { repoOk } from "./types";
import type { TaskHost } from "./host";
import { mapStackLayer, walkInferredChain, type PullRequestStack, type StackPullRequestNode } from "./stack/pull-request-stack";
export interface StackSnapshot { nodes: StackPullRequestNode[]; defaultBranch: string; methods: string[] }
export interface StackRequest { repo: string; numbers: number[]; method: string }
export interface StackLayer { number: number; node: string; head: string; branch: string; base: string; method: string; queue: boolean }
export interface StackAsk { id: string; repo: string; layers: StackLayer[] }
export interface StackDone { outcome: "done" | "declined" | "refused" | "queued"; completed: number[]; stopped: number | null; error: string }
export type StackHost = Pick<TaskHost, "pullStackRead" | "pullStackAsk" | "pullStackSettle" | "pullStackWithdraw">;

/** The complete bounded snapshot supplies the lifted walk, with no page-supplied query or write transport. */
export async function inferStack(snapshot: StackSnapshot, number: number): Promise<PullRequestStack | null> {
  const nodes = snapshot.nodes.filter((n) => n.state === "OPEN" && !n.isCrossRepository);
  const current = nodes.find((n) => n.number === number);
  if (!current) return null;
  const chain = await walkInferredChain(current, {
    findOpenByHead: async (head) => nodes.find((n) => n.headRefName === head) ?? null,
    findOpenByBase: async (base) => nodes.filter((n) => n.baseRefName === base),
  }, { defaultBranch: snapshot.defaultBranch });
  if (chain.length < 2) return null;
  return { source: "inferred", stackNumber: null, baseRefName: chain[0].baseRefName, layers: chain.map((n, i) => mapStackLayer(n, i + 1, n.number === number)), currentPosition: chain.indexOf(current) + 1, usesMergeQueue: chain.some((n) => n.isMergeQueueEnabled), restack: null };
}
export type StackVerdict = "green" | "failing" | "waiting" | "behind";
/** A missing or pending result cannot advertise an all-green stack. A conflict is not a failing check: it means the base has
 *  moved on, so it reads as behind its base, which is also where a Restack helps. */
export function stackVerdict(stack: PullRequestStack): StackVerdict {
  const open = stack.layers.filter((n) => n.state === "open");
  if (open.some((n) => n.mergeStateStatus === "UNSTABLE")) return "failing";
  if (open.some((n) => ["BEHIND", "DIRTY"].includes(n.mergeStateStatus ?? "") || n.mergeable === "conflicting") || stack.restack) return "behind";
  if (!open.length || open.some((n) => n.isDraft || !["CLEAN", "HAS_HOOKS"].includes(n.mergeStateStatus ?? "") || n.mergeable !== "mergeable" || ["changes_requested", "review_required"].includes(n.reviewDecision ?? ""))) return "waiting";
  return "green";
}
/** The shell refuses with short codes. A person reads these words; anything else is GitHub's own line, masked. */
const CODES = ["changed", "not_moved", "stack_changed", "stack_incomplete", "stack_unread", "stack_too_large", "bad_stack", "bad_method", "queue_unread", "already_decided", "expired", "approval_mismatch", "not_found", "too_many_asks", "not_installed", "no_shell"] as const;
export function stackWords(error: string): string {
  const code = error.replace(/^Error: /, "");
  return (CODES as readonly string[]).includes(code) ? t(`prs.stack.err.${code as (typeof CODES)[number]}`) : maskSecrets(error);
}
/** A repository with more than 100 open requests, or an answer past the cap, cannot be read as a stack at all and no second read
 *  changes that, so a request's detail says nothing about it. Any other failure offers Read again. */
export function stackReadFailed(error: string | null): boolean { return !!error && !/\bstack_(incomplete|too_large)\b/.test(error); }
export function restackPrompt(repo: string, stack: PullRequestStack): string {
  const lines = [t("prs.stack.prompt", { repo: maskSecrets(repo) }), t("prs.stack.untrusted")];
  for (const n of stack.layers) lines.push(t("prs.stack.promptLayer", { n: n.number, head: maskSecrets(n.headRefName), base: maskSecrets(n.baseRefName) }));
  lines.push(t("prs.stack.promptAsk"));
  return maskSecrets(lines.join("\n"));
}
/** A Restack press has only a draft capability. The person sends it from the lane. */
export function fillRestack(key: string, repo: string, stack: PullRequestStack): boolean { return fillRepairDraft(key, restackPrompt(repo, stack)); }

const reads = new WeakMap<StackHost, Map<string, { at: number; promise: Promise<StackSnapshot> }>>();
export function invalidateStack(host: StackHost, repo: string): void { reads.get(host)?.delete(repo); }
function snapshotRead(host: StackHost, repo: string): Promise<StackSnapshot> {
  let cache = reads.get(host); if (!cache) { cache = new Map(); reads.set(host, cache); }
  const old = cache.get(repo);
  if (old && Date.now() - old.at < 55_000) return old.promise;
  const promise = host.pullStackRead!(repo).catch((e) => { cache.delete(repo); throw e; });
  cache.set(repo, { at: Date.now(), promise }); return promise;
}
export function useStack(host: StackHost, repo: string | null, number: number, revision: number | null = 0) {
  const [state, setState] = useState<{ key: string; stack: PullRequestStack | null; snapshot: StackSnapshot | null; error: string | null }>({ key: "", stack: null, snapshot: null, error: null });
  const key = `${repo}:${number}:${revision}`;
  useEffect(() => {
    let live = true;
    if (repo && host.pullStackRead) {
      void snapshotRead(host, repo).then(async (snapshot) => ({ snapshot, stack: await inferStack(snapshot, number) })).then(
        ({ snapshot, stack }) => live && setState({ key, snapshot, stack, error: null }),
        (e) => live && setState({ key, snapshot: null, stack: null, error: maskSecrets(String(e)) }),
      );
    }
    return () => { live = false; };
  }, [host, repo, number, key]);
  return state.key === key ? state : { stack: null, snapshot: null, error: null };
}

/** Browser stand-ins use the same immutable detail binding; the Rust ledger is the write authority. */
export function exactStackApproval(record: ApprovalRecord, ask: StackAsk): boolean {
  return record.status === "decided" && record.request.id === ask.id && record.request.kind === "public_post" && record.request.revision === 1 && record.decision.seenRevision === 1 && record.decision.requestId === ask.id && record.decision.role === "owner" && record.decision.decidedBy === "this-mac" && ["yes", "no"].includes(record.decision.optionId) && JSON.stringify(record.request.detail) === JSON.stringify(ask);
}
export function checkedStackRequest(r: StackRequest): boolean { return repoOk("github", r.repo) && r.numbers.length >= 2 && r.numbers.length <= 25 && new Set(r.numbers).size === r.numbers.length && r.numbers.every(pullNumberOk) && ["merge", "squash", "rebase"].includes(r.method); }
