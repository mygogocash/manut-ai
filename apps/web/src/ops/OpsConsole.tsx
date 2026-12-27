import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useApiSetup } from "../api";
import { useColorScheme } from "../ui/marks";
import { AuditView } from "./AuditView";
import type { ShopPage } from "./console/pages";
import { NotStaff, OfflineBanner, SessionEnded } from "./console/screens";
import { consoleStrings } from "./console/strings";
import { useIdleTimeout } from "./console/useIdleTimeout";
import { useOnline } from "./console/useOnline";
import { ConnectionsView } from "./ConnectionsView";
import { DraftsView } from "./DraftsView";
import { GateView } from "./GateView";
import { MemoryView } from "./MemoryView";
import { ModelSpendView } from "./ModelSpendView";
import { forgetOperatorKey, readOperatorKey, saveOperatorKey } from "./operatorKey";
import { type Page, ShopPageView, SideMenu, type Tab, useReloadWhenBackOnline } from "./OpsConsoleParts";
import { PeopleView } from "./PeopleView";
import { ReportsView } from "./ReportsView";
import { RoutinesView } from "./RoutinesView";
import { ShopsView } from "./ShopsView";
import { SwitchesView } from "./SwitchesView";
import { useLoad } from "./useLoad";
import { deletionOf, useShopDeletion } from "./useShopDeletion";
import { isAuthError } from "./words";

/// The operator console for the concierge pilot, desktop first, in the canvas's side-menu layout: shops in
/// the side menu, the chosen shop's LINE account, payments, data and owner link in the main column. The console opens on the Shops
/// overview, first in the menu, as the spec says (docs/design/redesign/flows/weblinks.md, "The operator console"): it lists every shop
/// at a glance with a link to each of its pages. The console never shows a customer's name or the text of a message anywhere, so
/// it has no page of messages: what a shop's customers wrote and what the team replied is not read here, and a page that reads such
/// words with its figures drops them as the answer arrives (`console/redact.ts`). The Pilot gate puts every shop in the main
/// column at once too: where the pilot stands against its Phase 1 gate.
/// The Audit page beside it reads one shop's audit log: who did what for it, and when. The Memory page reads what the
/// team knows about one shop, and is where an operator relays the owner's say over it. The Drafts page reads what Nam,
/// Pim and Ton wrote for one shop, with nothing on it that sends a draft. The People page reads who can use Manut AI for
/// one shop, and is where an operator invites, removes and sets cover on the owner's word. The Model spend page reads one
/// shop's model spend for a month against its monthly cap, and sets or clears the cap. The Connections page reads one shop's site
/// sign-ins and outposts, so a sign-in the site refused or an outpost that is asleep is seen, and is where an operator removes a
/// sign-in or an outpost, changes who may use a sign-in, or gives an outpost a new credential. The Routines page, beside it, reads
/// what the team does for one shop on its own schedule, with each routine's next run and how its last run ended, and is where an
/// operator pauses, resumes or removes a routine, or pauses everyone and resumes: until the owner's account is linked, a pilot
/// shop's routines are the operator's.

export function OpsConsole() {
  const { api, mode } = useApiSetup();
  const scheme = useColorScheme();
  const online = useOnline();
  const [hasKey, setHasKey] = useState(() => readOperatorKey() !== null);
  /// Staff sessions end after 30 minutes idle: the key is forgotten, and the page says so until the person signs in again.
  const [ended, setEnded] = useState(false);
  /// An answer refused the key, which the Shops page, a shop's page or the lists say: the console then draws nothing but that.
  const [refused, setRefused] = useState(false);
  /// Each press of Shops in the menu starts that page again from its table, even from inside one shop.
  const [overviewKey, setOverviewKey] = useState(0);
  const [tenant, setTenant] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("line");
  /// The console opens on the Shops table, as the spec says, and opens on it again when a key is entered after the last was forgotten.
  const [page, setPage] = useState<Page>("overview");
  /// The new-shop form, open at the top of the shop page.
  const [creating, setCreating] = useState(false);

  // Held while offline, as the Shops page's own reads are: an answer that lands after the browser went offline does not change which shops
  // appear, or take a shop's page away, under a page that says it is frozen. The list is read again when the browser is back.
  const shops = useLoad(hasKey ? () => api.listShops() : null, `shops:${hasKey}`, { hold: !online });
  // After a deletion the operator lands on the next shop's LINE account, never on its delete button.
  const deletion = useShopDeletion(api, { onAnswered: shops.reload, onDeleted: () => setTab("line") });
  // A shop whose deletion stopped after removing its own record has nothing left to open, so no page lists it; the
  // notices above the shop's page offer to finish its deletion instead (DeletionNotices).
  const shopList = useMemo(
    () => shops.data?.filter((s) => !deletion.gone.has(s.tenant) && s.deleting?.shopRecord !== false) ?? null,
    [shops.data, deletion.gone],
  );
  const shop = shopList?.find((s) => s.tenant === tenant) ?? null;
  // A live shop's deletion waits for its owner: the header says so, and the Shop data tab shows the link.
  const shopDeletion = shop ? deletionOf(shop, deletion.asked) : null;

  useEffect(() => {
    document.title = "Pilot console";
  }, []);

  // Lands on the first shop when none (or a gone one) is chosen. The check runs against the choice at the moment
  // the update applies, not the one this render saw: a click on a shop that arrives between the list's render and
  // this effect must win, and with the render's own value the effect put the first shop back over the click.
  useEffect(() => {
    const first = shopList?.[0];
    if (!first) return;
    setTenant((current) => (shopList.some((s) => s.tenant === current) ? current : first.tenant));
  }, [shopList]);

  // Only a shop made from a template has a first week; another shop opens on its LINE account.
  useEffect(() => {
    if (tab === "questions" && shop && !shop.template) setTab("line");
  }, [tab, shop]);

  /// The overview's links and the menu's shops: the page opens on that shop, a shop's own page on its LINE account. The menu
  /// goes through here too, so that moving from one shop's Shop data tab, which holds its deletion, to another shop never
  /// lands on that shop's deletion, as a finished deletion never does (see `useShopDeletion` above).
  const open = (target: string, next: ShopPage) => {
    setTenant(target);
    setPage(next);
    if (next === "shop") setTab("line");
    setCreating(false);
    deletion.dismissFinished();
  };

  const forget = () => {
    forgetOperatorKey();
    setHasKey(false);
    setRefused(false);
    setTenant(null);
    setPage("overview");
  };

  /// Thirty minutes without use: the key is forgotten, as Forget does, and the page says why it asks for the key again.
  const endSession = () => {
    forget();
    setEnded(true);
  };
  useIdleTimeout(hasKey, endSession);

  // Back online after being offline, what the side menu and the shop on screen show is read again at once.
  useReloadWhenBackOnline(online, shops.reload);

  const authFailed = isAuthError(shops.error);

  // Signed in, but the API says this is not a staff key, or the session ended: the page is that, and nothing else. No shop, no
  // number and no menu is drawn, so nothing is shown to someone who is not meant to see it.
  if (ended) {
    return (
      <div className="r" data-t={scheme} style={{ minHeight: "100vh" }}>
        <SessionEnded onSignIn={() => setEnded(false)} />
      </div>
    );
  }
  if (hasKey && (refused || authFailed)) {
    return (
      <div className="r" data-t={scheme} style={{ minHeight: "100vh" }}>
        <NotStaff onEnterAnother={forget} />
      </div>
    );
  }

  return (
    <div className="r app" data-t={scheme}>
      <SideMenu
        hasKey={hasKey}
        mode={mode}
        page={page}
        tenant={tenant}
        shopList={shopList}
        loading={shops.loading}
        onPage={(target) => {
          setPage(target);
          if (target === "overview") setOverviewKey((key) => key + 1);
        }}
        onNewShop={() => {
          setPage("shop");
          setCreating(true);
        }}
        onOpen={open}
        onForget={forget}
      />

      {/* The page's main landmark, so a screen reader can jump past the side menu to what the page is about. */}
      <main className="mainc">
        {/* The Shops page says its own offline state, with the time its table is frozen at; every other page gets this line. */}
        {hasKey && !online && page !== "overview" ? (
          <div style={{ padding: "12px 16px 0" }}>
            <OfflineBanner>{consoleStrings.offline.elsewhere}</OfflineBanner>
          </div>
        ) : null}
        {!hasKey ? (
          <KeyForm
            practice={mode === "fake"}
            onSaved={() => {
              setRefused(false);
              setHasKey(true);
            }}
          />
        ) : page === "overview" ? (
          <ShopsView
            key={overviewKey}
            shops={shopList}
            list={{ error: shops.error, loadedAt: shops.loadedAt, reload: shops.reload }}
            online={online}
            onOpen={open}
            onRefused={() => setRefused(true)}
          />
        ) : page === "gate" ? (
          <GateView onForget={forget} />
        ) : page === "audit" ? (
          <AuditView shops={shopList} tenant={tenant} onForget={forget} />
        ) : page === "memory" ? (
          <MemoryView shops={shopList} tenant={tenant} onForget={forget} />
        ) : page === "drafts" ? (
          <DraftsView shops={shopList} tenant={tenant} listError={shops.error} onRetry={shops.reload} onForget={forget} />
        ) : page === "people" ? (
          <PeopleView shops={shopList} tenant={tenant} onForget={forget} />
        ) : page === "model" ? (
          <ModelSpendView shops={shopList} tenant={tenant} onForget={forget} />
        ) : page === "connections" ? (
          <ConnectionsView shops={shopList} tenant={tenant} onForget={forget} />
        ) : page === "routines" ? (
          <RoutinesView shops={shopList} tenant={tenant} onForget={forget} />
        ) : page === "reports" ? (
          <ReportsView onForget={forget} />
        ) : page === "switches" ? (
          <SwitchesView onForget={forget} />
        ) : (
          <ShopPageView
            shop={shop}
            shopList={shopList}
            shops={shops}
            tab={tab}
            creating={creating}
            deletion={deletion}
            shopDeletion={shopDeletion}
            onTab={setTab}
            onCreating={setCreating}
            onTenant={setTenant}
            onForget={forget}
          />
        )}
      </main>
    </div>
  );
}

function KeyForm({ practice, onSaved }: { practice: boolean; onSaved: () => void }) {
  const [value, setValue] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!value.trim()) return;
    saveOperatorKey(value);
    setValue("");
    onSaved();
  }

  return (
    <div className="col" style={{ maxWidth: 460, paddingTop: 64 }}>
      <form className="box" onSubmit={submit} style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
        <h1 className="big">Enter the operator key</h1>
        <div className="field">
          <label htmlFor="operator-key">Operator key</label>
          <input
            id="operator-key"
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-describedby="operator-key-help"
          />
          <div id="operator-key-help" className="help">
            Kept only in this tab and sent only to the admin routes. Closing the tab forgets it.
            {practice ? " Practice mode: any key works." : ""}
          </div>
        </div>
        <div>
          <button type="submit" className="btn dark" disabled={!value.trim()}>
            Use this key
          </button>
        </div>
      </form>
    </div>
  );
}
