// CodeRabbit's findings on merged #880: the search index is built for the rows shown now, so the owner's workspace rows are
// found after a switch from a workspace the person helps at to one they own, and are no longer found after switching back,
// without the index being forgotten by hand in between.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";

const shops = { list: [] as { id: string; role: string }[], current: null as string | null, switching: null as unknown };
vi.mock("../../state/store", () => ({ getStore: () => ({ getState: () => ({ shops }) }) }));

const { forgetIndex, searchSettings } = await import("./find");

const at = (role: "owner" | "helper") => {
  shops.list = [{ id: "pilot:a", role }];
  shops.current = "pilot:a";
};

describe("the search after a switch of workspace", () => {
  beforeEach(() => {
    setLang("en");
    forgetIndex();
  });

  it("finds the owner's workspace rows once the workspace shown is one the person owns, and not after", () => {
    const query = t("wsx.delete");
    at("helper");
    expect(searchSettings(query).counts.general ?? 0).toBe(0);
    at("owner");
    expect(searchSettings(query).counts.general).toBeGreaterThan(0);
    at("helper");
    expect(searchSettings(query).counts.general ?? 0).toBe(0);
  });
});
