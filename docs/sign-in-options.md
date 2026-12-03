# Sign-in: the options, what each costs, and what each unblocks

Real sign-in is the one decision that holds up the most: the desktop answering for a real owner, helpers joining
through an invite (the join page, December item 10), a phone version of the owner's pages (item 17) and phone apps,
and a first run against a live API with real shop sessions. Today the backend has the lifted Sign in with Apple
(`apps/api/src/auth.ts`), which works only with a test key, because a real one needs an Apple developer team. This note
lays out the three ways to a real sign-in, checked 24 Nov 2026, so the owner can choose. Codes by email are now built
in the backend and off until the owner turns them on (below); nothing is bought.

## The three ways

| | Sign in with Apple | A code sent by email | LINE Login |
| --- | --- | --- | --- |
| Who it suits | Owners and helpers with an Apple ID | Everyone with an email address | Everyone with LINE, most of Thailand |
| What it needs | The Apple Developer Program, as an organization; the app signed by that team; `APPLE_CLIENT_ID` on the Worker | Sending email from the Worker: Resend, over its HTTP API, since the owner chose it on 2 Dec 2026 (Cloudflare Email Service, a beta on the Workers Paid plan, was the plan before) | A LINE Login channel on the owner's LINE account |
| What it costs | $99 a year [A1] (one report of ฿3,590 in Thailand [A2]) | Resend's free plan: 3,000 emails a month, at most 100 a day; Pro: $20 a month for 50,000, with no daily limit [R1, R2]; a code per sign-in, so a pilot's use is free | Free |
| Built today | Yes, with a test key | Built, off until the owner turns it on: the route for a code, its check and its limits, the desktop's screen for it, and the web's join page (24 Nov 2026) | No |
| What it unblocks | The Mac app signed in; helpers whose Apple ID verifies the invited email | Every person on every device, the phone included, and email invites as the canvas draws them | Invites to a LINE account, as the canvas draws them ("sign in with their own LINE or email") |
| What holds it back | A helper who hides their email from Apple cannot accept an email invite | Emails may land in spam until the sending domain is set up (Resend's DNS records); the free plan stops at 100 a day | The owner parked LINE work |

## Recommendation

**Decided (1 Dec 2026): the owner chose codes by email as the pilot's sign-in** (`docs/decisions/2026-12-01-pilot-turn-on.md`).
The steps to turn them on in dev, and how to check, are in `docs/turning-on.md`, "Turning on for Cohort A".

**Decided (2 Dec 2026): the codes go out through Resend, not Cloudflare Email Service** (`docs/decisions/2026-12-02-resend-email.md`).
Email no longer needs the Workers Paid plan, and Resend is one more company that handles each address and code it sends.
The owner also chose Resend's free plan for the pilot, not Pro, so the API's cap on codes was lowered to fit it, from 300
a day to 50 (`docs/turning-on.md`, "Email sign-in (E1)").
The paragraphs below are the recommendation as it was made on 24 Nov 2026.

Codes by email first, Apple second. Codes by email reach owners and helpers on every device at almost no cost, on
the platform the backend already runs on, and match the canvas's "their own LINE or email". Apple stays for the signed
Mac app and for App Store builds later; the lifted code is ready for it the day the team exists. LINE Login can follow
when LINE work resumes.

If the owner agrees, building codes by email is engineering that needs nothing else from them: a one-time code of six
digits, sent once a minute at most and good for ten minutes, kept only as its hash, five tries, then a new code; the
verified email becomes the person's identity, as Apple's verified email is matched against an invite today
(`docs/people.md`). Sending needs the plan and a sending domain the owner controls.

**Built, off until the owner turns it on (24 Nov 2026).** The backend has it as that paragraph says, with the code kept
as an HMAC rather than a plain hash (six digits have only a million values), at most ten codes an address in any 24
hours asked from one network and thirty from all of them, and at most twenty a day from one network and fifty a day in
all (three hundred as built on 24 Nov 2026, lowered on 2 Dec 2026): `POST /v1/auth/email/code`, and `POST /v1/auth/exchange` with `provider: "email"` (`docs/pilot-api.md`,
"Signing in by email"). Both answer `email_not_configured` in every environment today. Turning it on needs:

- the owner's yes;
- a Resend account for each environment that sends, on the free plan the owner chose on 2 Dec 2026: at most 100 emails a
  UTC day and 3,000 a month, which one environment's fifty codes a day fits (to move to Pro later, change the plan first,
  then raise the cap: `docs/turning-on.md`, "Email sign-in (E1)");
- a domain the owner controls, verified in Resend, and the sender's address on it and name, which owners see.

Then the environment gets the secret `RESEND_API_KEY`, a key with sending access only, the sender's address and name, and
`EMAIL_SIGN_IN: "on"` (`docs/turning-on.md`). The desktop's screen for it is built (the
next section), and so is the web's join page (`docs/people.md`, "Invites"); the email is in English until the owner's
writer does the Thai.

## The desktop

One screen takes the codes by email (`apps/desktop/src/settings/EmailSignIn.tsx`, its rules in `emailFlow.ts`, and the two
calls `requestCode` and `signInWithCode` in `src/runtime/http/session.ts`), and since item 231 it is drawn in three places:
the first run's Welcome, Settings › General and Settings › Developer. It is built, and it says "not on yet" wherever the API
has the sign-in off, which is every environment today. What a person sees:

- **Where.** The same component in each, not a copy (`src/settings/SignInPanel.tsx` draws it for Welcome and General;
  Developer draws it itself, with Apple's rows):
  - the first run's Welcome, in the Connected card, beside the Practice card. Each card says in one line what it means for
    the shop ("A sample shop to try the app on this computer" and "Your real shop"), in the words Settings › General and
    Settings › Developer's Runtime rows use;
  - Settings › General, in a Sign in group between Your shop and Account, which marks the one running ("On now");
  - Settings › Developer, under Sign-in, above Apple's rows (the identity token and its nonce), which are as they were.

  The real screen is drawn only where the app started on a Connected API address, the rule the Account group already
  follows. A fresh install runs Practice and has no address (none is built in: it is typed in Settings › Developer, and the
  app restarts), so there Welcome and General say in one line that signing in is not set up on this computer, and send
  nothing. They do not draw Developer's pretend flow, because an owner who "signed in" there would be signed in to nothing.
  An address saved but not yet started shows the restart row Developer has. Where the app runs Connected, Welcome leaves the
  Practice card out, since its button would not lead to Practice; the one button to go on is in the Connected card, and
  signing in is not a step the first run waits for, so a person can go on and sign in later in General. The web's join page
  has its own screen (`docs/people.md`, "Invites").
- **Type an email, then Send code.** The address is read as the API reads it (trimmed, lower-cased), and a box that holds
  no address says so before anything is asked. The code box then takes six digits: typed, pasted (a paste of the whole line
  from the email is read as the six digits in it), or filled in by the system's one-time-code autofill where the webview
  offers it. Enter signs in; **Sign in** waits for six digits; **Use another email** goes back.
- **Send a new code** waits out the API's minute (`resendIn`), or the wait it asks for when an address has had too many
  codes (`retryAfter`, up to most of a day), with the time counted down on the button: "Send a new code in 0:42". A new
  code replaces the one before, so the box is emptied for it.
- **Each answer has its words.** A wrong code says how many tries are left, and the fifth ends it. A code that has ended says
  to ask for a new one. Too many codes says "Try again in 3 minutes", in hours when the wait is long. Offline, and the API
  not answering, say so. The API's own `invalid_request` says it did not accept that address or code. And the API having it
  off says "Signing in by email isn't on yet. For now, choose Practice in Settings › Developer." The same screen is now in
  three places, and this answer comes only from a real API, so only where the app runs Connected: Welcome has no Practice
  card then and General no switch for it. The words say where the choice is made, and never "above" or "below". No answer
  shows the code, and the words name the address only where the person typed it.
- **Signed in.** The row reads "Signed in by email", not the tenant, which is `email:` and a hash of the address. The
  session is kept in the one keychain item and refreshed as an Apple sign-in's is, with its shop sessions. Neither the code
  nor the address is kept, logged or put in an error or an address.
- **Two identities, as decided** (`docs/decisions.md`, 24 Nov 2026). The desktop does not join an email sign-in to an Apple
  one. An owner whose shop is linked to their Apple account, and who signs in by email with the same address, is a person
  in no shop: the app shows their own empty tenant, as before shops (`docs/several-shops.md`), and Settings › People says
  why (item 230): each way of signing in is its own account, so a shop linked to Apple does not show under email. The same
  page offers them the owner's link code, which names the account that asked for it: an operator who enters it links that
  email sign-in to a shop, and for a shop already linked to the Apple account the operator unlinks that one first, as a shop
  has one linked owner account at a time (`docs/several-shops.md`). A helper invited by that address opens the shop with
  either sign-in, the second arriving as a new device to the owner.
- **Practice.** Settings › Developer draws the same screens on a pretend code, so they can be tried (Welcome and General do
  not: see Where). It says "Practice: your code is 123456. No email was sent." and counts as the API does: a code works for
  ten minutes, a new one waits a minute, and five wrong tries end it. "Signed in" there is on the screen only. Nothing is
  sent or kept, and the module that answers has no network in it.

## What needs the owner

- Which way, or which first. Answered on 1 Dec 2026: codes by email.
- For Apple: the owner has an Apple Developer account (said on 25 Nov 2026); what is left is adding the app's identifier
  and a Services ID for Sign in with Apple there. The account is the business's, an organization (the owner, 25 Nov 2026),
  which is what Sign in with Apple needs.
- For codes by email, which are built and off: the owner's yes to turn them on, a Resend account and its plan, and a
  domain to send from, verified in Resend (the sender's name and address are what owners see).
- An API address a build starts on. None is built in, so an owner signs in from Welcome or General only where an address
  was first saved in Settings › Developer; on a fresh install they say signing in is not set up and offer Practice. Whether
  a release carries the shop's address, and which, is a call for the owner and the lead (`docs/decisions/231-sign-in-where.md`).
- For LINE Login: resuming LINE work, and a LINE Login channel.

## Sources

- A1 https://studio.adalo.com/blog/apple-developer-program-guide (a guide; Apple's own membership page is the authority)
- A2 https://developer.apple.com/forums/thread/816012 (one developer's charge, February 2026)
- C1 https://developers.cloudflare.com/email-service/platform/pricing/ (Cloudflare Email Service, the plan before 2 Dec 2026)
- C2 https://www.cloudflare.com/en-ca/rates/ and https://developers.cloudflare.com/changelog/product/email-service/index.md
- R1 https://resend.com/docs/knowledge-base/what-is-resend-pricing (read 2 Dec 2026)
- R2 https://resend.com/docs/knowledge-base/account-quotas-and-limits (read 2 Dec 2026): the free plan's 100 a day is a UTC
  day, paid plans have no daily quota, and sent and received emails both count towards the quotas
