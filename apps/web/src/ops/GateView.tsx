import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { ApiError, useApi, type CheckoutLink, type GateLeftOut, type GateMeasure, type GateShop, type NewSubscriptionPayment,
  type PilotGate, type SubscriptionPayment } from "../api";
import { formatBaht, formatDate, formatStamp, parseBahtToSatang } from "../format";
import { CopyButton } from "./CopyButton";
import { useLoad } from "./useLoad";
import { errorText, gateWords, isAuthError, paymentLinkErrorText, subscriptionErrorText } from "./words";

/// The Pilot gate: the roadmap's Phase 1 gate as the API measures it (`GET /v1/admin/pilot/gate`), for every shop at
/// once rather than the one chosen in the side menu. The main column says where the pilot stands: the status, the
/// two shares against their lines, and each shop's trial, payment and activity. The side column records a shop's
/// own payment to Manut AI, which is what the paid share counts, and, while the stripePayments switch is on, makes a
/// Stripe payment link for it; customers' order payments stay in each shop's PromptPay tab.

export function GateView({ onForget }: { onForget: () => void }) {
  const api = useApi();
  const gate = useLoad(() => api.getGate(), "gate");
  const data = gate.data;

  return (
    <>
      <div className="top">
        <h1>{gateWords.title}</h1>
        {data && (
          <span className="mut" style={{ fontSize: 13 }}>
            {gateWords.measured(data.asOf)}
          </span>
        )}
        <div className="acts">
          <button type="button" className="btn ghost" onClick={gate.reload}>
            {gateWords.refresh}
          </button>
        </div>
      </div>
      {gate.error ? (
        <div style={{ padding: "16px 16px 0" }}>
          <div className="banner err" role="alert">
            <span className="grow">{gateErrorText(gate.error)}</span>
            {isAuthError(gate.error) ? (
              <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={onForget}>
                {gateWords.anotherKey}
              </button>
            ) : (
              <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={gate.reload}>
                {gateWords.tryAgain}
              </button>
            )}
          </div>
        </div>
      ) : null}
      {data ? (
        <div className="split">
          <div className="pane" style={{ padding: 16, gap: 16 }}>
            <p className="hint" style={{ margin: 0 }}>
              {gateWords.intro(data)}
            </p>
            <StatusBanner gate={data} />
            <div className="grid">
              <MeasureTile
                id="gate-paid-title"
                title={gateWords.paidTitle(data.rules.priceSatang)}
                help={gateWords.paidHelp(data.rules.priceSatang)}
                measure={data.cohort.paid}
                counted={data.cohort.counted}
              />
              <MeasureTile
                id="gate-active-title"
                title={gateWords.activeTitle(data.rules.trialDays)}
                help={gateWords.activeHelp(data.rules.activeWindowDays, data.rules.trialDays)}
                measure={data.cohort.active}
                counted={data.cohort.counted}
              />
            </div>
            <CohortTable gate={data} onChanged={gate.reload} />
            {data.leftOut && data.leftOut.length > 0 ? <LeftOutList shops={data.leftOut} /> : null}
          </div>
          <aside className="side2" aria-label={gateWords.sideLabel}>
            {data.shops.length > 0 ? (
              <RecordSubscription gate={data} onRecorded={gate.reload} />
            ) : (
              <p className="hint" style={{ margin: 0 }}>
                {gateWords.noShops}
              </p>
            )}
          </aside>
        </div>
      ) : !gate.error ? (
        <div style={{ padding: 16 }}>
          <div className="skel" style={{ height: 160 }} aria-label={gateWords.loading} />
        </div>
      ) : null}
    </>
  );
}

/// The API answers 503 `gate_unavailable` when it could not read every shop: it measures all of them or none, so a
/// shop is never quietly left out of the shares.
function gateErrorText(error: unknown): string {
  if (error instanceof ApiError && error.code === "gate_unavailable") return gateWords.unavailable;
  return errorText(error);
}

function StatusBanner({ gate }: { gate: PilotGate }) {
  const { status } = gate.cohort;
  const tone = status === "on_track" ? "banner ok" : status === "below_line" ? "banner warn" : "banner";
  return (
    <div className={tone}>
      <strong>{gateWords.status[status]}</strong>
      <span className="grow">{gateWords.statusText(gate)}</span>
    </div>
  );
}

function MeasureTile({
  id,
  title,
  help,
  measure,
  counted,
}: {
  id: string;
  title: string;
  help: string;
  measure: GateMeasure;
  counted: number;
}) {
  return (
    <section className="box" aria-labelledby={id} style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
      <h2 id={id} className="h2">
        {title}
      </h2>
      {measure.percent === null ? (
        <div className="big">{gateWords.noShare}</div>
      ) : (
        <div className="num">{measure.percent}%</div>
      )}
      <div className="bar" aria-hidden="true">
        <span style={{ width: `${measure.percent ?? 0}%` }} />
      </div>
      <span className="mut" style={{ fontSize: 13 }}>
        {gateWords.shareOf(measure.count, counted)}
      </span>
      {measure.percent !== null && (
        <span className={measure.met ? "tag ok" : "tag warn"}>
          {measure.met ? gateWords.meets(measure.thresholdPercent) : gateWords.under(measure.thresholdPercent)}
        </span>
      )}
      <span className="hint" style={{ margin: 0 }}>
        {help}
      </span>
    </section>
  );
}

/// The canvas's data table look (`tblw`, and `tbh` and `tbr` drawn on real table cells), kept a real table so a
/// screen reader announces each shop's row and column.
const HEAD: CSSProperties = {
  position: "sticky",
  top: 0,
  zIndex: 1,
  padding: "10px",
  textAlign: "left",
  background: "var(--bg)",
  boxShadow: "0 1px 0 var(--line)",
  color: "var(--mut)",
  fontSize: 12.5,
  fontWeight: 500,
  whiteSpace: "nowrap",
};
const CELL: CSSProperties = {
  padding: "10px",
  textAlign: "left",
  verticalAlign: "top",
  borderTop: "1px solid var(--line)",
  fontSize: 13,
  fontVariantNumeric: "tabular-nums",
};

function CohortTable({ gate, onChanged }: { gate: PilotGate; onChanged: () => void }) {
  const { rules, shops, cohort } = gate;
  // "Today" is the day the gate was measured, so every stamp in the table reads from the same moment.
  const measuredAt = Date.parse(gate.asOf);
  return (
    <section aria-labelledby="gate-shops-title" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div className="band">
        <h2 id="gate-shops-title" className="h2" style={{ fontSize: 13, color: "inherit" }}>
          {gateWords.shopsTitle}
        </h2>
        <span>{gateWords.shopsNote(cohort.counted, shops.length)}</span>
      </div>
      {shops.length === 0 ? (
        <p className="hint" style={{ padding: "8px 10px", margin: 0 }}>
          {gateWords.noShops}
        </p>
      ) : (
        <div className="tblw">
          <table aria-labelledby="gate-shops-title" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th scope="col" style={HEAD}>{gateWords.columns.shop}</th>
                <th scope="col" style={HEAD}>{gateWords.columns.started}</th>
                <th scope="col" style={HEAD}>{gateWords.columns.today}</th>
                <th scope="col" style={HEAD}>{gateWords.columns.paid}</th>
                <th scope="col" style={HEAD}>{gateWords.columns.active(rules.trialDays)}</th>
                <th scope="col" style={HEAD}>{gateWords.columns.lastDecision}</th>
              </tr>
            </thead>
            <tbody>
              {shops.map((shop) => (
                <ShopRow key={shop.tenant} shop={shop} rules={rules} measuredAt={measuredAt} onChanged={onChanged} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const ACTIVE_TAG: Record<GateShop["activeOnDay14"], string> = { yes: "tag ok", no: "tag warn", not_yet: "tag" };

function ShopRow({ shop, rules, measuredAt, onChanged }: { shop: GateShop; rules: PilotGate["rules"]; measuredAt: number;
  onChanged: () => void }) {
  return (
    <tr>
      <th scope="row" style={{ ...CELL, fontWeight: 500 }}>
        {shop.name}
        {/* A shop its owner made in the app is listed with the others and counted only once an operator adds it. */}
        {shop.selfServe ? (
          <div style={{ fontWeight: 400, marginTop: 4, display: "flex", flexDirection: "column", gap: 2 }}>
            <span>
              <span className="tag">{gateWords.selfServe}</span>
            </span>
            <span className="mut" style={{ fontSize: 12 }}>
              {shop.inCohort === false ? gateWords.leftOut : gateWords.addedIn}
            </span>
            <CohortButton shop={shop} onChanged={onChanged} />
          </div>
        ) : null}
      </th>
      <td style={CELL}>{shop.trialStartedAt ? formatDate(shop.trialStartedAt) : gateWords.notStarted}</td>
      <td style={CELL}>
        {shop.day === null ? (
          <span className="mut">{gateWords.startsWhen}</span>
        ) : shop.trialEnded ? (
          <>
            {gateWords.dayAfter(shop.day)} <span className="tag">{gateWords.trialEnded}</span>
          </>
        ) : (
          gateWords.dayOf(shop.day, rules.trialDays)
        )}
      </td>
      <td style={CELL}>
        {shop.paid && shop.paidAt ? (
          <>
            <span className="tag ok">{gateWords.paidTag}</span> {formatDate(shop.paidAt)}
          </>
        ) : shop.paidSatang > 0 ? (
          gateWords.partly(shop.paidSatang, rules.priceSatang)
        ) : (
          <span className="mut">{gateWords.notYet}</span>
        )}
      </td>
      <td style={CELL}>
        <span className={ACTIVE_TAG[shop.activeOnDay14]}>{gateWords.active[shop.activeOnDay14]}</span>
      </td>
      <td style={CELL}>{shop.lastDecisionAt ? formatStamp(shop.lastDecisionAt, measuredAt) : gateWords.noDecision}</td>
    </tr>
  );
}

/// The shops the gate leaves out, each with why: from the moment its owner said yes to deleting its data, a shop has no
/// row above and is not in either share, so a share that moved says why here (docs/pilot-api.md, "The pilot gate"). A
/// deletion that has not finished is finished from the shop's own page, as anywhere else in the console.
function LeftOutList({ shops }: { shops: GateLeftOut[] }) {
  return (
    <section aria-labelledby="gate-left-title" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div className="band">
        <h2 id="gate-left-title" className="h2" style={{ fontSize: 13, color: "inherit" }}>
          {gateWords.leftOutTitle}
        </h2>
        <span>{gateWords.leftOutNote(shops.length)}</span>
      </div>
      <p className="hint" style={{ padding: "0 10px", margin: 0 }}>
        {gateWords.leftOutHint}
      </p>
      <ul aria-labelledby="gate-left-title" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {shops.map((shop) => (
          <li key={shop.tenant} className="rowl"
            style={{ flexWrap: "nowrap", alignItems: "flex-start", borderTop: "1px solid var(--line)" }}>
            <div className="grow" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <strong style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{shop.name}</strong>
                <span className={shop.deletedAt ? "tag" : "tag warn"}>
                  {shop.deletedAt ? gateWords.leftOutDeleted(shop.deletedAt) : gateWords.leftOutDeleting}
                </span>
              </span>
              <span className="mut" style={{ fontSize: 12.5 }}>
                {gateWords.leftOutWhy(shop)}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/// Counts a shop its owner made in the cohort, or leaves it out again: the operator's call, once they have spoken with its
/// owner as the pilot's owners were spoken with. The gate is read again after it, so every share says what the API holds.
function CohortButton({ shop, onChanged }: { shop: GateShop; onChanged: () => void }) {
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const counting = shop.inCohort === false;
  const change = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.setGateCohort(shop.tenant, counting);
      onChanged();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 2, alignItems: "flex-start" }}>
      <button type="button" className="lk" disabled={busy} onClick={() => void change()}
        aria-label={counting ? gateWords.countItLabel(shop.name) : gateWords.leaveItOutLabel(shop.name)}>
        {counting ? gateWords.countIt : gateWords.leaveItOut}
      </button>
      {failed ? (
        <span role="alert" style={{ fontSize: 12, color: "var(--danger)" }}>
          {gateWords.cohortFailed(shop.name)}
        </span>
      ) : null}
    </span>
  );
}

/// The form for a shop's payment to Manut AI, and the payments already recorded for the chosen shop, so the
/// operator sees a slip is there before recording it again (the API refuses it anyway).
function RecordSubscription({ gate, onRecorded }: { gate: PilotGate; onRecorded: () => void }) {
  const api = useApi();
  const shops = gate.shops;
  // The price as an operator types it (499), since that is almost always what a shop pays.
  const price = formatBaht(gate.rules.priceSatang).slice(1);
  const [tenant, setTenant] = useState(() => shops[0]?.tenant ?? "");
  const [amount, setAmount] = useState(price);
  const [slipRef, setSlipRef] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<{ amount?: string; slip?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<string | null>(null);
  const payments = useLoad(tenant ? () => api.listSubscriptionPayments(tenant) : null, `subscriptions:${tenant}`);
  const shopName = shops.find((shop) => shop.tenant === tenant)?.name ?? "";

  // Keeps the chosen shop while the gate still lists it; one deleted meanwhile gives way to the first.
  useEffect(() => {
    setTenant((current) => (shops.some((shop) => shop.tenant === current) ? current : (shops[0]?.tenant ?? "")));
  }, [shops]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !tenant) return;
    const amountSatang = parseBahtToSatang(amount);
    const ref = slipRef.trim();
    const found: { amount?: string; slip?: string } = {};
    if (amountSatang === null) found.amount = gateWords.badAmount;
    if (!ref) found.slip = gateWords.noSlip;
    setProblems(found);
    setRecorded(null);
    setError(null);
    if (amountSatang === null || !ref) return;

    const input: NewSubscriptionPayment = { tenant, amountSatang, slipRef: ref };
    if (note.trim()) input.slipNote = note.trim();
    setBusy(true);
    try {
      const payment = await api.recordSubscriptionPayment(input);
      setRecorded(gateWords.recorded(payment.amountSatang, shopName, payment.slipRef));
      setAmount(price);
      setSlipRef("");
      setNote("");
      payments.reload();
      onRecorded();
    } catch (err) {
      setError(subscriptionErrorText(err, shopName));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        aria-labelledby="sub-title"
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
        <h2 id="sub-title" className="h2">
          {gateWords.formTitle}
        </h2>
        <p className="hint" style={{ margin: 0 }}>
          {gateWords.formHint}
        </p>
        <div className="field">
          <label htmlFor="sub-shop">{gateWords.shopLabel}</label>
          <select
            id="sub-shop"
            className="input"
            value={tenant}
            onChange={(event) => {
              setTenant(event.target.value);
              setRecorded(null);
              setError(null);
            }}
          >
            {shops.map((shop) => (
              <option key={shop.tenant} value={shop.tenant}>
                {shop.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sub-amount">{gateWords.amountLabel}</label>
          <input
            id="sub-amount"
            className="input"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            aria-invalid={problems.amount ? true : undefined}
            onChange={(event) => setAmount(event.target.value)}
          />
          {problems.amount && <div className="help err">{problems.amount}</div>}
        </div>
        <div className="field">
          <label htmlFor="sub-slip">{gateWords.slipLabel}</label>
          <input
            id="sub-slip"
            className="input"
            autoComplete="off"
            spellCheck={false}
            maxLength={128}
            value={slipRef}
            aria-invalid={problems.slip ? true : undefined}
            aria-describedby="sub-slip-help"
            onChange={(event) => setSlipRef(event.target.value)}
          />
          <div id="sub-slip-help" className={problems.slip ? "help err" : "help"}>
            {problems.slip ?? gateWords.slipHelp}
          </div>
        </div>
        <div className="field">
          <label htmlFor="sub-note">{gateWords.noteLabel}</label>
          <input
            id="sub-note"
            className="input"
            autoComplete="off"
            maxLength={1000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        {error && (
          <div className="banner err" role="alert">
            <span className="grow">{error}</span>
          </div>
        )}
        {recorded && (
          <div className="banner ok" role="status">
            <span className="grow">{recorded}</span>
          </div>
        )}
        <div>
          <button type="submit" className="btn dark" disabled={busy || !tenant} aria-busy={busy ? true : undefined}>
            {busy ? gateWords.submitting : gateWords.submit}
          </button>
        </div>
      </form>
      <PaymentLink tenant={tenant} shopName={shopName} priceSatang={gate.rules.priceSatang} />
      <section aria-labelledby="sub-list-title" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="band">
          <h2 id="sub-list-title" className="h2" style={{ fontSize: 13, color: "inherit" }}>
            {gateWords.listTitle(shopName)}
          </h2>
          <span>{gateWords.newestFirst}</span>
        </div>
        <SubscriptionList
          payments={payments.data}
          error={payments.error}
          onRetry={payments.reload}
          measuredAt={Date.parse(gate.asOf)}
        />
      </section>
    </>
  );
}

/// A Stripe payment link for the chosen shop's subscription (docs/pilot-api.md, "Stripe payment links"), under the slip
/// form, which stays as the fallback. It is drawn only while the stripePayments switch reads on: off, or not read, it is
/// not there at all, so nobody is offered what the API would refuse. Making a link sends it to nobody: the page says so,
/// and the operator hands the link to the owner. Once Stripe confirms the payment it shows in the list below, by Stripe.
function PaymentLink({ tenant, shopName, priceSatang }: { tenant: string; shopName: string; priceSatang: number }) {
  const api = useApi();
  const flags = useLoad(() => api.getFlags(), "flags");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<CheckoutLink | null>(null);
  const [failed, setFailed] = useState<{ tenant: string; text: string } | null>(null);
  // The first press wins: state lands after a render, so a second press in the same moment would still find the button
  // enabled and make a second link. This closes that gap at once.
  const inFlight = useRef(false);

  async function make() {
    if (inFlight.current || !tenant) return;
    const asked = tenant;
    inFlight.current = true;
    setBusy(true);
    setMade(null);
    setFailed(null);
    try {
      setMade(await api.createSubscriptionCheckout(asked));
    } catch (err) {
      setFailed({ tenant: asked, text: paymentLinkErrorText(err) });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (!flags.data?.stripePayments) return null;
  // A link, or why none was made, is one shop's: under another shop's name it is not shown, even when the answer arrives
  // after the operator chose that other shop.
  const shown = made?.tenant === tenant ? made : null;
  const error = failed?.tenant === tenant ? failed.text : null;
  return (
    <section aria-labelledby="link-title" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 id="link-title" className="h2">
        {gateWords.linkTitle}
      </h2>
      <p className="hint" style={{ margin: 0 }}>
        {gateWords.linkHint(shopName, priceSatang)}
      </p>
      {shown && (
        <div className="field">
          <label htmlFor="link-url">{gateWords.linkLabel(shopName)}</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input
              id="link-url"
              className="input"
              readOnly
              spellCheck={false}
              value={shown.url}
              onFocus={(event) => event.currentTarget.select()}
              style={{ flex: "1 1 12rem", minWidth: 0 }}
            />
            <CopyButton text={shown.url} what={gateWords.linkCopyWhat(shopName)} />
          </div>
          <div className="help" role="status">
            {gateWords.linkMade(shopName, shown.expiresAt)}
          </div>
        </div>
      )}
      {error && (
        <div className="banner err" role="alert">
          <span className="grow">{error}</span>
        </div>
      )}
      <div>
        <button
          type="button"
          className="btn"
          disabled={busy || !tenant}
          aria-busy={busy ? true : undefined}
          onClick={() => void make()}
        >
          {busy ? gateWords.linkMaking : gateWords.linkButton(shopName)}
        </button>
      </div>
    </section>
  );
}

function SubscriptionList({
  payments,
  error,
  onRetry,
  measuredAt,
}: {
  payments: SubscriptionPayment[] | null;
  error: unknown;
  onRetry: () => void;
  measuredAt: number;
}) {
  if (error) {
    return (
      <div className="banner err" role="alert">
        <span className="grow">{errorText(error)}</span>
        <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={onRetry}>
          {gateWords.tryAgain}
        </button>
      </div>
    );
  }
  if (!payments) return <div className="skel" style={{ height: 60 }} aria-label={gateWords.listLoading} />;
  if (payments.length === 0) {
    return (
      <p className="hint" style={{ padding: "8px 10px", margin: 0 }}>
        {gateWords.listEmpty}
      </p>
    );
  }
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {payments.map((payment) => (
        <li
          key={payment.id}
          className="rowl"
          style={{ flexWrap: "nowrap", alignItems: "flex-start", borderTop: "1px solid var(--line)" }}
        >
          <div className="grow" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span>{gateWords.listItem(payment.amountSatang, payment.slipRef, payment.source)}</span>
            <span className="mut" style={{ fontSize: 12.5 }}>
              {gateWords.listWhen(payment.confirmedAt, measuredAt)}
            </span>
            {payment.slipNote && (
              <span className="mut" style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>
                {payment.slipNote}
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
