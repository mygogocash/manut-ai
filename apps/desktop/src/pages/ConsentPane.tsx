// Settings › Shop › Permission (item 232): whether the team may work for the shop in the cloud, which only the shop's owner sees and
// changes. The words, the question and the steps are consent.ts's; this draws them, and reads and changes the consent with the
// page's own client of the runtime, as Settings › People does, so the one road to the API is the runtime's.
//
// Settings lists the page only for a shop the person owns, on a runtime that has one (`consentOffered`): the API shows a helper
// nothing of the consent, so the app shows them nothing of it either, not even the entry.
//
// Giving the consent is the switch alone. Taking it back asks first, in Settings' danger pattern (settings.css, the Delete account
// card: the question is a card, the button that decides is the solid danger one, and the one that keeps it is the dark one).
import { useEffect, useReducer, useRef, useState } from "react";
import { t } from "../i18n";
import type { Op, OpParams, OpResult, ShopRow } from "../lib/protocol";
import { createRuntime, runtimeKind, type RuntimeAdapter } from "../runtime";
import type { CloudConsent } from "../runtime/consent";
import { Row } from "../settings/DevRow";
import { useStore, viewedShopName } from "../state/store";
import { CONSENT_START, ConsentOrder, consentReduce, consentSet, REPLY_WRITER, refusalText, settled, stateLine, switched, type ConsentAction, type ConsentCalls, type ConsentUi } from "./consent";
import { formKeys } from "./formKeys";
import { Toggle } from "./kit";
import { Loading } from "./Loading";
import { LOADING, load, type Load } from "./load";

export interface ConsentProps {
  state: Load<CloudConsent>;
  ui: ConsentUi;
  nowMs: number;
  /** the shop's name, as the switcher shows it */
  shop: string;
  dispatch: (a: ConsentAction) => void;
  /** the switch was pressed: on gives the consent at once, off asks first */
  onSwitch: (on: boolean) => void;
  /** Take it back, the question's answer */
  onTakeBack: () => void;
  onRetry: () => void;
}

/** The question before taking the consent back: the one sentence that says what stops and what still arrives, Take it back, and
 *  Not now, which is where the focus starts. Esc is Not now. */
function TakeBackQuestion({ p }: { p: ConsentProps }) {
  const cancel = () => p.dispatch({ type: "cancel" });
  return (
    <div className="st-del-dialog" role="dialog" aria-labelledby="consent-take-back-effect" onKeyDown={formKeys(cancel)} data-testid="consent-question">
      <p id="consent-take-back-effect">{t("consent.takeBackEffect", { shop: p.shop })}</p>
      <div className="st-del-acts">
        <button type="button" className="st-btn danger solid" disabled={p.ui.busy} aria-busy={p.ui.busy || undefined} onClick={p.onTakeBack} data-testid="consent-take-back">
          {t("consent.takeBack")}
        </button>
        <button type="button" className="st-btn dark" autoFocus disabled={p.ui.busy} onClick={cancel} data-testid="consent-keep">
          {t("consent.notNow")}
        </button>
      </div>
    </div>
  );
}

/** The consent as read: the link's title as the row's name with its switch, the link's words under it, when it was last answered,
 *  and the question while it is open. */
function ConsentPart({ c, p }: { c: CloudConsent; p: ConsentProps }) {
  const { ui } = p;
  const title = t("consent.title", { shop: p.shop });
  return (
    <>
      <div className="st-note" data-testid="consent-intro">
        {t("consent.intro", { member: REPLY_WRITER, shop: p.shop })}
      </div>
      <div className="st-grp">
        <Row title={title} hints={[t("consent.pointApproved", { shop: p.shop }), t("consent.pointOnce")]} testId="consent-row" attrs={{ "data-on": String(c.cloudWork) }}>
          <Toggle on={c.cloudWork} label={title} onChange={p.onSwitch} disabled={ui.busy || ui.asking} testId="consent-switch" />
        </Row>
      </div>
      <p className="st-note" role="status" data-testid="consent-state">
        {ui.busy && ui.giving ? t("consent.allowing") : stateLine(c, p.nowMs)}
      </p>
      {ui.asking && <TakeBackQuestion p={p} />}
      {ui.error && (
        <p className="st-del-msg" role="alert" data-testid="consent-error">
          {ui.error}
        </p>
      )}
    </>
  );
}

/** The page: its name, then the consent, or while it is read that it is being read, or why it could not be. A refusal no second try
 *  changes (not the owner, no shop) offers no Try again. */
export function ConsentView({ p }: { p: ConsentProps }) {
  const { state } = p;
  return (
    <div className="st-page" data-testid="consent" aria-busy={state.kind === "loading" || undefined}>
      <div className="st-gh st-gh0 st-gh-title">{t("consent.nav")}</div>
      {state.kind === "loading" && <Loading label={t("consent.loading")} testId="consent-loading" strip={false} />}
      {state.kind === "unavailable" && (
        <div data-testid="consent-unavailable">
          <p className="st-del-msg" role="status" data-code={state.code}>
            {refusalText(state.code, state.message)}
          </p>
          {!settled(state.code) && (
            <button type="button" className="st-btn" onClick={p.onRetry} data-testid="consent-retry">
              {t("consent.retry")}
            </button>
          )}
        </div>
      )}
      {state.kind === "ready" && <ConsentPart c={state.value} p={p} />}
    </div>
  );
}

// ---- the page's own client of the runtime -------------------------------------------------------------------------------------------

/** Waits for a client that is opening, a moment at most: one the runtime cannot open now (signed out, offline) is asked anyway, and
 *  its refusal says why, as the store's own client says it. */
async function opened(client: RuntimeAdapter): Promise<void> {
  if (client.status === "open") return;
  await Promise.race([client.connect().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 0))]);
}

/** Whether Settings lists Permission for the shop the switcher shows: one the person owns, on a runtime that has a shop's consent,
 *  the app's own (Practice) and the API's (Connected), not the loopback bridge of the Playwright suite, which logs what it is sent
 *  and has none. A helper's session is refused the consent by the API, so the entry is not there for a shop they help at. */
export const consentOffered = (row: Pick<ShopRow, "role"> | null): boolean => runtimeKind() !== "websocket" && row?.role === "owner";

/** The page's state and handlers, read when the page is shown and again when the switcher shows another shop. `shop` is the shop the
 *  switcher shows. Null where the page is not offered, so nothing is asked of the runtime for a shop the person does not own. */
function useConsent(shop: string | null, row: ShopRow | null, shopName: string): ConsentProps | null {
  const offered = consentOffered(row);
  const client = useRef<RuntimeAdapter | null>(null);
  const viewing = useRef<string | null>(shop);
  viewing.current = shop;
  /** The order the page's reads and changes began in, so an answer that arrives late is never put over a newer one (consent.ts). */
  const [order] = useState(() => new ConsentOrder());
  const again = useRef<() => void>(() => undefined);
  const [state, setState] = useState<Load<CloudConsent>>(LOADING);
  const [ui, dispatch] = useReducer(consentReduce, CONSENT_START);

  useEffect(() => {
    if (!offered) return;
    const own = createRuntime();
    client.current = own;
    return () => {
      client.current = null;
      own.close();
    };
  }, [offered]);

  const ask = async <K extends Op>(op: K, params: OpParams<K>): Promise<OpResult<K>> => {
    const own = client.current;
    if (!own) throw { code: "disconnected", message: t("bot.offline") };
    await opened(own);
    return own.request(op, params);
  };

  // The consent is read again when the window comes back to the front: the owner may have allowed it on a reply link on their phone
  // meanwhile, and the page must not go on saying it is not allowed. It is read quietly, and its answer is put on the page only if no
  // newer read and no change began meanwhile (`ConsentOrder`).
  useEffect(() => {
    if (!offered) return;
    const onFocus = () => again.current();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [offered, shop]);

  useEffect(() => {
    if (!offered) return;
    setState(LOADING);
    dispatch({ type: "reset" });
    let live = true;
    void order.read(() => load(() => ask("consent.read", {}))).then((r) => live && r && setState(r));
    return () => {
      live = false;
    };
    // `ask` reads the client from its ref, so it is the same whenever it is called, and `order` is the page's one for as long as the
    // page is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offered, shop]);

  if (!offered) return null;

  const calls: ConsentCalls = {
    read: () => ask("consent.read", {}),
    set: (at, cloudWork) => ask("consent.set", { shop: at, cloudWork }),
  };

  again.current = () => {
    if (state.kind !== "ready" || ui.busy || ui.asking) return;
    const was = viewing.current;
    void order.read(() => load(calls.read)).then((r) => {
      // not after the owner switched shops, and not once a newer read or a change began meanwhile: their answers are newer
      if (r?.kind === "ready" && r.value.shop === was && viewing.current === was) setState(r);
    });
  };

  const run = async (cloudWork: boolean) => {
    if (state.kind !== "ready" || ui.busy) return;
    const data = state.value;
    dispatch({ type: "begin", giving: cloudWork });
    const step = await order.change(() => consentSet(calls, data, cloudWork));
    // The owner switched shops while the change was on its way, even if back to this one since: the page read the shop afresh and
    // reset its question after the change began, so nothing of the change's answer is put on it. The change itself went with the
    // session of the shop it was sent for.
    if (!step || viewing.current !== data.shop) return;
    // A change with no answer, whose consent could not be read again either, leaves the page unable to say what it is: no switch.
    setState(step.data ? { kind: "ready", value: step.data } : { kind: "unavailable", code: "unavailable", message: step.message });
    dispatch(step.action);
  };

  return {
    state,
    ui,
    nowMs: Date.now(),
    // The link's words always name the shop; one listed with no name is "your shop", in the same language as the words around it.
    shop: shopName || t("consent.yourShop"),
    dispatch,
    onSwitch: (on) => {
      if (state.kind !== "ready") return;
      // Giving it is the switch alone; taking it back asks first (consent.ts, `switched`).
      const next = switched(ui, on);
      if (next === "give") void run(true);
      else if (next === "ask") dispatch({ type: "ask" });
    },
    onTakeBack: () => {
      if (ui.asking && !ui.busy) void run(false);
    },
    onRetry: () => {
      setState(LOADING);
      void order.read(() => load(calls.read)).then((r) => r && viewing.current === shop && setState(r));
    },
  };
}

/** Settings › Permission: the hook and the view together, for the shop the switcher shows. Nothing where the page is not offered. */
export function ConsentPage() {
  const s = useStore();
  const row = s.shops.list.find((r) => r.id === s.shops.current) ?? null;
  const p = useConsent(s.shops.current, row, viewedShopName(s));
  return p ? <ConsentView p={p} /> : null;
}
