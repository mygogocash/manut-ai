// What More puts in the shell's slots (item 339): the Settings gear at the top right and the Search pill above the tab bar.
// Both open what item 340 builds, through the host (`onSettings`, `onSearch`), so neither this item nor the shell holds the
// Settings sheet or the Search overlay. With none given, neither is drawn: a control whose item is not built is left out.
import { Button } from "@manut/ui-kit";
import { useMobileHost } from "../host";
import { GearIcon, SearchIcon } from "../frame/icons";
import type { MoreWords } from "../strings/frame";

/** The shell's top right on More: the gear that opens Settings, or nothing while there is no Settings yet. */
export function MoreAction({ words }: { words: Pick<MoreWords, "settings"> }) {
  const { onSettings } = useMobileHost();
  if (!onSettings) return null;
  return (
    <Button kind="icon" label={words.settings} className="ps-round" onClick={onSettings} testId="more-settings">
      <GearIcon />
    </Button>
  );
}

/** The shell's page pill on More: the Search pill, or nothing while there is no Search yet. */
export function MorePill({ words }: { words: Pick<MoreWords, "search"> }) {
  const { onSearch } = useMobileHost();
  if (!onSearch) return null;
  return (
    <button type="button" className="mh-search" onClick={onSearch} data-testid="more-search">
      <SearchIcon />
      <span>{words.search}</span>
    </button>
  );
}
