import { MAX_TEXT } from "@manut/shop-memory";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, useApi, type Fact, type Memory, type Shop } from "../api";
import { isCustomerFact, notUsedReasonOf, withoutCustomerWords, withoutNotUsedWords } from "./console/redact";
import { useLoad } from "./useLoad";
import { confirmErrorText, errorText, factSourceText, forgetAskNotUsedText, isAuthError, memoryErrorText, memoryWords as W, notUsedText } from "./words";

/// The Memory page: what Buddy's team knows about one shop, as the API keeps it (`GET /v1/admin/memory`), laid out as
/// the design canvas's "Customize: memory and routines" board. "What your team knows" lists each fact with where it came
/// from (said once, on the band) and Correct and Forget on it; "Waiting for your OK" lists what a customer said, tinted and
/// tagged "Not confirmed"; "Tell Buddy something to remember" is a box for the owner's own words.
///
/// A fact the team keeps but does not use for its words (item 378: kept before memory refused words that look like a password or a
/// PIN, a card number or a full ID number) is in "Kept, not used", whatever its state, never with what the team knows or what
/// waits. Its words are never shown here: the loader drops them (`withoutNotUsedWords`), as it drops what a customer said, since
/// they are the owner's to see on the owner's own screens. Its row says a fact is kept there, where it came from, the reason, a
/// "Not used" tag and only Forget, which the operator relays by the fact's id as any Forget. The API names the reason
/// (`notUsed`); the console never works it out.
///
/// What a customer said is not shown: the console holds no message text and no customer's name. A fact from a customer's chat comes
/// out of the loader with its words and its chat emptied (`withoutCustomerWords`), and its row says only that a customer said
/// something and whether the owner has said it is true. It has no It's true, Correct or Forget, because an operator cannot relay the
/// owner's say over words they cannot read.
///
/// The owner has no account in the pilot, so the operator relays the owner's word, and the page says so. Forget asks once
/// more in its row, because the words are gone for good once it is answered. Its question takes the focus on its Keep it, Escape
/// or Keep it closes it and gives the focus back to the Forget that opened it, and a row that is forgotten hands the focus to the
/// row beside it, or to the Remember box when it was the only one in its list. One change runs at a time: every button
/// waits while one is on its way, so a double press sends one request, and a fact that is already gone answers
/// not_found and the list is read again. The shop is chosen on the page, starting from the one in the side menu, so the
/// page stays open while the operator looks through several shops.

const TELL = "tell";

type Notice = { place: "known" | "tell"; text: string };

type Group = "known" | "waiting" | "notUsed";

/// Why the API says the team keeps a fact but does not use it (item 378), or null when it says nothing (`notUsedReasonOf`, the
/// rule the loader drops the words by, so a fact listed as not used never has its words held).
const notUsedOf = (fact: Fact): string | null => notUsedReasonOf(fact.notUsed);

/// Newest first, the order the console lists things in. Facts made at one moment keep the later id first.
function newestFirst(facts: Fact[]): Fact[] {
  return [...facts].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id, "en", { numeric: true }));
}

/// The API answers 503 `memory_unavailable` when the shop's memory cannot be read: never an empty memory instead.
function loadErrorText(error: unknown): string {
  if (error instanceof ApiError && error.code === "memory_unavailable") return W.unavailable;
  return errorText(error);
}

const listStyle = { listStyle: "none", margin: 0, padding: 0 } as const;
const sectionStyle = { display: "flex", flexDirection: "column", gap: 4 } as const;
const textareaStyle = { padding: "10px 12px", minHeight: 76, resize: "vertical", lineHeight: 1.5 } as const;

export function MemoryView({ shops, tenant: chosen, onForget }: {
  shops: Shop[] | null;
  tenant: string | null;
  onForget: () => void;
}) {
  const api = useApi();
  const [tenant, setTenant] = useState(() => chosen ?? shops?.[0]?.tenant ?? "");
  const shop = shops?.find((s) => s.tenant === tenant) ?? null;
  const memory = useLoad(shop ? () => api.getMemory(shop.tenant).then(withoutCustomerWords).then(withoutNotUsedWords) : null,
    `memory:${shop?.tenant ?? ""}`);

  // Keeps the chosen shop while the list still has it; one deleted meanwhile gives way to the first.
  useEffect(() => {
    if (!shops) return;
    setTenant((current) => (shops.some((s) => s.tenant === current) ? current : (shops[0]?.tenant ?? "")));
  }, [shops]);

  return (
    <>
      <div className="top">
        <h1>{W.title}</h1>
        {shops && shops.length > 0 && (
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <label htmlFor="memory-shop" className="mut" style={{ fontSize: 13 }}>
              {W.shopLabel}
            </label>
            <select id="memory-shop" className="input" value={tenant} onChange={(event) => setTenant(event.target.value)}>
              {shops.map((s) => (
                <option key={s.tenant} value={s.tenant}>
                  {s.name}
                </option>
              ))}
            </select>
          </span>
        )}
        <div className="acts">
          <button type="button" className="btn ghost" onClick={memory.reload}>
            {W.refresh}
          </button>
        </div>
      </div>
      {memory.error ? (
        <div style={{ padding: "16px 16px 0" }}>
          <div className="banner err" role="alert">
            <span className="grow">{loadErrorText(memory.error)}</span>
            {isAuthError(memory.error) ? (
              <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={onForget}>
                {W.anotherKey}
              </button>
            ) : (
              <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={memory.reload}>
                {W.tryAgain}
              </button>
            )}
          </div>
        </div>
      ) : null}
      <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16, maxWidth: 880 }}>
        {shop && (
          <p className="hint" style={{ margin: 0 }}>
            {W.intro(shop.ownerName)}
          </p>
        )}
        {shops && shops.length === 0 ? (
          <p className="hint" style={{ margin: 0 }}>
            {W.noShops}
          </p>
        ) : !shop || (!memory.data && !memory.error) ? (
          <div className="skel" style={{ height: 120 }} aria-label={W.loading} />
        ) : memory.data ? (
          // Keyed by the shop, so what one shop's page was doing is never carried over to another's.
          <MemoryBoard key={shop.tenant} shop={shop} memory={memory.data} reload={memory.reload} />
        ) : null}
      </div>
    </>
  );
}

function MemoryBoard({ shop, memory, reload }: { shop: Shop; memory: Memory; reload: () => void }) {
  const api = useApi();
  // The change on its way, by the fact it is for (or TELL for the box), and a guard that holds even between two presses
  // that arrive before the page has drawn the first one's answer.
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const used = memory.facts.filter((fact) => notUsedOf(fact) === null);
  const confirmed = newestFirst(used.filter((fact) => fact.status === "confirmed"));
  const waiting = newestFirst(used.filter((fact) => fact.status === "waiting"));
  const notUsed = newestFirst(memory.facts.filter((fact) => notUsedOf(fact) !== null));

  /// One change. On success the list is read again and `done` is said where the operator is looking; when it did not
  /// happen, why is said in the row it was for (in `say`'s words), and a fact that is already gone also reads the list again.
  async function change(key: string, work: () => Promise<unknown>, done: Notice, say: (error: unknown) => string = memoryErrorText): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(key);
    setNotice(null);
    setErrors(({ [key]: _cleared, ...rest }) => rest);
    try {
      await work();
      setNotice(done);
      reload();
      return true;
    } catch (error) {
      setErrors((current) => ({ ...current, [key]: say(error) }));
      if (error instanceof ApiError && error.code === "not_found") reload();
      return false;
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  const known: Notice = { place: "known", text: "" };
  const confirm = (fact: Fact) =>
    change(fact.id, () => api.confirmFact({ tenant: shop.tenant, id: fact.id }), { ...known, text: W.confirmed }, confirmErrorText);
  const correct = (fact: Fact, text: string) =>
    change(fact.id, () => api.correctFact({ tenant: shop.tenant, id: fact.id, text }), { ...known, text: W.correctedDone });
  const forget = (fact: Fact) =>
    change(fact.id, () => api.forgetFact({ tenant: shop.tenant, id: fact.id }), { ...known, text: W.forgotten });
  const remember = (text: string) =>
    change(TELL, () => api.rememberFact({ tenant: shop.tenant, text }), { place: "tell", text: W.remembered });

  const row = (fact: Fact, group: Group) => (
    <FactRow
      key={fact.id}
      fact={fact}
      group={group}
      ownerName={shop.ownerName}
      busy={busy}
      error={errors[fact.id]}
      onConfirm={() => confirm(fact)}
      onCorrect={(text) => correct(fact, text)}
      onForget={() => forget(fact)}
    />
  );

  return (
    <>
      <section aria-labelledby="memory-known" style={sectionStyle}>
        <div className="band">
          <h2 id="memory-known" className="h2" style={{ fontSize: 13, color: "inherit" }}>
            {W.knownTitle}
          </h2>
          <span>{W.sourceLabel}</span>
        </div>
        {notice?.place === "known" && <Said text={notice.text} />}
        {confirmed.length === 0 ? (
          <p className="hint" style={{ margin: 0, padding: "0 10px" }}>
            {W.knownEmpty}
          </p>
        ) : (
          <ul aria-label={W.knownTitle} style={listStyle}>
            {confirmed.map((fact) => row(fact, "known"))}
          </ul>
        )}
        {memory.forgottenCount > 0 && (
          <p className="hint" style={{ margin: 0, padding: "0 10px" }}>
            {W.forgottenNote(memory.forgottenCount)}
          </p>
        )}
      </section>

      {waiting.length > 0 && (
        <section aria-labelledby="memory-waiting" style={sectionStyle}>
          <div className="band">
            <h2 id="memory-waiting" className="h2" style={{ fontSize: 13, color: "inherit" }}>
              {W.waitingTitle}
            </h2>
            <span>{W.waitingNote}</span>
          </div>
          <ul aria-label={W.waitingLabel} style={listStyle}>
            {waiting.map((fact) => row(fact, "waiting"))}
          </ul>
        </section>
      )}

      {notUsed.length > 0 && (
        <section aria-labelledby="memory-not-used" style={sectionStyle}>
          <div className="band">
            <h2 id="memory-not-used" className="h2" style={{ fontSize: 13, color: "inherit" }}>
              {W.notUsedTitle}
            </h2>
            <span>{W.notUsedNote}</span>
          </div>
          <ul aria-label={W.notUsedLabel} style={listStyle}>
            {notUsed.map((fact) => row(fact, "notUsed"))}
          </ul>
        </section>
      )}

      <RememberForm
        busy={busy}
        error={errors[TELL]}
        notice={notice?.place === "tell" ? notice.text : null}
        onRemember={remember}
      />
    </>
  );
}

function Said({ text }: { text: string }) {
  return (
    <div className="banner ok" role="status">
      <span className="grow">{text}</span>
    </div>
  );
}

/// One fact, as the board draws it: its words in medium weight with where it came from under them, and what the operator
/// can do with it for the owner on the right. A known fact has Correct and Forget as quiet links, and Correct opens its
/// words in place; a waiting fact is tinted and tagged "Not confirmed", with "It's true" and Forget; a fact the team does not
/// use (item 378) shows no words, says why under where it came from, is tagged "Not used" and has only Forget. Forget asks once
/// more.
function FactRow({ fact, group, ownerName, busy, error, onConfirm, onCorrect, onForget }: {
  fact: Fact;
  group: Group;
  ownerName: string;
  busy: string | null;
  error: string | undefined;
  onConfirm: () => Promise<boolean>;
  onCorrect: (text: string) => Promise<boolean>;
  onForget: () => Promise<boolean>;
}) {
  const [mode, setMode] = useState<"view" | "correct" | "forget">("view");
  const [draft, setDraft] = useState(fact.text);
  // Once Forget is answered the row says so and shows nothing of the words, until the list is read again and drops it.
  const [gone, setGone] = useState(false);
  // Where the focus goes once the row is drawn again: the question's Keep it when it opens or its Forget is refused, and the
  // Forget that opened it when it closes unanswered. It waits for the render that enables that button, since a disabled button
  // takes no focus (as ShopDataTab's form does).
  const [focusNext, setFocusNext] = useState<"keep" | "opener" | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const textId = `fact-${fact.id}`;
  const working = busy === fact.id;
  const locked = busy !== null;
  useEffect(() => {
    if (locked || focusNext === null) return;
    (focusNext === "keep" ? keepButton.current : opener.current)?.focus();
    setFocusNext(null);
  }, [focusNext, locked]);
  const trimmed = draft.trim();
  const length = [...trimmed].length;
  const tooLong = length > MAX_TEXT;

  const frame = {
    borderTop: "1px solid var(--line)",
    ...(group === "waiting" ? { background: "var(--warnbg)" } : {}),
  } as const;
  // A quiet link is a button that looks like one, so a locked one shows it.
  const quiet = { opacity: locked ? 0.5 : undefined } as const;
  // Why the team does not use the fact, said under it and named by its Forget to a screen reader (item 378).
  const reason = group === "notUsed" ? notUsedOf(fact) : null;
  const whyId = `${textId}-why`;
  const why = reason !== null && (
    <div id={whyId} className="mut" style={{ fontSize: 13, overflowWrap: "anywhere" }}>
      {notUsedText(reason)}
    </div>
  );
  if (gone) {
    return (
      <li className="rowl" style={frame}>
        <span className="mut">{W.forgotten}</span>
      </li>
    );
  }
  // What a customer said: no words, no chat and nothing to do with it (see the top of this file). One the team does not use
  // says why, which names a kind of thing and never the words.
  if (isCustomerFact(fact) && reason !== null) {
    return (
      <li className="rowl" style={frame} tabIndex={-1}>
        <div className="grow" style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <div className="mut">{W.customerNotUsed}</div>
          {why}
        </div>
        <span className="tag" style={{ background: "var(--bg)" }}>
          {W.notUsedTag}
        </span>
      </li>
    );
  }
  if (isCustomerFact(fact)) {
    return (
      <li className="rowl" style={frame} tabIndex={-1}>
        <div className="grow mut" style={{ minWidth: 0 }}>
          {W.customerFact(group === "known", ownerName)}
        </div>
        {group === "waiting" && (
          <span className="tag" style={{ background: "var(--bg)" }}>
            {W.notConfirmed}
          </span>
        )}
      </li>
    );
  }

  async function save() {
    if (length < 1 || tooLong || locked) return;
    if (await onCorrect(trimmed)) setMode("view");
  }

  function askForget() {
    setFocusNext("keep");
    setMode("forget");
  }

  function keepIt() {
    setFocusNext("opener");
    setMode("view");
  }

  async function forgetIt() {
    if (!(await onForget())) {
      // Refused: the question stays, with why above it, and its Keep it takes the focus back once nothing waits.
      setFocusNext("keep");
      return;
    }
    // A row no longer on the page went with its shop's board (another shop was picked while the Forget was on its way): the
    // page now drawn is another shop's, whose Remember box has the same id, so a late answer moves no focus there.
    const row = rowRef.current;
    if (!row?.isConnected) return;
    // Forgotten: the focus goes to the row beside it first, since this row's buttons go once it says so.
    const near = (row.nextElementSibling ?? row.previousElementSibling) as HTMLElement | null;
    (near ?? document.getElementById("memory-new"))?.focus();
    setGone(true);
  }

  // A row takes the focus (never by Tab) when the row beside it is forgotten, so the focus is not lost with that row.
  return (
    <li className="rowl" style={frame} ref={rowRef} tabIndex={-1}>
      <div className="grow" style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        {mode === "correct" ? (
          <>
            <textarea
              className="input"
              rows={3}
              aria-label={W.correctLabel}
              aria-describedby={`${textId}-help`}
              aria-invalid={tooLong ? true : undefined}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              style={textareaStyle}
            />
            <div id={`${textId}-help`} className={tooLong ? "help err" : "help"}>
              {W.tellHelp(length)}
            </div>
          </>
        ) : group === "notUsed" ? (
          // The words were dropped in the loader (`withoutNotUsedWords`): what stands in their place says so.
          <div id={textId} className="mut" style={{ overflowWrap: "anywhere" }}>
            {W.notUsedHidden}
          </div>
        ) : (
          <div id={textId} style={{ fontWeight: 500, overflowWrap: "anywhere" }}>
            {fact.text}
            {fact.correctedAt !== undefined && (
              <>
                {" "}
                <span className="tag">{W.corrected}</span>
              </>
            )}
          </div>
        )}
        <div className="mut" style={{ fontSize: 13, overflowWrap: "anywhere" }}>
          {factSourceText(fact.source, ownerName)}
        </div>
        {why}
        {error && (
          <div className="banner err" role="alert">
            <span className="grow">{error}</span>
          </div>
        )}
        {mode === "forget" && (
          // Escape closes the question unanswered, as Keep it does, but not while its Forget is on its way.
          <div
            className="banner warn"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || locked) return;
              event.preventDefault();
              keepIt();
            }}
          >
            <span className="grow">{reason !== null ? forgetAskNotUsedText(reason, ownerName) : W.forgetAsk(ownerName)}</span>
            <button type="button" className="btn danger" disabled={locked} aria-busy={working ? true : undefined} onClick={() => void forgetIt()}>
              {W.forgetYes}
            </button>
            <button ref={keepButton} type="button" className="btn ghost" disabled={locked} onClick={keepIt}>
              {W.forgetNo}
            </button>
          </div>
        )}
        {mode === "correct" && (
          <div className="chips">
            <button
              type="button"
              className="btn dark"
              disabled={locked || length < 1 || tooLong}
              aria-busy={working ? true : undefined}
              onClick={() => void save()}
            >
              {working ? W.saving : W.saveCorrection}
            </button>
            <button type="button" className="btn ghost" disabled={locked} onClick={() => setMode("view")}>
              {W.cancel}
            </button>
          </div>
        )}
      </div>
      {mode === "view" && group === "waiting" && (
        <>
          <span className="tag" style={{ background: "var(--bg)" }}>
            {W.notConfirmed}
          </span>
          <button
            type="button"
            className="btn dark"
            disabled={locked}
            aria-busy={working ? true : undefined}
            aria-describedby={textId}
            onClick={() => void onConfirm()}
          >
            {W.confirm}
          </button>
          <button ref={opener} type="button" className="btn" disabled={locked} aria-describedby={textId} onClick={askForget}>
            {W.forget}
          </button>
        </>
      )}
      {mode === "view" && group === "notUsed" && (
        <>
          <span className="tag" style={{ background: "var(--bg)" }}>
            {W.notUsedTag}
          </span>
          <button ref={opener} type="button" className="btn" disabled={locked} aria-describedby={`${textId} ${whyId}`} onClick={askForget}>
            {W.forget}
          </button>
        </>
      )}
      {mode === "view" && group === "known" && (
        <>
          <button
            type="button"
            className="lk"
            style={quiet}
            disabled={locked}
            aria-describedby={textId}
            onClick={() => {
              setDraft(fact.text);
              setMode("correct");
            }}
          >
            {W.correct}
          </button>
          <button ref={opener} type="button" className="lk" style={quiet} disabled={locked} aria-describedby={textId} onClick={askForget}>
            {W.forget}
          </button>
        </>
      )}
    </li>
  );
}

/// "Tell Buddy something to remember": the owner's own fact, 1 to 280 characters, counted the way the API counts them, in
/// the board's one-line box with its "Remember" button. What was typed stays in the box when the API refuses it, so it can
/// be fixed rather than typed again. The count and any answer sit under the box, inside the form.
function RememberForm({ busy, error, notice, onRemember }: {
  busy: string | null;
  error: string | undefined;
  notice: string | null;
  onRemember: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const trimmed = text.trim();
  const length = [...trimmed].length;
  const tooLong = length > MAX_TEXT;
  const working = busy === TELL;
  const blocked = length < 1 || tooLong || busy !== null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (blocked) return;
    if (await onRemember(trimmed)) setText("");
  }

  return (
    <form
      className="box"
      aria-label={W.tellTitle}
      onSubmit={(event) => void submit(event)}
      style={{ marginTop: 10, padding: 6, display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}
    >
      <label className="vh" htmlFor="memory-new">
        {W.tellTitle}
      </label>
      <input
        id="memory-new"
        className="askin"
        type="text"
        autoComplete="off"
        placeholder={W.tellTitle}
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-invalid={tooLong ? true : undefined}
        aria-describedby="memory-new-help"
        style={{ flex: "1 1 220px", width: "auto" }}
      />
      <button type="submit" className="btn dark" disabled={blocked} aria-busy={working ? true : undefined}>
        {W.remember}
      </button>
      <div id="memory-new-help" className={tooLong ? "help err" : "help"} style={{ flexBasis: "100%", padding: "0 8px" }}>
        {W.tellHelp(length)}
      </div>
      {error && (
        <div className="banner err" role="alert" style={{ flexBasis: "100%" }}>
          <span className="grow">{error}</span>
        </div>
      )}
      {notice && (
        <div className="banner ok" role="status" style={{ flexBasis: "100%" }}>
          <span className="grow">{notice}</span>
        </div>
      )}
    </form>
  );
}
