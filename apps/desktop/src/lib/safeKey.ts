// Prototype-pollution and prototype-chain lookup guards for plain-object dictionaries hydrated from JSON or keyed by
// untrusted identifiers. Rejecting `__proto__`, `constructor`, and `prototype` stops prototype mutation on writes, while
// `ownOf` stops lookups like `"toString"` from returning `Object.prototype` methods.
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** True when `key` is a non-empty own-property name that cannot mutate or shadow `Object.prototype`. */
export const isSafeKey = (key: string): boolean => key.length > 0 && !FORBIDDEN_KEYS.has(key);

/** Returns the own value for `key` on `record`, or `undefined` when `key` is absent or forbidden, without walking the prototype chain. */
export const ownOf = <V>(record: Readonly<Record<string, V>>, key: string): V | undefined =>
  isSafeKey(key) && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
