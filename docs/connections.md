# Ready-made connections catalogue

Item 416. The reviewed list of external services and tools that Manut AI ships inside the app for ready-made
connections. Today it is data and its readers alone: nothing in the app calls it yet, no network request is made, and
no sign-in, approval gate or settings screen is wired to it yet.

## Where it lives

- [`packages/connection-catalog/src/catalog.json`](../packages/connection-catalog/src/catalog.json): the one reviewed
  JSON list of services and tools.
- [`packages/connection-catalog/src/index.ts`](../packages/connection-catalog/src/index.ts): the TypeScript reader,
  validator and `classOf` helper (`@manut/connection-catalog`).
- [`apps/desktop/src-tauri/src/connections/catalog.rs`](../apps/desktop/src-tauri/src/connections/catalog.rs): the Rust
  reader in the desktop shell, which embeds `catalog.json` at compile time with `include_str!` and runs the same rules.
- [`packages/connection-catalog/test/catalog.cases.json`](../packages/connection-catalog/test/catalog.cases.json): one
  shared table of valid catalogues, broken catalogues, `classOf` expectations and forbidden data fields that both the
  TypeScript and Rust test suites run and must agree on row for row.

## What each field means

### Catalogue root

- `version`: integer schema version. Must be `1`.
- `services`: non-empty list of reviewed services.

### Service

- `id`: canonical lowercase slug (`[a-z][a-z0-9_-]{0,31}`), unique across `services`.
- `name`: human-readable service name, up to 80 characters.
- `state`: rollout state:
  - `off`: listed for reference only; every tool resolves to `never`, `address` may be `null` (or omitted), and review
    notes that have not been read yet may be `null` (or omitted).
  - `trial`: available for controlled testing; `address`, non-empty `scopes`, and all three review notes are required;
    an unverified `issuer` placeholder is still permitted until verified live.
  - `on`: live ready-made connection; `address`, verified `https://` `issuer` (placeholders refused), non-empty
    `scopes`, and all three review notes are required.
- `address`: strict `https://` MCP endpoint URL (no userinfo, port, query, fragment, backslash or dot segments), whose
  host must appear in `allowedHosts`. May be `null` only while `state` is `off`.
- `allowedHosts`: unique canonical lowercase public DNS hostnames allowed for the service. IP literals (IPv4 and IPv6),
  single-label hosts, `localhost`, `*.localhost`, `*.local`, `*.localdomain`, `*.internal`, `*.arpa`, `*.lan`, `*.home`,
  `*.corp` and `*.intranet` are refused.
- `issuer`: the OAuth/OIDC sign-in server identifier compared strictly during sign-in. Must be either a strict
  `https://` URL or, only while `state` is not `on`, an explicit placeholder matching `UNVERIFIED:<slug>`.
- `signIn`: how the app obtains an OAuth client: `register` when the service supports dynamic client registration, or
  `own_client` when the service requires our own pre-registered client.
- `scopes`: unique RFC 6749 scope tokens requested during sign-in (non-empty when `state` is `trial` or `on`).
- `planNote`, `termsNote`, `dataNote`: review notes covering plan/pricing, terms of use, and data handling. Each note
  is `{ text, source, readAt }` where `text` is a short English summary (up to 500 characters), `source` is a strict
  `https://` URL, and `readAt` is a real Gregorian calendar date (`YYYY-MM-DD`). All three notes are required when
  `state` is `trial` or `on`; when `state` is `off`, an unread note may be `null` (any note present is still checked).
- `tools`: list of reviewed tools for the service, unique by `serverName`.

### Tool

- `serverName`: exact tool name on the remote MCP server (`[A-Za-z0-9_-]{1,64}`).
- `class`: `read` or `write`. `"never"` cannot be written in JSON.
- `enabled`: boolean. Disabled tools (`enabled: false`) resolve to `never` in `classOf`.
- `description`: our own short English description for the model (up to 200 Unicode characters).
- `input`: our own small JSON Schema object with `type: "object"`, `properties`, optional `required`, and
  `additionalProperties: false` (required at the root and on every nested `type: "object"` property, up to depth 4).
  String `pattern` values must compile as valid regular expressions in both JavaScript and Rust.
- `fixed`: map of arguments the shell always injects and the model never sees. No key in `fixed` may appear in
  `input.properties`.
- `resultFields`: unique allowlist of dotted response field paths kept from the tool's answer (non-empty for enabled
  `read` tools).
- `card`: one-sentence approval/activity summary in all five app languages: `en`, `th`, `ja`, `ko`, `zh` (each up to
  200 Unicode characters, single line with no control characters).

## Rules and why they hold

- **Fail-closed tool access (`classOf`).** `classOf(serviceId, toolName)` returns `read`, `write` or `never`. Any
  unlisted service, unlisted tool, wrong-case service or tool name, empty name, service in state `off`, or tool with
  `enabled: false` returns `never`. Because `"never"` is not a valid `class` in JSON, leaving a tool out is sufficient
  to block it and a reviewer cannot forget to block an unlisted tool.
- **No remote tool descriptions.** The model must never receive a service's own tool descriptions. Upstream wording can
  change without notice, can carry prompt-injection instructions, and is often thousands of characters long. Neither
  the TypeScript nor Rust types have a field for upstream descriptions, and unknown fields are refused everywhere.
- **Strict transport and hosts.** Every non-null `address`, non-placeholder `issuer`, and note `source` must use
  `https://` with no username, password, port (including `:443`), query, fragment, backslash or dot segments, on a
  public non-IP, non-local DNS hostname. A service's `address` host must be listed in its `allowedHosts`.
- **No secrets or client IDs in the catalogue.** `catalog.json` is checked into a public repository and bundled in the
  app. No object in the schema has a field for secrets, API keys, tokens, passwords or OAuth client IDs, unknown fields
  are refused at every level, and argument names in `fixed` and `input.properties` that match credential naming patterns
  are refused.
- **Per-service model-visible budget.** All tool definitions of a service that the model would see (`serverName`,
  `description` and `input`, serialized canonically) must stay strictly under 8,000 Unicode characters together.
- **Strict card wording.** Every tool must carry all five card languages (`en`, `th`, `ja`, `ko`, `zh`). English card
  sentences may not say "shop" (matching `\bshops?\b` case-insensitively). Thai card sentences may not contain
  standalone polite particles (`ค่ะ`, `คะ`, `ครับ` not followed by another Thai letter). New Thai lines in pull requests
  must be listed in a table marked "not yet read by a Thai speaker".
- **Strict dates and closed schemas.** Every `readAt` must be a valid Gregorian date (leap years checked; impossible
  dates such as `2026-02-29` or `2026-04-31` are refused). Unknown fields are refused on the root, services, notes,
  tools, input schemas, property schemas and cards.

## Current entries and unchecked status

- **FlowAccount (`trial`, `register`):** `https://mcp.flowaccount.com/mcp`, placeholder issuer
  `UNVERIFIED:flowaccount`, ten enabled `read` tools and two disabled `write` tools (`sales__create_quotation`,
  `expense__create_expense`). Tool names, arguments, status enums, period patterns and response field names were recorded
  from FlowAccount's connector description on 27 Dec 2026 and are **unchecked** against the live service; a later slice
  verifies them live before `state` can move to `on`. Document-list tools pin `view: "summary"` and a minimal `fields`
  list in `fixed` and dotted row paths in `resultFields`, excluding `contactTaxId`, `contactAddress`, `contactEmail`,
  `contactPhone`, `support_code`, `switch_url` and `buyPrice` (held by tests in both TypeScript and Rust).
- **PEAK (`off`, `register`):** `https://mcp.peakaccount.com/mcp`, `mcp:read`, plan note recorded 27 Dec 2026, no tools.
- **Google Sheets, Docs and Drive (`off`, `own_client`):** no address yet (`address: null`), `drive.file` scope only,
  terms note recorded 27 Dec 2026, no tools.

## How to add a service

1. Read the service's plan, terms and data-handling pages and record concise English `planNote`, `termsNote` and
   `dataNote` entries with exact `https://` source URLs and `YYYY-MM-DD` dates.
2. Start the service in `off` (or `trial` once `address`, `allowedHosts`, `scopes` and all three notes are verified).
   Use an `UNVERIFIED:<slug>` issuer placeholder only until live OAuth discovery confirms the exact `https://` issuer;
   moving `state` to `on` requires the verified `https://` issuer.
3. Add only reviewed tools with our own descriptions (at most 200 characters), strict `additionalProperties: false`
   schemas, non-overlapping `fixed` arguments, explicit `resultFields` allowlists excluding unnecessary PII or cost
   fields, and five-language `card` sentences (no "shop" in English, no polite particles in Thai). Keep the service's
   combined model-visible tool definitions strictly under 8,000 characters.
4. Keep write tools at `enabled: false` until the approval gate slice covers them.
5. Add shared valid/invalid/classOf rows to `packages/connection-catalog/test/catalog.cases.json`, verify both
   TypeScript (`@manut/connection-catalog`) and Rust (`connections::catalog`) tests pass, and include any new Thai card
   lines in the pull request table marked "not yet read by a Thai speaker".
