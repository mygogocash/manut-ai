// Settings › General's first group: which workspace the first run kept on this computer, and the one way to
// change it, which opens the setup again on the name (store.ts `openFirstRun`). The setup is where the workspace's details
// are typed, so Settings opens it rather than repeat its fields here. The markup is Settings' own row (Settings.slot.tsx
// `Row`), so the group looks like the rest of the page.
import { t } from "../i18n";
import { Row } from "../settings/DevRow";
import { accountLabel, type ShopProfile } from "./shop";

export function ShopSettings({ shop, onSetUp }: { shop: ShopProfile; onSetUp: () => void }) {
  const known = !!(shop.person || shop.shop);
  return (
    <>
      <div className="st-gh st-gh0">{t("onb.set.title")}</div>
      <div className="st-grp" data-testid="set-shop">
        {/* the name is the person's or the shop's own, so the search finds the row by its note's words (`as`) */}
        <Row as="onb.set.hint" title={known ? shop.shop || accountLabel(shop).name : t("onb.set.none")} hint={t("onb.set.hint")}>
          <button type="button" className="st-btn" onClick={onSetUp} data-testid="set-shop-setup">
            {known ? t("onb.set.again") : t("onb.set.start")}
          </button>
        </Row>
      </div>
    </>
  );
}
