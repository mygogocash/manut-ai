import { useState, type FormEvent } from "react";
import { useApi, type CreatedLineConnection, type Shop } from "../api";
import { CopyButton } from "./CopyButton";
import { isAuthError, lineConnectErrorText, lineConnectWords as W } from "./words";

/// Connecting a shop's LINE account from the console (`POST /v1/admin/pilot/line-connections`; docs/turning-on.md, "Turning on
/// for Cohort A"). Before it, the console said to connect a shop's LINE account and had no way to. The owner hands over three
/// things from LINE Developers Console, and the API asks LINE which bot the token is for, so nobody has to find an id LINE's
/// console does not show. The secret and the token are typed into password fields and sent once; the page lets them go when the
/// API takes them or the form is closed, and no route ever answers them back. What comes back is the webhook URL, shown with a
/// Copy button and what to do with it in LINE's console. A shop already connected offers to connect again, and says first that
/// it replaces the connection. One request at a time: a double press sends one.

export function LineConnect({ shop, onConnected, onForget }: {
  shop: Shop;
  /// Called once the API has the connection, so the shop's line in the console can say so.
  onConnected: () => void;
  onForget: () => void;
}) {
  const api = useApi();
  const connected = Boolean(shop.lineConnectionId);
  const [open, setOpen] = useState(!connected);
  const [channelId, setChannelId] = useState("");
  const [channelSecret, setChannelSecret] = useState("");
  const [channelAccessToken, setChannelAccessToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [made, setMade] = useState<CreatedLineConnection | null>(null);
  const ready = channelId.trim() !== "" && channelSecret.trim() !== "" && channelAccessToken.trim() !== "";
  const titleId = `line-connect-${shop.tenant}`;

  function close() {
    setOpen(false);
    setChannelId("");
    setChannelSecret("");
    setChannelAccessToken("");
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      // No bot is named: the API asks LINE for it with the token (docs/pilot-api.md, the line-connections row).
      const created = await api.createLineConnection({ tenant: shop.tenant, channelId: channelId.trim(),
        channelSecret: channelSecret.trim(), channelAccessToken: channelAccessToken.trim() });
      setMade(created);
      close();
      onConnected();
    } catch (caught) {
      // The three stay in the form so a passing failure needs only another press; nothing was stored.
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={titleId} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {made && (
        <div className="banner ok" role="status" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
          <span>{W.connected}</span>
          <span className="mut" style={{ fontSize: 13 }}>{W.webhookLabel}</span>
          <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <code style={{ overflowWrap: "anywhere" }}>{made.webhookUrl}</code>
            <CopyButton text={made.webhookUrl} what={W.copyWhat} thing="webhook URL" />
          </span>
          <span style={{ fontSize: 13 }}>{W.webhookHelp}</span>
        </div>
      )}
      {open ? (
        <form noValidate onSubmit={(e) => void submit(e)} aria-labelledby={titleId} className="box"
          style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 id={titleId} className="h2">{W.title}</h2>
          <p className="hint" style={{ margin: 0 }}>{W.help}</p>
          {connected && <p style={{ margin: 0 }}>{W.againNote}</p>}
          <div className="field">
            <label htmlFor={`${titleId}-channel`}>{W.channelId}</label>
            <input id={`${titleId}-channel`} className="input" autoComplete="off" inputMode="numeric" value={channelId}
              onChange={(event) => setChannelId(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${titleId}-secret`}>{W.channelSecret}</label>
            <input id={`${titleId}-secret`} className="input" type="password" autoComplete="off" value={channelSecret}
              onChange={(event) => setChannelSecret(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${titleId}-token`}>{W.token}</label>
            <input id={`${titleId}-token`} className="input" type="password" autoComplete="off" value={channelAccessToken}
              onChange={(event) => setChannelAccessToken(event.target.value)} />
          </div>
          {error ? (
            <div className="banner err" role="alert">
              <span className="grow">{lineConnectErrorText(error)}</span>
              {isAuthError(error) && (
                <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={onForget}>
                  {W.anotherKey}
                </button>
              )}
            </div>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="submit" className="btn dark" disabled={!ready || busy} aria-busy={busy ? true : undefined}>
              {busy ? W.connecting : W.connect}
            </button>
            {connected && (
              <button type="button" className="btn" disabled={busy} onClick={close}>
                {W.cancel}
              </button>
            )}
          </div>
        </form>
      ) : (
        <div>
          <h2 id={titleId} className="vh">{W.title}</h2>
          <button type="button" className="btn ghost" onClick={() => {
            setMade(null);
            setOpen(true);
          }}>
            {W.again}
          </button>
        </div>
      )}
    </section>
  );
}
