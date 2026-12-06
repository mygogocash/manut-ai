// The kit's controls in every state, row by row as the board draws them (docs/design/redesign/flows/states.html,
// "Every control, every state"), then the controls the board shows elsewhere and the nine state patterns in the flow's
// words: the English from the desktop's dictionaries, beside it the Thai the flow gives (flows/states.html and
// flows/words.html; the app has no Thai dictionary yet, so it is quoted here, not looked up).
//
// Every state is drawn by the real stylesheet, never imitated: kit-gallery.spec.ts forces :hover, :focus-visible and
// :active on the element a cell names (`data-force`, and `data-pick` for which of the cell's controls), so the picture is
// what a person would see. Test page only, served by the vite dev server; ?theme=light for the light theme.
import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../src/theme/tokens.css";
import "../src/theme/base.css";
import "../src/theme/motion.css";
import "@manut/ui-kit/controls.css";
import { formatMoney } from "@manut/format";
import { Banner, Button, Checkbox, Chip, EmptyState, Field, KitWordsProvider, Menu, Segmented, Skeleton, Switch, Tabs, Tag, TextLink, ToastShelf, useToasts } from "@manut/ui-kit";
import { t } from "../src/i18n";
import { Icon } from "../src/ui/icons";
import { kitWords } from "../src/ui/kitWords";

const theme = new URLSearchParams(location.search).get("theme") === "light" ? "light" : "dark";
document.documentElement.dataset.theme = theme;

type State = "default" | "hover" | "focus" | "pressed" | "disabled" | "loading";
const STATES: State[] = ["default", "hover", "focus", "pressed", "disabled", "loading"];
const HEADS: Record<State, string> = { default: "Default", hover: "Hover", focus: "Focus", pressed: "Pressed", disabled: "Disabled", loading: "Loading" };
/** The pseudo-classes the spec forces on a cell's control, by the cell's state. */
const FORCE: Partial<Record<State, string>> = { hover: "hover", focus: "focus focus-visible", pressed: "active" };

const noop = () => {};
const SIZES = [
  { value: "short", label: "Short" },
  { value: "normal", label: "Normal" },
];
const TABS = (off?: string) => [
  { value: "memory", label: "Memory" },
  { value: "skills", label: "Skills", disabled: off === "skills" },
];

/** A cell of the matrix: the control as the state draws it, `null` where the state can't happen. */
type Cells = Partial<Record<State, ReactNode>>;
interface Row {
  name: string;
  cells: Cells;
  /** Which of a cell's controls the forced state is on (1 is the first), where it is not the first. */
  pick?: Partial<Record<State, number>>;
}

const button = (kind: "primary" | "secondary" | "quiet" | "danger", word: string, busy: string): Cells => ({
  default: <Button kind={kind} busyLabel={busy}>{word}</Button>,
  hover: <Button kind={kind} busyLabel={busy}>{word}</Button>,
  focus: <Button kind={kind} busyLabel={busy}>{word}</Button>,
  pressed: <Button kind={kind} busyLabel={busy}>{word}</Button>,
  disabled: <Button kind={kind} busyLabel={busy} why="Type a name first">{word}</Button>,
  loading: <Button kind={kind} busy busyLabel={busy}>{word}</Button>,
});

const iconButton = (kind: "icon" | "send", label: string, busy: string, icon: ReactNode): Cells => ({
  default: <Button kind={kind} label={label} busyLabel={busy}>{icon}</Button>,
  hover: <Button kind={kind} label={label} busyLabel={busy}>{icon}</Button>,
  focus: <Button kind={kind} label={label} busyLabel={busy}>{icon}</Button>,
  pressed: <Button kind={kind} label={label} busyLabel={busy}>{icon}</Button>,
  disabled: <Button kind={kind} label={label} why="Type a message first">{icon}</Button>,
  loading: <Button kind={kind} label={label} busy busyLabel={busy}>{icon}</Button>,
});

function TextField({ value, busy, disabled }: { value: string; busy?: boolean; disabled?: boolean }) {
  const [v, setV] = useState(value);
  return <Field label="Name" placeholder="Nok" value={v} onChange={setV} busy={busy} busyLabel="Checking the name" disabled={disabled} />;
}

function BadEmail() {
  const [v, setV] = useState("fai@");
  return <Field label="Email" value={v} onChange={setV} error="Add the part after @, like fai@baandang.co." showError />;
}

/** A menu item as the open menu draws it, for the matrix; the live menu, with its keys, is below. */
const item = (off?: boolean) => (
  <div className="g-menu" role="menu" aria-label="Chat">
    <button type="button" role="menuitem" tabIndex={-1} className="k-mi" aria-disabled={off || undefined}>
      <span>Rename</span>
      <kbd>⌘R</kbd>
    </button>
  </div>
);

const ROWS: Row[] = [
  { name: "Primary button", cells: button("primary", "Send it", "Sending…") },
  { name: "Secondary button", cells: button("secondary", "Change", "Saving…") },
  { name: "Quiet button", cells: button("quiet", "Not now", "Closing…") },
  { name: "Danger button", cells: button("danger", "Delete", "Deleting…") },
  { name: "Icon button", cells: iconButton("icon", "More", "Working…", <Icon name="dots" />) },
  { name: "Send button", cells: iconButton("send", "Send", "Sending…", <Icon name="arrow-up" />) },
  {
    name: "Text field",
    cells: {
      default: <TextField value="" />,
      hover: <TextField value="" />,
      focus: <TextField value="Nok" />,
      disabled: <TextField value="Nok" disabled />,
      loading: <TextField value="Nok" busy />,
    },
  },
  { name: "Field with an error", cells: { default: <BadEmail />, focus: <BadEmail /> } },
  {
    name: "Switch",
    cells: {
      default: <Switch on onChange={noop} label="Faces move" hideLabel />,
      hover: <Switch on onChange={noop} label="Faces move" hideLabel />,
      focus: <Switch on onChange={noop} label="Faces move" hideLabel />,
      pressed: <Switch on onChange={noop} label="Faces move" hideLabel />,
      disabled: <Switch on={false} onChange={noop} label="Faces move" hideLabel disabled />,
      loading: <Switch on onChange={noop} label="Faces move" hideLabel busy />,
    },
  },
  {
    name: "Checkbox",
    cells: {
      default: <Checkbox checked onChange={noop} label="Remember" />,
      hover: <Checkbox checked onChange={noop} label="Remember" />,
      focus: <Checkbox checked onChange={noop} label="Remember" />,
      pressed: <Checkbox checked onChange={noop} label="Remember" />,
      disabled: <Checkbox checked={false} onChange={noop} label="Remember" disabled />,
    },
  },
  {
    name: "Chip",
    cells: {
      default: <Chip on={false} onClick={noop}>Asks first</Chip>,
      hover: <Chip on={false} onClick={noop}>Asks first</Chip>,
      focus: <Chip on={false} onClick={noop}>Asks first</Chip>,
      pressed: <Chip on={false} onClick={noop}>Asks first</Chip>,
      disabled: <Chip on={false} onClick={noop} disabled>Asks first</Chip>,
    },
  },
  {
    name: "Chip, selected",
    cells: {
      default: <Chip on onClick={noop}>All</Chip>,
      hover: <Chip on onClick={noop}>All</Chip>,
      focus: <Chip on onClick={noop}>All</Chip>,
      pressed: <Chip on onClick={noop}>All</Chip>,
      disabled: <Chip on onClick={noop} disabled>All</Chip>,
    },
  },
  {
    name: "Segmented control",
    cells: {
      default: <Segmented label="Reply length" value="short" options={SIZES} onChange={noop} />,
      hover: <Segmented label="Reply length" value="short" options={SIZES} onChange={noop} />,
      focus: <Segmented label="Reply length" value="short" options={SIZES} onChange={noop} />,
      pressed: <Segmented label="Reply length" value="short" options={SIZES} onChange={noop} />,
      disabled: <Segmented label="Reply length" value="short" options={SIZES} onChange={noop} disabled />,
    },
    pick: { hover: 2, pressed: 2 },
  },
  {
    name: "Menu item",
    cells: { default: item(), hover: item(), focus: item(), pressed: item(), disabled: item(true) },
  },
  {
    name: "Tab",
    cells: {
      default: <Tabs label="Mali" idBase="tab-default" value="memory" options={TABS()} onChange={noop} />,
      hover: <Tabs label="Mali" idBase="tab-hover" value="memory" options={TABS()} onChange={noop} />,
      focus: <Tabs label="Mali" idBase="tab-focus" value="memory" options={TABS()} onChange={noop} />,
      disabled: <Tabs label="Mali" idBase="tab-disabled" value="memory" options={TABS("skills")} onChange={noop} />,
    },
    pick: { hover: 2 },
  },
  {
    name: "Link",
    cells: {
      default: <TextLink onClick={noop}>Open chat</TextLink>,
      hover: <TextLink onClick={noop}>Open chat</TextLink>,
      focus: <TextLink onClick={noop}>Open chat</TextLink>,
      disabled: <TextLink why="Only Fronk can open this chat.">Open chat</TextLink>,
    },
  },
];

function Matrix() {
  return (
    <section>
      <h2>Every control, every state</h2>
      <table className="g-mx" data-testid="kit-matrix">
        <thead>
          <tr>
            <th>Control</th>
            {STATES.map((s) => (
              <th key={s}>{HEADS[s]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.name} data-row={r.name}>
              <td className="g-name">{r.name}</td>
              {STATES.map((s) =>
                r.cells[s] === undefined ? (
                  <td key={s} className="g-na">
                    n/a
                  </td>
                ) : (
                  <td key={s} data-state={s} data-force={FORCE[s]} data-pick={r.pick?.[s]}>
                    {r.cells[s]}
                  </td>
                ),
              )}
            </tr>
          ))}
          <tr data-row="Sidebar row">
            <td className="g-name">Sidebar row</td>
            <td className="g-na" colSpan={6}>
              Item 323 draws the sidebar's rows.
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function More() {
  return (
    <section>
      <h2>Tags, banners and the menu</h2>
      <div className="g-row" data-testid="kit-tags">
        <Tag tone="work">Working</Tag>
        <Tag tone="wait">{t("states.waitingForYou")}</Tag>
        <Tag tone="ok">Done</Tag>
        <Tag tone="bad">Failed</Tag>
        <Tag>Paused</Tag>
      </div>
      <div className="g-cards" style={{ marginTop: 14 }} data-testid="kit-banners">
        <Banner tone="warn">{t("states.offline")}</Banner>
        <Banner tone="bad" icon={<Icon name="circle-alert" />} action={<Button>{t("states.tryAgain")}</Button>}>
          {t("states.error.team")}
        </Banner>
        <Banner tone="info">{t("states.online.say")}</Banner>
        <Banner tone="ok">{t("states.saved")}</Banner>
      </div>
      <div className="g-menuspace" style={{ marginTop: 14 }}>
        <Menu
          label="Chat actions"
          align="left"
          testId="kit-menu"
          items={[
            { label: "Delete…", onSelect: noop, danger: true },
            { label: "Rename", onSelect: noop, shortcut: "⌘R" },
            { label: "Move to…", onSelect: noop },
            { label: "Share", onSelect: noop, why: "Only Fronk can share this chat." },
          ]}
        >
          <Icon name="dots" />
        </Menu>
      </div>
    </section>
  );
}

/** One state pattern: what it looks like, and the flow's Thai beside the English. */
function Pattern({ name, thai, children }: { name: string; thai: string; children: ReactNode }) {
  return (
    <div className="g-card" data-pattern={name}>
      <h3>{name}</h3>
      {children}
      <p className="g-th" lang="th">
        <b>ไทย</b> {thai}
      </p>
    </div>
  );
}

function Patterns() {
  const toasts = useToasts();
  // a new round draws the skeleton afresh, so the spec can watch its 0.2s, 1s and 10s from the start
  const [round, setRound] = useState(0);
  const money = (satang: number) => formatMoney(satang, { always: true });
  const reminders = [
    { who: "คุณฝน", satang: 85_000, sent: true },
    { who: "คุณเอก", satang: 120_000, sent: true },
    { who: "คุณมด", satang: 45_000, sent: false },
  ];
  return (
    <section>
      <h2>The nine state patterns</h2>
      <div className="g-cards" data-testid="kit-patterns">
        <Pattern name="Empty" thai="ยังไม่มี… · ไม่มีอะไรรอคุณ">
          <EmptyState title={t("states.empty.title")} line={t("states.empty.line")} level={3} action={<Chip onClick={noop}>{t("states.empty.try", { example: "ทำโพสต์ปีใหม่" })}</Chip>} />
        </Pattern>
        <Pattern name="Loading" thai="(the flow gives no Thai for loading yet)">
          <Skeleton key={round} label={t("states.loading.team")} lines={["100%", "80%", "56%"]} testId="kit-skeleton" />
          <div className="g-row">
            <Button kind="quiet" testId="kit-load-again" onClick={() => setRound((r) => r + 1)}>
              Load again
            </Button>
          </div>
        </Pattern>
        <Pattern name="Error" thai="โหลด … ไม่ได้ · ลองอีกครั้ง">
          <Banner tone="bad" icon={<Icon name="circle-alert" />} action={<Button>{t("states.tryAgain")}</Button>}>
            {t("states.error.team")}
          </Banner>
        </Pattern>
        <Pattern name="Offline" thai="ออฟไลน์อยู่ ข้อความจะส่งเมื่อกลับมา · รอส่ง">
          <Banner tone="warn" say={t("states.offline.say")}>
            {t("states.offline")}
          </Banner>
          <div className="g-line">
            <span lang="th">ช่วยตอบคุณฝนให้หน่อย</span>
            <Tag>{t("states.waitingToSend")}</Tag>
          </div>
        </Pattern>
        <Pattern name="No permission" thai="เฉพาะ Fronk ที่อนุมัติได้">
          <div className="g-line">
            <span>Pay {money(34_900)} for baandang.co for one year</span>
          </div>
          <div className="g-lock">
            <Icon name="lock" />
            {t("states.onlyCanApprove", { name: "Fronk" })}
          </div>
          <div className="g-row">
            <Button kind="primary" why={t("states.onlyCanApprove", { name: "Fronk" })}>
              Pay {money(34_900)}
            </Button>
          </div>
        </Pattern>
        <Pattern name="Partial" thai="(the flow gives no Thai for a partial count yet)">
          <div className="g-line">
            <b>{t("states.partial", { done: 2, total: 3 })}</b>
          </div>
          {reminders.map((r) => (
            <div key={r.who} className="g-line">
              <span lang="th">
                {r.who} · {money(r.satang)}
              </span>
              {r.sent ? <Tag tone="ok">{t("states.sent")}</Tag> : <Tag tone="bad">{t("states.noLine")}</Tag>}
            </div>
          ))}
        </Pattern>
        <Pattern name="Success" thai="ส่งแล้ว · 14:02 · บันทึกแล้ว · เลิกทำ">
          <div className="g-row">
            <Button
              testId="kit-show-toasts"
              onClick={() => {
                toasts.say(t("states.sentAt", { time: "14:02" }));
                toasts.say(t("states.saved"));
                toasts.say(t("states.removed"), noop);
              }}
            >
              Show the toasts
            </Button>
          </div>
          <ToastShelf notes={toasts.notes} onGone={toasts.gone} inline testId="kit-toasts" />
        </Pattern>
        <Pattern name="Waiting for you" thai="รอคุณอยู่">
          <div className="g-line">
            <span>Send a LINE reply · from Mali</span>
            <Tag tone="wait">{t("states.waitingForYou")}</Tag>
          </div>
        </Pattern>
        <Pattern name="Paused" thai="หยุดไว้อยู่ · ทำต่อ">
          <Banner tone="warn" say={t("states.paused.say")} urgent action={<Button kind="primary">{t("states.resume")}</Button>}>
            {t("states.paused")}
          </Banner>
        </Pattern>
      </div>
    </section>
  );
}

function Gallery() {
  return (
    <KitWordsProvider words={kitWords()}>
      <div className="g">
        <header>
          <h1>The kit's controls · {theme}</h1>
          <p className="g-sub">packages/ui-kit, drawn by controls.css on the app's tokens (item 321)</p>
        </header>
        <Matrix />
        <More />
        <Patterns />
      </div>
    </KitWordsProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
