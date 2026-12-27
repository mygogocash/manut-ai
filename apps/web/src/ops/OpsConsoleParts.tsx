import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import type { Shop } from "../api";
import {
  AuditIcon,
  BrandMark,
  ConnectionsIcon,
  DraftIcon,
  FlagIcon,
  MemoryIcon,
  PeopleIcon,
  ReportsIcon,
  RoutinesIcon,
  ShopsIcon,
  SpendIcon,
  StoreIcon,
  SwitchesIcon,
} from "../ui/marks";
import type { ShopPage } from "./console/pages";
import { consoleStrings } from "./console/strings";
import { DeletionNotices } from "./DeletionNotices";
import { LineTab } from "./LineTab";
import { NewShopForm } from "./NewShopForm";
import { OwnerLineTab } from "./OwnerLineTab";
import { PaymentsTab } from "./PaymentsTab";
import { QuestionsTab } from "./QuestionsTab";
import { ShopDataTab } from "./ShopDataTab";
import type { Loaded } from "./useLoad";
import { deletionOf, isDeleting, type ShopDeletion } from "./useShopDeletion";
import {
  auditWords,
  connectionsWords,
  draftsWords,
  errorText,
  gateWords,
  lineConnectWords,
  memoryWords,
  modelSpendWords,
  newShopWords,
  ownerLineWords,
  peopleWords,
  questionsWords,
  reportsWords,
  routinesWords,
  shopDataWords,
  shopsWords,
  switchesWords,
} from "./words";

// The parts of the operator console's page, moved out of `OpsConsole` as they were: each is a plain function that takes what the
// console held and draws what it drew, so the console keeps every piece of state and every effect, in their order.

/// `line` is the shop's own LINE account, where it is connected: the first tab, and so the one an operator lands on, since it holds
/// nothing that deletes. `owner` is the shop's owner on LINE: whether Manut AI's messages reach them. `questions` is a shop's first
/// week, for a shop made from a template.
export type Tab = "line" | "payments" | "data" | "owner" | "questions";
/// What the main column shows: every shop at a glance (where the console opens), the chosen shop, the Pilot gate across all of
/// them, one shop's audit log, memory, drafts, people, model spend, connections or routines, or the switches every shop shares.
export type Page = "overview" | "shop" | "gate" | "audit" | "memory" | "drafts" | "people" | "model" | "connections" | "routines" |
  "reports" | "switches";

/// The side menu's pages, in order, under the "Console" label. A shop's own page is not here: it is the shop list below them.
const NAV: readonly { page: Page; Icon: () => ReactElement; label: string }[] = [
  { page: "overview", Icon: ShopsIcon, label: shopsWords.nav },
  { page: "gate", Icon: FlagIcon, label: gateWords.nav },
  { page: "audit", Icon: AuditIcon, label: auditWords.nav },
  { page: "memory", Icon: MemoryIcon, label: memoryWords.nav },
  { page: "drafts", Icon: DraftIcon, label: draftsWords.nav },
  { page: "people", Icon: PeopleIcon, label: peopleWords.nav },
  { page: "model", Icon: SpendIcon, label: modelSpendWords.nav },
  { page: "connections", Icon: ConnectionsIcon, label: connectionsWords.nav },
  { page: "routines", Icon: RoutinesIcon, label: routinesWords.nav },
  { page: "reports", Icon: ReportsIcon, label: reportsWords.nav },
  { page: "switches", Icon: SwitchesIcon, label: switchesWords.nav },
];

/// The side menu: the console's pages, the shop list and the key's note.
export function SideMenu({ hasKey, mode, page, tenant, shopList, loading, onPage, onNewShop, onOpen, onForget }: {
  hasKey: boolean;
  mode: string;
  page: Page;
  tenant: string | null;
  shopList: readonly Shop[] | null;
  loading: boolean;
  onPage: (page: Page) => void;
  onNewShop: () => void;
  onOpen: (tenant: string, page: ShopPage) => void;
  onForget: () => void;
}) {
  return (
    <nav className="sb" aria-label="Console">
      <div className="brand">
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <BrandMark />
          <span style={{ fontWeight: 600 }}>Pilot console</span>
        </span>
      </div>
      {hasKey && (
        <>
          <div className="con-label" aria-hidden="true">
            {consoleStrings.navGroup}
          </div>
          {NAV.map(({ page: target, Icon, label }) => (
            <button
              key={target}
              type="button"
              className="nav"
              style={{ width: "100%" }}
              aria-current={page === target ? "page" : undefined}
              onClick={() => onPage(target)}
            >
              <Icon />
              <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
            </button>
          ))}
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 10px 4px" }}>
            <span className="mut" style={{ flex: 1, fontSize: 12 }} id="shops-label">
              Workspaces
            </span>
            <button type="button" className="lk" style={{ fontSize: 12 }} onClick={onNewShop}>
              {newShopWords.button}
            </button>
          </div>
          {shopList ? (
            <ul aria-labelledby="shops-label" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {shopList.map((s) => (
                <li key={s.tenant}>
                  <button
                    type="button"
                    className="nav"
                    style={{ width: "100%" }}
                    aria-current={page === "shop" && s.tenant === tenant ? "page" : undefined}
                    onClick={() => onOpen(s.tenant, "shop")}
                  >
                    <StoreIcon />
                    <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</span>
                      {/* A shop stays on the list until its deletion has finished, and says so on a line of its own,
                          so the name keeps the narrow menu's width. The space makes the mark a word of its own in
                          the button's name. */}
                      {isDeleting(s) && (
                        <span style={{ fontSize: 11.5, lineHeight: 1.3, color: "var(--erri)" }}>
                          {" "}
                          {shopDataWords.listTag}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : loading ? (
            <div className="skel" style={{ height: 34, margin: "0 6px" }} aria-label="Loading workspaces" />
          ) : null}
        </>
      )}
      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 6, padding: "0 6px" }}>
        {mode === "fake" && <span className="planp" style={{ alignSelf: "flex-start" }}>Practice mode</span>}
        {hasKey && (
          <div className="mut" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, padding: "4px 4px 6px" }}>
            <span style={{ flex: 1 }}>Operator key kept for this tab</span>
            <button type="button" className="lk" onClick={onForget}>
              Forget
            </button>
          </div>
        )}
      </div>
    </nav>
  );
}

function ShopTab({ id, tab, onTab, children }: { id: Tab; tab: Tab; onTab: (tab: Tab) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      id={`tab-${id}`}
      className="tab"
      aria-selected={tab === id}
      aria-controls={`panel-${id}`}
      onClick={() => onTab(id)}
    >
      {children}
    </button>
  );
}

/// The top of a shop's page: its name, what is true of it at a glance, its tabs and Refresh.
function ShopHeader({ shop, shopDeletion, tab, onTab, onRefresh }: {
  shop: Shop | null;
  shopDeletion: ReturnType<typeof deletionOf>;
  tab: Tab;
  onTab: (tab: Tab) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="top">
      <h1>{shop?.name ?? "Workspaces"}</h1>
      {shop && (
        <>
          <span className="mut" style={{ fontSize: 13 }}>
            Owner {shop.ownerName}
          </span>
          <span className={shop.lineConnectionId ? "tag ok" : "tag"}>
            {shop.lineConnectionId ? "LINE connected" : "LINE not connected"}
          </span>
          <span className={shop.consent ? "tag ok" : "tag warn"}>
            {shop.consent ? "Owner allowed sending" : "Owner has not allowed sending yet"}
          </span>
          <span className={shop.ownerLinkedAt ? "tag ok" : "tag"}>
            {shop.ownerLinkedAt ? ownerLineWords.linkedTag : ownerLineWords.notLinkedTag}
          </span>
          {shopDeletion?.state === "awaiting_owner" && (
            <span className="tag warn">{shopDataWords.waitingTag(shop.ownerName)}</span>
          )}
          {isDeleting(shop) && <span className="tag err">{shopDataWords.unfinishedTag}</span>}
        </>
      )}
      <div className="tabs" role="tablist" aria-label="Sections">
        <ShopTab id="line" tab={tab} onTab={onTab}>{lineConnectWords.tab}</ShopTab>
        <ShopTab id="payments" tab={tab} onTab={onTab}>PromptPay</ShopTab>
        <ShopTab id="data" tab={tab} onTab={onTab}>{shopDataWords.tab}</ShopTab>
        <ShopTab id="owner" tab={tab} onTab={onTab}>{ownerLineWords.tab}</ShopTab>
        {shop?.template && <ShopTab id="questions" tab={tab} onTab={onTab}>{questionsWords.tab}</ShopTab>}
      </div>
      <div className="acts">
        <button type="button" className="btn ghost" onClick={onRefresh}>
          Refresh
        </button>
      </div>
    </div>
  );
}

/// What the shop's page shows under its header: the read's error, the empty state, or the chosen tab.
function ShopBody({ shop, shopList, shops, tab, deletion, shopDeletion, onForget }: {
  shop: Shop | null;
  shopList: readonly Shop[] | null;
  shops: Loaded<Shop[]>;
  tab: Tab;
  deletion: ShopDeletion;
  shopDeletion: ReturnType<typeof deletionOf>;
  onForget: () => void;
}) {
  if (shops.error) {
    return (
      <div style={{ padding: 16 }}>
        <div className="banner err" role="alert">
          <span className="grow">{errorText(shops.error)}</span>
          <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={shops.reload}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (shopList && shopList.length === 0) {
    return (
      <div className="empty">
        <span className="ico">
          <StoreIcon />
        </span>
        <h3>No workspaces yet</h3>
        <p>Add one with the form above, then connect its LINE account.</p>
      </div>
    );
  }
  if (!shop) return null;
  if (tab === "questions" && shop.template) return <QuestionsTab key={shop.tenant} shop={shop} />;
  if (tab === "line" || tab === "questions") {
    return <LineTab key={shop.tenant} shop={shop} onConnected={shops.reload} onForget={onForget} />;
  }
  if (tab === "payments") return <PaymentsTab key={shop.tenant} shop={shop} />;
  if (tab === "owner") return <OwnerLineTab key={shop.tenant} shop={shop} onChanged={shops.reload} />;
  return (
    <ShopDataTab
      key={shop.tenant}
      shop={shop}
      request={shopDeletion}
      noted={deletion.unfinished.some((entry) => entry.tenant === shop.tenant)}
      onDelete={(name) => deletion.run(shop.tenant, name)}
      onFinish={() => deletion.run(shop.tenant, shop.name, true)}
    />
  );
}

/// A shop's page: its header, the deletion notices, the new-shop form when it is open, and the body.
export function ShopPageView({ shop, shopList, shops, tab, creating, deletion, shopDeletion, onTab, onCreating, onTenant, onForget }: {
  shop: Shop | null;
  shopList: readonly Shop[] | null;
  shops: Loaded<Shop[]>;
  tab: Tab;
  creating: boolean;
  deletion: ShopDeletion;
  shopDeletion: ReturnType<typeof deletionOf>;
  onTab: (tab: Tab) => void;
  onCreating: (creating: boolean) => void;
  onTenant: (tenant: string) => void;
  onForget: () => void;
}) {
  return (
    <>
      <ShopHeader shop={shop} shopDeletion={shopDeletion} tab={tab} onTab={onTab} onRefresh={() => shops.reload()} />
      <DeletionNotices deletion={deletion} shops={shops.data} />
      {(creating || shopList?.length === 0) && (
        <NewShopForm
          onCreated={(created) => {
            onCreating(false);
            onTenant(created.tenant);
            // A shop made from a template opens on what Buddy asks its owner first.
            onTab(created.template ? "questions" : "line");
            shops.reload();
          }}
          onCancel={shopList && shopList.length > 0 ? () => onCreating(false) : null}
          onForget={onForget}
        />
      )}
      <ShopBody
        shop={shop}
        shopList={shopList}
        shops={shops}
        tab={tab}
        deletion={deletion}
        shopDeletion={shopDeletion}
        onForget={onForget}
      />
    </>
  );
}

/// Back online after being offline, what the side menu and the shop on screen show is read again at once.
export function useReloadWhenBackOnline(online: boolean, reload: () => void) {
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      return;
    }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    reload();
  }, [online, reload]);
}
