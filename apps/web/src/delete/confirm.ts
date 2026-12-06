/// The deletion page's one gate, outside React so it is tested on its own: the shop's name, typed, before Delete forever turns
/// on (docs/design/redesign/flows/weblinks.md, "Confirm a delete from a link"). It is a pause in front of the one decision the
/// page already sends, never a second way to delete: the same call settles the request once, through the same rules.

/// Whether `typed` is the shop's name. The match is exact, "ignoring spaces at the ends but nothing else": the case, the inner
/// spaces and every mark must be the same. Both sides are put in one Unicode form first, because a keyboard and a database
/// can write the same Thai or accented name as different code points that look the same. A shop with no name to type has
/// nothing to ask for, so the gate is open.
export function namesMatch(typed: string, shopName: string): boolean {
  const want = shopName.normalize("NFC").trim();
  if (want === "") return true;
  return typed.normalize("NFC").trim() === want;
}
