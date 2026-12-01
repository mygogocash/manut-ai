// Every suite shares a replay convention. fast-check's failure includes the seed, shrink path and counterexample;
// target that test with Vitest's -t and set PROPERTY_SEED and PROPERTY_PATH to replay it.
declare global {
  var __MANUT_PROPERTY_ENV__: Record<string, string | undefined> | undefined;
}

// workerd has no host process environment. Its test-only Vite config substitutes these three knobs explicitly.
const env = globalThis.__MANUT_PROPERTY_ENV__ ?? (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;

export const propertyOptions = {
  seed: Number(env?.PROPERTY_SEED ?? 178),
  numRuns: env?.PROPERTY_DEEP === "1" ? 5_000 : 200,
  ...(env?.PROPERTY_PATH ? { path: env.PROPERTY_PATH } : {}),
};
