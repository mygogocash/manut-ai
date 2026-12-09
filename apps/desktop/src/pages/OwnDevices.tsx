// The owner's own signed-in devices, at the top of Settings › Security (item 237u; docs/decisions/237u-settings-workspace.md):
// every device where the owner is signed in to this workspace, this one first and marked, each other with Sign out, and Sign out
// everywhere else. This device has no Sign out here: the account menu's Sign out is the way off it, and the page says so.
//
// Each sign-out asks once more in place, with the safe answer holding the focus, and Escape is the safe answer too. What it says
// afterwards follows rule 7: a sign-out the runtime confirmed takes the device off the list; one known to have changed nothing
// (a refusal, being offline) leaves the list exactly as it was, with the reason, and the button is there to try again; one whose
// answer was lost says we could not confirm it and reads the list again rather than guess.
//
// A device signed out here is signed out of its account too (item 237u2; docs/decisions/237u2-device-signout.md): the API ends
// the account sign-in first, so when it cannot (`sign_out_unavailable`) nothing changed in the workspace and the list stands,
// and the device's other sessions here that shared that sign-in go off the list with it (`ended`).
//
// The list is the API's for the signed-in owner's own session (`owner.devices` of the security read), so it never holds another
// account's devices, and a device id from anyone else is refused as one that does not exist (`unknown_device`).
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { createRuntime, type RuntimeAdapter } from "../runtime";
import type { OwnDevice, OwnDevices } from "../runtime/workspace";
import { formKeys } from "./formKeys";
import { Loading } from "./Loading";
import { LOADING, load, unavailable, type Load } from "./load";
import { deviceLines, deviceName } from "./people";

/** What is being asked about: one device by id, or every other device. */
export type OwnAsk = { device: string } | { everywhere: true } | null;

export interface OwnUi {
  ask: OwnAsk;
  busy: boolean;
  error: string | null;
  notice: string | null;
}

export const OWN_START: OwnUi = { ask: null, busy: false, error: null, notice: null };

export interface OwnDevicesProps {
  state: Load<OwnDevices>;
  ui: OwnUi;
  nowMs: number;
  onAsk: (ask: Exclude<OwnAsk, null>) => void;
  onKeep: () => void;
  onConfirm: () => void;
  onRetry: () => void;
}

/** Read refusals that say why and offer no retry: none of them goes away by asking again. */
const LOAD_FINAL: Record<string, string> = { owner_session_only: "wsx.dev.noOwn" };

/** The page's words for a list that could not be read. */
export const loadText = (code: string): string => (code === "owner_session_only" ? t("wsx.dev.noOwn") : t("wsx.dev.failed"));

const sameAsk = (a: OwnAsk, b: OwnAsk): boolean =>
  a !== null && b !== null && ("everywhere" in a ? "everywhere" in b : "device" in b && b.device === a.device);

/** The question in place: nothing is signed out until the owner says so. */
function Question({ p, title, effect, testId }: { p: OwnDevicesProps; title: string; effect: string; testId: string }) {
  return (
    <div className="dialog" role="group" aria-labelledby={`${testId}-title`} onKeyDown={formKeys(p.ui.busy ? undefined : p.onKeep)} data-testid={testId}>
      <h3 id={`${testId}-title`}>{title}</h3>
      <p>{effect}</p>
      <div className="chips">
        <button type="button" className="btn danger solid" aria-disabled={p.ui.busy || undefined} onClick={() => !p.ui.busy && p.onConfirm()} data-testid="own-yes">
          {t("wsx.dev.yes")}
        </button>
        <button type="button" className="btn" autoFocus aria-disabled={p.ui.busy || undefined} onClick={() => !p.ui.busy && p.onKeep()} data-testid="own-keep">
          {t("wsx.dev.keep")}
        </button>
      </div>
    </div>
  );
}

function DeviceRow({ d, p }: { d: OwnDevice; p: OwnDevicesProps }) {
  const name = deviceName(d.kind);
  if (!d.current && sameAsk(p.ui.ask, { device: d.id })) {
    return <Question p={p} title={t("wsx.dev.ask", { device: name })} effect={t("wsx.dev.askEffect")} testId="own-question" />;
  }
  const [signedIn, seen] = deviceLines(d, p.nowMs);
  return (
    <div className="rowl" data-testid="own-device" data-device={d.id} data-current={d.current || undefined}>
      <span className="grow">
        <span className="nm">
          {name}
          {d.current && (
            <span className="tag" data-testid="own-this">
              {" "}
              {t("wsx.dev.this")}
            </span>
          )}
        </span>
        <span className="mut sub">{signedIn}</span>
        {!d.current && <span className="mut sub">{seen}</span>}
      </span>
      {!d.current && (
        <button
          type="button"
          className="btn ghost"
          aria-disabled={p.ui.busy || p.ui.ask !== null || undefined}
          onClick={() => !p.ui.busy && p.ui.ask === null && p.onAsk({ device: d.id })}
          aria-label={t("wsx.dev.signOutLabel", { device: name })}
          data-testid="own-sign-out"
          data-device={d.id}
        >
          {t("wsx.dev.signOut")}
        </button>
      )}
    </div>
  );
}

/** The section: its name and what it does, then the devices, or why they could not be read. */
export function OwnDevicesView({ p }: { p: OwnDevicesProps }) {
  const { state, ui } = p;
  const others = state.kind === "ready" ? state.value.devices.filter((d) => !d.current) : [];
  return (
    <section className="part" aria-labelledby="own-devices-title" data-testid="own-devices" aria-busy={state.kind === "loading" || undefined}>
      <div className="band">
        <h2 className="bh" id="own-devices-title" tabIndex={-1}>
          {t("wsx.dev.title")}
        </h2>
      </div>
      <p className="hint">{t("wsx.dev.hint")}</p>
      {/* One polite region for what the last press came to and why the list could not be read, so each change is said once. */}
      <div aria-live="polite">
        {state.kind === "unavailable" && (
          <p className="msg err" data-testid="own-unavailable-text">
            {loadText(state.code)}
          </p>
        )}
        {ui.error && (
          <p className="msg err" data-testid="own-error">
            {ui.error}
          </p>
        )}
        {ui.notice && (
          <p className="msg ok" data-testid="own-notice">
            {ui.notice}
          </p>
        )}
      </div>
      {state.kind === "loading" && <Loading label={t("wsx.dev.loading")} testId="own-loading" strip={false} />}
      {state.kind === "unavailable" && (
        <div data-testid="own-unavailable" data-code={state.code}>
          {!LOAD_FINAL[state.code] && (
            <button type="button" className="btn" onClick={p.onRetry} data-testid="own-retry">
              {t("wsx.dev.retry")}
            </button>
          )}
        </div>
      )}
      {state.kind === "ready" && state.value.devices.map((d) => <DeviceRow key={d.id} d={d} p={p} />)}
      {state.kind === "ready" && others.length === 0 && (
        <p className="none" data-testid="own-only">
          {t("wsx.dev.only")}
        </p>
      )}
      {state.kind === "ready" &&
        others.length > 0 &&
        (ui.ask !== null && "everywhere" in ui.ask ? (
          <Question p={p} title={t("wsx.dev.everywhereAsk")} effect={t("wsx.dev.everywhereEffect")} testId="own-everywhere-question" />
        ) : (
          <button
            type="button"
            className="btn"
            aria-disabled={ui.busy || ui.ask !== null || undefined}
            onClick={() => !ui.busy && ui.ask === null && p.onAsk({ everywhere: true })}
            data-testid="own-everywhere"
          >
            {t("wsx.dev.everywhere")}
          </button>
        ))}
    </section>
  );
}

/** Refusals a sign-out is known to have changed nothing on, each with its words. `unknown_device` and `this_device` say the
 *  list was out of date or the wrong row, so the list is read again after them. */
const KNOWN: Record<string, { key: "wsx.dev.failedChange" | "wsx.dev.gone" | "wsx.dev.thisDevice" | "wsx.dev.notSignedOut"; reread: boolean }> = {
  // The account sign-in could not be ended, so the API wrote nothing in the workspace (item 237u2): the list stands as it is.
  sign_out_unavailable: { key: "wsx.dev.notSignedOut", reread: false },
  // Another device of the owner's is signing this one out at this moment (CodeRabbit on #921): the API refused before it
  // ended any sign-in, so nothing changed, and the list is read again, since this device may be signed out by it.
  sign_out_busy: { key: "wsx.dev.failedChange", reread: true },
  unknown_device: { key: "wsx.dev.gone", reread: true },
  this_device: { key: "wsx.dev.thisDevice", reread: true },
  owner_only: { key: "wsx.dev.failedChange", reread: false },
  owner_session_only: { key: "wsx.dev.failedChange", reread: false },
  not_found: { key: "wsx.dev.failedChange", reread: false },
  refused: { key: "wsx.dev.failedChange", reread: false },
  offline: { key: "wsx.dev.failedChange", reread: false },
  signed_out: { key: "wsx.dev.failedChange", reread: false },
  disconnected: { key: "wsx.dev.failedChange", reread: false },
  practice: { key: "wsx.dev.failedChange", reread: false },
};

/** Which devices a sign-out took off: their ids, or null for every device but this one. */
export type OwnGone = string[] | null;

/** What a sign-out came to: the list now (the one given, when nothing is known to have changed), what to say, whether to read
 *  the list again because what happened is not known or the list was out of date, and which devices went (`gone`). A device's
 *  other sessions here that shared its account sign-in go with it (item 237u2), when the runtime names them. */
export async function ownSignOutStep(
  call: { device: (shop: string, device: string) => Promise<{ device: string; ended?: string[] }>; others: (shop: string) => Promise<{ signedOut: number }> },
  data: OwnDevices,
  ask: Exclude<OwnAsk, null>,
): Promise<{ data: OwnDevices; ui: OwnUi; reread: boolean; changed: boolean; gone: OwnGone }> {
  try {
    if ("everywhere" in ask) {
      const done = await call.others(data.shop);
      return {
        data: { ...data, devices: withoutGone(data.devices, null) },
        ui: { ...OWN_START, notice: t("wsx.dev.everywhereDone", { count: done.signedOut }) },
        reread: false,
        changed: true,
        gone: null,
      };
    }
    const kind = data.devices.find((d) => d.id === ask.device)?.kind ?? null;
    const done = await call.device(data.shop, ask.device);
    const gone = done.ended ?? [ask.device];
    return {
      data: { ...data, devices: withoutGone(data.devices, gone) },
      ui: { ...OWN_START, notice: t("wsx.dev.done", { device: deviceName(kind) }) },
      reread: false,
      changed: true,
      gone,
    };
  } catch (e) {
    const failed = unavailable(e);
    const code = failed.kind === "unavailable" ? failed.code : "internal";
    const known = KNOWN[code];
    if (known) return { data, ui: { ...OWN_START, error: t(known.key) }, reread: known.reread, changed: false, gone: [] };
    // The answer was lost, so the sign-out may have happened: say so, and read the list again instead of guessing.
    return { data, ui: { ...OWN_START, error: t("wsx.dev.unknownChange") }, reread: true, changed: false, gone: [] };
  }
}

/** `devices` less the ones in `gone` (every one but this device when it is null). This device is never taken off. */
const withoutGone = (devices: OwnDevice[], gone: OwnGone): OwnDevice[] => devices.filter((d) => d.current || (gone !== null && !gone.includes(d.id)));

/** What the list shows when a sign-out's answer arrives: one that worked takes the devices that went off the list now shown (a
 *  newer read may have put that up since), and one that did not leaves the list alone. */
export function afterOwnSignOut(current: Load<OwnDevices>, gone: OwnGone, worked: boolean): Load<OwnDevices> {
  if (!worked || current.kind !== "ready") return current;
  return { kind: "ready", value: { ...current.value, devices: withoutGone(current.value.devices, gone) } };
}

/** The section's state and handlers for the workspace the switcher shows, read again whenever that changes. */
export function useOwnDevices(shop: string | null, settled = true): OwnDevicesProps {
  const client = useRef<RuntimeAdapter | null>(null);
  /** Taken each time the section is set up for a workspace and when it goes, so nothing from an older one lands. */
  const visit = useRef(0);
  /** Taken by each read, so an older read that answers last is dropped. */
  const reads = useRef(0);
  /** Counts the sign-outs that worked, so a read that began before one is read again rather than bring the device back. */
  const worked = useRef(0);
  /** Where the focus goes back to when a question closes: the row's button, or Sign out everywhere else. */
  const opener = useRef<string | null>(null);
  const [state, setState] = useState<Load<OwnDevices>>(LOADING);
  const [ui, setUi] = useState<OwnUi>(OWN_START);

  useEffect(() => {
    const own = createRuntime();
    client.current = own;
    return () => {
      client.current = null;
      own.close();
    };
  }, []);

  const ask = async <R,>(op: Parameters<RuntimeAdapter["request"]>[0], params: unknown): Promise<R> => {
    const own = client.current;
    if (!own) throw { code: "disconnected", message: t("bot.offline") };
    if (own.status !== "open") await Promise.race([own.connect().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 0))]);
    return (await own.request(op, params as never)) as R;
  };

  // A list read while the switcher is between workspaces, or one the runtime says is another workspace's, is refused, so another
  // workspace's devices are never shown under this one.
  const read = (mine: number) => {
    const turn = ++reads.current;
    const began = worked.current;
    setState(LOADING);
    void load(async () => {
      const data = await ask<OwnDevices>("workspace.devices", {});
      if (data.shop !== shop) throw { code: "internal", message: "The list is for another workspace." };
      return data;
    }).then((r) => {
      if (visit.current !== mine || reads.current !== turn) return;
      if (worked.current !== began) return read(mine);
      setState(r);
    });
  };

  useEffect(() => {
    const mine = ++visit.current;
    setState(LOADING);
    setUi(OWN_START);
    if (settled && shop) read(mine);
    return () => {
      visit.current += 1;
    };
    // `read` reads the client from its ref, so it is the same whenever it is called.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop, settled]);

  // Focus goes back to the button that opened a question when it closes, or to the section's name when that button went with
  // the device it signed out.
  useEffect(() => {
    if (ui.ask !== null || ui.busy || opener.current === null || typeof document === "undefined") return;
    const back = document.querySelector<HTMLElement>(opener.current) ?? document.getElementById("own-devices-title");
    opener.current = null;
    back?.focus();
  }, [ui.ask, ui.busy]);

  return {
    state,
    ui,
    nowMs: Date.now(),
    onAsk: (next) => {
      if (ui.busy) return;
      opener.current = "everywhere" in next ? '[data-testid="own-everywhere"]' : `[data-testid="own-sign-out"][data-device="${CSS.escape(next.device)}"]`;
      setUi({ ...OWN_START, ask: next });
    },
    onKeep: () => {
      if (!ui.busy) setUi(OWN_START);
    },
    onConfirm: () => {
      const open = ui.ask;
      if (!settled || ui.busy || !open || state.kind !== "ready") return;
      const mine = visit.current;
      setUi({ ...ui, busy: true });
      void ownSignOutStep(
        {
          device: (at, device) => ask("workspace.signOutDevice", { shop: at, device }),
          others: (at) => ask("workspace.signOutOthers", { shop: at }),
        },
        state.value,
        open,
      ).then((step) => {
        if (visit.current !== mine) return;
        if (step.changed) worked.current += 1;
        setState((now) => afterOwnSignOut(now, step.gone, step.changed));
        setUi(step.ui);
        if (step.reread) {
          // The error stays over the list the read brings, since it says why the list was read again.
          read(mine);
        }
      });
    },
    onRetry: () => read(visit.current),
  };
}
