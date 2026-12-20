// Reads matrix.csv for the two tools beside it (build-tables.mjs and check.mjs), so both see the same rows and neither
// needs a dependency. It is a small RFC 4180 reader: every field may be quoted, a doubled quote is one quote, and a
// quoted field may hold a comma or a line break.
import { readFileSync } from "node:fs";

// The columns, in order. The README says what each holds; a change here is a change to both tools and to the file.
export const COLUMNS = [
  "id", "group", "surface", "component", "source", "used_today", "states_covered", "states_lacking", "focus_keyboard",
  "thai_input", "screen_reader", "touch", "test_owner", "decision", "decision_detail", "existing_owner", "evidence",
];
// The three answers #1109 allows for each control or surface.
export const DECISIONS = ["reuse as is", "extend the shared component", "named gap"];

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let open = false; // The current field has a character or an opening quote, so an empty last field still counts.
  for (let at = 0; at < text.length; at += 1) {
    const ch = text[at];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[at + 1] === '"') { field += '"'; at += 1; } else quoted = false;
    } else if (ch === '"') { quoted = true; open = true; }
    else if (ch === ",") { row.push(field); field = ""; open = false; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[at + 1] === "\n") at += 1;
      if (open || row.length > 0) { row.push(field); rows.push(row); }
      row = []; field = ""; open = false;
    } else { field += ch; open = true; }
  }
  if (quoted) throw new Error("matrix.csv ends inside a quoted field");
  if (open || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

/** Returns the rows as objects keyed by column, after refusing a file that is not shaped as the README says. */
export function readMatrix(path) {
  const rows = parseCsv(readFileSync(path, "utf8"));
  const [header, ...body] = rows;
  if (!header || header.join(",") !== COLUMNS.join(",")) throw new Error(`matrix.csv header is not the ${COLUMNS.length} expected columns`);
  const seen = new Set();
  return body.map((cells, index) => {
    const line = index + 2;
    if (cells.length !== COLUMNS.length) throw new Error(`matrix.csv line ${line} has ${cells.length} cells, not ${COLUMNS.length}`);
    const record = Object.fromEntries(COLUMNS.map((name, at) => [name, cells[at]]));
    if (!/^R\d{2}$/.test(record.id)) throw new Error(`matrix.csv line ${line}: id ${record.id} is not R and two digits`);
    if (seen.has(record.id)) throw new Error(`matrix.csv line ${line}: id ${record.id} is repeated`);
    seen.add(record.id);
    if (!DECISIONS.includes(record.decision)) throw new Error(`matrix.csv line ${line}: decision '${record.decision}' is not one of ${DECISIONS.join(", ")}`);
    for (const name of COLUMNS) if (record[name].trim() === "") throw new Error(`matrix.csv line ${line}: ${name} is empty; say 'Not applicable' or why it is missing`);
    return record;
  });
}
