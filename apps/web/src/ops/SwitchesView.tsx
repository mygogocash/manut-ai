import { useState } from "react";
import { useApi, type FeatureFlag } from "../api";
import { useLoad } from "./useLoad";
import { isAuthError, switchesErrorText, switchesWords as W } from "./words";

/// The Switches page: every capability's kill switch as the API reads it now (`GET /v1/admin/flags`), and the one control that
/// turns each on or off (`PUT /v1/admin/flags`, naming that switch alone; docs/turning-on.md). Before it, turning one on was a
/// request made by hand. A switch acts at once, for every shop on this API, with no deploy, so each press asks first, in its row,
/// in words that say what will happen, and sends nothing until it is answered yes. One change runs at a time, so a double press
/// sends one request, and the switches are read again after every change, whether it went through or not, so the page never
/// shows a switch where it is not. It adds no new power: the same operator key and Access sign-in reach the same route.

const listStyle = { listStyle: "none", margin: 0, padding: 0 } as const;
const rowStyle = { borderTop: "1px solid var(--line)", flexWrap: "wrap", alignItems: "flex-start" } as const;

export function SwitchesView({ onForget }: { onForget: () => void }) {
  const api = useApi();
  const flags = useLoad(() => api.getFlags(), "flags");
  /// The one switch whose question is open. Asking about another closes it, so two are never open at once.
  const [asking, setAsking] = useState<FeatureFlag | null>(null);
  const [busy, setBusy] = useState<FeatureFlag | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);

  async function turn(flag: FeatureFlag, on: boolean, name: string) {
    if (busy) return;
    setBusy(flag);
    setProblem(null);
    setNotice(null);
    try {
      await api.setFlag(flag, on);
      setNotice(W.changed(name, on));
    } catch (caught) {
      setProblem(caught);
    } finally {
      setAsking(null);
      setBusy(null);
      flags.reload();
    }
  }

  const readFailed = flags.error && !flags.data;
  return (
    <>
      <div className="top">
        <h1>{W.title}</h1>
        <div className="acts">
          <button type="button" className="btn ghost" disabled={busy !== null} onClick={flags.reload}>
            {W.refresh}
          </button>
        </div>
      </div>
      <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16, maxWidth: 880 }}>
        <p className="hint" style={{ margin: 0 }}>
          {W.intro}
        </p>
        {problem || readFailed ? (
          <div className="banner err" role="alert">
            <span className="grow">{switchesErrorText(problem ?? flags.error, problem ? "write" : "read")}</span>
            {isAuthError(problem ?? flags.error) ? (
              <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={onForget}>
                {W.anotherKey}
              </button>
            ) : readFailed ? (
              <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={flags.reload}>
                {W.tryAgain}
              </button>
            ) : null}
          </div>
        ) : null}
        {notice && (
          <div className="banner ok" role="status">
            <span className="grow">{notice}</span>
          </div>
        )}
        {!flags.data ? (
          readFailed ? null : <div className="skel" style={{ height: 160 }} aria-label={W.loading} />
        ) : (
          <ul style={listStyle} aria-label={W.title}>
            {W.rows.map((row) => {
              const on = flags.data?.[row.flag] === true;
              const open = asking === row.flag;
              const id = `switch-${row.flag}`;
              return (
                <li key={row.flag} className="rowl" style={rowStyle}>
                  <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                    <span style={{ fontWeight: 500 }}>
                      {row.name} <code className="mut" style={{ fontSize: 12 }}>{row.flag}</code>
                    </span>
                    <span className="mut" style={{ fontSize: 13 }}>{row.does}</span>
                  </span>
                  <span className={on ? "tag ok" : "tag"}>{on ? W.on : W.off}</span>
                  <button type="button" className="btn ghost" disabled={busy !== null}
                    aria-label={on ? W.turnOffLabel(row.name) : W.turnOnLabel(row.name)}
                    onClick={() => setAsking(open ? null : row.flag)}>
                    {on ? W.turnOff : W.turnOn}
                  </button>
                  {open && (
                    <div className="dialog" role="dialog" aria-labelledby={id} style={{ flexBasis: "100%", maxWidth: 560 }}>
                      <h3 id={id}>{on ? W.askOff(row.name) : W.askOn(row.name)}</h3>
                      <p style={{ margin: 0 }}>{row.does}</p>
                      <p className="mut" style={{ margin: 0 }}>{on ? W.offNote : W.onNote}</p>
                      <div className="chips">
                        <button type="button" className={on ? "btn danger solid" : "btn dark"} disabled={busy !== null}
                          aria-busy={busy === row.flag ? true : undefined} onClick={() => void turn(row.flag, !on, row.name)}>
                          {busy === row.flag ? W.turning : on ? W.turnOff : W.turnOn}
                        </button>
                        <button type="button" className="btn" disabled={busy !== null} onClick={() => setAsking(null)}>
                          {W.keep}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
