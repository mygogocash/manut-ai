// A member's model and reasoning: `<Model> | <Reasoning> ⌄` opens a popover with the providers' models and a
// reasoning control. It sits in the chat box (item 85f moved it there from the header, beside where item 80 put
// Buddy's), as a quiet button whose menu opens above the box. Changes go to `chat.set_model` for the bot's main chat; when the bridge refuses
// (e.g. `unsupported`) the old value stays and a one-line note says to change it in Hermes.
// Since item 382d it stands at the row's end beside Send, as Buddy's does (chat/box/AgentBox.tsx), with no maker's mark or dot on it. In Practice
// a member answers from the demo, on a model nobody picked: the button says "Any AI" until the person picks one. A model of the person's own
// setup (their gateway's) and one the team pays for are said by name from the start.
// The list has a search field (focused on open; Up/Down/Enter pick, Esc closes) and one chip per vendor.
// Buddy's menu on the connected runtime for a team the person owns (item 238ib) is the same list with each model's price under its
// name, in baht from whole satang; the choice is the whole team's, so it has no reasoning control and its footer says so. `prices` in
// the options says it, and only the owner's session is ever answered them (runtime/http/chatModel.ts).
// A bot Hermes says cannot answer (ready.ts) is said by the line above the box and the chat's connect block, and an empty list here says so
// too instead of "No models match": a new user sent here by the installer has nothing to pick yet.
import { useEffect, useMemo, useRef, useState } from "react";
import "./model.css";
import "../box/box.css";
import type { SlotProps } from "../../features";
import { getStore, useStore } from "../../state/store";
import { ChevronDown, ModelIcon, Popover, SearchIcon } from "../../ui";
import { Modes } from "../../ui/Modes";
import { CheckIcon } from "./CheckIcon";
import { levelOptions, reasoningLabel } from "./levels";
import { filterRows, modelRows, vendorsPresent, type ModelRow } from "./modelSearch";
import { t, tx } from "../../i18n";
import { composing } from "../../lib/ime";
import { canPickTeamModel } from "../../lib/shops";
import { BUDDY } from "../../lib/lead";
import { runtimeKind } from "../../runtime";
import { priceWords } from "../../runtime/http/chatModel";
import { useBotReady } from "../connect/ready";
import { offerModelMenu } from "../box/askModel";

export const slot = "modelPicker";

type Change = { model?: string; provider?: string; reasoning?: string };

export default function ModelPicker({ bot, chat, inBox = false }: SlotProps["modelPicker"]) {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const opts = s.models[bot.name];
  const team = opts?.prices !== undefined;
  // Buddy at a team the person owns, before its menu has been read: read it as the box opens, so the pill names the model at once
  const ownsTeam = bot.name === BUDDY && canPickTeamModel(s.shops, runtimeKind() === "http");
  // the team's own choice is what the API holds now, never a chat's earlier one from another team
  const model = (team && opts?.current.model) || chat?.model || opts?.current.model || bot.model;
  const provider = (team && opts?.current.provider) || chat?.provider || opts?.current.provider || bot.provider;
  const reasoning = team ? "" : chat?.reasoning || opts?.current.reasoning || "";
  // What counts as chosen: in Practice only what the person picked. The button says it, and the menu marks it, so a press on the model or the
  // level that runs of its own accord picks it as any other.
  const demo = runtimeKind() === "mock";
  const chosen = !demo || !!chat?.picked?.model;
  const words = chosen ? model || t("mp.pick") : t("box.anyAi");
  const level = demo && !chat?.picked?.reasoning ? "" : reasoning;
  const offline = bot.status === "offline";
  const noAccount = useBotReady(bot.name).status === "not";
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("all");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => modelRows(opts?.providers ?? []), [opts]);
  const vendors = useMemo(() => vendorsPresent(rows), [rows]);
  const shown = useMemo(() => filterRows(rows, query, vendor), [rows, query, vendor]);
  const isOn = (r: ModelRow) => chosen && r.model === model && r.provider.slug === provider;

  useEffect(() => {
    setOpen(false);
    setNote(null);
  }, [bot.name]);
  // the thread's "Try a faster model" (chat/box/askModel.ts) opens this list; the person picks in it as ever
  useEffect(() => offerModelMenu(bot.name, () => setOpen(true)), [bot.name]);
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setVendor("all");
  }, [open]);
  // The keyboard highlight starts on the current model when it is in view, else on the first row.
  useEffect(() => {
    const i = shown.findIndex(isOn);
    setActive(i < 0 ? 0 : i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, open]);
  useEffect(() => {
    // a team's menu is read again at every opening, since its owner may have chosen on another computer
    if (open && (!opts || team) && !offline) void s.loadModels(bot.name);
    // load once per opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bot.name]);
  useEffect(() => {
    if (ownsTeam) void s.loadModels(bot.name, true);
    // once per team viewed: each team has its own choice
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownsTeam, bot.name, s.shops.current]);

  const apply = async (change: Change) => {
    const store = getStore();
    setBusy(true);
    setNote(null);
    // The store reports a failed request only through lastError: clear it, then look after the call.
    store.dispatch({ type: "error", message: null });
    await s.setModel(change);
    const after = store.getState();
    const c = after.chats[bot.name];
    const got: Change = { model: c?.model, provider: c?.provider, reasoning: c?.reasoning };
    const applied = (Object.keys(change) as (keyof Change)[]).every((k) => got[k] === change[k]);
    if (!applied && after.lastError !== null) setNote(after.lastError);
    setBusy(false);
  };

  const pick = (r: ModelRow) => {
    if (!busy && !isOn(r)) void apply({ model: r.model, provider: r.provider.slug });
  };
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!shown.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + shown.length) % shown.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Enter that commits an IME composition (pinyin, kana, hangul) is not a pick
      if (composing(e)) return;
      const r = shown[active];
      if (r) pick(r);
    }
  };
  // Rows grouped back under their provider, keeping each row's index in `shown` for the highlight.
  const groups: { slug: string; name: string; rows: { r: ModelRow; i: number }[] }[] = [];
  shown.forEach((r, i) => {
    const last = groups[groups.length - 1];
    if (last && last.slug === r.provider.slug) last.rows.push({ r, i });
    else groups.push({ slug: r.provider.slug, name: r.provider.name, rows: [{ r, i }] });
  });

  // called what every chat's button beside Send is (chat/box/AgentBox.tsx)
  const title = t("box.aiTitle");
  return (
    <div className={inBox ? "bx-w" : "mp-wrap"}>
      <button
        ref={pillRef}
        type="button"
        className={`mp${inBox ? " bx-pick" : ""}${open ? " on" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={title}
        aria-label={`${title}: ${words}${level ? ` · ${reasoningLabel(level)}` : ""}`}
        data-testid="model-pill"
      >
        <span className="mp-l" title={words} data-testid="model-label">
          {words}
        </span>
        {level && (
          <>
            <span className="sep" />
            <span className="eff" data-testid="reasoning-label">
              {reasoningLabel(level)}
            </span>
          </>
        )}
        <ChevronDown />
      </button>
      <Popover
        open={open}
        onClose={(why) => {
          setOpen(false);
          // Esc hands focus back to the model button instead of dropping it on the page.
          if (why === "escape") pillRef.current?.focus();
        }}
        label={title}
        width={320}
        side={inBox ? "top" : "bottom"}
        className={inBox ? "mp-pop bx-pop" : "mp-pop"}
      >
        <div data-testid="model-pop" aria-busy={busy}>
          <label className="mp-search">
            <SearchIcon />
            <input
              type="search"
              placeholder={t("mp.search")}
              aria-label={t("mp.search")}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              data-testid="model-search"
            />
          </label>
          {vendors.length > 1 && (
            <div className="mp-chips" role="group" aria-label={t("mp.makers")} data-testid="model-chips">
              {[{ id: "all", label: t("mp.all") }, ...vendors].map((v) => {
                const on = v.id === vendor;
                return (
                  <button
                    key={v.id}
                    type="button"
                    className={`mp-chip${on ? " on" : ""}`}
                    aria-pressed={on}
                    onClick={() => setVendor(v.id)}
                    data-testid={`model-chip-${v.id}`}
                  >
                    {v.id !== "all" && <ModelIcon model={v.id === "other" ? undefined : v.label} size={12} />}
                    {v.id === "other" ? t("mp.other") : v.label}
                  </button>
                );
              })}
            </div>
          )}
          <div className="mp-list" ref={listRef}>
            {!opts ? (
              <div className="mp-empty">{offline ? t("mp.offline", { bot: bot.display_name }) : t("mp.loading")}</div>
            ) : !shown.length ? (
              <div className="mp-empty" data-testid="model-empty">
                {!rows.length && noAccount ? t("mp.noAccount", { bot: bot.display_name }) : t("mp.none")}
              </div>
            ) : (
              groups.map((g) => (
                <div key={g.slug} role="group" aria-label={g.name}>
                  <div className="mp-g">{g.name}</div>
                  {g.rows.map(({ r, i }) => {
                    const on = isOn(r);
                    return (
                      <button
                        key={r.model}
                        type="button"
                        className={`mp-opt${on ? " on" : ""}${i === active ? " kb" : ""}`}
                        aria-pressed={on}
                        data-active={i === active}
                        disabled={busy}
                        onClick={() => pick(r)}
                        onMouseMove={() => i !== active && setActive(i)}
                        data-testid="model-opt"
                      >
                        {/* the makers' marks tell a gateway's long list apart; a team's few and the demo's two are plain names */}
                        {!team && !demo && <ModelIcon model={r.model} provider={`${r.provider.slug} ${r.provider.name}`} size={13} />}
                        <span className="mp-n">
                          {r.model}
                          {opts.prices?.[r.model] && (
                            <span className="mp-pr" data-testid="model-price">
                              {t("mp.price", priceWords(opts.prices[r.model]))}
                            </span>
                          )}
                        </span>
                        <span className="mp-ck">
                          <CheckIcon />
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
          {!team && (
            <>
              <div className="mp-h mp-h2">{t("mp.reasoning")}</div>
              <Modes
                label={t("mp.reasoning")}
                value={level}
                options={levelOptions(opts?.reasoning_levels)}
                onChange={(r) => void apply({ reasoning: r })}
                disabled={busy || offline}
                testId="reasoning-seg"
              />
            </>
          )}
          {note !== null && (
            <div className="mp-note" role="status" title={note || undefined} data-testid="model-note">
              {team ? note : t("mp.inHermes")}
            </div>
          )}
          <div className="mp-f" data-testid={team ? "model-team-note" : undefined}>
            {team ? t("mp.teamWide") : tx("mp.appliesChat", {
              link: (
                <button
                  type="button"
                  className="mp-link"
                  onClick={() => {
                    setOpen(false);
                    s.openSettings(`bot:${bot.name}`);
                  }}
                >
                  {t("mp.botSettings")}
                </button>
              ),
            })}
          </div>
        </div>
      </Popover>
    </div>
  );
}
