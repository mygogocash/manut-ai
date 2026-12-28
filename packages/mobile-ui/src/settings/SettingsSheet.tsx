// Settings (item 340, Screen 5 of the mobile redesign; the reference is the owner's `6e1ad332`): an iOS page sheet over the
// shell, `.pf-modal-sheet`, which along with Share and Remove chat (`.pf-drag-sheet`) follows the finger 1:1, springs back
// on Glide (`--tr-glide`) below the dismiss threshold, and slides down in at most 250 ms (`--tr-slide`, frame.css and
// settings.css, rule 4 of test/shellCss.test.ts). Swiping down, the close button, the scrim, or Escape closes it. Closing
// only closes: nothing is sent, and nothing a person was asked is answered by it (an approval has its own sheet, `.pf-sheet`
// alone in AskSheet.tsx, which stays still so approval buttons never move under a thumb).
//
// Rows are inset-grouped, and each is drawn only where it works now. Everything is read from what the host and the shared
// list of Macs already hold, so opening Settings asks for nothing. The one control that reaches beyond this phone is the
// notifications switch, which is the Your Mac page's own (`Notify`), through the same remote. Nothing here can reach a Mac
// action that stays on the machine: no remote settings, sign-in, mode, dial, vault, pair or unpair. The controls that
// change what the team does (routines, Customize, budget changes, data export and deletion) are item 344's, and are
// not here, not even disabled.
import type { Machines } from "@manut/machine-client";
import { formatMoney } from "@manut/format";
import { Button, CheckIcon, Segmented, Switch } from "@manut/ui-kit";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { keepTab } from "../frame/AskSheet";
import { useSheetDrag, useSheetExit } from "../frame/hooks";
import { ChevronIcon, CloseIcon, InfoIcon } from "../frame/icons";
import type { MacStrings } from "../strings/mac";
import { fill } from "../strings/frame";
import { useEscape } from "../useEscape";
import { THEMES, TEXT_SIZES, isDark, type HostSettings, type TextSize, type Theme } from "./model";
import type { SettingsWords } from "./words";
import "./settings.css";

export interface SettingsSheetProps {
  words: SettingsWords;
  /** The Mac pages' words, for the notifications switch's notes and a Mac with no name yet. */
  m: MacStrings;
  host: HostSettings;
  /** The shared list of Macs, or none where the host has no Mac. */
  machines: Machines | null;
  /** In Practice mode, the way out of it, where there is one. Practice mode shows Exit Practice in place of Sign out. */
  practice?: { exit?: (() => void) | undefined } | null;
  /** Controlled leaving flag set by `PhoneFrame` during the <= 250 ms slide-down exit so the sheet stays inert while sliding out. */
  leaving?: boolean | undefined;
  /** Called when a controlled leaving transition ends early on `transitionend`. */
  onExited?: (() => void) | undefined;
  close: () => void;
}

/** A row of the group. A row that opens something is a button; the rest are plain. */
function Row({ label, value, onClick, disabled, testId, children }: { label: ReactNode; value?: ReactNode; onClick?: () => void; disabled?: boolean; testId?: string; children?: ReactNode }) {
  const inside = (
    <>
      <span className="pm-label">{label}</span>
      {value !== undefined && <span className="pm-value">{value}</span>}
      {children}
      {onClick && (
        <span className="pm-chev" aria-hidden="true">
          <ChevronIcon />
        </span>
      )}
    </>
  );
  return (
    <li className="pm-li">
      {onClick ? (
        <button type="button" className="pm-row pm-press" disabled={disabled === true} onClick={onClick} data-testid={testId}>
          {inside}
        </button>
      ) : (
        <div className="pm-row" data-testid={testId}>
          {inside}
        </div>
      )}
    </li>
  );
}

function Group({ title, id, children, note }: { title?: string | undefined; id: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="pm-section" aria-labelledby={title ? id : undefined}>
      {title && (
        <h3 className="pm-heading" id={id}>
          {title}
        </h3>
      )}
      <ul className="pm-group">{children}</ul>
      {note && <p className="pm-note">{note}</p>}
    </section>
  );
}

export function SettingsSheet({ words: w, m, host, machines, practice, leaving, onExited, close }: SettingsSheetProps) {
  const id = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const restoredRef = useRef(false);
  const leavingInitRef = useRef(leaving === true);
  const [open, setOpen] = useState(false);
  const [about, setAbout] = useState(false);

  const { closing, closingRef, requestClose } = useSheetExit(sheet, scrim, { leaving, close, onExited });
  const isLeaving = () => closing || closingRef.current;
  const blockClosingEvent = (e: { preventDefault(): void; stopPropagation(): void }) => {
    if (!isLeaving()) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // The sheet comes up on `--tr-slide`: drawn below the screen first, then let up on the next frame. With reduced motion
  // it is simply there. Focus goes to its close button on open and returns to the opener as soon as closing begins (or on
  // unmount if the host kept the opener inert until removal), so keyboard users and screen readers never lose their place.
  useLayoutEffect(() => {
    const sheetEl = sheet.current;
    const was = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openerRef.current = was;
    restoredRef.current = false;
    if (!leavingInitRef.current) {
      sheetEl?.querySelector<HTMLElement>("[data-testid=settings-close]")?.focus({ preventScroll: true });
    }
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => {
      cancelAnimationFrame(frame);
      if (
        !restoredRef.current &&
        was?.isConnected &&
        !was.closest("[inert], [hidden]") &&
        (document.activeElement === null || document.activeElement === document.body || sheetEl?.contains(document.activeElement))
      ) {
        restoredRef.current = true;
        was.focus({ preventScroll: true });
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!closing || restoredRef.current) return;
    const was = openerRef.current;
    if (was?.isConnected && !was.closest("[inert], [hidden]")) {
      restoredRef.current = true;
      was.focus({ preventScroll: true });
    }
  }, [closing]);

  useEscape(!closing, requestClose);

  // Follow the finger 1:1 from the fixed header anywhere, or from the list once scrolled to its top; release past 45% or
  // flick > 0.5 px/ms to close, otherwise spring back with Glide.
  const drag = useSheetDrag({
    direction: "down",
    surface: sheet,
    scrim,
    scroller,
    handle: head,
    enabled: !closing,
    onComplete: requestClose,
  });

  const prefs = host.prefs;
  const dark = prefs ? isDark(prefs.theme) : false;
  const entries = machines?.entries ?? [];
  const macs = entries.flatMap((e) => (e.remote.view.phase === "paired" ? [{ id: e.id, name: e.remote.view.machine?.status.name ?? m.machine, live: e.remote.view.link === "live" }] : []));
  const notify = machines?.notify;
  const offerNotify = notify !== undefined && machines !== null && notify.offered === "yes";
  const themeName: Record<Theme, string> = { light: w["phone.set.themeLight"], dark: w["phone.set.themeDark"], system: w["phone.set.themeSystem"] };
  const sizeName: Record<TextSize, string> = {
    small: w["phone.set.textSmall"],
    medium: w["phone.set.textNormal"],
    large: w["phone.set.textLarge"],
    largest: w["phone.set.textLargest"],
  };
  const person = host.person;
  const budget = host.budget;
  // Two or more workspaces to choose between; with one there is nothing to switch.
  const switcher = host.workspaces && host.workspaces.options.length > 1 ? host.workspaces : null;
  const out = practice ? (practice.exit ? { label: w["phone.set.exitPractice"], run: practice.exit, busy: false } : null) : host.signOut ? { label: host.signOut.busy ? w["phone.set.signingOut"] : w["phone.set.signOut"], run: host.signOut.run, busy: host.signOut.busy === true } : null;

  return (
    <>
      <div
        ref={scrim}
        className="pf-modal-scrim"
        data-open={(open && !closing) || undefined}
        onClick={closing ? undefined : requestClose}
        aria-hidden="true"
        data-testid="settings-scrim"
      />
      <div
        ref={sheet}
        className="pf-modal-sheet"
        role="dialog"
        aria-modal={!closing || undefined}
        aria-hidden={closing || undefined}
        inert={closing || undefined}
        aria-labelledby={`${id}-title`}
        data-open={(open && !closing) || undefined}
        data-testid="settings-sheet"
        onClickCapture={blockClosingEvent}
        onKeyDownCapture={blockClosingEvent}
        onPointerDownCapture={blockClosingEvent}
        onKeyDown={(e) => {
          if (!isLeaving()) keepTab(e, sheet.current);
        }}
        {...drag}
      >
        <header ref={head} className="pm-head">
          <Button kind="icon" label={w["phone.set.close"]} className="ps-round" disabled={closing} onClick={requestClose} testId="settings-close">
            <CloseIcon />
          </Button>
          <h2 className="pm-title" id={`${id}-title`}>
            {w["phone.set.title"]}
          </h2>
          <Button kind="icon" label={w["phone.set.about"]} className="ps-round" disabled={closing} aria-expanded={about} aria-controls={`${id}-about`} onClick={() => { if (!isLeaving()) setAbout((v) => !v); }} testId="settings-about">
            <InfoIcon />
          </Button>
        </header>
        <div ref={scroller} className="pm-scroll">
          {about && (
            <p className="pm-about" id={`${id}-about`} role="status" data-testid="settings-version">
              {fill(w["phone.set.version"], { version: host.version })}
            </p>
          )}

          {(person?.name !== undefined || person?.workspace !== undefined || host.switchWorkspace) && (
            <Group id={`${id}-you`}>
              {person?.name !== undefined && <Row label={w["phone.set.you"]} value={person.name} testId="settings-person" />}
              {person?.workspace !== undefined && <Row label={w["phone.set.workspace"]} value={person.workspace} testId="settings-workspace" />}
              {host.switchWorkspace && !switcher && (
                <Row
                  label={w["phone.set.switchWorkspace"]}
                  disabled={closing}
                  onClick={() => {
                    if (!isLeaving()) host.switchWorkspace?.();
                  }}
                  testId="settings-switch"
                />
              )}
            </Group>
          )}

          {/* Switching workspace: a list of the person's own workspaces, the current one checked. Choosing one only changes which
              workspace Scheduled, Customize and Budget work on; nothing is sent. */}
          {switcher && (
            <Group title={w["phone.set.switchWorkspace"]} id={`${id}-workspaces`}>
              <li className="pm-li" role="none">
                <div
                  role="radiogroup"
                  aria-label={w["phone.set.switchWorkspace"]}
                  data-testid="settings-workspaces"
                  // The arrow keys a radio group is expected to answer to: they move the choice to the next or previous workspace
                  // and the focus with it, wrapping at the ends.
                  onKeyDown={(event) => {
                    if (isLeaving()) return;
                    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
                    if (step === 0) return;
                    event.preventDefault();
                    const count = switcher.options.length;
                    const at = switcher.options.findIndex((o) => o.id === switcher.current);
                    const next = switcher.options[(at + step + count) % count];
                    if (!next || next.id === switcher.current) return;
                    switcher.choose(next.id);
                    const radios = event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]');
                    radios[(at + step + count) % count]?.focus();
                  }}
                >
                  {switcher.options.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      disabled={closing}
                      // Roving tab stop: Tab reaches the checked option only, and the arrows move within the group.
                      tabIndex={option.id === switcher.current ? 0 : -1}
                      aria-checked={option.id === switcher.current}
                      className="pm-row pm-press pm-option"
                      onClick={() => {
                        if (!isLeaving() && option.id !== switcher.current) switcher.choose(option.id);
                      }}
                      data-testid="settings-workspace-option"
                      data-workspace={option.id}
                    >
                      <span className="pm-label">{option.name}</span>
                      {option.id === switcher.current && (
                        <span className="pm-chev" aria-hidden="true">
                          <CheckIcon />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </li>
            </Group>
          )}

          {(prefs || host.language !== undefined || host.languagePicker !== undefined) && (
            <Group title={w["phone.set.general"]} id={`${id}-general`}>
              {prefs && (
                <>
                  <li className="pm-li pm-stack">
                    <span className="pm-label">{w["phone.set.theme"]}</span>
                    <Segmented
                      label={w["phone.set.theme"]}
                      value={prefs.theme}
                      options={THEMES.map((t) => ({ value: t, label: themeName[t], disabled: closing }))}
                      onChange={(t) => {
                        if (!isLeaving()) prefs.set({ theme: t as Theme });
                      }}
                      testId="settings-theme"
                    />
                  </li>
                  {dark && (
                    <li className="pm-li">
                      <div className="pm-row">
                        <span className="pm-label" id={`${id}-oled`}>
                          {w["phone.set.oled"]}
                        </span>
                        <Switch
                          on={prefs.oledDark}
                          disabled={closing}
                          label={w["phone.set.oled"]}
                          hideLabel
                          onChange={(on) => {
                            if (!isLeaving()) prefs.set({ oledDark: on });
                          }}
                          testId="settings-oled"
                        />
                      </div>
                    </li>
                  )}
                  <li className="pm-li pm-stack">
                    <span className="pm-label">{w["phone.set.textSize"]}</span>
                    <Segmented
                      label={w["phone.set.textSize"]}
                      value={prefs.textSize}
                      options={TEXT_SIZES.map((t) => ({ value: t, label: sizeName[t], disabled: closing }))}
                      onChange={(t) => {
                        if (!isLeaving()) prefs.set({ textSize: t as TextSize });
                      }}
                      testId="settings-text-size"
                    />
                  </li>
                </>
              )}
              {host.languagePicker ? (
                <li className="pm-li pm-stack">
                  <span className="pm-label">{w["phone.set.language"]}</span>
                  <Segmented
                    label={w["phone.set.language"]}
                    value={host.languagePicker.current}
                    options={host.languagePicker.options.map((opt) => ({ ...opt, disabled: closing }))}
                    onChange={(next) => {
                      if (!isLeaving()) host.languagePicker?.choose(next);
                    }}
                    testId="settings-language"
                  />
                </li>
              ) : (
                host.language !== undefined && <Row label={w["phone.set.language"]} value={host.language} testId="settings-language" />
              )}
            </Group>
          )}

          {budget && (
            <Group title={w["phone.set.budget"]} id={`${id}-budget`}>
              <Row label={w["phone.set.budgetUsed"]} value={formatMoney(budget.spentSatang)} testId="settings-budget-used" />
              <Row label={budget.freeCap ? w["phone.set.budgetFreeLimit"] : w["phone.set.budgetLimit"]} value={formatMoney(budget.capSatang)} testId="settings-budget-limit" />
            </Group>
          )}

          {host.data && (
            <Group title={host.data.label} id={`${id}-data`}>
              <Row
                label={host.data.label}
                disabled={closing}
                onClick={() => {
                  if (!isLeaving()) host.data?.open();
                }}
                testId="settings-data"
              />
            </Group>
          )}

          {offerNotify && machines && notify && (
            <Group title={w["phone.set.notifications"]} id={`${id}-notify`} note={notify.note ? m.notifyNotes[notify.note] : undefined}>
              <li className="pm-li">
                <div className="pm-row">
                  <span className="pm-label">{w["phone.set.notifications"]}</span>
                  <span className="pm-value" aria-hidden="true">
                    {notify.on ? w["phone.set.on"] : w["phone.set.off"]}
                  </span>
                  {/* Straight from the tap, so the system opens its permission prompt (Notify.tsx). */}
                  <Switch
                    on={notify.on}
                    busy={notify.busy}
                    disabled={closing}
                    label={w["phone.set.notifications"]}
                    hideLabel
                    onChange={(on) => {
                      if (!isLeaving()) void (on ? machines.notifyOn() : machines.notifyOff());
                    }}
                    testId="settings-notify"
                  />
                </div>
              </li>
            </Group>
          )}

          {(host.faceId || machines) && (
            <Group title={w["phone.set.security"]} id={`${id}-security`}>
              {machines &&
                (macs.length === 0 ? (
                  <Row label={w["phone.set.pairedMacs"]} value={w["phone.set.noMacs"]} testId="settings-macs" />
                ) : (
                  macs.map((mac, i) => <Row key={mac.id} label={i === 0 ? w["phone.set.pairedMacs"] : ""} value={mac.name} testId="settings-mac" />)
                ))}
              {host.faceId && (
                <li className="pm-li pm-stack" data-testid="settings-faceid">
                  <span className="pm-label">{w["phone.set.faceId"]}</span>
                  <span className="pm-hint">{w["phone.set.faceIdBody"]}</span>
                </li>
              )}
            </Group>
          )}

          {machines && macs.length > 0 && (
            <Group title={w["phone.set.code"]} id={`${id}-code`}>
              {macs.map((mac) => (
                <Row key={mac.id} label={mac.name} value={mac.live ? w["phone.set.codeLive"] : w["phone.set.codeAway"]} testId="settings-code" />
              ))}
            </Group>
          )}

          <Group title={w["phone.set.storage"]} id={`${id}-storage`}>
            <li className="pm-li pm-stack" data-testid="settings-storage">
              <span className="pm-hint">{w["phone.set.storageBody"]}</span>
            </li>
          </Group>

          {out && (
            <Group id={`${id}-out`} note={!practice && host.signOut?.error ? host.signOut.error : undefined}>
              <li className="pm-li">
                <button
                  type="button"
                  className="pm-row pm-press pm-danger"
                  disabled={closing || out.busy}
                  aria-busy={out.busy || undefined}
                  onClick={() => {
                    if (!isLeaving()) out.run();
                  }}
                  data-testid="settings-out"
                >
                  <span className="pm-label">{out.label}</span>
                </button>
              </li>
            </Group>
          )}
        </div>
      </div>
    </>
  );
}
