// Which plain sentence an approval card says (item 309), as data, so a paired phone can say the same one in its own words
// (item 309c, remote/project.ts `plain`). Types alone, with no imports: remote/project.ts is read by the web app's type
// check as well, and must not bring the card's dictionaries and store along.

/** Each is `card.plain.<says>` in the dictionaries, with the one name or count it holds. */
export type PlainSays =
  | { readonly says: "run" | "changeAny" | "deleteAny" | "readAny" | "fetch" }
  | { readonly says: "change" | "delete" | "read"; readonly file: string }
  | { readonly says: "changeN" | "deleteN" | "readN"; readonly n: number }
  | { readonly says: "tool"; readonly tool: string };

/** Which sentence the card says and the names it shows above its buttons. */
export interface PlainWords {
  readonly says: PlainSays;
  readonly files: string[];
}
