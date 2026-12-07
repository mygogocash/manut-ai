// Sites (item 344b): the sites the team signs in to for the owner, the machines that run the team's browser, and Google Sheets.
// Every change is a press of a button the person made, sent through the host's `SitesApi` (the web's `/v1/web/vault/*` and
// `/v1/web/google*` routes, which the API checks as the desktop's Connections are checked: owner only, the vault's own rules).
//
// A password is the one secret here, and it never lives in React: it is typed into the browser's own field (PasswordField.tsx),
// read once at the press that sends it, emptied in that same step, and passed straight to the host's call. No list shows one; a
// sign-in says only that a password is set, and when.
//
// Removing a sign-in or an outpost, or disconnecting Google, asks once first and then uses the route the desktop's removal uses.
// Escape, Back, a swipe or leaving the page closes whatever is open and sends nothing.
import { Button, Checkbox, Field } from "@manut/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { fill } from "../strings/frame";
import type { SitesWords } from "./dataWords";
import { lastMonth, originsOf, SIGN_IN_MEMBERS, type BooksRun, type Done, type GoogleState, type OutpostItem, type SignInItem, type SitesApi } from "./model";
import { PasswordField, takePassword } from "./PasswordField";
import { useList, whenOf } from "./ScheduledPage";
import "./controls.css";

const say = (w: SitesWords, code: string) => w.refusal[code] ?? w.changeFailed;

/** One press: the host's answer, with a throw read as no answer. */
async function attempt<T>(work: () => Promise<Done<T>>): Promise<Done<T>> {
  try {
    return await work();
  } catch {
    return { ok: false, code: "network" };
  }
}

/** Escape closes what is open, and nothing is sent. */
function useEscape(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, close]);
}

export interface SitesPageProps {
  words: SitesWords;
  api: SitesApi;
  now?: () => number;
}

export function SitesPage({ words: w, api, now = Date.now }: SitesPageProps) {
  return (
    <div className="pc-page" data-testid="sites">
      <p className="pc-lead">{w.sitesHint}</p>
      <SignIns w={w} api={api} />
      <Outposts w={w} api={api} />
      <Google w={w} api={api} now={now} />
    </div>
  );
}

function Loading({ w, failed, retry, testId }: { w: SitesWords; failed: string | null; retry: () => void; testId: string }) {
  return failed !== null ? (
    <>
      <p className="pc-say" role="alert">
        {w.loadFailed}
      </p>
      <Button kind="secondary" onClick={retry} testId={`${testId}-retry`}>
        {w.retry}
      </Button>
    </>
  ) : (
    <p className="pc-say" role="status">
      {w.loading}
    </p>
  );
}

function Members({ w, chosen, set }: { w: SitesWords; chosen: readonly string[]; set: (next: string[]) => void }) {
  return (
    <fieldset className="pc-fieldset">
      <legend className="pc-label">{w.membersLabel}</legend>
      {SIGN_IN_MEMBERS.map((m) => (
        <Checkbox
          key={m}
          label={w.memberNames[m] ?? m}
          checked={chosen.includes(m)}
          onChange={(on) => set(on ? [...chosen.filter((x) => x !== m), m] : chosen.filter((x) => x !== m))}
          testId={`member-${m}`}
        />
      ))}
    </fieldset>
  );
}

// ---- Saved sign-ins ---------------------------------------------------------------------------------------------------

type Panel = { id: string; what: "password" | "members" | "rename" | "change" | "remove" };

function SignIns({ w, api }: { w: SitesWords; api: SitesApi }) {
  const read = useCallback(() => api.signIns(), [api]);
  const { items, setItems, failed, load } = useList<SignInItem>(read);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [adding, setAdding] = useState(false);
  // What the open panel edits, other than a password: the site's name, its addresses, its account and who may use it.
  const [site, setSite] = useState("");
  const [origins, setOrigins] = useState("");
  const [username, setUsername] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const password = useRef<HTMLInputElement>(null);
  const close = useCallback(() => {
    // Closing empties the password field too, so nothing typed waits in the page.
    takePassword(password);
    setPanel(null);
    setAdding(false);
  }, []);
  useEscape(panel !== null || adding, close);

  function openPanel(s: SignInItem, what: Panel["what"]) {
    takePassword(password);
    setAdding(false);
    setNote(null);
    setSaid(null);
    setSite(s.site);
    setOrigins(s.origins.join("\n"));
    setUsername(s.username);
    setMembers([...s.members]);
    setPanel({ id: s.id, what });
  }

  function openAdd() {
    takePassword(password);
    setPanel(null);
    setNote(null);
    setSaid(null);
    setSite("");
    setOrigins("");
    setUsername("");
    setMembers([]);
    setAdding(true);
  }

  async function run(id: string, work: () => Promise<Done<SignInItem>>, added = false) {
    setBusy(id);
    setNote(null);
    const got = await attempt(work);
    setBusy(null);
    if (!got.ok) {
      setNote({ id, text: say(w, got.code) });
      return;
    }
    setItems((now) => (added ? [...(now ?? []), got.value] : (now ?? []).map((s) => (s.id === id ? got.value : s))));
    setPanel(null);
    setAdding(false);
    setSaid(w.saved);
  }

  /** The password is read and the field emptied before anything is awaited, so it is gone whatever the answer. */
  function add() {
    if (busy) return;
    const typed = takePassword(password);
    if (typed.length === 0) {
      setNote({ id: "new", text: say(w, "invalid_password") });
      return;
    }
    void run("new", () => api.add({ site: site.trim(), origins: originsOf(origins), username: username.trim(), members }, typed), true);
  }

  function setNewPassword(s: SignInItem) {
    if (busy) return;
    const typed = takePassword(password);
    if (typed.length === 0) {
      setNote({ id: s.id, text: say(w, "invalid_password") });
      return;
    }
    void run(s.id, () => api.setPassword(s.id, typed));
  }

  function change(s: SignInItem) {
    if (busy) return;
    const typed = takePassword(password);
    void run(s.id, () => api.change(s.id, originsOf(origins), username.trim(), typed.length > 0 ? typed : null));
  }

  async function remove(s: SignInItem) {
    if (busy) return;
    setBusy(s.id);
    setNote(null);
    const got = await attempt(() => api.remove(s.id));
    setBusy(null);
    if (got.ok || got.code === "sign_in_not_found") {
      setPanel(null);
      setItems((now) => (now ?? []).filter((x) => x.id !== s.id));
    } else setNote({ id: s.id, text: say(w, got.code) });
  }

  const names = (list: readonly string[]) => list.map((m) => w.memberNames[m] ?? m).join(", ");

  return (
    <section className="pc-section" aria-labelledby="sites-signins" data-testid="sign-ins">
      <h2 className="pc-heading" id="sites-signins">
        {w.signIns}
      </h2>
      {items === null ? (
        <Loading w={w} failed={failed} retry={() => void load()} testId="sign-ins" />
      ) : (
        <>
          {said && (
            <p className="pc-say" role="status" data-testid="sign-ins-said">
              {said}
            </p>
          )}
          {items.length === 0 && <p className="pc-say">{w.signInsEmpty}</p>}
          <ul className="pc-list">
            {items.map((s) => {
              const mine = busy === s.id;
              const open = panel?.id === s.id ? panel.what : null;
              return (
                <li key={s.id} className="pc-card" data-testid="sign-in" data-sign-in={s.id} aria-busy={mine || undefined}>
                  <h3 className="pc-name">{s.site}</h3>
                  <p className="pc-meta">{s.username}</p>
                  <p className="pc-meta" data-testid="sign-in-members">
                    {fill(w.usedBy, { names: names(s.members) })}
                  </p>
                  <p className="pc-meta" data-testid="sign-in-password">
                    {s.broken ? `${w.broken} · ` : ""}
                    {fill(w.passwordSet, { when: whenOf(s.passwordSetAt) })}
                  </p>
                  {open === null && (
                    <div className="pc-actions">
                      <Button kind="secondary" disabled={busy !== null} aria-label={fill(w.newPasswordNamed, { site: s.site })} onClick={() => openPanel(s, "password")} testId="sign-in-password-open">
                        {w.newPassword}
                      </Button>
                      <Button kind="secondary" disabled={busy !== null} aria-label={fill(w.whoMayUseNamed, { site: s.site })} onClick={() => openPanel(s, "members")} testId="sign-in-members-open">
                        {w.whoMayUse}
                      </Button>
                      <Button kind="quiet" disabled={busy !== null} aria-label={fill(w.renameNamed, { site: s.site })} onClick={() => openPanel(s, "rename")} testId="sign-in-rename-open">
                        {w.rename}
                      </Button>
                      <Button kind="quiet" disabled={busy !== null} aria-label={fill(w.changeAccountNamed, { site: s.site })} onClick={() => openPanel(s, "change")} testId="sign-in-change-open">
                        {w.changeAccount}
                      </Button>
                      <Button kind="quiet" disabled={busy !== null} aria-label={fill(w.removeNamed, { site: s.site })} onClick={() => openPanel(s, "remove")} testId="sign-in-remove">
                        {w.remove}
                      </Button>
                    </div>
                  )}
                  {open === "password" && (
                    <div className="pc-form" data-testid="sign-in-password-form">
                      <PasswordField label={w.passwordLabel} inputRef={password} testId="password-field" />
                      <div className="pc-actions">
                        <Button kind="primary" busy={mine} busyLabel="…" onClick={() => setNewPassword(s)} testId="password-save">
                          {w.save}
                        </Button>
                        <Button kind="quiet" disabled={mine} onClick={close} testId="panel-cancel">
                          {w.cancel}
                        </Button>
                      </div>
                    </div>
                  )}
                  {open === "members" && (
                    <div className="pc-form" data-testid="sign-in-members-form">
                      <Members w={w} chosen={members} set={setMembers} />
                      <div className="pc-actions">
                        <Button kind="primary" busy={mine} busyLabel="…" disabled={members.length === 0} onClick={() => void run(s.id, () => api.setMembers(s.id, members))} testId="members-save">
                          {w.save}
                        </Button>
                        <Button kind="quiet" disabled={mine} onClick={close} testId="panel-cancel">
                          {w.cancel}
                        </Button>
                      </div>
                    </div>
                  )}
                  {open === "rename" && (
                    <div className="pc-form" data-testid="sign-in-rename-form">
                      <Field label={w.siteLabel} value={site} onChange={setSite} limit={80} testId="rename-field" />
                      <div className="pc-actions">
                        <Button kind="primary" busy={mine} busyLabel="…" disabled={site.trim().length === 0} onClick={() => void run(s.id, () => api.rename(s.id, site.trim()))} testId="rename-save">
                          {w.save}
                        </Button>
                        <Button kind="quiet" disabled={mine} onClick={close} testId="panel-cancel">
                          {w.cancel}
                        </Button>
                      </div>
                    </div>
                  )}
                  {open === "change" && (
                    <div className="pc-form" data-testid="sign-in-change-form">
                      <Field label={w.originsLabel} help={w.originsHelp} value={origins} onChange={setOrigins} multiline rows={2} testId="change-origins" />
                      <Field label={w.usernameLabel} value={username} onChange={setUsername} autoComplete="off" testId="change-username" />
                      <PasswordField label={w.passwordLabel} help={w.passwordChangeHelp} inputRef={password} testId="password-field" />
                      <div className="pc-actions">
                        <Button kind="primary" busy={mine} busyLabel="…" onClick={() => change(s)} testId="change-save">
                          {w.save}
                        </Button>
                        <Button kind="quiet" disabled={mine} onClick={close} testId="panel-cancel">
                          {w.cancel}
                        </Button>
                      </div>
                    </div>
                  )}
                  {open === "remove" && (
                    <div className="pc-ask" role="group" aria-label={fill(w.removeNamed, { site: s.site })} data-testid="sign-in-remove-ask">
                      <p>{fill(w.removeSignInAsk, { site: s.site, username: s.username })}</p>
                      <div className="pc-actions">
                        <Button kind="danger" busy={mine} busyLabel="…" onClick={() => void remove(s)} testId="remove-yes">
                          {w.removeYes}
                        </Button>
                        <Button kind="quiet" disabled={mine} onClick={close} testId="remove-keep">
                          {w.keep}
                        </Button>
                      </div>
                    </div>
                  )}
                  {note?.id === s.id && (
                    <p className="pc-error" role="alert" data-testid="sign-in-error">
                      {note.text}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {adding ? (
            <div className="pc-card pc-form" data-testid="sign-in-add-form">
              <h3 className="pc-name">{w.addSignIn}</h3>
              <Field label={w.siteLabel} value={site} onChange={setSite} limit={80} testId="add-site" />
              <Field label={w.originsLabel} help={w.originsHelp} value={origins} onChange={setOrigins} multiline rows={2} testId="add-origins" />
              <Field label={w.usernameLabel} value={username} onChange={setUsername} autoComplete="off" testId="add-username" />
              <PasswordField label={w.passwordLabel} inputRef={password} testId="password-field" />
              <Members w={w} chosen={members} set={setMembers} />
              <div className="pc-actions">
                <Button
                  kind="primary"
                  busy={busy === "new"}
                  busyLabel="…"
                  disabled={site.trim().length === 0 || originsOf(origins).length === 0 || username.trim().length === 0 || members.length === 0}
                  onClick={add}
                  testId="add-save"
                >
                  {w.add}
                </Button>
                <Button kind="quiet" disabled={busy === "new"} onClick={close} testId="panel-cancel">
                  {w.cancel}
                </Button>
              </div>
              {note?.id === "new" && (
                <p className="pc-error" role="alert" data-testid="add-error">
                  {note.text}
                </p>
              )}
            </div>
          ) : (
            <div className="pc-actions">
              <Button kind="secondary" disabled={busy !== null} onClick={openAdd} testId="sign-in-add">
                {w.addSignIn}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ---- Outposts ---------------------------------------------------------------------------------------------------------

function Outposts({ w, api }: { w: SitesWords; api: SitesApi }) {
  const read = useCallback(() => api.outposts(), [api]);
  const { items, setItems, failed, load } = useList<OutpostItem>(read);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const [panel, setPanel] = useState<{ id: string; what: "rename" | "remove" } | null>(null);
  const [name, setName] = useState("");
  const close = useCallback(() => setPanel(null), []);
  useEscape(panel !== null, close);

  async function rename(o: OutpostItem) {
    if (busy) return;
    setBusy(o.id);
    setNote(null);
    const got = await attempt(() => api.renameOutpost(o.id, name.trim()));
    setBusy(null);
    if (got.ok) {
      setItems((now) => (now ?? []).map((x) => (x.id === o.id ? got.value : x)));
      setPanel(null);
    } else setNote({ id: o.id, text: say(w, got.code) });
  }

  async function remove(o: OutpostItem) {
    if (busy) return;
    setBusy(o.id);
    setNote(null);
    const got = await attempt(() => api.removeOutpost(o.id));
    setBusy(null);
    if (got.ok || got.code === "outpost_not_found") {
      setPanel(null);
      setItems((now) => (now ?? []).filter((x) => x.id !== o.id));
    } else setNote({ id: o.id, text: say(w, got.code) });
  }

  return (
    <section className="pc-section" aria-labelledby="sites-outposts" data-testid="outposts">
      <h2 className="pc-heading" id="sites-outposts">
        {w.outposts}
      </h2>
      <p className="pc-hint">{w.outpostsHint}</p>
      {items === null ? (
        <Loading w={w} failed={failed} retry={() => void load()} testId="outposts" />
      ) : (
        <>
          {items.length === 0 && <p className="pc-say">{w.outpostsEmpty}</p>}
          <ul className="pc-list">
            {items.map((o) => {
              const mine = busy === o.id;
              const open = panel?.id === o.id ? panel.what : null;
              return (
                <li key={o.id} className="pc-card" data-testid="outpost" data-outpost={o.id} aria-busy={mine || undefined}>
                  <h3 className="pc-name">{o.name}</h3>
                  <p className="pc-meta">
                    {o.kind === "this_mac" ? w.thisMac : w.cloud} · {o.online ? w.online : w.asleep}
                  </p>
                  {open === null && (
                    <div className="pc-actions">
                      <Button
                        kind="secondary"
                        disabled={busy !== null}
                        aria-label={fill(w.renameOutpostNamed, { name: o.name })}
                        onClick={() => {
                          setName(o.name);
                          setNote(null);
                          setPanel({ id: o.id, what: "rename" });
                        }}
                        testId="outpost-rename-open"
                      >
                        {w.rename}
                      </Button>
                      <Button kind="quiet" disabled={busy !== null} aria-label={fill(w.removeOutpostNamed, { name: o.name })} onClick={() => setPanel({ id: o.id, what: "remove" })} testId="outpost-remove">
                        {w.remove}
                      </Button>
                    </div>
                  )}
                  {open === "rename" && (
                    <div className="pc-form">
                      <Field label={w.outpostNameLabel} value={name} onChange={setName} limit={80} testId="outpost-name" />
                      <div className="pc-actions">
                        <Button kind="primary" busy={mine} busyLabel="…" disabled={name.trim().length === 0} onClick={() => void rename(o)} testId="outpost-rename-save">
                          {w.save}
                        </Button>
                        <Button kind="quiet" disabled={mine} onClick={close} testId="panel-cancel">
                          {w.cancel}
                        </Button>
                      </div>
                    </div>
                  )}
                  {open === "remove" && (
                    <div className="pc-ask" role="group" aria-label={fill(w.removeOutpostNamed, { name: o.name })} data-testid="outpost-remove-ask">
                      <p>{fill(w.removeOutpostAsk, { name: o.name })}</p>
                      <div className="pc-actions">
                        <Button kind="danger" busy={mine} busyLabel="…" onClick={() => void remove(o)} testId="outpost-remove-yes">
                          {w.removeYes}
                        </Button>
                        <Button kind="quiet" disabled={mine} onClick={close} testId="outpost-remove-keep">
                          {w.keep}
                        </Button>
                      </div>
                    </div>
                  )}
                  {note?.id === o.id && (
                    <p className="pc-error" role="alert" data-testid="outpost-error">
                      {note.text}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

// ---- Google -----------------------------------------------------------------------------------------------------------

function Google({ w, api, now }: { w: SitesWords; api: SitesApi; now: () => number }) {
  const [state, setState] = useState<GoogleState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<"connect" | "disconnect" | "books" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [consent, setConsent] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [month, setMonth] = useState(() => lastMonth(now()));
  const alive = useRef(true);
  const close = useCallback(() => setAsking(false), []);
  useEscape(asking, close);

  const load = useCallback(async () => {
    setFailed(null);
    const got = await attempt(() => api.google());
    if (!alive.current) return;
    if (got.ok) setState(got.value);
    else setFailed(got.code);
  }, [api]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  async function connect() {
    if (busy) return;
    setBusy("connect");
    setNote(null);
    setSaid(null);
    const got = await attempt(() => api.connect());
    setBusy(null);
    if (got.ok) setConsent(got.value);
    else setNote(say(w, got.code));
  }

  async function disconnect() {
    if (busy) return;
    setBusy("disconnect");
    setNote(null);
    const got = await attempt(() => api.disconnect());
    setBusy(null);
    setAsking(false);
    if (got.ok || got.code === "not_connected") {
      setState({ connected: false, broken: null, sheet: null });
      setSaid(w.disconnected);
    } else setNote(say(w, got.code));
  }

  async function books() {
    if (busy) return;
    setBusy("books");
    setNote(null);
    setSaid(null);
    const got: Done<BooksRun> = await attempt(() => api.books(month));
    setBusy(null);
    if (!got.ok) setNote(say(w, got.code));
    else if (got.value.outcome === "asked") setSaid(w.booksAsked);
    else if (got.value.outcome === "done") setSaid(`${w.booksDraft} ${got.value.text}`);
    else setNote(say(w, got.value.reason));
  }

  // A refusal that says Google is not set up is the whole answer: there is nothing to connect yet.
  return (
    <section className="pc-section" aria-labelledby="sites-google" data-testid="google">
      <h2 className="pc-heading" id="sites-google">
        {w.google}
      </h2>
      <p className="pc-hint">{w.googleHint}</p>
      {state === null ? (
        failed === "google_not_configured" ? (
          <p className="pc-say" data-testid="google-off">
            {say(w, failed)}
          </p>
        ) : (
          <Loading w={w} failed={failed} retry={() => void load()} testId="google" />
        )
      ) : (
        <div className="pc-card" data-testid="google-state" data-connected={state.connected ? "yes" : "no"}>
          <p className="pc-name">{state.connected ? w.googleConnected : w.googleNotConnected}</p>
          {state.broken && (
            <p className="pc-error" data-testid="google-broken">
              {state.broken}
            </p>
          )}
          {state.sheet && (
            <p className="pc-meta">
              {fill(w.googleSheet, { title: state.sheet.title })}
              {state.sheet.url && (
                <>
                  {" · "}
                  <a className="k-link" href={state.sheet.url} target="_blank" rel="noopener noreferrer">
                    {w.openSheet}
                  </a>
                </>
              )}
            </p>
          )}
          {(!state.connected || state.broken) && (
            <div className="pc-actions">
              <Button kind="primary" busy={busy === "connect"} busyLabel="…" disabled={busy !== null && busy !== "connect"} onClick={() => void connect()} testId="google-connect">
                {w.connect}
              </Button>
            </div>
          )}
          {consent && (
            <div className="pc-ask" data-testid="google-consent">
              <p>{w.connectOpen}</p>
              {/* Google's own page, in the browser's own window: never inside this page, and with no referrer. */}
              <p>
                <a
                  className="k-link pc-go"
                  href={consent}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="google-consent-link"
                  onClick={
                    api.openExternal
                      ? (event) => {
                          event.preventDefault();
                          api.openExternal?.(consent);
                        }
                      : undefined
                  }
                >
                  {w.connectLink}
                </a>
              </p>
              <Button
                kind="secondary"
                onClick={() => {
                  setConsent(null);
                  void load();
                }}
                testId="google-check"
              >
                {w.retry}
              </Button>
            </div>
          )}
          {state.connected && (
            <>
              <div className="pc-form">
                <label className="pc-label" htmlFor="sites-books-month">
                  {w.monthLabel}
                </label>
                <input id="sites-books-month" className="k-in" type="month" value={month} max={lastMonth(now())} onChange={(e) => setMonth(e.target.value)} data-testid="books-month" />
                <div className="pc-actions">
                  <Button kind="secondary" busy={busy === "books"} busyLabel="…" disabled={!/^\d{4}-\d{2}$/.test(month) || (busy !== null && busy !== "books")} onClick={() => void books()} testId="books-send">
                    {w.sendBooks}
                  </Button>
                  {!asking && (
                    <Button kind="quiet" disabled={busy !== null} onClick={() => setAsking(true)} testId="google-disconnect">
                      {w.disconnect}
                    </Button>
                  )}
                </div>
              </div>
              {asking && (
                <div className="pc-ask" role="group" aria-label={w.disconnect} data-testid="google-disconnect-ask">
                  <p>{w.disconnectAsk}</p>
                  <div className="pc-actions">
                    <Button kind="danger" busy={busy === "disconnect"} busyLabel="…" onClick={() => void disconnect()} testId="google-disconnect-yes">
                      {w.disconnectYes}
                    </Button>
                    <Button kind="quiet" disabled={busy === "disconnect"} onClick={close} testId="google-disconnect-keep">
                      {w.keep}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
          {said && (
            <p className="pc-say" role="status" data-testid="google-said">
              {said}
            </p>
          )}
          {note && (
            <p className="pc-error" role="alert" data-testid="google-error">
              {note}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
