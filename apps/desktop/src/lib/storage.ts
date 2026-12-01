// Preference reads and writes share the same fallback when browser storage is absent or blocked.

/** Read one preference, treating unavailable storage as a missing value. */
export function readStorage(key: string): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Save one preference when storage permits it. */
export function writeStorage(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* no storage */
  }
}
