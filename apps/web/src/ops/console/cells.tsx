import type { ReactNode } from "react";
import { formatBaht, formatBahtFixed, formatDate } from "../../format";
import { gateWords, modelSpendWords } from "../words";
import type { Health } from "./health";
import type { Plan, Spend } from "./rows";
import { consoleStrings } from "./strings";

const W = consoleStrings.shops;

/// A part that has not been read yet. It is a bar and a word for a screen reader, never a figure: a number is not drawn, least of
/// all a zero, until a read has said it.
export function Pending() {
  return (
    <>
      <span className="skel con-skel" aria-hidden="true" />
      <span className="vh">{W.loadingCell}</span>
    </>
  );
}

export function Unreadable() {
  return <span className="mut">{W.unreadable}</span>;
}

function partly(plan: { paidSatang: number; priceSatang: number }): string | null {
  return plan.paidSatang > 0 ? W.plan.partly(formatBaht(plan.paidSatang), formatBaht(plan.priceSatang)) : null;
}

function Detail({ parts }: { parts: (string | null)[] }) {
  const text = parts.filter((part): part is string => part !== null).join(" · ");
  return text === "" ? null : <span className="con-sub">{text}</span>;
}

/// Where the shop stands on its way to paying, as the pilot gate says it: a word, and under it the day or the date.
export function PlanCell({ plan }: { plan: Plan }) {
  switch (plan.kind) {
    case "pending":
      return <Pending />;
    case "unreadable":
      return <Unreadable />;
    case "not_started":
      return (
        <>
          <span>{W.plan.notStarted}</span>
          <Detail parts={[W.plan.startsWhen]} />
        </>
      );
    case "trial":
      return (
        <>
          <span>{W.plan.trial}</span>
          <Detail parts={[gateWords.dayOf(plan.day, plan.days), partly(plan)]} />
        </>
      );
    case "ended":
      return (
        <>
          <span className="tag warn">{W.plan.ended}</span>
          <Detail parts={[W.plan.endedDetail(plan.day), partly(plan)]} />
        </>
      );
    case "paid":
      return (
        <>
          <span className="tag ok">{W.plan.paid}</span>
          <Detail parts={[plan.at ? W.plan.paidOn(formatDate(plan.at)) : null]} />
        </>
      );
  }
}

/// This month's spend in baht with two decimals, from satang. Under it, once the month is more than half of the cap or all of it,
/// the cap and the level in words, so a shop near its cap is seen from the table. `full` (one shop's page) always says the cap and
/// the level.
export function SpendCell({ spend, full = false }: { spend: Spend; full?: boolean }) {
  if (spend.kind === "pending") return <Pending />;
  if (spend.kind === "unreadable") return <Unreadable />;
  const level = modelSpendWords.level[spend.level];
  const figure = <span className="con-num">{formatBahtFixed(spend.spentSatang)}</span>;
  const cap = W.capOf(formatBahtFixed(spend.capSatang));
  const tag = <span className={level.className}>{level.label}</span>;
  if (full) {
    return (
      <>
        {figure} {cap} {tag}
      </>
    );
  }
  return spend.level === "half" || spend.level === "cap" ? (
    <>
      {figure}
      <span className="con-sub">{cap}</span>
      {tag}
    </>
  ) : (
    figure
  );
}

function Tag({ tone, children }: { tone: "ok" | "err" | "warn"; children: ReactNode }) {
  return (
    <span className={`tag ${tone}`}>
      <span className={`dotst ${tone}`} aria-hidden="true" />
      {children}
    </span>
  );
}

/// A shop's state in words, with a dot beside the word and never in place of it. A state that is not known yet is plain "Checking…"
/// with no pill and no dot: it is never drawn as OK, or as anything that could be taken for it.
export function StateCell({ state }: { state: Health }) {
  switch (state.kind) {
    case "checking":
      return (
        <span className="con-checking" title={W.checkingHelp}>
          {W.state.checking}
        </span>
      );
    case "ok":
      return <Tag tone="ok">{W.state.ok}</Tag>;
    case "failed":
      return <Tag tone="err">{W.state.failed(state.count)}</Tag>;
    case "paused":
      return <Tag tone="warn">{W.state.paused}</Tag>;
  }
}
