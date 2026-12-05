import type { Shop } from "../api";
import { LineConnect } from "./LineConnect";

/// The shop page's LINE account tab: where a shop's LINE account is connected (`LineConnect`). It is what the old Messages tab held
/// besides the messages. The console never shows a customer's name or the text of a message, so the messages and the replies went,
/// and the connection stays where an operator finds it first, in the tab a shop opens on.
export function LineTab({ shop, onConnected, onForget }: {
  shop: Shop;
  /// Called once the API has the connection, so the console reads the shops again and the shop says LINE is connected.
  onConnected: () => void;
  onForget: () => void;
}) {
  return (
    <div
      role="tabpanel"
      id="panel-line"
      aria-labelledby="tab-line"
      style={{ padding: 16, maxWidth: 680, display: "flex", flexDirection: "column", gap: 14 }}
    >
      <LineConnect shop={shop} onConnected={onConnected} onForget={onForget} />
    </div>
  );
}
