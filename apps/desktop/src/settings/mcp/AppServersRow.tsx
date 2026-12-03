// The switch in Settings › Under the hood › Developer that shows "Manut AI's servers" on Settings › MCP and Skills (slice a of
// docs/mcp-servers.md). Off by default and kept on this computer (`appServersSwitch.ts`): the list is built and tested, but nothing hands a
// server to an agent until slice b, which takes this row away. The same kind of row as the second window's (`SecondWindowRow`, item 163n).
import { t } from "../../i18n";
import { Toggle } from "../../pages/kit";
import { Row } from "../DevRow";
import { setAppServersOn, useAppServersOn } from "./appServersSwitch";

export function AppServersRow() {
  const on = useAppServersOn();
  return (
    <Row title={t("dev.appServers")} hint={t("dev.appServersHint")}>
      <Toggle on={on} label={t("dev.appServers")} onChange={setAppServersOn} testId="dev-app-servers" />
    </Row>
  );
}
