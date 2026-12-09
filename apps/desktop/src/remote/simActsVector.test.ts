// The shell answers a paired phone's `sim_power` itself since item 206i (src-tauri/src/remote_sim_acts.rs), and binds its
// passkey challenge to the option id the phone signs. This test is what keeps the shell's copy of that id, and of the
// simulator ids a phone may name, the same as `@manut/remote-channel`'s `answerOption` and machine-client's `SIM_ID`: it
// fails when `remote_sim_acts_vector.json` differs from what they give, and `UPDATE_SIM_ACTS_VECTOR=1` writes the file again
// (then run the Rust tests, which read it).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PREVIEW_ID, SIM_ACTIONS, SIM_ID } from "@manut/machine-client";
import { answerOption } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";

const FILE = fileURLToPath(new URL("../../src-tauri/src/remote_sim_acts_vector.json", import.meta.url));

const SIMULATORS = ["android:Pixel_8_API_35", "ios:0A1B2C3D-0000-4000-8000-00000000ABCD", "android:a", `android:${"a".repeat(100)}`];
const IDS = [
  ...SIMULATORS,
  `android:${"a".repeat(101)}`,
  "android:",
  "android:-wipe-data",
  "android:R58M1234567 ; id",
  "android:Pixel 8",
  "ios:booted",
  "ios:0a1b2c3d-0000-4000-8000-00000000abcd",
  "ios:0A1B2C3D-0000-4000-8000-00000000ABC",
  "Pixel_8_API_35",
  "",
];

// Since item 206j the shell answers a simulator's view too, and binds a challenge for its opening, Take control, a tap or
// typing to `answerOption(JSON.stringify([name, payload]))` as the phone builds it. A tap's place is two numbers, which the
// shell writes as JavaScript does (`js_number` in remote_sim_acts/views.rs), so the numbers are here too.
// The shell names a view as a UUID of version 8 and a frame as one of version 4 (`uuid` in remote_sim_acts/views.rs), from
// sixteen random bytes; these are what it makes of 0123456789abcdef0123456789abcdef, which its tests check. The phone takes
// only a UUID as a view's or a frame's id (`PREVIEW_ID`), so the file records that it takes these, and none of the others.
const VIEW = "01234567-89ab-8def-8123-456789abcdef";
const FRAME = "01234567-89ab-4def-8123-456789abcdef";
const VIEW_IDS = [VIEW, FRAME, "sim-0123456789abcdef0123456789abcdef", "0123456789abcdef0123456789abcdef", "01234567-89ab-8def-8123-456789abcde"];
const VIEWS: [string, Record<string, unknown>][] = [
  ["view_open", { simulator: "android:Pixel_8_API_35" }],
  ["view_open", { simulator: "ios:0A1B2C3D-0000-4000-8000-00000000ABCD" }],
  ["view_close", { view: VIEW }],
  ["view_input", { view: VIEW, action: { kind: "control", held: true } }],
  ["view_input", { view: VIEW, action: { kind: "control", held: false } }],
  ["view_input", { view: VIEW, action: { kind: "picture", frame: null, offset: 0 } }],
  ["view_input", { view: VIEW, action: { kind: "picture", frame: FRAME, offset: 65536 } }],
  ["view_input", { view: VIEW, action: { kind: "text", text: "hello \"there\" \\ \u0001 \u2028 ก" } }],
  ...[0, 0.5, 0.25, 0.1, 1 / 3, 0.000001, 0.0000001, 0.00000123, 0.123456789012345, 0.9999999999999999, 5e-324, 0.1 + 0.2]
    .map((x): [string, Record<string, unknown>] => ["view_input", { view: VIEW, action: { kind: "click", x, y: 1 - x === 1 ? 0.5 : 1 - x } }]),
];
const NUMBERS = [0, 0.5, 0.1, 1 / 3, 0.00001, 0.000001, 0.0000001, 0.00000123, 1e-21, 0.123456789012345, 0.9999999999999999, 5e-324, 0.1 + 0.2, 1.5, 123456, 1e21, 1.5e22];

async function vector(): Promise<string> {
  const options = [];
  // Built field by field in the order serve.ts builds a `sim_power`'s payload, which is the order the phone signs.
  for (const simulator of SIMULATORS) for (const action of SIM_ACTIONS) {
    options.push({ simulator, action, option: await answerOption(JSON.stringify(["sim_power", { simulator, action }])) });
  }
  const ids = IDS.map((id) => ({ id, ok: SIM_ID.test(id) }));
  const views = [];
  for (const [name, payload] of VIEWS) {
    views.push({ message: JSON.stringify({ t: name, id: 1, ...payload }), option: await answerOption(JSON.stringify([name, payload])) });
  }
  const numbers = NUMBERS.map((value) => ({ value, text: String(value) }));
  const viewIds = VIEW_IDS.map((id) => ({ id, ok: PREVIEW_ID.test(id) }));
  return `${JSON.stringify({ options, ids, views, numbers, viewIds }, null, 2)}\n`;
}

describe("the shell's copy of a simulator act's binding", () => {
  it("is the option id answerOption gives and the ids SIM_ID takes", async () => {
    const want = await vector();
    if (process.env.UPDATE_SIM_ACTS_VECTOR === "1") writeFileSync(FILE, want);
    expect(readFileSync(FILE, "utf8")).toBe(want);
  });
});
