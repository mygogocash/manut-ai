// Pure unit tests for madeLinks.ts (UX #1132b): matching links by source.made, strict changedSince boundary,
// MAX_ARTIFACTS (50) single-page limit (limit + 1), unsourced pre-1132a links, row mark copy, error classifiers,
// and all 4 locales.
import { beforeEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { MAX_ARTIFACTS, type ArtifactLink } from "../runtime/artifacts";
import {
  changedSince,
  isNotFoundError,
  isTerminalApprovalError,
  isUnknownStopOutcome,
  linkPage,
  linksOf,
  linkWhenText,
  markText,
  stopErrorText,
  unsourcedLinks,
  withoutLinkId,
} from "./madeLinks";

const NOW = Date.UTC(2026, 11, 21, 10, 0);
const AT = Math.floor(Date.UTC(2026, 11, 21, 7, 5) / 1000);

const link = (id: string, over: Partial<ArtifactLink> = {}): ArtifactLink => ({
  id,
  title: "Spring teaser",
  kind: "markdown",
  bytes: 1200,
  createdAt: AT,
  url: `https://links.example/a/${id}.k`,
  ...over,
});

beforeEach(() => setLang("en"));

describe("linksOf & unsourcedLinks", () => {
  it("matches only links whose source.made equals the item id, leaving unsourced links attached to nothing", () => {
    const a = link("art-a", { source: { made: "made-1", at: AT } });
    const b = link("art-b", { source: { made: "made-1", at: AT + 60 } });
    const other = link("art-c", { source: { made: "made-2", at: AT } });
    const old = link("art-old");
    const all = [a, b, other, old];
    expect(linksOf(all, "made-1").map((l) => l.id)).toEqual(["art-a", "art-b"]);
    expect(linksOf(all, "made-2").map((l) => l.id)).toEqual(["art-c"]);
    expect(linksOf(all, "made-3")).toEqual([]);
    expect(unsourcedLinks(all).map((l) => l.id)).toEqual(["art-old"]);
  });

  it("honors MAX_ARTIFACTS (50) as one page of links and ignores limit + 1", () => {
    expect(MAX_ARTIFACTS).toBe(50);
    const fiftyOne = Array.from({ length: MAX_ARTIFACTS + 1 }, (_, i) =>
      link(`art-${i}`, { source: { made: "made-1", at: AT } }),
    );
    expect(linkPage(fiftyOne)).toHaveLength(MAX_ARTIFACTS);
    expect(linksOf(fiftyOne, "made-1")).toHaveLength(MAX_ARTIFACTS);
    expect(linksOf(fiftyOne, "made-1").some((l) => l.id === `art-${MAX_ARTIFACTS}`)).toBe(false);

    const fiftyOneOld = Array.from({ length: MAX_ARTIFACTS + 1 }, (_, i) => link(`old-${i}`));
    expect(unsourcedLinks(fiftyOneOld)).toHaveLength(MAX_ARTIFACTS);
  });
});

describe("changedSince", () => {
  it("returns true strictly when itemAt > sourceAt, and false when equal, older, or non-finite", () => {
    expect(changedSince(AT + 1, AT)).toBe(true);
    expect(changedSince(AT + 0.001, AT)).toBe(true);
    expect(changedSince(AT, AT)).toBe(false);
    expect(changedSince(AT - 1, AT)).toBe(false);
    expect(changedSince(Number.NaN, AT)).toBe(false);
    expect(changedSince(AT, Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe("markText & linkWhenText", () => {
  it("formats single, multiple, and last-known marks cleanly in all 4 locales", () => {
    expect(markText(1, false)).toBe("Shared · Anyone with the link");
    expect(markText(2, false)).toBe("Shared · Anyone with the link · 2 links");
    expect(markText(1, true)).toBe("Shared · Anyone with the link · Last known");
    expect(markText(3, true)).toBe("Shared · Anyone with the link · 3 links · Last known");
    for (const lang of LANGS) {
      setLang(lang);
      expect(markText(1, false), `${lang} 1`).toContain(t("shr.anyone"));
      expect(markText(2, false), `${lang} 2`).toContain("2");
      expect(markText(1, true), `${lang} offline`).toContain(t("made.links.lastKnown"));
      expect(linkWhenText(AT, NOW), `${lang} when`).not.toContain("{day}");
    }
  });
});

describe("stop-sharing helpers", () => {
  it("removes only the confirmed link id and classifies refusal, unknown, terminal, and not_found errors", () => {
    const a = link("art-a");
    const b = link("art-b");
    expect(withoutLinkId([a, b], "art-a").map((l) => l.id)).toEqual(["art-b"]);
    expect(isNotFoundError({ code: "not_found" })).toBe(true);
    expect(isNotFoundError({ code: "unavailable" })).toBe(false);
    expect(isUnknownStopOutcome({ code: "unavailable" })).toBe(true);
    expect(isUnknownStopOutcome({ code: "offline" })).toBe(true);
    expect(isUnknownStopOutcome({ code: "owner_only" })).toBe(false);
    expect(isTerminalApprovalError({ code: "approval_expired" })).toBe(true);
    expect(isTerminalApprovalError({ code: "refused" })).toBe(false);
    expect(stopErrorText({ message: "Denied by policy." })).toBe("Denied by policy.");
    expect(stopErrorText({})).toBe(t("shr.err.stop"));
  });
});
