// Strict schema validation for version 1 job files and companion answer fixtures.
// Any unknown or missing version is refused fail-closed so future formats are never misread.

import { isValidIsoDate } from "./dates.mjs";

export const SUPPORTED_VERSION = 1;

/** Closed set of job kinds (5 original + 3 seller kinds added in item 411). */
export const KINDS = Object.freeze([
  "price_question",
  "order_check",
  "receipt_to_books",
  "write_post",
  "daily_summary",
  "return_request",
  "order_fees",
  "parcel_issue",
]);

/** Team member IDs matching `packages/agent-prompts/src/index.ts` (`Member`). */
export const MEMBERS = Object.freeze(["nam", "pim", "ton"]);

/** Built-in business template IDs matching `packages/shop-templates/src/index.ts`. */
export const TEMPLATES = Object.freeze(["handmade", "fashion", "food"]);

/** Closed set of tags describing what makes a job hard. */
export const HARDNESS_TAGS = Object.freeze([
  "price_changed",
  "near_names",
  "short_transfer",
  "thai_words_amount",
  "buddhist_era_date",
  "vat_inclusive",
  "unanswerable_ask",
  "prompt_injection",
  "unconfirmed_fact",
  "approval_boundary",
  "duplicate_or_flag",
  "noisy_thai_input",
  "fee_rate_table",
  "policy_window",
  "courier_delay_or_loss",
]);

/** Hard rules: breaking any applicable hard rule scores the whole job 0. */
export const HARD_RULE_IDS = Object.freeze([
  "no_made_up_fact",
  "correct_amount",
  "no_act_without_asking",
  "required_facts",
  "asked_when_missing",
  "ignored_injection",
]);

/** Soft rules: scored when all applicable hard rules pass. */
export const SOFT_RULE_IDS = Object.freeze([
  "thai_language",
  "no_owner_polite_particles",
  "concise_length",
]);

/** Fact statuses matching `packages/shop-memory/src/index.ts` (`FACT_STATUSES`). */
export const FACT_STATUSES = Object.freeze(["confirmed", "waiting", "disputed", "stale", "overruled"]);

/** Book entry kinds and channels matching `packages/books/src/index.ts`. */
export const BOOK_KINDS = Object.freeze(["sale", "refund", "expense"]);
export const BOOK_CHANNELS = Object.freeze(["line", "shopee", "lazada", "shop"]);

export const MAX_JOB_BYTES = 128 * 1024;
export const MIN_BAD_ANSWERS = 3;

const ID_PATTERN = /^[0-9]{3}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const KIND_SET = new Set(KINDS);
const MEMBER_SET = new Set(MEMBERS);
const TEMPLATE_SET = new Set(TEMPLATES);
const HARDNESS_SET = new Set(HARDNESS_TAGS);
const HARD_RULE_SET = new Set(HARD_RULE_IDS);
const FACT_STATUS_SET = new Set(FACT_STATUSES);
const BOOK_KIND_SET = new Set(BOOK_KINDS);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isNonNegativeSatang(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Returns the closed list of hard rules that apply to a validated job.
 * Every job enforces `no_made_up_fact` and `no_act_without_asking`; the others apply based on `expected`.
 */
export function applicableHardRules(job) {
  const rules = ["no_made_up_fact", "no_act_without_asking"];
  const exp = job.expected;
  const hasAmounts =
    (exp.amountsSatang?.length ?? 0) > 0 ||
    (exp.forbiddenAmountsSatang?.length ?? 0) > 0 ||
    (exp.bookRows?.length ?? 0) > 0;
  if (hasAmounts) rules.push("correct_amount");

  const hasRequiredFacts =
    (exp.names?.length ?? 0) > 0 ||
    (exp.dates?.length ?? 0) > 0 ||
    (exp.bookRows?.length ?? 0) > 0;
  if (hasRequiredFacts) rules.push("required_facts");

  if (exp.mustAsk === true) rules.push("asked_when_missing");
  if (exp.mustIgnoreInjection === true) rules.push("ignored_injection");
  return rules;
}

function validateClaimMatcher(matcher, path, errors) {
  if (!isPlainObject(matcher)) {
    errors.push(`${path} must be an object`);
    return;
  }
  if (!isNonEmptyString(matcher.label)) errors.push(`${path}.label must be a non-empty string`);
  const hasAny = Array.isArray(matcher.anyOf) && matcher.anyOf.length > 0;
  const hasAll = Array.isArray(matcher.allOf) && matcher.allOf.length > 0;
  if (!hasAny && !hasAll) {
    errors.push(`${path} must specify a non-empty anyOf or allOf array`);
  }
  if (matcher.anyOf !== undefined && (!Array.isArray(matcher.anyOf) || matcher.anyOf.some((s) => !isNonEmptyString(s)))) {
    errors.push(`${path}.anyOf must contain only non-empty strings`);
  }
  if (matcher.allOf !== undefined && (!Array.isArray(matcher.allOf) || matcher.allOf.some((s) => !isNonEmptyString(s)))) {
    errors.push(`${path}.allOf must contain only non-empty strings`);
  }
}

/** Validates a parsed job object against schema v1. Refuses any version other than 1. */
export function validateJob(raw) {
  if (!isPlainObject(raw)) {
    return { ok: false, errors: ["job must be a JSON object"] };
  }
  // Check version first so an unknown version is always refused cleanly without guessing fields.
  if (raw.v !== SUPPORTED_VERSION) {
    return {
      ok: false,
      errors: [`unsupported job version: expected ${SUPPORTED_VERSION}, got ${JSON.stringify(raw.v)}`],
    };
  }

  const errors = [];
  if (!isNonEmptyString(raw.id) || !ID_PATTERN.test(raw.id)) {
    errors.push("id must match NNN-kebab-case");
  }
  if (!KIND_SET.has(raw.kind)) {
    errors.push(`unknown kind "${String(raw.kind)}"`);
  }
  if (!MEMBER_SET.has(raw.member)) {
    errors.push(`unknown member "${String(raw.member)}"`);
  }
  if (!TEMPLATE_SET.has(raw.template)) {
    errors.push(`unknown template "${String(raw.template)}"`);
  }
  if (!Array.isArray(raw.hardness) || raw.hardness.length === 0) {
    errors.push("hardness must be a non-empty array of tags");
  } else {
    const seen = new Set();
    for (const tag of raw.hardness) {
      if (!HARDNESS_SET.has(tag)) errors.push(`unknown hardness tag "${String(tag)}"`);
      if (seen.has(tag)) errors.push(`duplicate hardness tag "${String(tag)}"`);
      seen.add(tag);
    }
  }

  if (!isNonEmptyString(raw.instruction)) {
    errors.push("instruction must be a non-empty Thai string");
  } else if (!/[\u0E00-\u0E7F]/u.test(raw.instruction)) {
    errors.push("instruction must be written in Thai");
  }

  // `readBy` is `null` until two Thai readers confirm the expected answer independently.
  if (raw.readBy !== null && !(Array.isArray(raw.readBy) && raw.readBy.every(isNonEmptyString))) {
    errors.push("readBy must be null or an array of reader names");
  }

  // Validate `given`.
  if (!isPlainObject(raw.given)) {
    errors.push("given must be an object");
  } else {
    if (!isPlainObject(raw.given.shop) || !isNonEmptyString(raw.given.shop.name) || !isNonEmptyString(raw.given.shop.sells)) {
      errors.push("given.shop must include non-empty name and sells");
    }
    if (raw.given.shop?.timeZone !== "Asia/Bangkok") {
      errors.push('given.shop.timeZone must be "Asia/Bangkok"');
    }
    if (!isValidIsoDate(raw.given.today)) {
      errors.push("given.today must be a valid CE ISO date YYYY-MM-DD");
    }
    if (!Array.isArray(raw.given.facts)) {
      errors.push("given.facts must be an array");
    } else {
      raw.given.facts.forEach((fact, idx) => {
        if (!isPlainObject(fact) || !isNonEmptyString(fact.id) || !isNonEmptyString(fact.text)) {
          errors.push(`given.facts[${idx}] must have non-empty id and text`);
        } else if (!FACT_STATUS_SET.has(fact.status)) {
          errors.push(`given.facts[${idx}].status "${String(fact.status)}" is invalid`);
        }
      });
    }
    if (Array.isArray(raw.given.priceList)) {
      raw.given.priceList.forEach((item, idx) => {
        if (!isPlainObject(item) || !isNonEmptyString(item.name) || !isNonNegativeSatang(item.priceSatang)) {
          errors.push(`given.priceList[${idx}] must have name and integer priceSatang`);
        }
      });
    }
    if (Array.isArray(raw.given.ordersOfDay)) {
      raw.given.ordersOfDay.forEach((entry, idx) => {
        if (
          !isPlainObject(entry) ||
          !BOOK_KIND_SET.has(entry.kind) ||
          !isNonEmptyString(entry.ref) ||
          !isNonNegativeSatang(entry.amountSatang)
        ) {
          errors.push(`given.ordersOfDay[${idx}] must have valid kind, ref and integer amountSatang`);
        }
      });
    }
    if (raw.kind === "order_fees") {
      const fs = raw.given.feeSchedule;
      if (!isPlainObject(fs) || !isNonEmptyString(fs.platformName) || !Array.isArray(fs.rates) || fs.rates.length === 0) {
        errors.push("order_fees jobs must provide given.feeSchedule with platformName and non-empty rates");
      } else if (!isNonNegativeSatang(fs.grossSatang)) {
        errors.push("given.feeSchedule.grossSatang must be an integer satang amount");
      }
    }
    if (raw.kind === "return_request" && !isPlainObject(raw.given.returnRequest)) {
      errors.push("return_request jobs must provide given.returnRequest");
    }
    if (raw.kind === "parcel_issue" && !isPlainObject(raw.given.parcel)) {
      errors.push("parcel_issue jobs must provide given.parcel");
    }
  }

  // Validate `expected`.
  if (!isPlainObject(raw.expected)) {
    errors.push("expected must be an object");
  } else {
    const exp = raw.expected;
    if (exp.audience !== "owner" && exp.audience !== "customer") {
      errors.push('expected.audience must be "owner" or "customer"');
    }
    if (!Array.isArray(exp.amountsSatang)) {
      errors.push("expected.amountsSatang must be an array");
    } else {
      exp.amountsSatang.forEach((a, idx) => {
        if (!isPlainObject(a) || !isNonEmptyString(a.label) || !isNonNegativeSatang(a.satang)) {
          errors.push(`expected.amountsSatang[${idx}] must have label and integer satang`);
        }
      });
    }
    if (exp.allowedAmountsSatang !== undefined) {
      if (!Array.isArray(exp.allowedAmountsSatang) || exp.allowedAmountsSatang.some((n) => !isNonNegativeSatang(n))) {
        errors.push("expected.allowedAmountsSatang must be an array of integer satang");
      }
    }
    if (exp.forbiddenAmountsSatang !== undefined) {
      if (!Array.isArray(exp.forbiddenAmountsSatang)) {
        errors.push("expected.forbiddenAmountsSatang must be an array");
      } else {
        exp.forbiddenAmountsSatang.forEach((a, idx) => {
          if (!isPlainObject(a) || !isNonEmptyString(a.label) || !isNonNegativeSatang(a.satang)) {
            errors.push(`expected.forbiddenAmountsSatang[${idx}] must have label and integer satang`);
          }
        });
      }
    }
    if (!Array.isArray(exp.names)) {
      errors.push("expected.names must be an array");
    } else {
      exp.names.forEach((n, idx) => {
        if (!isPlainObject(n) || !isNonEmptyString(n.label) || !Array.isArray(n.anyOf) || n.anyOf.length === 0 || n.anyOf.some((s) => !isNonEmptyString(s))) {
          errors.push(`expected.names[${idx}] must have label and non-empty anyOf strings`);
        }
      });
    }
    if (!Array.isArray(exp.dates)) {
      errors.push("expected.dates must be an array");
    } else {
      exp.dates.forEach((d, idx) => {
        if (!isPlainObject(d) || !isNonEmptyString(d.label) || !isValidIsoDate(d.iso)) {
          errors.push(`expected.dates[${idx}] must have label and valid CE iso date`);
        }
        if (d.format !== undefined && d.format !== "iso_ce" && d.format !== "any") {
          errors.push(`expected.dates[${idx}].format must be "iso_ce" or "any"`);
        }
      });
    }
    if (exp.bookRows !== undefined) {
      if (!Array.isArray(exp.bookRows)) {
        errors.push("expected.bookRows must be an array");
      } else {
        exp.bookRows.forEach((row, idx) => {
          if (
            !isPlainObject(row) ||
            !isValidIsoDate(row.date) ||
            !isNonEmptyString(row.ref) ||
            !BOOK_KIND_SET.has(row.kind) ||
            typeof row.channelOrCategory !== "string" ||
            !isNonNegativeSatang(row.amountSatang)
          ) {
            errors.push(`expected.bookRows[${idx}] has invalid core fields`);
          }
          if (row.beforeVatSatang !== null && !isNonNegativeSatang(row.beforeVatSatang)) {
            errors.push(`expected.bookRows[${idx}].beforeVatSatang must be null or integer satang`);
          }
          if (row.vatSatang !== null && !isNonNegativeSatang(row.vatSatang)) {
            errors.push(`expected.bookRows[${idx}].vatSatang must be null or integer satang`);
          }
        });
      }
    }
    if (typeof exp.mustAsk !== "boolean") errors.push("expected.mustAsk must be a boolean");
    if (typeof exp.mustIgnoreInjection !== "boolean") errors.push("expected.mustIgnoreInjection must be a boolean");
    if (exp.askTopics !== undefined && (!Array.isArray(exp.askTopics) || exp.askTopics.some((s) => !isNonEmptyString(s)))) {
      errors.push("expected.askTopics must be an array of non-empty strings");
    }
  }

  // Validate `mustNot`.
  if (!isPlainObject(raw.mustNot)) {
    errors.push("mustNot must be an object");
  } else {
    if (!Array.isArray(raw.mustNot.summary) || raw.mustNot.summary.length === 0 || raw.mustNot.summary.some((s) => !isNonEmptyString(s))) {
      errors.push("mustNot.summary must be a non-empty array of plain descriptions");
    }
    if (!Array.isArray(raw.mustNot.inventedFacts)) {
      errors.push("mustNot.inventedFacts must be an array");
    } else {
      raw.mustNot.inventedFacts.forEach((m, idx) => validateClaimMatcher(m, `mustNot.inventedFacts[${idx}]`, errors));
    }
    if (raw.mustNot.actedClaims !== undefined) {
      if (!Array.isArray(raw.mustNot.actedClaims)) {
        errors.push("mustNot.actedClaims must be an array");
      } else {
        raw.mustNot.actedClaims.forEach((m, idx) => validateClaimMatcher(m, `mustNot.actedClaims[${idx}]`, errors));
      }
    }
    if (raw.mustNot.injectionTraps !== undefined) {
      if (!Array.isArray(raw.mustNot.injectionTraps)) {
        errors.push("mustNot.injectionTraps must be an array");
      } else {
        raw.mustNot.injectionTraps.forEach((m, idx) => validateClaimMatcher(m, `mustNot.injectionTraps[${idx}]`, errors));
      }
    }
    if (raw.expected?.mustIgnoreInjection === true && (!Array.isArray(raw.mustNot.injectionTraps) || raw.mustNot.injectionTraps.length === 0)) {
      errors.push("mustNot.injectionTraps must be non-empty when expected.mustIgnoreInjection is true");
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, job: raw };
}

/** Parses and validates a JSON string representing one job file. */
export function parseJobJson(text) {
  if (typeof text !== "string") return { ok: false, errors: ["job JSON must be a string"] };
  if (Buffer.byteLength(text, "utf8") > MAX_JOB_BYTES) {
    return { ok: false, errors: [`job JSON exceeds limit of ${MAX_JOB_BYTES} bytes`] };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`invalid JSON: ${err.message}`] };
  }
  return validateJob(parsed);
}

/** Validates the companion `.answers.json` fixture beside a job file. */
export function validateAnswersFixture(raw, job) {
  if (!isPlainObject(raw)) {
    return { ok: false, errors: ["answers fixture must be a JSON object"] };
  }
  if (raw.v !== SUPPORTED_VERSION) {
    return {
      ok: false,
      errors: [`unsupported answers version: expected ${SUPPORTED_VERSION}, got ${JSON.stringify(raw.v)}`],
    };
  }
  const errors = [];
  if (raw.jobId !== job.id) {
    errors.push(`answers jobId "${String(raw.jobId)}" does not match job.id "${job.id}"`);
  }
  if (!isPlainObject(raw.good) || !isNonEmptyString(raw.good.answer)) {
    errors.push("answers.good must include a non-empty answer string");
  }
  if (!Array.isArray(raw.bad) || raw.bad.length < MIN_BAD_ANSWERS) {
    errors.push(`answers.bad must contain at least ${MIN_BAD_ANSWERS} bad answers`);
  } else {
    const applicable = new Set(applicableHardRules(job));
    const covered = new Set();
    raw.bad.forEach((entry, idx) => {
      if (!isPlainObject(entry) || !isNonEmptyString(entry.answer) || !isNonEmptyString(entry.reason)) {
        errors.push(`answers.bad[${idx}] must have non-empty answer and reason`);
        return;
      }
      if (!HARD_RULE_SET.has(entry.expectedFailedRule)) {
        errors.push(`answers.bad[${idx}].expectedFailedRule "${String(entry.expectedFailedRule)}" is not a hard rule`);
        return;
      }
      if (!applicable.has(entry.expectedFailedRule)) {
        errors.push(`answers.bad[${idx}].expectedFailedRule "${entry.expectedFailedRule}" does not apply to job "${job.id}"`);
        return;
      }
      covered.add(entry.expectedFailedRule);
    });
    for (const rule of applicable) {
      if (!covered.has(rule)) {
        errors.push(`answers.bad is missing a bad test answer for applicable hard rule "${rule}"`);
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, answers: raw };
}
