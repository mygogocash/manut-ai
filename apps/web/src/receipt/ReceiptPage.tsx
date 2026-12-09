import { useEffect, useRef, useState } from "react";
import { formatMoney, formatSignedMoney, splitVat } from "@manut/format";
import { useApiSetup } from "../api";
import { formatClock, formatIsoDate, formatShortDate } from "../format";
import { ActionButton, ActionLink, LinkActions, LinkCard, LinkPage, LinkSkeleton } from "../ui/link";
import { signInThenReturn } from "../router";
import { linkLocale } from "../ui/locale";
import { loadDemoReceipt, type ReceiptOutcome, type ReceiptView } from "./demo";
import { onSessionEnded } from "../app/sessionSignal";
import { loadLiveReceipt } from "./live";
import { receiptStrings, type ReceiptStrings } from "./strings";

/// A payment's receipt, as the page an accountant can keep or be sent (item 331, docs/design/redesign/flows/weblinks.md): one
/// card with what was bought, what it cost with two decimals, when, who approved it, and Download PDF. A payment still settling
/// says "Pending" where Paid would be and offers no file, a refunded one keeps both its lines, and a visitor with no right to
/// the receipt sees only a sign-in, because receipts are not public.
///
/// In practice mode it is drawn from sample data (receipt/demo.ts). Live (item 331j) it reads `GET /v1/web/receipt`
/// (receipt/live.ts) and shows one of four things: loading, the receipt, "can't be opened" (the same words for every refusal, so
/// the page never says whether a receipt exists) and "could not be read" for a request that failed, which are kept apart. Money
/// is whole satang all the way to the screen and shows two decimals every time, from `@manut/format`.

type Phase = { name: "loading" } | { name: "error" } | { name: "ready"; outcome: ReceiptOutcome };

/// The app a visitor signs in on; a receipt page has no sign-in of its own, so a visitor with no right to one is sent there.
const APP_PATH = "/app/";

export function ReceiptPage({ token }: { token: string }) {
  const { api, mode } = useApiSetup();
  const locale = linkLocale();
  const s = receiptStrings(locale);
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [noFile, setNoFile] = useState(false);
  // Counts the sign-ins another tab has ended while this page was open. A read begun under an earlier count is dropped.
  const sessionGen = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const gen = sessionGen.current;
    const current = () => !cancelled && gen === sessionGen.current;
    setPhase({ name: "loading" });
    setNoFile(false);
    (mode === "fake" ? loadDemoReceipt(token) : loadLiveReceipt(api, token)).then(
      (outcome) => {
        if (current()) setPhase({ name: "ready", outcome });
      },
      () => {
        if (current()) setPhase({ name: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, mode, token, attempt]);

  // A receipt is private to the owner's session. When another tab of this browser ends it (owner app, sessionSignal.ts), the
  // card goes at once, with any read still out, and the page asks for a sign-in, which comes back here (CodeRabbit on #867).
  useEffect(
    () =>
      onSessionEnded(() => {
        sessionGen.current += 1;
        setNoFile(false);
        setPhase({ name: "ready", outcome: { kind: "signIn" } });
      }),
    [],
  );

  let title = s.title;
  let card;
  if (phase.name === "loading") card = <LinkSkeleton key="loading" label={s.loading} />;
  else if (phase.name === "error") {
    title = s.errorTitle;
    card = (
      <LinkCard key="error" title={s.errorTitle}>
        <p>{s.errorBody}</p>
        <LinkActions>
          <ActionButton kind="primary" autoFocus onClick={() => setAttempt((n) => n + 1)}>
            {s.tryAgain}
          </ActionButton>
        </LinkActions>
      </LinkCard>
    );
  } else if (phase.outcome.kind === "signIn" || phase.outcome.kind === "notFound") {
    const missing = phase.outcome.kind === "notFound";
    title = missing ? s.notFoundTitle : s.signInTitle;
    card = (
      <LinkCard key={missing ? "not-found" : "sign-in"} title={title}>
        <p>{missing ? s.notFoundBody : s.signInBody}</p>
        <LinkActions>
          <ActionLink kind="primary" href={signInThenReturn(APP_PATH, `/receipt/${encodeURIComponent(token)}`)} autoFocus>
            {s.signIn}
          </ActionLink>
        </LinkActions>
      </LinkCard>
    );
  } else {
    card = <ReceiptCard key="receipt" s={s} receipt={phase.outcome.receipt} noFile={noFile} onDownload={() => setNoFile(true)} />;
  }

  return (
    <LinkPage title={title} locale={locale} practice={mode === "fake" ? s.practiceMode : null}>
      {card}
    </LinkPage>
  );
}

const TAG_CLASS = { paid: "tag ok", pending: "tag warn", refunded: "tag" } as const;

function ReceiptCard({
  s,
  receipt,
  noFile,
  onDownload,
}: {
  s: ReceiptStrings;
  receipt: ReceiptView;
  noFile: boolean;
  onDownload: () => void;
}) {
  const { status } = receipt;
  const tagText = status === "paid" ? s.tagPaid : status === "pending" ? s.tagPending : s.tagRefunded;
  const item = receipt.live ? s.subscriptionLine : s.domainLine(receipt.domain, receipt.years);
  const amount = (satang: number) => formatSignedMoney(satang, { always: true });
  // The sentence under the lines: when it was paid and who approved it, or that it is still settling.
  let note: string;
  if (status === "pending" || !receipt.paidAt) note = s.pendingNote;
  else {
    const paid = `${formatShortDate(receipt.paidAt, s.locale)} ${formatClock(receipt.paidAt, s.locale)}`;
    note = receipt.approvedBy ? `${s.paidLine(paid)} · ${s.approvedBy(receipt.approvedBy)}` : s.paidLine(paid);
  }
  // The money in the VAT line is the part of the total that is VAT, made in whole satang and added back to the total exactly.
  const vat = status === "paid" ? splitVat(receipt.totalSatang).vat : null;
  // A refund in another year than the payment says its year; in the same year the day and month are enough. The years are
  // compared as the shop's calendar writes them (2026-12-05), never as the text a language makes of a date, which in
  // Japanese ends in the day and in Thai may count from another era.
  const yearOf = (iso: string) => formatIsoDate(iso).slice(0, 4);
  const refundedOn = receipt.refundedAt
    ? formatShortDate(receipt.refundedAt, s.locale, !receipt.paidAt || yearOf(receipt.refundedAt) !== yearOf(receipt.paidAt))
    : "";

  return (
    <LinkCard title={s.title} tag={<span className={TAG_CLASS[status]}>{tagText}</span>}>
      <table className="lc-table" aria-label={s.tableLabel}>
        <tbody>
          <tr>
            <th scope="row">{item}</th>
            <td>{amount(receipt.totalSatang)}</td>
          </tr>
          {vat !== null && (
            <tr>
              <th scope="row">{s.vatLine}</th>
              <td>{amount(vat)}</td>
            </tr>
          )}
          {status === "refunded" && (
            <tr>
              <th scope="row">{s.refundedLine(refundedOn)}</th>
              <td>{amount(-receipt.totalSatang)}</td>
            </tr>
          )}
        </tbody>
        {status === "paid" && (
          <tfoot>
            <tr>
              <th scope="row">{s.totalLine}</th>
              <td>{formatMoney(receipt.totalSatang, { always: true })}</td>
            </tr>
          </tfoot>
        )}
      </table>
      <p className="hint">{note}</p>
      {receipt.live && (
        <>
          <p className="hint">{s.billedToLine(receipt.live.business)}</p>
          <p className="hint">{s.referenceLine(receipt.live.reference)}</p>
        </>
      )}
      {status !== "pending" && !receipt.live && (
        <LinkActions>
          <ActionButton onClick={onDownload}>{s.download}</ActionButton>
        </LinkActions>
      )}
      {noFile && (
        <p className="hint" role="status">
          {s.noFileInPractice}
        </p>
      )}
    </LinkCard>
  );
}
