// Who gets what is typed on Home (item 382b, docs/design/team-first, step 3): the first chip in the box's bar, their face and "To
// Manut", and the menu it opens, a choice of one. It takes the place of the strip that stood over the box (Chat, Make with Kit) and of the
// row of characters under it, so who gets the words is said in one place, beside the words.
//
// Who is listed, in what order and with which line is home.ts's (`recipients`). Someone who cannot be asked now stays in the menu, greyed,
// with the reason in place of what they do. With Manut alone to ask there is nothing to choose, and the chip is plain words.
import { Menu } from "@manut/ui-kit";
import { lookOf } from "@manut/faces";
import { t } from "../i18n";
import { Avatar, ChevronDown, DrawnFace } from "../ui";
import type { Recipient, RecipientFace, RecipientKey } from "./home";

function Face({ of, size }: { of: RecipientFace; size: number }) {
  return "bot" in of ? <Avatar bot={of.bot} size={size} /> : <DrawnFace look={lookOf(of.look)} size={size} />;
}

export function WhoGets({ to, list, onPick }: { to: Recipient | null; list: readonly Recipient[]; onPick: (key: RecipientKey) => void }) {
  if (!to) return null;
  const words = (
    <>
      <Face of={to.face} size={20} />
      <span className="ss-pick-n">{t("nc.to", { name: to.name })}</span>
    </>
  );
  if (list.length < 2)
    return (
      <span className="ss-pick ro bx-to" data-testid="nc-to">
        {words}
      </span>
    );
  return (
    <Menu
      label={t("nc.who")}
      hint={t("nc.who")}
      words
      triggerClass="ss-pick bx-to"
      // the box sits high on the page, so its menus open under their own chip; `fit` keeps a long team inside the window
      side="bottom"
      align="left"
      width={288}
      fit
      testId="nc-to"
      items={list.map((r) => ({
        key: r.key,
        label: r.name,
        line: r.line,
        checked: r.key === to.key,
        ...(r.why === undefined ? {} : { why: r.why }),
        icon: <Face of={r.face} size={30} />,
        onSelect: () => onPick(r.key),
      }))}
    >
      {words}
      <ChevronDown />
    </Menu>
  );
}
