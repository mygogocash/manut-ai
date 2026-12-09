// Item 263c: an ACP registry entry that names environment variables (acp_registry.rs `Offer::env`). Its row reads which of
// the names have a value kept in this Mac's keychain (names only, never a value), shows Keys… until every one has, and
// then Add…. The card lists each name: a field to type a value into, Save (Replace once one is kept) and Remove. A value
// goes from the field to the shell once (acp_env.rs) and is never handed back; the field is emptied once the shell has
// kept it, and kept as typed when it did not, so the person can try again. The note says plainly that the agent itself
// receives each value. Docs: docs/decisions/263c-acp-env.md.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { t } from "../../i18n";
import { getHost } from "../../sessions/host";
import { ACP_ENV_VALUE_MAX, type RegistryOffer } from "./acpRegistry";

/** Where the row's read of the keychain stands: not answered yet, failed (with a retry), or answered with the kept names. */
export type EnvRead = { status: "reading" } | { status: "failed" } | { status: "read"; kept: string[] };

/** The names of `o` that have no kept value yet, in the entry's order. */
export function missingNames(o: Pick<RegistryOffer, "env">, kept: readonly string[]): string[] {
  return o.env.map((v) => v.name).filter((n) => !kept.includes(n));
}

/** A value's length in the shell's unit, UTF-8 bytes (acp_env.rs `VALUE_MAX`). */
export function valueBytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** Whether `value` may be sent: not blank, no NUL, at most ACP_ENV_VALUE_MAX bytes (the shell checks again). */
export function valueOk(value: string): boolean {
  return value.trim() !== "" && !value.includes("\0") && valueBytes(value) <= ACP_ENV_VALUE_MAX;
}

/** A refusal of a save or a removal, in words. `bad_value` is the person's to fix; anything else says it did not happen. */
export function envError(e: unknown, removing: boolean): string {
  const word = e instanceof Error ? e.message : String(e ?? "");
  if (word === "bad_value") return t("acpreg.envBadValue", { max: ACP_ENV_VALUE_MAX });
  if (word === "bad_name" || word === "bad_entry") return t("acpreg.envBadName");
  return removing ? t("acpreg.envRemoveFailed") : t("acpreg.envSaveFailed");
}

/** Which of entry `entry`'s names are kept, read when `on` and again on `retry`. A read that answers after the entry
 *  changed, the row went away or a newer read started is dropped. */
export function useEnvKept(entry: string, on: boolean): { read: EnvRead; retry: () => void; writes: EnvWrites } {
  const [read, setRead] = useState<EnvRead>({ status: "reading" });
  const [reads, setReads] = useState(0);
  const gen = useRef(0);
  const quiet = useRef(false);
  useEffect(() => {
    const mine = ++gen.current;
    // this read's own life: the entry changing, the row going and a newer read each end it
    let live = true;
    const host = getHost();
    if (!on || !host.acpEnvKept) return;
    if (!quiet.current) setRead({ status: "reading" });
    quiet.current = false;
    host.acpEnvKept(entry).then(
      (kept) => {
        if (live && gen.current === mine) setRead({ status: "read", kept });
      },
      () => {
        // a failed read is not "nothing kept": the row says so and offers a retry, and never Add…
        if (live && gen.current === mine) setRead({ status: "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [entry, on, reads]);
  const retry = useCallback(() => setReads((n) => n + 1), []);
  // The writes of this row, counted here and not in the card, so a write still on its way when the card closed and opened
  // again is still known as older. Only the latest write's answer is applied; when an older one answered after it started,
  // or the latest failed, what the row shows may no longer be the keychain's, so the names are read again.
  // `pending` counts the writes still out, so the reread also follows when the latest write answered first and an older one
  // answers last: what the keychain holds is known only once every write has answered.
  const latest = useRef(0);
  const pending = useRef(0);
  const stale = useRef(false);
  const begin = useCallback(() => {
    pending.current += 1;
    return ++latest.current;
  }, []);
  const settle = useCallback((token: number, kept: string[] | null, unsure = false) => {
    pending.current = Math.max(0, pending.current - 1);
    // a write made from names no read had confirmed (the card still showing the last answer over a failed read) cannot say what
    // the keychain holds now, so the row reads again and never promotes those names to confirmed (CodeRabbit on #939)
    if (unsure) stale.current = true;
    // an older write answering, or the latest answering while an older one is still out, leaves the row unsure of the keychain
    if (token !== latest.current || pending.current > 0) stale.current = true;
    if (pending.current > 0) return;
    if (!stale.current) {
      // a write that settled is newer than any read still on its way; a failed one changed nothing
      if (kept) {
        gen.current++;
        setRead({ status: "read", kept });
      }
      return;
    }
    stale.current = false;
    // read again without first saying "reading", so an open card stays open over the row's last answer
    quiet.current = true;
    setReads((n) => n + 1);
  }, []);
  const writes = useMemo(() => ({ begin, settle }), [begin, settle]);
  return { read, retry, writes };
}

/** A row's writes: `begin` before a save or removal is sent, `settle` with its token once it answers, with the names kept
 *  after it when it was done, or null when it failed. */
export type EnvWrites = { begin: () => number; settle: (token: number, kept: string[] | null, unsure?: boolean) => void };

/** The card: each variable `o` names, kept or not, with its field. `kept` is the row's last answered read. */
export function EnvCard({ o, kept, confirmed = true, writes, onClose }: { o: RegistryOffer; kept: string[]; confirmed?: boolean; writes: EnvWrites; onClose: () => void }) {
  const titleId = useId();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  // the card's own life: a save or removal that answers after the card closed changes nothing on screen
  const live = useRef(true);
  const keptRef = useRef(kept);
  keptRef.current = kept;
  const confirmedRef = useRef(confirmed);
  confirmedRef.current = confirmed;
  const first = useRef<HTMLInputElement | null>(null);
  const fields = useRef(new Map<string, HTMLInputElement>());
  // Save and Remove are disabled while a write is on its way, and a removal takes its Remove away: a focused button hands
  // focus to its own field first, so it never drops to the page.
  const focusField = (name: string) => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && active.closest(".areg-env")) fields.current.get(name)?.focus();
  };
  useEffect(() => {
    live.current = true;
    first.current?.focus();
    return () => {
      live.current = false;
    };
  }, []);

  const save = async (name: string) => {
    const host = getHost();
    const value = drafts[name] ?? "";
    if (!valueOk(value)) {
      setErrors((e) => ({ ...e, [name]: t("acpreg.envBadValue", { max: ACP_ENV_VALUE_MAX }) }));
      return;
    }
    if (!host.acpEnvSave) return;
    focusField(name);
    const token = writes.begin();
    setBusy(name);
    setErrors((e) => ({ ...e, [name]: "" }));
    try {
      await host.acpEnvSave(o.id, name, value);
      // the row learns the name is kept even when the card closed in the meantime: the keychain has it now
      writes.settle(token, [...new Set([...keptRef.current, name])], !confirmedRef.current);
      if (!live.current) return;
      // kept: the field is emptied, and the page holds the name alone, unless the person typed something newer meanwhile
      setDrafts((d) => (d[name] === value ? { ...d, [name]: "" } : d));
    } catch (e) {
      writes.settle(token, null);
      if (!live.current) return;
      // not kept: the value stays in the field as typed, with why, for another try
      setErrors((x) => ({ ...x, [name]: envError(e, false) }));
    } finally {
      if (live.current) setBusy(null);
    }
  };

  const remove = async (name: string) => {
    const host = getHost();
    if (!host.acpEnvRemove) return;
    focusField(name);
    const token = writes.begin();
    setBusy(name);
    setErrors((e) => ({ ...e, [name]: "" }));
    try {
      await host.acpEnvRemove(o.id, name);
      writes.settle(token, keptRef.current.filter((n) => n !== name), !confirmedRef.current);
    } catch (e) {
      writes.settle(token, null);
      if (!live.current) return;
      setErrors((x) => ({ ...x, [name]: envError(e, true) }));
    } finally {
      if (live.current) setBusy(null);
    }
  };

  return (
    <div
      className="areg-env"
      role="group"
      aria-labelledby={titleId}
      data-testid={`acpreg-env-${o.id}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <b id={titleId} className="areg-env-t">
        {t("acpreg.envTitle", { name: o.name })}
      </b>
      <p className="ag-quiet areg-env-note" data-testid="acpreg-env-note">
        {t("acpreg.envNote", { name: o.name })}
      </p>
      {o.env.map((v, i) => {
        const isKept = kept.includes(v.name);
        const fieldId = `${titleId}-${i}`;
        return (
          <div key={v.name} className="areg-env-var" data-testid={`acpreg-env-var-${v.name}`}>
            <label htmlFor={fieldId} className="areg-env-name">
              <code>{v.name}</code>
              <span className="ag-quiet" data-testid={`acpreg-env-state-${v.name}`}>
                {isKept ? t("acpreg.envKept") : t("acpreg.envNone")}
              </span>
            </label>
            {v.suggested && (
              <span className="ag-quiet areg-env-sug">
                {/* the registry's own public text, never a value the person kept */}
                {t("acpreg.envSuggested")} <code className="areg-data">{v.suggested}</code>
              </span>
            )}
            <div className="areg-env-row">
              <input
                id={fieldId}
                ref={(el) => {
                  if (i === 0) first.current = el;
                  if (el) fields.current.set(v.name, el);
                  else fields.current.delete(v.name);
                }}
                type="password"
                className="ag-in"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                value={drafts[v.name] ?? ""}
                aria-label={t("acpreg.envValue", { name: v.name })}
                aria-invalid={errors[v.name] ? true : undefined}
                onChange={(e) => setDrafts((d) => ({ ...d, [v.name]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void save(v.name);
                  }
                }}
                data-testid={`acpreg-env-input-${v.name}`}
              />
              <button type="button" className="st-btn" disabled={busy !== null} onClick={() => void save(v.name)} data-testid={`acpreg-env-save-${v.name}`}>
                {isKept ? t("acpreg.envReplace") : t("acpreg.envSave")}
              </button>
              {isKept && (
                <button type="button" className="st-btn" disabled={busy !== null} onClick={() => void remove(v.name)} data-testid={`acpreg-env-remove-${v.name}`}>
                  {t("acpreg.envRemove")}
                </button>
              )}
            </div>
            <span className="areg-env-err" role="status" aria-live="polite" data-testid={`acpreg-env-err-${v.name}`}>
              {errors[v.name] ?? ""}
            </span>
          </div>
        );
      })}
      <div className="ag-acts">
        <button type="button" className="st-btn" onClick={onClose} data-testid="acpreg-env-done">
          {t("acpreg.envDone")}
        </button>
      </div>
    </div>
  );
}
