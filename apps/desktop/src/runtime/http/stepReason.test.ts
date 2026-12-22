// Plain-word failed and stopped step reasons (item 359b, stepReason.ts): translates API attempt outcome/reason codes
// into localized plain language for both JobCanvas and MemberPage, never leaking raw snake_case codes while preserving
// human-readable prose.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../../i18n";
import type { ShopAttempt } from "./shop";
import { formatStepOutcome, plainStepReason, reasonWords } from "./stepReason";

const T = Date.UTC(2026, 10, 24, 3, 0, 0);

function attempt(over: Partial<ShopAttempt> = {}): ShopAttempt {
  return {
    id: "a1",
    executor: "nam",
    status: "done",
    outcome: "done",
    reason: "",
    claimedAt: T - 10_000,
    finishedAt: T - 6_000,
    deadline: T + 1_200_000,
    leaseUntil: T + 300_000,
    handedTo: null,
    costSatang: 38,
    tokens: 640,
    model: "claude-haiku-5-5",
    skippedAt: null,
    ...over,
  };
}

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

describe("reasonWords", () => {
  it("maps every known API reason code to a plain English sentence", () => {
    expect(reasonWords("budget")).toBe(t("job.reason.budget"));
    expect(reasonWords("team_paused")).toBe(t("job.reason.teamPaused"));
    expect(reasonWords("member_paused")).toBe(t("job.reason.memberPaused"));
    expect(reasonWords("member_off")).toBe(t("job.reason.memberOff"));
    expect(reasonWords("deadline")).toBe(t("job.reason.deadline"));
    expect(reasonWords("silent")).toBe(t("job.reason.silent"));
    expect(reasonWords("lease_expired")).toBe(t("job.reason.silent"));
    expect(reasonWords("not_connected")).toBe(t("job.reason.notConnected"));
    expect(reasonWords("no_connection")).toBe(t("job.reason.notConnected"));
    expect(reasonWords("connection_broken")).toBe(t("job.reason.connectionBroken"));
    expect(reasonWords("sign_in_broken")).toBe(t("job.reason.connectionBroken"));
    expect(reasonWords("not_my_job")).toBe(t("job.reason.notMyJob"));
    expect(reasonWords("consent_required")).toBe(t("job.reason.consentRequired"));
    expect(reasonWords("feature_disabled")).toBe(t("job.reason.featureDisabled"));
    expect(reasonWords("not_counted_in")).toBe(t("job.reason.notCountedIn"));
    expect(reasonWords("provider_error")).toBe(t("job.reason.providerError"));
    expect(reasonWords("model_error")).toBe(t("job.reason.providerError"));
    expect(reasonWords("empty_draft")).toBe(t("job.reason.emptyDraft"));
    expect(reasonWords("sheet_too_large")).toBe(t("job.reason.sheetTooLarge"));
    expect(reasonWords("not_a_sheet")).toBe(t("job.reason.notASheet"));
    expect(reasonWords("stopped_before_kept")).toBe(t("job.reason.stoppedBeforeKept"));
    expect(reasonWords("unavailable")).toBe(t("job.reason.unavailable"));
    expect(reasonWords("task_unavailable")).toBe(t("job.reason.unavailable"));
    expect(reasonWords("team_unavailable")).toBe(t("job.reason.unavailable"));
    expect(reasonWords("cancelled")).toBe(t("job.reason.stopped"));
    expect(reasonWords("owner_stopped")).toBe(t("job.reason.stopped"));
    expect(reasonWords("unknown")).toBe(t("job.reason.unknown"));
    expect(reasonWords("brand_new_future_code")).toBe(t("job.reason.unknown"));
  });

  it("localizes every reason into all four languages with no raw codes or placeholders", () => {
    const codes = ["budget", "team_paused", "member_paused", "member_off", "deadline", "silent", "not_connected", "connection_broken", "not_my_job", "consent_required", "feature_disabled", "not_counted_in", "provider_error", "empty_draft", "sheet_too_large", "not_a_sheet", "stopped_before_kept", "task_unavailable", "cancelled", "unknown"];
    for (const lang of LANGS) {
      setLang(lang);
      for (const code of codes) {
        const words = reasonWords(code);
        expect(words.trim(), `${lang} ${code}`).not.toBe("");
        expect(words, `${lang} ${code}`).not.toMatch(/\{|\}|_[a-z]/);
      }
    }
  });
});

describe("plainStepReason", () => {
  it("translates prefixed and bare API codes while leaving human-readable prose untouched", () => {
    expect(plainStepReason("failed: budget")).toBe(t("job.reason.budget"));
    expect(plainStepReason("cancelled: member_off")).toBe(t("job.reason.memberOff"));
    expect(plainStepReason("active: deadline")).toBe(t("job.reason.deadline"));
    expect(plainStepReason("budget")).toBe(t("job.reason.budget"));
    expect(plainStepReason("not_connected")).toBe(t("job.reason.notConnected"));
    expect(plainStepReason("failed")).toBe(t("job.reason.unknown"));
    expect(plainStepReason("future_error_code")).toBe(t("job.reason.unknown"));
    expect(plainStepReason("  Not sent: no number  ")).toBe("Not sent: no number");
    expect(plainStepReason("Shopee did not answer.")).toBe("Shopee did not answer.");
    expect(plainStepReason("x".repeat(140))).toBe("x".repeat(140));
    expect(plainStepReason("")).toBe("");
    expect(plainStepReason("   ")).toBe("");
  });
});

describe("formatStepOutcome", () => {
  it("preserves handoffs, live active steps, done, and awaiting_owner, and translates failed, lapsed, and cancelled attempts", () => {
    expect(formatStepOutcome(attempt({ handedTo: "pim" }), false, T)).toBe("→ pim");
    expect(formatStepOutcome(attempt({ status: "active", outcome: "", finishedAt: null }), true, T)).toBe("active");
    expect(formatStepOutcome(attempt({ outcome: "done" }), false, T)).toBe("done");
    expect(formatStepOutcome(attempt({ outcome: "awaiting_owner" }), false, T)).toBe("awaiting_owner");
    expect(formatStepOutcome(attempt({ outcome: "failed", reason: "budget" }), false, T)).toBe(t("job.reason.budget"));
    expect(formatStepOutcome(attempt({ outcome: "failed", reason: "" }), false, T)).toBe(t("job.reason.unknown"));
    expect(formatStepOutcome(attempt({ outcome: "cancelled", reason: "member_off" }), false, T)).toBe(t("job.reason.memberOff"));
    expect(formatStepOutcome(attempt({ outcome: "cancelled", reason: "" }), false, T)).toBe(t("job.reason.stopped"));
    expect(formatStepOutcome(attempt({ status: "active", outcome: "", finishedAt: null, deadline: T - 1 }), false, T)).toBe(t("job.reason.deadline"));
    expect(formatStepOutcome(attempt({ status: "active", outcome: "", finishedAt: null, leaseUntil: T - 1 }), false, T)).toBe(t("job.reason.silent"));
    expect(formatStepOutcome(attempt({ status: "done", outcome: "", reason: "" }), false, T)).toBe(t("job.reason.unknown"));
  });
});
