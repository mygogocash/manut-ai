// Prototype-pollution and prototype-chain lookup guards for plain-object dictionaries hydrated from JSON or keyed by
// untrusted identifiers. Rejecting `__proto__` stops prototype mutation on plain-object writes while still allowing
// legitimate bot profiles named `prototype` or `constructor`, and `ownOf` stops unpopulated lookups like `"toString"`
// or `"constructor"` from returning `Object.prototype` methods.

/** True when `key` is a non-empty own-property name that cannot mutate an object's prototype via plain-object assignment. */
export const isSafeKey = (key: string): boolean => key.length > 0 && key !== "__proto__";

/** Returns the own value for `key` on `record`, or `undefined` when `key` is absent or `__proto__`, without walking `Object.prototype`. */
export const ownOf = <V>(record: Readonly<Record<string, V>>, key: string): V | undefined =>
  isSafeKey(key) && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
