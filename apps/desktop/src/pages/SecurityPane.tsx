// Settings › Security for the shop's owner (item 237k): each helper with the devices they are signed in on, by kind, when each
// signed in and when it was last seen, and "Sign out this device". Signing out asks once more in the device's row, with the safe
// answer holding the focus, and then ends that one session through the API's own session ending (the same one a device's own
// sign-out uses), so the helper's other devices stay signed in and they can sign in on it again. Nothing here removes a helper:
// that is People's, which says it signs them out everywhere. Last on the page is Pause everyone (item 359): a button that asks My team
// for its own question and pauses nothing itself (`PauseSwitchView`). The flow's other big switch there, "Ask on this device for
// payments", is not drawn: no such setting exists in the app yet.
//
// Only the owner reads or changes this. The page is listed only while the switcher shows a shop the person owns, and the API answers a
// helper's session 403 `owner_only` whatever is asked. Like People, the page has its own client of the runtime, and the helpers' names
// pass through its own state only.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n";
import type { Op, OpParams, OpResult, ShopRow } from "../lib/protocol";
import type { TeamState } from "../runtime/mission";
import { createRuntime, type RuntimeAdapter } from "../runtime";
import type { HelperDevice, ShopSecurity } from "../runtime/people";
import { useStore } from "../state/store";
import { formKeys } from "./formKeys";
import { Loading } from "./Loading";
import { LOADING, load, unavailable, type Load } from "./load";
import { pauseWords, sinceText } from "./pause";
import { useSharedPause } from "./pauseShared";
import { deviceLines, deviceName, MOVED_ON, nameOrHelper, refusalText } from "./people";
import { OwnDevicesView, useOwnDevices } from "./OwnDevices";
import { peopleOffered } from "./PeoplePane";
import "./people.css";

/** Whether Settings lists Security: on a runtime that has people, while the switcher shows a shop the person owns. */
export const securityOffered = (row: Pick<ShopRow, "role"> | null): boolean => peopleOffered() && row?.role === "owner";

/** The device whose sign-out is being asked about, and what the last answer said. */
export interface SecurityUi {
  ask: { helper: string; device: string } | null;
  busy: boolean;
  error: string | null;
  notice: string | null;
}

export const SECURITY_START: SecurityUi = { ask: null, busy: false, error: null, notice: null };

export interface SecurityProps {
  state: Load<ShopSecurity>;
  ui: SecurityUi;
  nowMs: number;
  onAsk: (helper: string, device: string) => void;
  onKeep: () => void;
  onSignOut: () => void;
  onRetry: () => void;
}

/** The question in the device's row: nothing is signed out until the owner says so. */
function SignOutQuestion({ name, d, p }: { name: string; d: HelperDevice; p: SecurityProps }) {
  const device = deviceName(d.kind);
  return (
    <div className="dialog" role="dialog" aria-labelledby="security-ask-title" onKeyDown={formKeys(p.onKeep)} data-testid="security-question" data-device={d.id}>
      <h3 id="security-ask-title">{t("people.sec.ask", { name, device })}</h3>
      <p>{t("people.sec.askEffect", { name })}</p>
      <div className="chips">
        <button type="button" className="btn danger solid" disabled={p.ui.busy} onClick={p.onSignOut} data-testid="security-yes">
          {t("people.sec.yes")}
        </button>
        <button type="button" className="btn" autoFocus disabled={p.ui.busy} onClick={p.onKeep} data-testid="security-keep">
          {t("people.sec.keep")}
        </button>
      </div>
    </div>
  );
}

function DeviceRow({ helper, name, d, p }: { helper: string; name: string; d: HelperDevice; p: SecurityProps }) {
  if (p.ui.ask?.helper === helper && p.ui.ask.device === d.id) return <SignOutQuestion name={name} d={d} p={p} />;
  const [signedIn, seen] = deviceLines(d, p.nowMs);
  return (
    <div className="rowl" data-testid="security-device" data-device={d.id}>
      <span className="grow">
        <span className="nm">{deviceName(d.kind)}</span>
        <span className="mut sub">{signedIn}</span>
        <span className="mut sub">{seen}</span>
      </span>
      <button
        type="button"
        className="btn ghost"
        disabled={p.ui.busy || p.ui.ask !== null}
        onClick={() => p.onAsk(helper, d.id)}
        aria-label={`${t("people.sec.signOut")}: ${name}, ${deviceName(d.kind)}`}
        data-testid="security-sign-out"
      >
        {t("people.sec.signOut")}
      </button>
    </div>
  );
}

/** Pause everyone on this page (item 359; the flow's "Security: ... the two big switches: Pause everyone"). The page has no way to pause: its
 *  button asks My team for its own question (`openPauseAsk`), which is the one place the team is paused and where Pause is pressed, so there
 *  is one way to pause whoever asks. It is drawn as a button and not as a switch because pressing it flips nothing here: the team is paused
 *  only once the question is answered on My team, and the banner over every page says so. While the team is paused the row says so in the
 *  banner's own words and offers nothing (Resume is the banner's). Where the team is Manut alone there is nobody to pause, and My team offers
 *  no button either (teamParts.tsx `teamActs`), so there is no row. `team` is what the app last read for this workspace (null: not read
 *  yet), which the button does not need: My team reads it and says what it cannot do. */
export function PauseSwitchView({ team, online, held = false, nowMs, onAsk }: { team: TeamState | null; online: boolean; held?: boolean; nowMs: number; onAsk: () => void }) {
  if (team && team.members.length === 0) return null;
  const words = pauseWords(team);
  const paused = !!team?.paused;
  return (
    <section className="part" aria-label={t("menu.myTeam")} data-testid="security-pause">
      {/* A band of its own, as each helper's devices have: the row is the whole team's, not one more device of the last helper's */}
      <div className="band">
        <h2 className="bh">{t("menu.myTeam")}</h2>
      </div>
      <div className="rowl">
        <span className="grow">
          <span className="nm">{t("pause.button")}</span>
          <span className="mut sub" data-testid="security-pause-words">
            {paused ? t(words.banner, { since: sinceText(team?.since ?? nowMs / 1000, nowMs) }) : t(words.hint)}
          </span>
          {!paused && !online && (
            <span className="mut sub" data-testid="security-pause-offline">
              {t("team.why.offline")}
            </span>
          )}
        </span>
        {!paused && (
          <button type="button" className="btn" disabled={!online || held} onClick={onAsk} data-testid="security-pause-open">
            {t("pause.button")}
          </button>
        )}
      </div>
    </section>
  );
}

/** The row for the workspace shown: its team as the app last read it (the banner and My team keep it), and the one press. A workspace switch
 *  on its way holds the button, as it holds the page's reads, so the ask is never made for a workspace that is about to be left. */
export function PauseSwitch({ settled }: { settled: boolean }) {
  const s = useStore();
  const team = useSharedPause(s.shops.current);
  return <PauseSwitchView team={team} online={s.conn === "open"} held={!settled} nowMs={Date.now()} onAsk={() => s.openPauseAsk()} />;
}

/** The page: its name and what it does, then each helper with their devices, or why the devices could not be read. */
export function SecurityView({ p, own, pause }: { p: SecurityProps; own?: ReactNode; pause?: ReactNode }) {
  const { state, ui } = p;
  return (
    <div className="st-page st-wide people" data-testid="security" aria-busy={state.kind === "loading" || undefined}>
      <div className="phead">
        <h1 className="ph1">{t("people.sec.nav")}</h1>
      </div>
      {/* The owner's own devices come first (item 237u), then each helper's. */}
      {own}
      <p className="hint">{t("people.sec.intro")}</p>
      {ui.error && (
        <p className="msg err" role="alert" data-testid="security-error">
          {ui.error}
        </p>
      )}
      {ui.notice && (
        <p className="msg ok" role="status" data-testid="security-notice">
          {ui.notice}
        </p>
      )}
      {state.kind === "loading" && <Loading label={t("people.sec.loading")} testId="security-loading" strip={false} />}
      {state.kind === "unavailable" && (
        <div data-testid="security-unavailable">
          <p className="msg err" role="status" data-code={state.code}>
            {refusalText(state.code, state.message)}
          </p>
          {state.code !== "owner_only" && state.code !== "no_shop" && state.code !== "not_found" && (
            <button type="button" className="btn" onClick={p.onRetry} data-testid="security-retry">
              {t("people.retry")}
            </button>
          )}
        </div>
      )}
      {state.kind === "ready" && state.value.helpers.length === 0 && (
        <p className="none" data-testid="security-no-helpers">
          {t("people.sec.noHelpers")}
        </p>
      )}
      {state.kind === "ready" &&
        state.value.helpers.map((h) => {
          const name = nameOrHelper(h.name);
          return (
            <section key={h.id} className="part" aria-label={name} data-testid="security-helper" data-helper={h.id}>
              <div className="band">
                <h2 className="bh">{name}</h2>
              </div>
              {h.devices.length === 0 && <p className="none">{t("people.sec.noDevices")}</p>}
              {h.devices.map((d) => (
                <DeviceRow key={d.id} helper={h.id} name={name} d={d} p={p} />
              ))}
            </section>
          );
        })}
      {/* The flow's order: the devices, then the people's, then the big switches (item 359) */}
      {pause}
    </div>
  );
}

/** The list without one device. */
function withoutDevice(data: ShopSecurity, helper: string, device: string): ShopSecurity {
  return { ...data, helpers: data.helpers.map((h) => (h.id === helper ? { ...h, devices: h.devices.filter((d) => d.id !== device) } : h)) };
}

/** What the page shows when a sign-out's answer arrives. The answer was worked out against the list as it was when the owner
 *  asked, but another read may have put a newer list up since, so a sign-out that worked takes its one device off the list now
 *  shown, and one that did not leaves that list alone. Putting the older list back would bring a signed-out device back. */
export function afterSignOut(current: Load<ShopSecurity>, signedOut: boolean, ask: { helper: string; device: string }): Load<ShopSecurity> {
  // A page that is reading again has no list to take it from, and that read will bring the list as the runtime now has it.
  if (!signedOut || current.kind !== "ready") return current;
  return { kind: "ready", value: withoutDevice(current.value, ask.helper, ask.device) };
}

/** Asks the runtime to sign one device out, on the shop the list was read for, and says what the list is now. A device or helper the
 *  runtime says is gone means the list is out of date, so it is read again. */
export async function signOutStep(
  call: (shop: string, helper: string, device: string) => Promise<{ helper: string; device: string }>,
  data: ShopSecurity,
  ask: { helper: string; device: string },
): Promise<{ data: ShopSecurity; ui: SecurityUi; reread: boolean }> {
  const helper = data.helpers.find((h) => h.id === ask.helper);
  const name = nameOrHelper(helper?.name ?? "");
  const device = deviceName(helper?.devices.find((d) => d.id === ask.device)?.kind ?? null);
  try {
    await call(data.shop, ask.helper, ask.device);
    return { data: withoutDevice(data, ask.helper, ask.device), ui: { ...SECURITY_START, notice: t("people.sec.done", { name, device }) }, reread: false };
  } catch (e) {
    const failed = unavailable(e);
    const code = failed.kind === "unavailable" ? failed.code : "internal";
    const message = failed.kind === "unavailable" ? refusalText(code, failed.message) : t("people.err.failed");
    return { data, ui: { ...SECURITY_START, error: message }, reread: MOVED_ON.has(code) };
  }
}

/** Counts the sign-outs on their way, per visit, so one left pending at shop A never stops shop B's failed recovery read from
 *  being shown, and A's late completion never takes away from B's count. */
export function pendingSignOuts() {
  const byVisit = new Map<number, number>();
  return {
    begin: (visit: number) => void byVisit.set(visit, (byVisit.get(visit) ?? 0) + 1),
    end: (visit: number) => {
      const left = (byVisit.get(visit) ?? 0) - 1;
      if (left > 0) byVisit.set(visit, left);
      else byVisit.delete(visit);
    },
    count: (visit: number) => byVisit.get(visit) ?? 0,
  };
}

/** Keeps a failed recovery read that came back while a sign-out was still on its way. That sign-out keeps its busy state, but its
 *  answer does not replace the failed read, so the failure is shown when the last sign-out of the visit ends, with a retry. A
 *  newer read or a retry (a different turn) or another visit makes the held failure out of date, and it is dropped. */
export function heldReadFailure<T>() {
  let held: { visit: number; turn: number; failure: T } | null = null;
  return {
    hold: (visit: number, turn: number, failure: T) => void (held = { visit, turn, failure }),
    clear: () => void (held = null),
    release: (visit: number, turn: number): T | null => {
      const now = held;
      held = null;
      return now && now.visit === visit && now.turn === turn ? now.failure : null;
    },
  };
}

/** The page's state and handlers, read when it is shown and again when the switcher shows another shop. */
export function useSecurity(shop: string | null, settled = true): SecurityProps {
  const client = useRef<RuntimeAdapter | null>(null);
  const viewing = useRef<string | null>(shop);
  viewing.current = shop;
  /** Counts the sign-outs that worked, so a read that began before the latest one is not put over the list it left. */
  const signedOut = useRef(0);
  /** Counts the times the page was set up for a shop, so a sign-out that finishes after the owner left and came back to the same shop
   *  does not write its older list or its busy state over the new visit. */
  const visits = useRef(0);
  /** Counts the recovery reads, so an older one that answers after a newer one is dropped, whether it worked or not. */
  const rereads = useRef(0);
  /** Counts the sign-outs on their way, so a recovery read that fails does not clear the busy state or confirmation of one of them. */
  const signing = useRef(pendingSignOuts());
  /** The recovery read's failure that arrived while a sign-out was still on its way, shown once that sign-out ends. */
  const held = useRef(heldReadFailure<Load<ShopSecurity>>());
  const [state, setState] = useState<Load<ShopSecurity>>(LOADING);
  const [ui, setUi] = useState<SecurityUi>(SECURITY_START);

  useEffect(() => {
    const own = createRuntime();
    client.current = own;
    return () => {
      client.current = null;
      own.close();
    };
  }, []);

  const ask = async <K extends Op>(op: K, params: OpParams<K>): Promise<OpResult<K>> => {
    const own = client.current;
    if (!own) throw { code: "disconnected", message: t("bot.offline") };
    if (own.status !== "open") await Promise.race([own.connect().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 0))]);
    return own.request(op, params);
  };
  // While a switch is pending the store still names the old shop but the runtime already answers for the new one, so a list read now
  // could be shown under the wrong name. A list whose own shop is not the one the page was set up for is refused for the same reason.
  const read = () =>
    load(async () => {
      const data = await ask("people.security", {});
      if (data.shop !== shop) throw { code: "internal", message: "The list is for another workspace." };
      return data;
    });

  useEffect(() => {
    visits.current += 1;
    setState(LOADING);
    setUi(SECURITY_START);
    if (!settled) return;
    let live = true;
    void read().then((r) => live && setState(r));
    return () => {
      live = false;
    };
    // `ask` reads the client from its ref, so it is the same whenever it is called.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop, settled]);

  return {
    state,
    ui,
    nowMs: Date.now(),
    onAsk: (helper, device) => {
      if (!ui.busy) setUi({ ...SECURITY_START, ask: { helper, device } });
    },
    onKeep: () => {
      if (!ui.busy) setUi(SECURITY_START);
    },
    onSignOut: () => {
      const open = ui.ask;
      if (!settled || ui.busy || !open || state.kind !== "ready") return;
      const data = state.value;
      const visit = visits.current;
      setUi({ ...ui, busy: true });
      signing.current.begin(visit);
      void signOutStep((at, helper, device) => ask("people.signOutDevice", { shop: at, helper, device }), data, open).then((step) => {
        signing.current.end(visit);
        if (viewing.current !== shop || visits.current !== visit) return;
        const worked = step.data !== data;
        if (worked) signedOut.current += 1;
        setState((now) => afterSignOut(now, worked, open));
        setUi(step.ui);
        // The recovery read that failed while this sign-out was pending is still the latest word on the list, and this sign-out
        // finishing does not mend it, so the failure and its retry are shown now.
        if (signing.current.count(visit) === 0) {
          const failure = held.current.release(visit, rereads.current);
          if (failure) {
            setState(failure);
            setUi(SECURITY_START);
          }
        }
        // A recovery read that a later successful sign-out supersedes is run again, because the list that sign-out left on screen
        // still holds the device this read would have removed, and nothing else would read it before the next visit.
        const recover = () => {
          const began = signedOut.current;
          const turn = ++rereads.current;
          void read().then((r) => {
            if (viewing.current !== shop || visits.current !== visit || rereads.current !== turn) return;
            if (signedOut.current !== began) {
              recover();
              return;
            }
            if (r.kind === "ready") {
              held.current.clear();
              setState(r);
              // A confirmation for a device the new list no longer has would leave every other sign-out button disabled with no way to close it.
              setUi((u) => (u.ask && !u.busy && !r.value.helpers.some((h) => h.id === u.ask!.helper && h.devices.some((d) => d.id === u.ask!.device)) ? SECURITY_START : u));
              return;
            }
            // A sign-out that began meanwhile keeps the list and its own busy state; its answer settles the page.
            if (signing.current.count(visit) > 0) {
              held.current.hold(visit, turn, r);
              return;
            }
            // The list could not be read again, so it may still be out of date: say so with a retry, and drop the sentence that
            // claims it was refreshed.
            setState(r);
            setUi(SECURITY_START);
          });
        };
        if (step.reread) recover();
      });
    },
    onRetry: () => {
      const visit = visits.current;
      // A retry is newer than any failure held for a sign-out to show, so that failure is out of date.
      rereads.current += 1;
      held.current.clear();
      setState(LOADING);
      void read().then((r) => viewing.current === shop && visits.current === visit && setState(r));
    },
  };
}

/** Settings › Security, for the shop the switcher shows. */
export function SecurityPage() {
  const s = useStore();
  const settled = s.shops.switching === null;
  return <SecurityView p={useSecurity(s.shops.current, settled)} own={<OwnDevicesView p={useOwnDevices(s.shops.current, settled)} />} pause={<PauseSwitch settled={settled} />} />;
}
