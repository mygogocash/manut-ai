// Settings › Appearance (item 326): how Manut AI looks on this computer, on a page of its own now that Settings is a window with
// a list of short pages. It was a group of General's; the group's rows, preview and theme editor are Appearance.tsx's, unchanged,
// and every choice still only changes the look here (saved on this device, so it cannot fail to save and needs no connection).
import { Appearance } from "./Appearance";

export function AppearancePage() {
  return (
    <div className="st-page" data-testid="appearance-page">
      <Appearance />
    </div>
  );
}
