// Settings › How Manut answers (item 237x; docs/design/redesign/flows/account.md:160): how Manut talks, how long
// answers should be, and the workspace owner's own instructions, persisted per workspace and passed to `@manut/agent-prompts`.
//
// `HowAnswersView` renders any given state purely (for unit tests and SSR); `HowAnswersPage` syncs with the active
// workspace through the runtime (`answers.read` / `answers.set`), serializes writes per workspace so rapid changes never
// land out of order, ignores stale responses after switching workspaces, and enforces read-only presentation for helpers.
import { useEffect, useRef, useState, type RefObject } from "react";
import "./howAnswers.css";
import { t, type Key } from "../i18n";
import { composing } from "../lib/ime";
import { createRuntime, runtimeKind, type RuntimeAdapter } from "../runtime";
import {
  ANSWER_LENGTHS,
  ANSWER_TONES,
  checkAnswerInstructions,
  DEFAULT_ANSWER_STYLE,
  instructionCharCount,
  MAX_ANSWER_INSTRUCTIONS_CHARS,
  type AnswerLength,
  type AnswerStyle,
  type AnswerTone,
} from "../runtime/answerStyle";
import { readStoredPracticeAnswerStyle } from "../runtime/mock/answerStyle";
import { useStore } from "../state/store";
import { Modes } from "./window/controls";
import { useRowSave } from "./window/rowSave";
import { SavedRow } from "./window/SavedRow";
import { NO_CHANGE } from "./window/save";

const TONE_LABEL: Record<AnswerTone, Key> = {
  friendly: "ans.tone.friendly",
  plain: "ans.tone.plain",
  formal: "ans.tone.formal",
};

const TONE_SAMPLE: Record<AnswerTone, Key> = {
  friendly: "ans.tone.sample.friendly",
  plain: "ans.tone.sample.plain",
  formal: "ans.tone.sample.formal",
};

const LENGTH_LABEL: Record<AnswerLength, Key> = {
  short: "ans.length.short",
  normal: "ans.length.normal",
  detailed: "ans.length.detailed",
};

const LENGTH_SAMPLE: Record<AnswerLength, Key> = {
  short: "ans.length.sample.short",
  normal: "ans.length.sample.normal",
  detailed: "ans.length.sample.detailed",
};

export interface HowAnswersViewProps {
  /** Active workspace id used to key draft state so switching workspaces never leaks unsaved text across shops. */
  shop?: string | null;
  style: AnswerStyle;
  /** True when the signed-in person owns this workspace; false renders choices read-only for helpers. */
  editable: boolean;
  /** True when the workspace cannot reach the server; rows show "Offline" in place of controls. */
  offline: boolean;
  /** Non-null when loading the workspace's settings failed for a reason other than offline. */
  loadError: string | null;
  /** Optional container ref used to preserve keyboard focus when controls swap to Offline. */
  pageRef?: RefObject<HTMLDivElement | null>;
  /** Retries loading the workspace's answer style after a transient error. */
  onRetry?: () => void;
  onTone: (tone: AnswerTone) => Promise<void> | void;
  onLength: (length: AnswerLength) => Promise<void> | void;
  onInstructions: (instructions: string) => Promise<void> | void;
}

/** Set on the page container while the page itself moves focus off a control that is about to become a static label. */
const PROGRAMMATIC_BLUR_ATTR = "data-moving-focus";

/** Free-text workspace instructions field inside a `SavedRow`: saves on blur or Mod+Enter (guarded against IME
 *  composition), restores saved text on Escape without closing the Settings window, shows a live code-point counter,
 *  preserves edits typed while an earlier save is in flight, and refuses overlong or approval-weakening text. */
function InstructionsField({
  saved,
  onSave,
}: {
  saved: string;
  onSave: (instructions: string) => Promise<void> | void;
}) {
  const run = useRowSave();
  const [draft, setDraft] = useState(saved);
  const [seenSaved, setSeenSaved] = useState(saved);
  const [rejected, setRejected] = useState(false);
  // Every submission that has not settled, oldest first, each with its own id. The latest one is what Escape restores, and
  // a completion retires only its own entry, so an earlier save finishing can never clear or replace a later submission.
  const pendingRef = useRef<{ id: number; text: string }[]>([]);
  const nextIdRef = useRef(0);
  // The text of the submission that settled last, so a single save's normalised text can still replace the draft.
  const lastSettledRef = useRef<string | null>(null);
  const latestPending = () => pendingRef.current[pendingRef.current.length - 1]?.text ?? null;

  // Sync draft to incoming saved text unless the user already typed newer edits, or a newer submission is still queued.
  if (seenSaved !== saved) {
    const canSync =
      draft === seenSaved || (pendingRef.current.length === 0 && draft === lastSettledRef.current);
    setSeenSaved(saved);
    if (canSync) {
      setDraft(saved);
      setRejected(false);
    }
  }

  const count = instructionCharCount(draft);
  const over = count > MAX_ANSWER_INSTRUCTIONS_CHARS;

  const commit = () => {
    const checked = checkAnswerInstructions(draft);
    if (!checked.ok) {
      setRejected(true);
      const reason =
        checked.reason === "too_long"
          ? t("ans.err.tooLong", { max: MAX_ANSWER_INSTRUCTIONS_CHARS })
          : t("ans.err.weakensApprovals");
      run(() => {
        throw new Error(reason);
      });
      return;
    }
    // The text already submitted and still pending is not a new change: it is what Escape restores, and a second send of
    // it would only queue a duplicate behind itself.
    const latest = latestPending();
    if (latest !== null && checked.instructions === latest) {
      setRejected(false);
      if (draft !== latest) setDraft(latest);
      run(() => NO_CHANGE);
      return;
    }
    // A value equal to the confirmed text is a no-op only while no submission is pending: a pending write will change
    // the stored text, so submitting the old text again is a real change that must queue behind it.
    if (checked.instructions === saved && latest === null) {
      setRejected(false);
      if (draft !== saved) setDraft(saved);
      run(() => NO_CHANGE);
      return;
    }
    setRejected(false);
    const submitted = checked.instructions;
    const id = ++nextIdRef.current;
    pendingRef.current.push({ id, text: submitted });
    setDraft(submitted);
    run(
      async () => {
        try {
          return await onSave(submitted);
        } finally {
          // The write settling retires this submission whatever the row shows now: a newer local validation error makes the
          // row skip its own failure callback, and that must not leave this text marked pending, unable to be sent again.
          pendingRef.current = pendingRef.current.filter((one) => one.id !== id);
          lastSettledRef.current = submitted;
        }
      },
      () => setRejected(true),
    );
  };

  return (
    <div className="ans-field">
      <textarea
        className="dev-in ans-ta"
        rows={3}
        value={draft}
        placeholder={t("ans.instructionsPlaceholder")}
        aria-label={t("ans.instructions")}
        aria-describedby="ans-instructions-hint ans-instructions-count"
        aria-invalid={over || rejected || undefined}
        onChange={(e) => {
          setDraft(e.currentTarget.value);
          if (rejected) setRejected(false);
        }}
        onBlur={(e) => {
          if (e.currentTarget.closest(`[${PROGRAMMATIC_BLUR_ATTR}]`)) return;
          commit();
        }}
        onKeyDown={(e) => {
          // Never intercept Enter or Escape while an IME composition is active (Japanese, Korean, Chinese keyboards).
          if (composing(e)) return;
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            commit();
            return;
          }
          // Pressing Escape with unsaved edits restores the latest submitted text (the saved text when nothing is pending, so
          // the blur that follows does not queue a reversal of a save still in flight) and keeps the Settings window open.
          const restore = latestPending() ?? saved;
          if (e.key === "Escape" && (draft !== restore || rejected)) {
            e.preventDefault();
            setDraft(restore);
            setRejected(false);
          }
        }}
        data-testid="ans-instructions"
      />
      <span
        id="ans-instructions-count"
        className={over ? "ans-count over" : "ans-count"}
        aria-live="polite"
        data-testid="ans-instructions-count"
      >
        {t("ans.instructionsCount", { n: count, max: MAX_ANSWER_INSTRUCTIONS_CHARS })}
      </span>
    </div>
  );
}

/** Pure view of Settings › How Manut answers, shared by tests, SSR and the live page. */
export function HowAnswersView({
  shop = null,
  style,
  editable,
  offline,
  loadError,
  pageRef,
  onRetry,
  onTone,
  onLength,
  onInstructions,
}: HowAnswersViewProps) {
  const toneOptions = ANSWER_TONES.map((value) => ({ value, label: t(TONE_LABEL[value]) }));
  const lengthOptions = ANSWER_LENGTHS.map((value) => ({ value, label: t(LENGTH_LABEL[value]) }));

  return (
    <div ref={pageRef} tabIndex={-1} className="st-page" data-testid="how-answers-page">
      <div className="st-gh st-gh0 st-gh-title">{t("ans.page")}</div>
      <div className="st-note">{t("ans.intro")}</div>
      {!editable && !offline && (
        <div className="st-note" data-testid="ans-readonly">
          {t("ans.readonly")}
        </div>
      )}
      {loadError && !offline && (
        <div className="st-note" role="alert" data-testid="ans-load-error">
          <span>{loadError}</span>
          {onRetry && (
            <>
              {" "}
              <button type="button" className="st-btn" onClick={onRetry} data-testid="ans-retry">
                {t("ans.tryAgain")}
              </button>
            </>
          )}
        </div>
      )}
      <div className="st-grp">
        <SavedRow
          title={t("ans.tone")}
          hint={t(TONE_SAMPLE[style.tone])}
          hintId="ans-tone-sample"
          hintTestId="ans-tone-sample"
          offline={offline}
        >
          {editable ? (
            <Modes
              label={t("ans.tone")}
              describedBy="ans-tone-sample"
              value={style.tone}
              options={toneOptions}
              onChange={(value) => onTone(value as AnswerTone)}
              arrows
              testId="ans-tone"
            />
          ) : (
            <span className="st-val" data-testid="ans-tone-readonly">
              {t(TONE_LABEL[style.tone])}
            </span>
          )}
        </SavedRow>
        <SavedRow
          title={t("ans.length")}
          hint={t(LENGTH_SAMPLE[style.length])}
          hintId="ans-length-sample"
          hintTestId="ans-length-sample"
          offline={offline}
        >
          {editable ? (
            <Modes
              label={t("ans.length")}
              describedBy="ans-length-sample"
              value={style.length}
              options={lengthOptions}
              onChange={(value) => onLength(value as AnswerLength)}
              arrows
              testId="ans-length"
            />
          ) : (
            <span className="st-val" data-testid="ans-length-readonly">
              {t(LENGTH_LABEL[style.length])}
            </span>
          )}
        </SavedRow>
        <div className="ans-instructions-row">
          <SavedRow
            title={t("ans.instructions")}
            hint={t("ans.instructionsHint")}
            hintId="ans-instructions-hint"
            offline={offline}
          >
            {editable ? (
              <InstructionsField key={shop ?? "none"} saved={style.instructions} onSave={onInstructions} />
            ) : (
              <span className="st-val ans-ro-text" data-testid="ans-instructions-readonly">
                {style.instructions || t("ans.instructionsEmpty")}
              </span>
            )}
          </SavedRow>
        </div>
      </div>
    </div>
  );
}

function initialStyleFor(shop: string | null): AnswerStyle {
  if (shop && runtimeKind() === "mock") {
    const stored = readStoredPracticeAnswerStyle(shop);
    if (stored) return { tone: stored.tone, length: stored.length, instructions: stored.instructions };
  }
  return DEFAULT_ANSWER_STYLE;
}

async function ensureOpen(client: RuntimeAdapter): Promise<void> {
  if (client.status === "open") return;
  // Swallow transient connect errors so the subsequent request surfaces the runtime's typed offline/signed_out error.
  await client.connect().catch(() => undefined);
}

/** Applies only still-pending writes in submission order onto `base` so failed or settled writes never linger. */
function mergePending(base: AnswerStyle, pending: Map<number, Partial<AnswerStyle>>): AnswerStyle {
  const merged: AnswerStyle = { ...base };
  for (const patch of pending.values()) Object.assign(merged, patch);
  return merged;
}

export function HowAnswersPage({ client: injectedClient }: { client?: RuntimeAdapter } = {}) {
  const s = useStore();
  const currentShop = s.shops.current;
  const conn = s.conn;
  const role = s.shops.list.find((r) => r.id === currentShop)?.role ?? null;
  const [style, setStyle] = useState<AnswerStyle>(() => initialStyleFor(currentShop));
  const [loadedShop, setLoadedShop] = useState<string | null>(currentShop);
  // The workspace `style`, `editable`, `offline` and `loadError` belong to. After a switch the first render still holds the
  // previous workspace's values until the load effect resets them, and those are never shown for the new workspace.
  const [stateShop, setStateShop] = useState<string | null>(currentShop);
  const [editable, setEditable] = useState<boolean>(() => role !== "helper");
  const [offline, setOffline] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const pageRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<RuntimeAdapter | null>(injectedClient ?? null);
  // Committed tracks the last confirmed server/storage value so rapid or failed writes always merge and revert safely.
  const committedRef = useRef<AnswerStyle>(style);
  const targetShopRef = useRef<string | null>(currentShop);
  const editableRef = useRef<boolean>(role !== "helper");
  // Holds the initial read promise for the active workspace so early clicks never overwrite unloaded server fields.
  const loadRef = useRef<Promise<boolean>>(Promise.resolve(false));
  const loadFailedRef = useRef(false);
  // One automatic reload per failure streak when a read fails after the runtime already reported `open`, so a runtime that
  // is open but still answering offline cannot loop.
  const autoReloadedRef = useRef(false);
  const prevConnRef = useRef(conn);
  // Ordered map of outstanding writes keyed by write id so each failure/settle evicts only its own patch.
  const pendingWritesRef = useRef<Map<number, Partial<AnswerStyle>>>(new Map());
  const writeIdRef = useRef(0);
  // Load generation: a newer read (a retry, a reconnect, a role change) supersedes an older one.
  const genRef = useRef(0);
  // Workspace generation: bumped only when the workspace changes or the page unmounts. A write belongs to the workspace it
  // was made in, not to one read of it, so a same-workspace recovery read never drops or hides a queued write.
  const wsGenRef = useRef(0);
  const lastShopRef = useRef<string | null>(currentShop);
  // Permission generation: bumped when the member's role in this workspace changes. A write answer from the old role must not
  // restore `editable`, but queued writes themselves still survive (they are checked against the new role before they send).
  const roleGenRef = useRef(0);
  const lastRoleRef = useRef<string | null>(role);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  // Move keyboard focus onto the page container before swapping focused controls to static Offline labels.
  const enterOffline = () => {
    const box = pageRef.current;
    const active = document.activeElement;
    if (box && active && active !== box && box.contains(active)) {
      // The move blurs the focused control, and a text field saves on blur. This move is not the person's gesture, so the
      // marker tells the field to leave its draft alone (it saves on its own blur or Mod+Enter only).
      box.setAttribute(PROGRAMMATIC_BLUR_ATTR, "");
      try {
        box.focus();
      } finally {
        box.removeAttribute(PROGRAMMATIC_BLUR_ATTR);
      }
    }
    setOffline(true);
  };

  useEffect(() => {
    if (injectedClient) {
      clientRef.current = injectedClient;
      return;
    }
    const own = createRuntime();
    clientRef.current = own;
    return () => {
      clientRef.current = null;
      own.close();
    };
  }, [injectedClient]);

  // Recover automatically when the runtime transitions back to open after an offline or failed load.
  useEffect(() => {
    const prev = prevConnRef.current;
    prevConnRef.current = conn;
    if (prev !== "open" && conn === "open" && loadFailedRef.current) {
      setReloadTick((n) => n + 1);
    }
  }, [conn]);

  // The rendered `conn` can skip a `closed` then `open` pair that arrives in one synchronous burst after a kept-cache
  // outage, so recovery also listens to the runtime's own status events and reloads when it reports `open` again.
  useEffect(() => {
    const own = clientRef.current;
    if (!own) return;
    return own.onStatus((status) => {
      if (status === "open" && loadFailedRef.current) {
        setReloadTick((n) => n + 1);
      }
    });
  }, [injectedClient]);

  useEffect(() => {
    const wsGenAtMount = wsGenRef;
    return () => {
      wsGenAtMount.current += 1;
    };
  }, []);

  useEffect(() => {
    const gen = ++genRef.current;
    const switched = lastShopRef.current !== currentShop;
    lastShopRef.current = currentShop;
    if (lastRoleRef.current !== role) {
      lastRoleRef.current = role;
      roleGenRef.current += 1;
    }
    if (switched) {
      wsGenRef.current += 1;
      // Only a workspace switch drops queued edits; a recovery read of the same workspace keeps them.
      pendingWritesRef.current.clear();
    }
    const isMock = runtimeKind() === "mock";
    const seed = initialStyleFor(currentShop);
    committedRef.current = seed;
    targetShopRef.current = currentShop;
    editableRef.current = role !== "helper";
    loadFailedRef.current = false;
    setStyle(mergePending(seed, pendingWritesRef.current));
    setStateShop(currentShop);
    setLoadedShop(currentShop);
    setEditable(role !== "helper");
    setOffline(false);
    setLoadError(null);

    let live = true;
    const loadCurrent = async (): Promise<boolean> => {
      const own = clientRef.current;
      if (!own) return false;
      try {
        await ensureOpen(own);
        const res = await own.request("answers.read", {});
        if (!live || gen !== genRef.current) return false;
        if (currentShop !== null && res.shop !== currentShop) {
          // The runtime answered for a workspace the store has not confirmed yet: show nothing of it and keep edits off, and
          // the reload that follows the store's confirmation reads again.
          loadFailedRef.current = true;
          editableRef.current = false;
          setEditable(false);
          setLoadError(t("ans.err.unavailable"));
          return false;
        }
        const next: AnswerStyle = { tone: res.tone, length: res.length, instructions: res.instructions };
        committedRef.current = next;
        targetShopRef.current = res.shop;
        editableRef.current = res.editable;
        loadFailedRef.current = false;
        autoReloadedRef.current = false;
        // Preserve any in-flight optimistic edits queued before the read finished, unless the workspace is read-only.
        setStyle(res.editable ? mergePending(next, pendingWritesRef.current) : next);
        setLoadedShop(res.shop);
        setEditable(res.editable);
        setOffline(false);
        setLoadError(null);
        return true;
      } catch (error: unknown) {
        if (!live || gen !== genRef.current) return false;
        loadFailedRef.current = true;
        const err = error as { code?: string; message?: string };
        if (err?.code === "offline" || (!isMock && err?.code === "disconnected")) {
          enterOffline();
          setLoadError(null);
          // The runtime may have reported `open` while this read was still pending, and that event found no failure to
          // recover from. Record the failure first (above), then look at the status again and reload once if it is open.
          if (clientRef.current?.status === "open" && !autoReloadedRef.current) {
            autoReloadedRef.current = true;
            setReloadTick((n) => n + 1);
          }
        } else if (err?.code === "no_shop") {
          editableRef.current = false;
          setEditable(false);
          setLoadError(err.message || t("ans.err.noShop"));
        } else {
          setLoadError(err?.message || t("ans.err.unavailable"));
        }
        return false;
      }
    };
    loadRef.current = loadCurrent();
    return () => {
      live = false;
      // Bump generation on cleanup so in-flight reads and writes never touch state after unmount or workspace switch.
      genRef.current += 1;
    };
  }, [currentShop, role, injectedClient, reloadTick]);

  const saveField = (patch: Partial<AnswerStyle>): Promise<void> => {
    const gen = wsGenRef.current;
    const roleGen = roleGenRef.current;
    const id = ++writeIdRef.current;
    pendingWritesRef.current.set(id, patch);
    const runWrite = async () => {
      try {
        // A recovery read may start while this write waits, so wait for the newest read, not the one that was current when
        // the write was queued (that older read answers false once it is superseded).
        let waitedOn = loadRef.current;
        let loaded = await waitedOn;
        while (gen === wsGenRef.current && loadRef.current !== waitedOn) {
          waitedOn = loadRef.current;
          loaded = await waitedOn;
        }
        if (gen !== wsGenRef.current) return;
        if (!loaded) {
          throw new Error(t("ans.err.unavailable"));
        }
        if (!editableRef.current) {
          throw new Error(t("ans.err.ownerOnly"));
        }
        const shop = targetShopRef.current ?? loadedShop;
        if (!shop) {
          throw new Error(t("ans.err.noShop"));
        }
        const own = clientRef.current;
        if (!own) {
          throw new Error(t("ans.err.unavailable"));
        }
        try {
          await ensureOpen(own);
          // The owner left this workspace while the connection opened: send nothing for it.
          if (gen !== wsGenRef.current) return;
          // The role is read again after the wait: a member who became a helper meanwhile sends nothing.
          if (roleGen !== roleGenRef.current && !editableRef.current) {
            throw new Error(t("ans.err.ownerOnly"));
          }
          // Only the changed field goes; the server merges it into the stored record, so another client's newer value
          // for a field this page did not touch is never written back from an older copy.
          const res = await own.request("answers.set", { shop, ...patch });
          if (gen !== wsGenRef.current) return;
          const next: AnswerStyle = { tone: res.tone, length: res.length, instructions: res.instructions };
          committedRef.current = next;
          // A response from before a role change describes the old permission: the newer read owns `editable`.
          if (roleGen === roleGenRef.current) {
            editableRef.current = res.editable;
            setEditable(res.editable);
          }
          setOffline(false);
        } catch (error: unknown) {
          if (gen === wsGenRef.current) {
            const code = (error as { code?: string })?.code;
            if (code === "unavailable" || code === "storage_refused") {
              // The request may have been committed although its answer could not be read: the page must not go on showing
              // the old value as confirmed. Re-read the stored settings (never resend the write) and show what comes back.
              loadFailedRef.current = true;
              setReloadTick((n) => n + 1);
            } else if (code === "offline") {
              loadFailedRef.current = true;
              enterOffline();
              // The runtime may have reported `open` while this write was pending, and that event found no failure to
              // recover from. Reload the stored settings once (never the PUT, which may already have committed).
              if (own.status === "open" && !autoReloadedRef.current) {
                autoReloadedRef.current = true;
                setReloadTick((n) => n + 1);
              }
            }
          }
          throw error;
        }
      } finally {
        if (gen === wsGenRef.current) {
          pendingWritesRef.current.delete(id);
          setStyle(mergePending(committedRef.current, pendingWritesRef.current));
        }
      }
    };
    const chained = queueRef.current.then(runWrite, runWrite);
    queueRef.current = chained.catch(() => {});
    return chained;
  };

  const handleTone = (tone: AnswerTone) => {
    setStyle((prev) => ({ ...prev, tone }));
    return saveField({ tone });
  };

  const handleLength = (length: AnswerLength) => {
    setStyle((prev) => ({ ...prev, length }));
    return saveField({ length });
  };

  const handleInstructions = (instructions: string) => saveField({ instructions });

  const handleRetry = () => {
    autoReloadedRef.current = false;
    // The Retry button is removed once the reload clears the error, so focus moves to the page first.
    const box = pageRef.current;
    if (box && document.activeElement !== box && box.contains(document.activeElement)) {
      box.setAttribute(PROGRAMMATIC_BLUR_ATTR, "");
      try {
        box.focus();
      } finally {
        box.removeAttribute(PROGRAMMATIC_BLUR_ATTR);
      }
    }
    setReloadTick((n) => n + 1);
  };

  const fresh = stateShop === currentShop;
  return (
    <HowAnswersView
      // Remounted per workspace, so a row's "Saved" mark from a write that finishes after a switch never shows on the new one.
      key={currentShop ?? "none"}
      shop={currentShop ?? loadedShop}
      style={fresh ? style : initialStyleFor(currentShop)}
      editable={fresh ? editable : role !== "helper"}
      offline={fresh ? offline : false}
      loadError={fresh ? loadError : null}
      pageRef={pageRef}
      onRetry={handleRetry}
      onTone={handleTone}
      onLength={handleLength}
      onInstructions={handleInstructions}
    />
  );
}
