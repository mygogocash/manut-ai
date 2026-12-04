// Settings › General's first group, About you: who the person is and what they call their work, as the first-run setup
// kept them on this computer, and the one way to change them, which opens the setup again on About you (store.ts
// `openFirstRun`). The setup is where these are typed, so Settings opens it rather than repeat its fields here. The
// markup is Settings' own row (Settings.slot.tsx `Row`), so the group looks like the rest of the page. The component and
// its test id keep their old names, as internal names do (item 300); only the words changed.
import { t } from "../i18n";
import { Row } from "../settings/DevRow";
import { accountLabel, type ShopProfile } from "./shop";

export function ShopSettings({ shop, onSetUp }: { shop: ShopProfile; onSetUp: () => void }) {
  // A profile with no name but a chosen kind, member or line about the work is still saved, so it is not "not set up".
  const known = !!(shop.person || shop.shop || shop.does || shop.role || shop.kinds.length || shop.members.length);
  return (
    <>
      <div className="st-gh st-gh0">{t("onb.set.title")}</div>
      <div className="st-grp" data-testid="set-shop">
        {/* the name is the person's or their work's own, so the search finds the row by its note's words (`as`) */}
        <Row as="onb.set.hint" title={known ? accountLabel(shop).name : t("onb.set.none")} hint={t("onb.set.hint")}>
          <button type="button" className="st-btn" onClick={onSetUp} data-testid="set-shop-setup">
            {known ? t("onb.set.again") : t("onb.set.start")}
          </button>
        </Row>
      </div>
    </>
  );
}
