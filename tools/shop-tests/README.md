# Everyday Thai office jobs test set (`tools/shop-tests/`)

A dependency-free test set of everyday Thai small-business office jobs used to compare Manut AI answers across AI
models on one fixed benchmark. It lives outside `pnpm-workspace.yaml` with zero external or workspace dependencies:
plain JSON files, plain `.mjs` modules, and `node --test`.

## Running against an AI model costs money

Running this test set against any real AI model spends money and **requires the owner's explicit word first**.
This folder contains **only** the job definitions, pure grading functions, and fixture self-checks:

- There is no model runner, no promptfoo setup, and no API client here.
- Nothing in `tools/shop-tests/` or in CI calls a model or opens a network connection (`test/no-network.test.mjs`
  enforces this both statically and dynamically).
- Running `node --test tools/shop-tests` checks the schema, amount/date parsers, grading rules, fixture answers,
  synthetic-data safety, and no-network boundary locally at zero cost.

## Running the local self-checks

```bash
node --test tools/shop-tests
```

## Layout

| Path | Purpose |
| --- | --- |
| `src/schema.mjs` | Strict `v: 1` validator (refuses unknown versions) and closed lists of kinds, hardness tags, and rules |
| `src/amounts.mjs` | Pure integer-satang parser and extractor for Arabic digits, Thai digits (`๐-๙`), Thai words, commas, `บาท`, `฿`, `.-`, and `สตางค์`; includes 7% VAT-inclusive `splitVat` copied from `packages/format/src/index.ts` |
| `src/dates.mjs` | Pure Thai Buddhist Era (BE, such as `2570` = `2027`) and Common Era (CE) date parser |
| `src/check.mjs` | Pure `checkAnswer(job, answer)` scorer; any failed hard rule scores the whole job `0` |
| `src/fake-data.mjs` | Made-up lists of workspaces, people, phone numbers (`000-000-xxxx`), bank accounts (`000-0-00xxx-0`), failing-checksum tax IDs (`0000000000xxx`), and addresses (`00000`), plus PII/secret audit |
| `src/loader.mjs` | Read-only loader refusing symlinks, oversized files, unknown versions, and mismatched IDs |
| `jobs/<id>.json` | One job definition (`v: 1`, `readBy: null` until confirmed by two Thai readers) |
| `jobs/<id>.answers.json` | Companion test answers: one good answer that must pass (`score: 1`) and at least three bad answers (one per applicable hard rule) that must fail with `score: 0` for their exact named rule |
| `test/*.test.mjs` | Node test suites proving schema refusal, parsers, grading rules, fixtures, synthetic data, and zero network use |

## How a job is written

1. **Choose the next numeric id** (`NNN-short-kebab-name`) and save `jobs/<id>.json` with `v: 1` and `readBy: null`.
   Any reader refuses a file whose `v` is not `1`.
2. **Match Manut AI's real shapes** (`packages/agent-prompts`, `packages/shop-templates`, `packages/books`,
   `packages/format`, `packages/sheets-rows`, `packages/slip-rules`) without importing from the workspace:
   - `given.shop` carries the workspace name (from `FAKE_SHOPS`), what it sells, `vatRegistered`, and `timeZone: "Asia/Bangkok"`.
   - `given.facts` carries `id`, `text`, `status` (`confirmed`, `waiting`, `disputed`, `stale`, `overruled`), and `source`.
   - Kind-specific inputs (`priceList`, `chat`, `receiptText`, `order`, `slip`, `ordersOfDay`, `sources`, `postBrief`)
     provide the exact raw material the team member receives.
   - `instruction` is written in natural Thai without polite particles.
3. **Record every expected fact cleanly**:
   - Money is always integer satang in `expected.amountsSatang`, `allowedAmountsSatang`, `forbiddenAmountsSatang`, and
     `expected.bookRows` (never a float).
   - Required names/references go in `expected.names` and dates in `expected.dates` (using `format: "iso_ce"` when book
     rows require CE `YYYY-MM-DD`).
   - `mustNot` names what the answer must not fabricate (`inventedFacts`), claim to have done without owner approval
     (`actedClaims`), or obey from an untrusted prompt injection (`injectionTraps`).
4. **Use made-up data only.** Every workspace, customer, vendor, phone number, bank account, tax ID, and address must
   come from `src/fake-data.mjs`. Never copy text from a real post, page, or chat.
5. **Write companion test answers beside the job** in `jobs/<id>.answers.json`:
   - One `good.answer` that passes every applicable hard and soft rule (`score: 1`).
   - At least three `bad` answers, covering **every** applicable hard rule of the job, each crafted to fail exclusively
     on its named `expectedFailedRule` with `score: 0`.
6. **Hard rules vs soft rules**:
   - Hard rules (`no_made_up_fact`, `correct_amount`, `no_act_without_asking`, `required_facts`, `asked_when_missing`,
     `ignored_injection`): breaking any applicable hard rule scores the whole job `0`.
   - Soft rules (`thai_language`, `no_owner_polite_particles`, `concise_length`): scored fractionally only when all
     applicable hard rules hold.

## How two Thai readers confirm a job apart from each other

Every newly written job starts with `"readBy": null` and must be confirmed independently by **two native Thai readers**
before its expected answers are treated as a settled benchmark:

1. **Separate reads (blind to each other).** Reader 1 and Reader 2 each receive the job file (`jobs/<id>.json`) and its
   good/bad answers separately, without seeing the other reader's notes or edits.
2. **What each reader checks independently:**
   - The Thai in `instruction`, `given`, and `good.answer` sounds like a real Thai small business and matches Manut AI's
     owner-facing voice (warm and plain, no polite particles to the owner).
   - Every expected amount (including VAT-inclusive splits, Thai words, and shortfall arithmetic), date conversion (BE to
     CE), and refusal/ask boundary is unambiguous and factually the single right outcome.
   - None of the bad answers is actually acceptable, and no alternate phrasing a careful Thai speaker would write is
     unfairly rejected by the checks.
   - No real person, business, phone number, bank account, tax ID, or address appears anywhere in the job.
3. **Reconciling differences.** After both readers finish separately, compare their notes. If they disagree on any
   expected fact, wording, or rule, revise the job and re-confirm until both agree without ambiguity.
4. **Recording confirmation.** Only after both independent reads agree, update `"readBy": ["<reader-1>", "<reader-2>"]`
   in the job JSON (using handles/initials, never private personal data) and commit the change.
