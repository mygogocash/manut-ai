# PostHog AI observability on the model gateway

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 21 Dec 2026 | Strip the gateway's PostHog reports of the prompt, the answer and any file: each `$ai_generation` carries the model, tokens, latency, cost, feature and outcome only | They are a shop's own conversations with its customers, and PostHog needs none of them to count tokens, latency or cost. Without them, PostHog's trace view shows no conversation text | Claude | Add `$ai_input` and `$ai_output_choices` in `generationEvent` (`apps/api/src/ai-observability.ts`), once the owner decides to send content |
| 21 Dec 2026 | Report each call against the shop (the tenant id) as a personless event | The gateway knows the shop, not the person, and a shop needs no person profile to be counted | Claude | `generationEvent`'s `distinctId` and `options` |
| 21 Dec 2026 | Turn the reports on in dev only, with the PostHog project token as a plain var; staging and production stay unset | The token is public and write-only, and leaving it unset sends nothing. Turning it on past dev is the owner's call | Claude | Remove `POSTHOG_PROJECT_TOKEN` from `env.dev.vars` in `apps/api/wrangler.jsonc` |
