# Turning things on

Several parts of Manut AI are built, tested and deployed to dev, and stay off until the owner turns them on. Each one
waits for something only the owner can give: a yes, an account, money, or a decision. This page lists every switch in
one place. Every route behind a switch answers plainly that it is not on (for example 400 `email_not_configured` or 503
`google_not_configured`) until it is turned on, so a switch can be turned on in dev first and checked there.

Secrets go in with `wrangler secret put <NAME>` from `apps/api`, for one environment at a time (`--env dev`, and later
staging and production). They never go in a file in the repository. Vars go in that environment's `vars` in
`apps/api/wrangler.jsonc`. The dev deploy check refuses any config that sets a test-only var (`TEST_…`), or a
`PUBLIC_API_ORIGIN` under `.test`, in any block, staging and production included; and the API honours the test-only
settings only where `PUBLIC_API_ORIGIN` is under `.test`, so one set as a secret does nothing. A switch below that says
`PUT /v1/admin/flags` is turned on or off on the console's Switches page, which sends that request (1 Dec 2026).

## Turning on for Cohort A

For the pilot of 7 Dec 2026: email sign-in (E1), real model calls (E2, issue #78) and LINE for a test shop, each turned on
in **dev** (`manut-api-dev`, https://dev.manut.xyz) from the owner's inputs alone, with no code change. Two checks read the
config lines below from this page: `.github/scripts/check-dev-deploys.test.mjs` passes them through the dev deploy check,
and `apps/api/scripts/one-origin-contract.mjs` starts a Worker with them and asks it for a sign-in code. Staging and
production take the same steps in their own blocks and with `--env staging` or `--env prod`; the owner approves each of
those deploys, and email sign-in there needs a Resend account of its own ("Email sign-in (E1)", below).

Where each input goes:

- **A secret** (a key or a token): `npx wrangler secret put <NAME> --env dev` from `apps/api`, typed at Wrangler's prompt,
  never on the command line, in a file or in chat. It applies at once: `wrangler secret put` deploys a new version.
  `npx wrangler secret list --env dev --format pretty` lists the names and never the values. Sign Wrangler in first with
  `npx wrangler login`, to the Cloudflare account that runs dev.
- **A var or a binding**: into `env.dev` of `apps/api/wrangler.jsonc`, on a branch the lead merges into `alpha` (which replaced the frozen `pilot/week-1` on 2 Dec 2026), then Deploy dev (`gh workflow run deploy-dev.yml --ref alpha`, or Actions › Deploy dev › Run workflow).
- **A switch**: the console's Switches page (https://dev.manut.xyz/ops, behind Cloudflare Access, with the operator key).
  It acts at once, with no deploy.
- **A shop's LINE secret and token**: the console, on the shop's LINE account tab. They go straight into the shop's credential
  vault and are never shown again.

### Email sign-in (E1), the pilot's sign-in since 1 Dec 2026

Codes go out through Resend (the owner, 2 Dec 2026; `docs/decisions/2026-12-02-resend-email.md`), which the Worker calls
over HTTPS: no binding, and no Workers Paid plan for email. From the owner: a yes; a Resend account, on its free plan; a
domain the owner controls, for Resend to send from; and the sender's address on it and the name owners see.

**The plan is Resend's free plan, and the API's cap on codes already fits it** (the owner, 2 Dec 2026). The free plan sends
at most 100 emails a UTC day and 3,000 a month, and `ALL_DAILY_CODES` in `apps/api/src/email-code.ts` is 50 codes a day in
all. The API's day is Bangkok's, and one UTC day holds seventeen hours of one Bangkok day and seven of the next, so two
Bangkok days' codes can land in one UTC day: 50 and 50 are the 100 the free plan sends, which is why 50 is the most that
fits. A month of 31 days touches 32 Bangkok days, at most 1,600 codes, inside the 3,000. So nothing needs changing before
step 4 turns sign-in on, on two conditions:

- The account sends and receives nothing else: whatever else it sends, and every email it receives, comes out of the same
  100 and 3,000.
- One environment sends through it. Each environment counts its own codes, in its own auth object, while the 100 and
  3,000 are the account's, so one free-plan account serves one environment (dev, for the pilot). Staging and production,
  when the owner turns them on, each need a Resend account of their own, free or Pro: on a shared free account two
  environments can each send their 50 in one UTC day, past the 100, and each still answers that its code went out.

The API answers that a code went out whether or not Resend sends it, so the cap is what keeps that true. Past it, an ask is
refused out loud (503 `codes_paused`, which the web pages and the desktop show as a failure) until midnight in Bangkok,
where without it everyone who asks past Resend's hundredth would be told their code went out and none would come. What
the cap costs: three sources, twenty, twenty and ten, can pause codes for everyone for the rest of a Bangkok day, where the
cap of 300 before 2 Dec 2026 took fifteen. Moving to Pro later is at the end of this section.

1. Verify the domain in Resend: https://resend.com/domains › Add Domain, the domain (or a subdomain of it). Resend then
   lists its DNS records: an MX and a TXT record named `send` (SPF) and a TXT record named `resend._domainkey` (DKIM).
   Add them where the domain's DNS is. For a domain on Cloudflare, Sign in to Cloudflare on that page adds them itself;
   by hand, each record is DNS only, not proxied. Wait until Resend shows the domain as Verified.
2. Make the key: https://resend.com/api-keys › Create API Key, named for the environment (`manut-api-dev`), with
   Permission **Sending access** and Domain the one just verified, so the key can do nothing but send from it. Resend
   shows the key once.
3. `npx wrangler secret put RESEND_API_KEY --env dev` from `apps/api`, the key pasted at Wrangler's prompt. It never
   goes in a file, a command line or chat, and nothing the API logs or answers holds it.
4. The vars into `env.dev`'s `"vars"`, then deploy:

   <!-- dev config: email sign-in -->
   ```json
   {
     "vars": {
       "EMAIL_SIGN_IN": "on",
       "EMAIL_FROM_ADDRESS": "<the sender's address on the verified domain>",
       "EMAIL_FROM_NAME": "<the name owners see, such as Manut AI>"
     }
   }
   ```

Nothing else: `APPROVAL_LINK_SECRET`, which keeps each code as an HMAC, is already a dev secret, and the code limiter is
already bound. Until all of the switch, the key and an address to send from are there, both routes keep answering
`email_not_configured`.

Check: ask for a code at https://dev.manut.xyz/app/, or in the desktop's Settings › Developer on Connected to
`dev.manut.xyz`. Before, the page says signing in by email isn't on. After, the email comes from the sender and its six
digits sign in. If no email comes, `npx wrangler tail --env dev --format pretty` while asking shows `email code not sent`
and why:

- `E_RESEND_UNAUTHORIZED`: Resend knows no such key. Put it again (step 3), or make a new one.
- `E_RESEND_FORBIDDEN`: the key is not active, or the sender's address is not on a domain verified in Resend (steps 1 and
  4).
- `E_RESEND_INVALID`: Resend refused a field of the email, most often the sender's address.
- `E_RESEND_RATE_LIMITED`: more than Resend's 10 requests a second, or the plan's emails for the day or the month are
  used up. The free plan's day ends at midnight UTC, 07:00 in Bangkok. At the API's cap of 50 codes a day, the plan's day
  and month are used up only by something else the account sends or receives.
- `E_RESEND_UNAVAILABLE`: Resend's own failure. Ask again later.
- `E_RESEND_UNREACHABLE`: no answer from Resend within ten seconds.

Resend's Logs page (https://resend.com/logs) shows each request and Resend's own words for it. A code is sent once and
never tried again: the person asks for a new one after the minute.

**Moving to Pro later** is the owner's call, since it spends money: $20 a month for 50,000 emails with no daily limit.
Change the plan in Resend first, then raise `ALL_DAILY_CODES` in a pull request; 300, the cap before 2 Dec 2026, suits Pro.
In the other order, everyone who asks past the free plan's day is told a code went out that Resend refused. The cap is a
constant, so raising it is a Worker deploy. `apps/api/test/email-code.test.ts` pins it ("pauses every code once fifty went
out today") and checks it against the free plan ("the cap against Resend's free plan"), which fails for any cap past what
the free plan sends: change the pin and the plan's two figures in the same pull request.

### Real model calls (E2)

**Dev is on since 3 Dec 2026, and the key is the one step left, the owner's.** The owner decided on 3 Dec 2026 (item 102l-4,
`docs/decisions/102l-4-buddy-dev.md`) to turn real answers on in dev only, with a cap of $100 a month. These lines are in
`env.dev` of `apps/api/wrangler.jsonc`, and this copy of them is what the two checks read:

<!-- dev config: models -->
```json
{
  "vars": {
    "BUDDY_CHAT": "1",
    "MODEL_DEFAULT_CAP_SATANG": "350000"
  }
}
```

- `BUDDY_CHAT` is the default of Buddy's chat switch (`buddyChat`), and the API reads exactly `"1"` as on, never `"on"`. A value
  saved on the console's Switches page wins over it: if Buddy's chat shows off there after dev is deployed, someone saved it off.
- `MODEL_DEFAULT_CAP_SATANG` is each shop's monthly cap in whole satang: 350000 is ฿3,500, which is $100 at the default rate of
  3500 satang a dollar. `MODEL_SATANG_PER_USD` is left unset so that rate holds. `apps/api/scripts/one-origin-contract.mjs` and
  `apps/api/test/model-price.test.ts` pin both, so changing the rate means changing the cap with it.
- Staging and production set neither, so the chat stays off there and the cap stays 20000 (฿200) until the owner says. Each is its
  own block and its own deploy, which the owner approves.
- The decision is a yes to the first of the chat's four open questions (`docs/connected-chat.md`, "Open questions for the owner")
  for dev only, not yet for the pilot. The other three stay as built, which is the design's recommendations (the owner only, kept
  until the owner deletes them, Buddy only talks), and the owner confirms them before staging or production.

**The owner's one step.** Until the key is set, a message that passes the chat's checks answers 503 `not_configured`, and
nothing is sent or billed.

1. Make the key in an Anthropic workspace of its own for dev, with a monthly spend limit of $100 on that workspace. The app's cap
   is per shop and counts at the rate above, so it bounds one shop in satang and trusts the rate; the workspace's limit bounds all
   of dev in dollars at Anthropic's own count, so the $100 holds even if the app's own cap were wrong.
2. `npx wrangler secret put ANTHROPIC_API_KEY --env dev`, from `apps/api`, the key typed at Wrangler's prompt, never on the
   command line, in a file or in chat.

The lines above reach dev when the lead deploys it after item 102l-4 merges, and the key applies at once when it is put. In either
order, Buddy answers for real once both are there.

Switches for the routine check below, on the console's Switches page: Cloud work (`officeCloud`) and Routines
(`officeRoutines`). Buddy's chat is not one of them: its default is on in dev.

Every call also needs the shop's consent to cloud work. The owner gives it on a reply link's consent step, which the LINE
steps below reach, or on the desktop in Connected mode under Settings › Shop › Permission (item 232), which also takes it
back. Both use the link's words; the desktop's one sentence of its own, said before the consent is taken back, waits on
the owner (`docs/decisions/232-cloud-consent.md`). The desktop's page needs an owner whose account is linked to the shop,
as Buddy's chat does.

Check, Buddy's chat: before the key, a message to Buddy from an owner's session on dev answers 503 `not_configured`. After
it, Buddy answers and the console's Model spend page lists the call and what it cost. A message also needs the shop's
consent to cloud work (403 `consent_required` without it), and on the desktop's Connected mode an owner whose account is
linked to the shop, which the owner's link code does (Settings › People on the desktop, item 230; "What turning on does not
cover", below).

Check, the team's cloud work: on the console's Routines page, make a routine for the test shop in which Pim drafts a post, daily at a time a few
minutes ahead (Bangkok time). When it runs, Drafts shows Pim's draft and Model spend lists the call and what it cost. If the
run fails instead, the routine's latest run says why: "No model is set up yet." (the key is not set, or a number cannot be
read), "The owner had not allowed it, or had withdrawn permission." (no consent yet), or that Cloud work or Routines were
switched off. Remove the routine afterwards, or it drafts every day.

### LINE for the test shop

From the owner: a free LINE Official Account for the test shop, with the Messaging API turned on in LINE Official Account
Manager, which makes its channel; and from LINE Developers Console that channel's Channel ID and Channel secret (Basic
settings) and a long-lived channel access token (issued on the Messaging API tab). The bot's user id is not needed: the API
asks LINE for it with the token.

1. Switches: Messages in (`officeInbound`), Cloud work (`officeCloud`) and Writes that leave the app
   (`officeExternalWrites`).
2. The console › the test shop › LINE account › Connect the shop's LINE account: the three. The answer is the webhook URL.
3. LINE Developers Console › Messaging API: paste it as the Webhook URL, press Verify (answered only while Messages in is
   on), and turn on Use webhook and Webhook redelivery.

Check: the shop's LINE account tab says LINE is connected, and Verify in LINE Developers Console is answered. The console shows
no customer's name or message text (the owner, 5 Dec 2026: it matches the spec, which allows only counts, states and
reasons), and since item 332b (`docs/decisions/332b-console-api-privacy.md`) the API enforces that on the wire:
`GET /v1/admin/pilot/messages` answers 410 `operator_messages_retired`, `GET /v1/admin/pilot/export` answers 410
`operator_export_retired` (pointing to owner-only `GET /v1/tenant/export`, which owners download from their own Manut AI
app under `Settings › Privacy & data`), `GET /v1/admin/pilot/actions` omits `replyText` and `approvalUrl` (sending
`expiresAt`), `GET /v1/admin/workers/drafts` omits `draft.text`, `GET /v1/admin/memory` empties customer words/chats and
`notUsed` text, `POST /v1/admin/memory/{confirm,correct,forget}` refuses customer facts with 403 `customer_fact_owner_only`,
`GET /v1/admin/people` blanks helper `passedOn` notes, and `GET /v1/admin/questions` blanks `notUsed` answer text. Both
retired paths stay in `ADMIN_METHODS` so unauthenticated callers still receive 403 before 410. Until the owner says where
an operator proposes a reply, the part of this check that sends one to the owner and sees it arrive in LINE cannot be
done from the console (`docs/decisions/332-redesign-console.md`). A token LINE refuses is caught at Connect, before
anything is stored.

Manut AI's own LINE account, for owner approval cards and the morning brief, is built (`apps/api/src/owner-line.ts`, item 188) and kept switched off behind `ownerLine` / `OWNER_LINE` in every environment (see "Built, and off until the owner says", below).

### What turning on does not cover

- An owner who signs in by email reaches their shop once an operator links their account with the owner's link code
  (People; `docs/several-shops.md`). The desktop shows an owner that code in Settings › People (item 230), with when it ends
  and the one way to send it to the operator; no other app does yet. Owners who do not use the desktop answer from their
  approval links. Settings › Shop › Permission, the consent to cloud work (item 232), needs the same linked sign-in.
- The consent's words in Korean, Japanese and Chinese: the desktop says them in English in every language until the owner
  has them translated (`docs/decisions/232-cloud-consent.md`).

## Stripe payments (test mode first)

The owner decided on 2 Dec 2026 that payments go through Stripe. An operator makes a payment link for a shop's ฿499
subscription on the console's Pilot gate page, the owner pays by PromptPay or card on Stripe's own page, and Stripe's
webhook records the payment, which the gate then counts as it counts a slip. It is built and off (`docs/pilot-api.md`,
"Stripe payment links"), and it is not on the 7 December path: the first ฿499 is due around 21 December. The slip form
beside it stays as the fallback. Turn it on in dev with Stripe's test mode first, where no money moves.

From the owner: a Stripe account for the business in Thailand, since Stripe offers PromptPay to Thai accounts charging in
`thb`, with PromptPay turned on in its payment methods settings (https://dashboard.stripe.com/settings/payment_methods);
and a test-mode API key. A restricted key with Checkout Sessions set to Write is enough: the API makes one call to Stripe,
`POST /v1/checkout/sessions`, which Stripe's permissions reference says needs only `checkout_session_write`.

1. `npx wrangler secret put STRIPE_SECRET_KEY --env dev`, with the test-mode key.
2. Stripe's dashboard, in test mode: Workbench › Webhooks › Create an event destination. Choose Your account and the
   Snapshot payload (the API reads snapshot events and records nothing from thin ones), then two events,
   `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Choose Webhook endpoint, with the URL
   `https://dev.manut.xyz/v1/inbound/stripe`.
3. On the new destination, Reveal secret, then `npx wrangler secret put STRIPE_WEBHOOK_SECRET --env dev` with it.
4. Switches: Stripe payment links (`stripePayments`).

Check: on the console's Pilot gate page, choose the test shop and press "Make a payment link for" it. The link shows with
a Copy button and when it expires, and the page says nothing was sent to anyone. Open the link: Stripe's test page asks
฿499 for "Manut AI subscription", by PromptPay or card. Pay with Stripe's test card 4242 4242 4242 4242, any future
date and any CVC. Stripe sends the browser to `https://dev.manut.xyz/paid`, which thanks the owner. Then the gate's list
shows "฿499 by Stripe, pi_…", the payment's reference, the gate counts the shop paid, and the shop's Audit page
shows the link made and the payment recorded. In Stripe's dashboard, the destination lists the delivery answered 200; a
delivery Stripe sends again records nothing more. A delivery answered 401 means the signing secret set in step 3 is not
this destination's. PromptPay in test mode was not tried while this was built, so paying by PromptPay on the test page
is the next check: either of the two events counts it, once.

If no link is made, the console says why: Stripe's key not set, the key refused by Stripe, Stripe refusing the request
(with Stripe's error code when it gives one), or Stripe not answering.

What this does not cover yet:

- Live mode: a live key and a live destination with its own signing secret, set the same way, and the owner's go for
  each environment (staging and production deploys are the owner's).
- Each month's ฿499 is a new link made by hand: nothing recurring is set up in Stripe.
- Buddy does not hand out links yet: an operator copies one to the owner.
- Refunds are not built. A refund moves money, so one built later is an owner's approval through `packages/approval-core`.
- Manut AI makes no receipt or tax invoice for the payment.
- Stripe's fee: the gate counts what the owner paid, ฿499, not what reaches the bank after Stripe's fee.
- The words: Stripe's page names "Manut AI subscription", and the thank-you page is in English. The Thai words are the
  owner's.

## Threads started by a webhook (on in dev)

**Dev is on since 3 Dec 2026.** The owner decided on 3 Dec 2026 (item 192: the lead asked "turn on webhooks?", and the owner
answered "Yes, dev first") to turn threads started by a webhook (item 109) on in dev only. `env.dev` of
`apps/api/wrangler.jsonc` now sets `HOOKS_ENABLED` to `"1"`, beside `RELAY_ENABLED`, which dev has set since 27 Nov 2026 (item
78d). The line reaches dev when the lead deploys it after item 192 merges.

- The API reads exactly `"1"` as on for both, never `"on"` or `"true"` (`hooksEnabled` in `apps/api/src/hooks.ts`), and an
  address answers only while both are on, since a delivery reaches a Mac only through the relay.
  `apps/api/scripts/one-origin-contract.mjs` (check 6) pins dev's two values, and that no other environment sets
  `HOOKS_ENABLED`.
- Once dev is deployed, `https://dev.manut.xyz/v1/health` says `"hooks": "on"` and dev's relay keeps webhook addresses. A
  person still makes each address, on a Mac, from an allowed workflow's card: none exists until then, and a delivery to one
  nobody made is answered 401, as a wrong signature is.
- The server seals each address's secret with the vault's key, `CRED_KEY`, as it seals a shop's LINE secrets, so dev needs
  that secret for an address to be kept. Without it the card says "The server could not keep the address." The repository
  cannot show whether dev holds it: `npx wrangler secret list --env dev --format pretty` from `apps/api` lists the names and
  never the values.
- Staging and production wait on the owner. They set no `HOOKS_ENABLED`, so there the route answers what a path that does not
  exist answers and the relay keeps no webhook address. Each needs the owner's yes, its relay on first (`RELAY_ENABLED`),
  `HOOKS_ENABLED` in its own block, check 6 changed in the same pull request, and a deploy the owner approves. Which payment
  service the shops use is a separate question that only a payment event needs (Stripe is built; payments stay parked, item
  189).

**To try it**, once dev is deployed and the health answer above says `hooks` is on. It needs a Mac with the desktop app and a
GitHub repository whose settings you can change.

1. In the desktop's Settings › Developer, choose Connected, type the API origin `https://dev.manut.xyz`, press Save and then
   Restart to apply. The Mac reaches the relay on the API it is connected to, and in Practice nothing connects. Then in Sharing
   and access turn on Reach this Mac from your phone and accept the consent sheet.
2. Make a workflow whose file names its webhook, `"webhook": "github.pull_request.opened"` (`docs/code-editor.md`,
   "Workflows"), and Allow it on its card in Settings › Workflows. An address can be made only once the workflow may run.
3. Press Make a webhook address on the card. It shows the Address, `https://dev.manut.xyz/v1/inbound/hook/` followed by 43
   characters, and a Secret, shown once, and it says Ready once the server keeps the address. If it says "This app's server
   does not take webhooks yet.", dev was deployed without the switch, or its relay is off.
4. On GitHub, in the repository's Settings › Webhooks, press Add webhook: paste the address and the secret, choose
   `application/json`, pick only Pull requests, and add it.

Check, a test delivery. GitHub sends a ping to the address when the webhook is added, signed with the secret. The webhook's
Recent Deliveries on GitHub lists it answered 200, which says the address and the secret are right, and starts nothing: the API
answers a signed ping, and every event but a pull request opening, with 200 and drops it. A 401 means the secret pasted is not
the card's: press New secret on the card and paste the new one into GitHub. Then open a pull request in that repository. The
workflow's run starts on the Mac, in a lane of its own at the most careful setting, and every public, costly or irreversible
step asks first, as any workflow's run does. While the Mac is asleep, the app is closed or it is offline, the delivery waits at
the API for up to 24 hours and the run starts when the relay link comes back. Redeliver on a delivery the API already took
changes nothing: a repeat is answered 200 and starts nothing.

A workflow that names `"stripe.payment_intent.succeeded"` is set up the same way, except that the card shows only the address:
in Stripe's test mode, add an endpoint with it for `payment_intent.succeeded` and paste the signing secret Stripe shows, which
starts with `whsec_`, into the card. The API refuses an event Stripe made more than three days and an hour ago. GitHub is the
one to try first, since no payment service is chosen yet.

## Built, and off until the owner says

**The security review of 24 Nov 2026, now fixed:** a review of the API surface added that day found ways a stranger
could misuse email sign-in and self-serve once they are on (sending codes without a real limit, making shops without
one, and more). December item 41 fixed the front door: a body must be JSON, every limit counts per address or IPv6 /64,
codes are capped per address, per source and in all (`docs/pilot-api.md`, "Signing in by email"), an email sign-in is
refused on the lifted routes and on every shop route of its own tenant, and the test keys work only on a `.test`
origin. Item 42 fixed sessions and self-serve: ended sessions are swept and a wipe reads only its own tenant's, a
deletion is limited per address and opening shop sessions per person, a helper keeps at most 10 sessions, the web
app's shop cookies need the sign-in, every page has a script policy, at most 20 shops are made in a day by all accounts
together, and a shop its owner made does no work and spends nothing until an operator counts it in. Neither switch
waits on the review any more: each waits only for what its row below needs from the owner.

| What | The switch | What it needs from the owner | Details |
| --- | --- | --- | --- |
| Sign-in by a code sent by email (the API, the desktop's Settings › Developer, the web's join page) | var `EMAIL_SIGN_IN` set to `"on"`, the secret `RESEND_API_KEY`, and vars `EMAIL_FROM_ADDRESS` and `EMAIL_FROM_NAME` | Chosen as the pilot's sign-in by the owner on 1 Dec 2026, sent through Resend since 2 Dec 2026. A yes; a Resend account for each environment that sends, on the free plan (the owner's choice of 2 Dec 2026, which the API's cap of 50 codes a day fits for one environment; moving to Pro later is the plan first, then the cap, "Email sign-in (E1)" above), and a domain verified in it, with the sender's address and name, and a key with sending access only; the Thai words for the email. Steps for dev: "Turning on for Cohort A", above | `docs/sign-in-options.md`; `docs/pilot-api.md`, "Signing in by email"; `docs/decisions/2026-12-02-resend-email.md` |
| Sign in with Apple | var `APPLE_CLIENT_ID`; for revoking a deleted account's Apple token (item 124) also vars `APPLE_TEAM_ID` and `APPLE_KEY_ID` and the secret `APPLE_PRIVATE_KEY` (a Sign in with Apple key's `.p8`), and the app's sign-in must send Apple's `authorizationCode` with the identity token | The owner's Apple Developer account (the owner has one, the business's, an organization, 25 Nov 2026): the app's identifier and a Services ID for Sign in with Apple, and the Mac app signed by that team. Before it is turned on, Apple's sign-ins (`apple:`) must be refused on the lifted routes as email's are (`REFUSED_PERSON` in `apps/api/src/index.ts`), with the lifted routes' own tests moved off Apple tenants: anyone with an Apple ID could otherwise use them | `docs/sign-in-options.md`; `docs/pilot-api.md`, "What a person's own sign-in reaches" and "Deleting your own account" |
| Self-serve onboarding (a person makes their own workspace: `POST /v1/shops/new` and `POST /v1/shops/first`, item 305) | var `SELF_SERVE_SHOPS` set to `"on"` (unset in every environment); pair with `MANUT_API_ORIGIN` / `MANUT_NIGHTLY_API_ORIGIN` repository variables so builds carry the API address without manual Developer setup | Who may sign up and launch date; whether self-serve workspaces are their own cohort and their price; the Thai words (`#1009`); whether the limits (`SHOPS_MADE_LIMIT` = 3 per account, `SELF_SERVE_MAKES_PER_SOURCE_DAY` = 3 a Bangkok day per source, `SELF_SERVE_MAKES_PER_DAY` = 20 a day across all accounts) are right; and someone to count each new workspace in (or set `SELF_SERVE_FREE_CAP_SATANG`, row below). Email sign-in must be on first | `docs/several-shops.md`; `docs/pilot-api.md`; `docs/decisions/305-self-serve-signup.md` |
| Self-serve free AI cap for waiting workspaces (before an operator counts them in, items 305b and 305c) | var `SELF_SERVE_FREE_CAP_SATANG` set to a whole number of satang from `1` to `20000` (฿200, `MAX_SELF_SERVE_FREE_CAP_SATANG`); unset, `0`, or any unreadable value is off (`freeCapOrOff` in `apps/api/src/self-serve-cap.ts`), so waiting teams keep receiving `not_counted_in`. Routines remain skipped until an operator counts the workspace in | The owner's launch date and monthly free-cap amount (the design proposes `2000` satang / ฿20 per Bangkok month); check `GET /v1/admin/model/usage` on a waiting workspace shows `capSource: "free"` after enabling, since an unreadable value fails closed to off without erroring counted-in workspaces. Unset in every environment | `apps/api/src/self-serve-cap.ts`; `docs/decisions/305-self-serve-signup.md`; `docs/decisions/305c-free-cap.md` |
| Buddy's hosted free allowance (`GET /v1/buddy/hosted`, `POST /v1/buddy/hosted/chat`, `/stream`, `/routine`, item 304) | var `BUDDY_HOSTED` set to `"on"`, var `BUDDY_FREE_ALLOWANCE_SATANG` (whole satang per Bangkok month; defaults to `0` in `apps/api/src/buddy-hosted.ts`, so every call answers 402 `allowance_used` until set to a positive integer), plus `ANTHROPIC_API_KEY` secret. No environment sets either var; off, `GET` returns `{on: false}` and `POST` returns 404 `not_enabled` before reading a session or store | The owner's decision on the free allowance size, which metered features count toward it, post-allowance pricing, and whether Connected desktop chat stays on `POST /v1/chat/messages` or moves to the hosted allowance route (`#1002` / item 304e). Requires owner session and workspace cloud-work consent | `docs/buddy-ai.md`; `docs/pilot-api.md`, "Buddy's hosted allowance (item 304)" |
| Google Sheets for Ton's books | secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` | A Google Cloud project of the owner's: the Sheets API on; the consent screen named Manut AI and published out of Testing (in Testing, refresh tokens end after 7 days); a Web client whose one redirect is `https://<API host>/v1/google/callback` | `docs/connectors.md`, 4b |
| Signed and notarized Mac builds in the release workflow (item 63) | Five Apple secrets in GitHub (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`); without them the workflow still builds, unsigned, and says so | The business's Apple Developer account (an organization): a Developer ID Application certificate, and an app-specific password | `docs/releasing.md`, "Needs the owner" |
| Real models for the AI team | secret `ANTHROPIC_API_KEY`; vars `MODEL_SATANG_PER_USD` (default 3500, ฿35.00 a dollar) and `MODEL_DEFAULT_CAP_SATANG` (default 20000, ฿200 a shop a month) | On in dev since 3 Dec 2026, the owner's decision (item 102l-4): each shop's cap is 350000 satang a month ($100 at the default rate of 3500 satang a dollar), and the key, made in an Anthropic workspace of its own with a $100 monthly spend limit, is the one step left. Elsewhere not wanted yet: on 25 Nov 2026 the owner said people bring their own model, by their coding agent's CLI login or their own API key in it. When wanted in staging or production: a paid Anthropic account; the exchange rate; each shop's monthly cap. Steps for dev (issue #78): "Turning on for Cohort A", above | `docs/model-gateway.md` |
| Buddy's chat on the API: the owner writes to Buddy from their own session, and each message is one model call billed to the shop's cap (item 102l-1) | `PUT /v1/admin/flags` with `buddyChat` (var `BUDDY_CHAT` is its default: `"1"` in dev since 3 Dec 2026, unset in staging and production); until `ANTHROPIC_API_KEY` is set, every message that passes its checks answers `not_configured` | The owner's go for staging and production, with answers to the chat's four open questions (`docs/connected-chat.md`; the owner's decision of 3 Dec 2026 is a yes to the first for dev only, and the rest are still open), and the key, cap and rate of the row above for real answers. Dev has its go and needs only the key. Each shop also needs its owner's consent to cloud work. The desktop's Connected chat uses `POST /v1/chat/messages` for an owner whose account is linked to the workspace; the desktop shows the owner's link code in Settings › People (item 230; no other app shows it yet). The door's limit (`CHAT_LIMITER`, 60 calls a minute per source address, before the session is checked) is bound in every environment already, counts with the switch off too, and has nothing to set | `docs/pilot-api.md`, "Chat"; `docs/connected-chat.md`; `docs/buddy-ai.md` |
| Jobs asked for in the chat: what the owner writes in Manut's chat is read into one job the team can do, and the member whose work it is starts on it, which the chat then says; when none could be told from the words, Manut is told why and asks for what is missing (items 383a to 383c2). The desktop asks for one and draws that line (383c3a and 383c3c); the phone and the web app do neither yet (383c5) | `PUT /v1/admin/flags` with `chatJobs` as well as `buddyChat` and `officeCloud` (var `CHAT_JOBS` is its default, and no environment sets it, dev included); each reading is one more small model call billed to the shop's cap, which on the desktop is one for every message of at most 500 characters typed to Manut, whose answer waits for it, and the job it starts is billed there too. The Durable Object it runs in (`JOB_RUN`, migration `v11`) comes with the deploy and has nothing to set | The owner's go once 383c5 is built, since until then the phone and the web app would show an answer with no words where the chat says who has the job; before it, the instruction tried on the real model, which spends a little of the owner's money. Their yes of 25 Dec 2026 is to the team starting work that only reads and prepares | `docs/pilot-api.md`, "A job asked for in the chat" |
| Office sharing routes (OFC-21, `apps/api/src/index.ts`) | `PUT /v1/admin/flags` with `officeSharing` (var `OFFICE_SHARING` is its default, unset in every environment); while off, sharing routes answer 403 `feature_disabled` before reading bodies | The owner's go-ahead to open Release 4 sharing under `D-R4-live-gate` | `apps/api/src/index.ts`; `apps/api/src/company-object.ts` |
| Routines running, and the team's cloud work | `PUT /v1/admin/flags` with `officeRoutines` and `officeCloud` (the console's operator key) | The owner's go. Each shop also gives its own consent to cloud work, from the owner's app or link | `docs/handoff.md`; `docs/pilot-api.md` |
| Any write that leaves the app (a reply sent, a form submitted, a sheet appended) | `PUT /v1/admin/flags` with `officeExternalWrites`, as well as each write's own approval | The owner's go-ahead, and for the first browser write on a real site (a Shopee chat reply, say) a supervised trial | `docs/browser-control.md` |
| Stripe payment links for the ฿499 subscription: an operator makes a link on the console's Pilot gate page, the owner pays by PromptPay or card on Stripe's page, and Stripe's webhook records the payment for the gate (the owner's decision of 2 Dec 2026) | Stripe payment links on the Switches page (`stripePayments`; var `STRIPE_PAYMENTS` is its default, and no environment sets it); secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`; the webhook, `https://<API host>/v1/inbound/stripe`, made as an event destination in Stripe's dashboard. The webhook's limit (`STRIPE_INBOUND_LIMITER`, 300 a minute per source address, before the switch is read) is bound in every environment already and has nothing to set | A Stripe account for the business in Thailand with PromptPay on; its test-mode key and destination first, then live ones and the owner's go; and answers on Stripe's fee, receipts and tax invoices, and the Thai words for Stripe's page and the thank-you page. Steps for dev: "Stripe payments (test mode first)", above | `docs/pilot-api.md`, "Stripe payment links"; `docs/decisions/2026-12-02-stripe-subscription-payments.md` |
| LINE messages coming in | `PUT /v1/admin/flags` with `officeInbound` | A LINE Official Account for a test shop, which the owner is making (1 Dec 2026), its channel connected on the console's LINE account tab. Steps for dev: "Turning on for Cohort A", above | `docs/connectors.md`, 1 |
| Owner messages on LINE: a card for each reply waiting for the owner, and a morning brief at 08:00, from Manut AI's own LINE account (item 188, PRD story US3.2) | Owner messages on LINE on the Switches page (`ownerLine`; var `OWNER_LINE` is its default, and no environment sets it); Manut AI's account set with `POST /v1/admin/pilot/owner-line/account`, which seals its channel secret and access token in the vault; its webhook, `https://<API host>/v1/inbound/owner-line`, entered in the LINE Developers console. The brief's cron trigger (one an environment) is deployed either way and sends nothing while the flag is off | The owner's go; a LINE Official Account for Manut AI with a Messaging API channel; and its plan, since every card and brief is a push counted against Manut AI's monthly quota (the free plan stops at 300, `docs/connectors.md`). Answers to link codes are replies, which are free. The Thai words for the card, the brief and the answers to codes, which are in English now | `docs/pilot-api.md`, "Owner messages on LINE" |
| Reaching your Mac from your phone: the relay, and its push "Your Mac needs you" (items 78 and 78d) | var `RELAY_ENABLED` set to `"1"`; for the push, secrets `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_PUBLIC_KEY`, made as `docs/remote-access.md` says (one key pair an environment, never in a file) | On in dev since 27 Nov 2026, the owner's choice. Staging and production: a yes for each, the consent notice's words naming the business that runs the relay, and the relay's cost (inside the Workers Paid plan for ten Macs, about $1 above it for a thousand) | `docs/remote-access.md`, `docs/relay-protocol-v1.md` |
| Push to the iPhone app: "Your Mac needs you" through Apple's push service, for the store app (items 240 and 241) | var `APNS_ENABLED` set to `"1"`, beside `RELAY_ENABLED`; secrets `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID`; var `APNS_TOPIC`, the app's bundle id (`co.gogocash.gogocode`, in dev's vars already; its Live Activity's pushes add `.push-type.liveactivity`, item 242). The public health answer then says `apns: "on"`, and the app offers its switch | Off everywhere. The owner's one step: an APNs key from the business's Apple Developer account, put in as three secrets ("The APNs key for the iPhone app", below); then a yes for each environment that sends. Real pushes need the deployed Worker (a Worker on this Mac cannot reach Apple) and item 240's app on an iPhone | `docs/remote-access.md`, "What building 241 added"; `docs/decisions/241-iphone-push.md` |
| Threads started by a webhook (item 109): an address on an allowed workflow's card that starts it when a pull request opens on GitHub or a payment succeeds on Stripe | var `HOOKS_ENABLED` set to `"1"`, beside `RELAY_ENABLED`: in dev's vars since 3 Dec 2026, unset in staging and production; and the check in `apps/api/scripts/one-origin-contract.mjs` (check 6), which pins each environment's value and is changed with it | On in dev since 3 Dec 2026, the owner's decision (item 192, "Yes, dev first"); dev also needs the vault's key `CRED_KEY` for an address to be kept. Staging and production: a yes for each environment; the relay on there; which payment service the shops use, if a payment should start a workflow (Stripe is built; payments stay parked, item 189). Steps for dev: "Threads started by a webhook (on in dev)", above | `docs/remote-access.md`, "Threads started by a webhook"; `docs/relay-protocol-v1.md`; `docs/decisions/192-hooks-dev.md` |
| The live feed: a connected desktop shows a change at a shop within seconds instead of at its next one-minute read | `PUT /v1/admin/flags` with `shopFeed` (the console's operator key); var `SHOP_FEED` is its default, and no environment sets it | The owner's go, and a desktop build from `feat/live-feed` or later, whose CSP lets the page reach Manut AI's own API hosts and which opens each socket with a one-use ticket, so no session reaches Cloudflare's request logs. Running apps take it up within an hour, or at their next start. What it costs is below | `docs/pilot-api.md`, "The shop's live feed"; `docs/runtime-adapter.md`, "The live feed" |
| Artifact links: an HTML or Markdown page published as a link anyone with it can open (the API, the desktop's Library page and Settings › Library, item 83) | `PUT /v1/admin/flags` with `artifactLinks` (var `ARTIFACT_LINKS` is its default, and no environment sets it); var `ARTIFACT_ORIGIN`, the links' own web address; and on each Mac, Settings › Library › Allow publishing public links, off by default | A sign-in turned on (a link belongs to a shop's account: email or Apple, rows above); a domain of its own for other people's pages, routed to this Worker as a custom domain, never `manut.xyz` or a host under it (`docs/pilot-api.md`, "The artifact origin"); the words of use for public content, which every person agrees to before their first link; and how a link is taken down on a complaint (today only the shop's owner can remove one, or the operator can switch every link off at once). What it costs is below | `docs/pilot-api.md`, "Artifact links" |
| Chat links: a frozen, read-only copy of a chat with Manut, shared as a link for seven days (the API, the web app's `/shared/` page, the desktop's Share… on a chat and Settings › Sharing, gap-share-chat) | `PUT /v1/admin/flags` with `chatLinks` (var `CHAT_LINKS` is its default, and no environment sets it); var `WEB_ORIGIN`, where the page is drawn; and on each Mac, Settings › Library › Allow sharing chats by link, off by default | A sign-in turned on (a link belongs to a shop's account); the words of use for sharing a chat, which can hold a customer's words; and whether "Include details" may be offered at all, since without it amounts and recipients are hidden by pattern and names are not caught. It costs a Durable Object read and write per open, after the rate limit, and at most 200 messages a copy | `docs/pilot-api.md`, "Chat links" |
| Skill links: a bundle of the person's own coding agent skills published as a link, and skills installed from a link (the API, the Library page, Settings › Library and Settings › MCP and Skills, item 84) | `PUT /v1/admin/flags` with `skillLinks` as well as `artifactLinks` (var `SKILL_LINKS` is its default, and no environment sets it), the same `ARTIFACT_ORIGIN`; and on each Mac, Settings › Library › Allow sharing skills by link, off by default and apart from the pages' switch | Everything artifact links need, above; whether skills may be shared at all, since a skill tells a coding agent what to do and can hold scripts (the operator can allow pages and not skills); words of use that say a shared skill is the sharer's responsibility (the desktop already refuses, at publish and at install, a skill a coding agent would act on without asking: tools allowed in advance, hooks, a command run as it loads, any setting not on its harmless list, item 113); and how a link with a harmful skill is taken down on a complaint. It costs what a page link costs, below: a bundle is one record of at most 128 KiB, and installing reads the link's JSON once | `docs/pilot-api.md`, "Skill links" |
| Problem reports to the Manut team: optional scrubbed problem reports from the desktop card (`POST /v1/reports`) and the operator console's read-only Reports list (`GET /v1/admin/reports`, item 402) | `REPORTS_ENABLED="1"` (unset in every environment; `GET /v1/health` exposes static `reports: "on" \| "off"` with zero Durable Object calls) and runtime switch `reports` via `PUT /v1/admin/flags` (`REPORT_LIMITER` is bound at 5 requests per 60 seconds per source group in every environment, plus a 500-report daily cap in the dedicated `"reports"` Durable Object instance) | Off everywhere. Needs the owner's go before turning on for real workspaces, plus the owner's call on Worker-wide Cloudflare `invocation_logs` retention (`apps/api/wrangler.jsonc`). While off, `POST /v1/reports` answers `404`, `GET /v1/health` reports `reports: "off"` so the desktop hides the feature, and nothing is stored; report texts are deleted after 90 days while aggregate counts remain | `docs/pilot-api.md`; `docs/decisions/402-manut-reports.md`; `docs/app-store/2.0.0-privacy.md` |

### The APNs key for the iPhone app (item 241)

The owner's one step, once, in the business's Apple Developer account (the organization's):

1. In Certificates, Identifiers & Profiles, Keys, add a key with Apple Push Notifications service (APNs) turned on. If
   Apple asks which environment it is for, pick both sandbox and production: a development build of the app gets
   sandbox tokens, and TestFlight and the App Store production ones. Download its `.p8` file, which Apple gives only
   once, and note the key's 10-character Key ID. The Team ID is in Membership details.
2. On the Mac, put all three into dev's Wrangler secrets with one command, which prints only the secrets' names, so the
   key is never shown and no copy is written anywhere. Put the file's path, the Key ID and the Team ID in place of the
   three examples:

   ```sh
   node -e 'const [file, keyId, teamId] = process.argv.slice(1); process.stdout.write(JSON.stringify({ APNS_KEY: require("node:fs").readFileSync(file, "utf8"), APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId }))' ~/Downloads/AuthKey_ABC123DEFG.p8 ABC123DEFG TEAM123456 | pnpm --filter @manut/api exec wrangler secret bulk --env dev
   ```

3. Keep the `.p8` file somewhere safe, such as the password manager, and delete it from Downloads.

Nothing is sent until `APNS_ENABLED` is `"1"` in that environment's vars (`apps/api/wrangler.jsonc`), which is the
owner's yes and a one-line change the lead makes and deploys to dev. Until then the relay keeps the tokens phones hand
it and sends nothing. A new key later is the same command with the new file and id: the relay signs with it from the
next push.

### What the live feed costs on Cloudflare

From Cloudflare's Durable Objects pricing (developers.cloudflare.com/durable-objects/platform/pricing/, read on 25 Nov 2026):

- **Requests.** The Workers Paid plan includes 1 million a month, then $0.15 a million (the Free plan: 100,000 a day). HTTP
  requests, WebSocket messages and alarms all count. A request is needed to create a WebSocket connection; outgoing WebSocket
  messages are not billed, nor are incoming WebSocket protocol pings, and other incoming WebSocket messages count 20 to 1.
- **Duration.** Paid includes 400,000 GB-s a month, then $12.50 a million GB-s (Free: 13,000 GB-s a day). An object is billed
  while it runs, or while it sits idle in memory unable to hibernate; one that is idle and able to hibernate is not billed, even
  before the runtime hibernates it. Messages answered by `setWebSocketAutoResponse` take no wall-clock time and are not charged.

What that makes for the feed, counted from the code (the pilot's figure is an estimate):

| What | Durable Object requests | Duration |
| --- | --- | --- |
| A socket opening, once an hour and after a drop: the desktop's ticket and its upgrade | 4: at the mint, the session checked, the switch read and the ticket kept; at the upgrade, the connection itself, where the shop's object checks the ticket and the session from what it holds. The mint adds the ticket's request, and the upgrade no longer checks the session or reads the switch in the Worker; and 2 Worker requests | Milliseconds |
| The alarm that ends a socket's hour | 1 | Milliseconds |
| A socket's keepalive, every 50 seconds | About 86 a day (1,728 messages, at 20 to 1) | None: the runtime answers it without the object |
| A socket that sits open | None | None: the object hibernates |
| A write the shop's object already takes, while it has sockets | None more | Up to a second more awake, until its ping goes: about 0.125 GB-s at 128 MB |
| A task's own change, while someone follows the shop | 1: its call to the shop's object | Milliseconds, then as above |
| A task's own change, while nobody follows the shop (every shop while the switch is off) | At most 1 a minute for a busy task | Milliseconds |
| The switch, read while a shop pings | At most 1 a minute for each shop with sockets | Milliseconds |
| A ping | None: an outgoing message | None more |

So one socket costs about 6,200 requests a month (5 an hour to keep it open, and about 86 a day for its keepalive), and no
duration while it is idle. The pilot's ten shops with two desktops each, twenty sockets, come to about 124,000 requests a month,
inside the Paid plan's million. What a busy shop adds is reads: each ping makes every desktop that follows the shop read it
again, at most once in 15 seconds each, so a desktop reads a busy shop up to four times a minute instead of once, each read the
same requests the minute's read makes now. A quiet shop is read once a minute, as now.

### What artifact links cost on Cloudflare

They use the shop's own Durable Object and nothing new: no R2, no KV, no new product. From Cloudflare's Durable Objects
pricing (developers.cloudflare.com/durable-objects/platform/pricing/, read on 25 Nov 2026), SQLite storage on the Workers Paid
plan includes 25 billion rows read and 50 million rows written a month (then $0.001 a million read and $1.00 a million
written) and 5 GB-month of stored data (then $0.20 a GB-month); the Free plan allows 5 million rows read and 100,000 written a
day and 5 GB in all. A key-value `get`, `put` or `delete` on a SQLite-backed object counts as rows read or written. Workers
requests: the Paid plan includes 10 million a month, then $0.30 a million (Workers pricing, read the same day). The rate limit
binding's own pricing was not checked.

Counted from the code:

| What | Requests | Storage rows |
| --- | --- | --- |
| A publish | 1 Worker request; Durable Object requests for the session check, the switch, the shop's record and the write | About 4 written (the record, the text, the way in, the audit entry) and one read per link the shop holds, for the cap |
| The owner's list | 1 Worker request; the session, the switch, the shop's record and the read | One read per link |
| A removal | 1 Worker request; the session, the shop's record and the write | 1 read, 4 written |
| A visit to a link | 1 Worker request and 1 request to the shop's object; the switch is read from the AuthObject at most twice a minute per Worker instance | 3 read, none written |

A skill link is the same: one record, its manifest and its way in, counted in the same 50 links and the same 128 KiB, and
installing from one is one visit to its JSON. Storage: a shop holds at most 50 links of at most 128 KiB each, 6.25 MiB, so the pilot's ten shops hold at most 62.5 MiB,
inside the included 5 GB-month. A page opened 10,000 times a month is 10,000 Worker requests, 10,000 object requests and
30,000 rows read, inside the Paid plan's inclusions. Visits are limited to 120 a minute from one address.

## Opt-in desktop and web switches (off by default on each device)

Beside the server switches above, several built desktop and web capabilities stay off on each computer or build until the person turns them on explicitly:

| Feature | Where it lives | Default & prerequisite |
| --- | --- | --- |
| Alpha (nightly) update channel | Desktop **Settings › Updates** (`UpdatesPage.tsx`) | Off (Stable by default). Only offered when the build carries `NIGHTLY_UPDATER_PUBKEY` (currently unset in GitHub Actions Variables, so release builds offer Stable only); requires a one-time confirm dialog (`Use Alpha`). |
| Reach this Mac from your phone / Tailscale / local network door | Desktop **Settings › Under the hood › Sharing and access** (`RemotePage.tsx`) | Off until the person accepts the consent sheet. Remote relay access also requires Connected mode on an API with `RELAY_ENABLED="1"` (on in dev only; off in staging and production). |
| Workflows and webhook triggers | Desktop **Settings › Under the hood › Workflows** (`WorkflowsPage.tsx`) | Off by default. Each workflow file in `~/.manut/workflows` requires explicit file-digest approval before running; webhook addresses also need the relay link on and `HOOKS_ENABLED="1"` on the API (on in dev only). |
| Second window for lanes and terminals | Desktop **Settings › Under the hood › Developer** (`manut.secondWindow`) | Off by default (`secondWindowSetting.ts`); waits for the checks in `docs/second-window-checks.md`. |
| Terminal daemon / helper | Desktop **Settings › Under the hood › Terminal** (`DaemonSettings.tsx`) | Off by default; keeps terminals alive across app restarts when enabled. |
| Public artifact, skill and chat link sharing | Desktop **Settings › Under the hood › Library** (`ArtifactLinksPage.tsx`); live links listed and revoked in **Settings › Sharing** (`SharingPage.tsx`) | All three local switches off by default, and also gated by the server's `artifactLinks`, `skillLinks` and `chatLinks` switches above. |
| macOS Computer use | Desktop **Settings › Under the hood › Computer** (`ComputerPage.tsx`) | Requires user-granted macOS Accessibility and Screen Recording permissions (re-requested after each unsigned update); unavailable on non-Mac platforms and the Mac App Store edition. |
| Web mobile shell | `apps/web/src/app/shellSwitch.ts` | Off by default; enabled only at build/dev time with `VITE_MOBILE_SHELL=1` or `?shell=1` on the dev server. |

## Not built, and waiting on the owner

| What | Why it waits | Details |
| --- | --- | --- |
| LINE Login and the LINE client | Parked by the owner on 23 November. Note: Manut AI's own LINE approval cards and morning brief (`apps/api/src/owner-line.ts`, item 188) are now built and off behind `ownerLine` in the table above | `docs/connectors.md`, 1; `docs/sign-in-options.md` |
| Payments: the owner's billing page, payment slips, refunds | Parked by the owner on 23 November, except the subscription's payment links through Stripe, built and off since the owner's decision of 2 Dec 2026 ("Stripe payments (test mode first)", above). A refund moves money, so one built later is an owner's approval through `packages/approval-core` | `docs/plan.md`; `docs/decisions/2026-12-02-stripe-subscription-payments.md` |
| FlowAccount for Ton's books | FlowAccount's Open API is by application, as an app partner, with a 30-day sandbox; each shop needs a Pro Business plan | `docs/connectors.md`, 4a |
| Shopee, Lazada and Meta | Shopee's chat API is closed; Lazada and Meta need applications | `docs/connectors.md` |
| A cloud outpost (a browser in Cloudflare instead of this Mac) | Workers Paid, about $8 a month above the plan for ten pilot shops, and the owner's word that shops' sites may be reached from Cloudflare's addresses | `docs/browser-control.md`, "Next slices" |
| Kit's dial for a coding session in its own terminal (December item 30) | The owner's call on whether Kit's lanes are a chat or a terminal; the dial, the lanes and Rewind reach chat sessions only | `docs/code-editor.md` |
| Staging and production | A separate Cloudflare account, and the owner's go for each deploy | `docs/handoff.md`; `docs/deploying.md` |
| iPhone / iPad app distribution (`apps/phone`) | Built and tested in the iOS Simulator (`apps/phone/README.md`), including Practice mode and Face ID Keychain plugin. Signing, Push Notifications, Associated Domains, passkeys and App Store Connect wait on the owner's Apple Developer setup (plan item `243` / `#187`); `/app/` covers browser phone access meanwhile | `apps/phone/README.md`; `docs/ios-design.md` |
| Android app and Windows desktop priority | Deferred by owner decision (4 Dec 2026): Android (plan item `244`) is not built; Windows desktop (items `190`, `294`) has an unsigned CI installer in pre-release `0.1.2` with no Windows keychain support and no real-hardware verification | `docs/releasing.md`; `docs/decisions/2026-12-20-owner-answers.md` |
| Desktop Thai dictionary (`th`) | Desktop ships with `en`, `ko`, `ja` and `zh` (`apps/desktop/src/i18n/`). Adding Thai waits on the owner's wording review (`#1009` / plan item `334`); standalone web link pages already include `th` (`apps/web/src/ui/locale.ts`) | `docs/design/redesign/flows/words.html` |

## Checks the owner does by hand

- A real-phone pass of the owner's pages, about ten minutes: `docs/phone-pass.md`.
- The console behind Cloudflare Access: open https://dev.manut.xyz/ops and use "Send login code".
- Notifications on a built app (not `tauri dev`), to see their buttons.
