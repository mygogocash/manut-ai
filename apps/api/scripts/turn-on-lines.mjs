// The dev config lines that docs/turning-on.md gives for turning a feature on ("Turning on for Cohort A"), read from the page
// itself, so the checks that use them check exactly what an operator is told to add, and the page cannot drift from what works.
// Each is a fenced json block straight after a marker line, `<!-- dev config: <what> -->`, holding what to add to
// wrangler.jsonc's env.dev: its "vars" join dev's vars, and any other key (a binding) is set beside them. A secret is never one
// of them: the page has it put with `wrangler secret put`, so it never reaches a file.
// A value the owner gives is written on the page in angle brackets; `withTurnOn` puts a sample of the right shape in its place.
//
// Used by scripts/one-origin-contract.mjs (a Worker started with the lines sends a sign-in code) and by
// .github/scripts/check-dev-deploys.test.mjs (the dev deploy check passes them).
import { readFileSync } from "node:fs";

const MARKED = /<!-- dev config: ([^>]+?) -->\n[ \t]*```json\n([\s\S]*?)\n[ \t]*```/g;

/// Samples for the owner's inputs, each of the shape the API reads: an address, a name, and two whole numbers of satang.
export const SAMPLES = Object.freeze({
  EMAIL_FROM_ADDRESS: "codes@example.com",
  EMAIL_FROM_NAME: "Manut AI",
  MODEL_SATANG_PER_USD: "3400",
  MODEL_DEFAULT_CAP_SATANG: "20000",
});

/// Every marked block on the page at `docPath`, in the page's order, as `{ what, lines }`.
export function turnOnBlocks(docPath) {
  const text = readFileSync(docPath, "utf8");
  return [...text.matchAll(MARKED)].map(([, what, block]) => ({ what, lines: JSON.parse(block) }));
}

/// `config`, a Wrangler config as plain JSON, with every block added to its dev environment and each placeholder filled from
/// `samples` by the var's name. A placeholder with no sample is an error, so a new input on the page needs a sample here.
export function withTurnOn(config, blocks, samples = SAMPLES) {
  const dev = { ...config.env.dev, vars: { ...config.env.dev.vars } };
  for (const { lines } of blocks) {
    for (const [key, value] of Object.entries(lines)) {
      if (key === "vars") Object.assign(dev.vars, value);
      else dev[key] = value;
    }
  }
  for (const [name, value] of Object.entries(dev.vars)) {
    if (typeof value !== "string" || !/^<.+>$/.test(value)) continue;
    if (!Object.hasOwn(samples, name)) {
      throw new Error(`docs/turning-on.md leaves ${name} to the owner, and scripts/turn-on-lines.mjs has no sample for it`);
    }
    dev.vars[name] = samples[name];
  }
  return { ...config, env: { ...config.env, dev } };
}
