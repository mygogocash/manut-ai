// The shell answers a paired phone's `sim_power` itself since item 206i (src-tauri/src/remote_sim_acts.rs), and binds its
// passkey challenge to the option id the phone signs. This test is what keeps the shell's copy of that id, and of the
// simulator ids a phone may name, the same as `@manut/remote-channel`'s `answerOption` and machine-client's `SIM_ID`: it
// fails when `remote_sim_acts_vector.json` differs from what they give, and `UPDATE_SIM_ACTS_VECTOR=1` writes the file again
// (then run the Rust tests, which read it).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SIM_ACTIONS, SIM_ID } from "@manut/machine-client";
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

async function vector(): Promise<string> {
  const options = [];
  // Built field by field in the order serve.ts builds a `sim_power`'s payload, which is the order the phone signs.
  for (const simulator of SIMULATORS) for (const action of SIM_ACTIONS) {
    options.push({ simulator, action, option: await answerOption(JSON.stringify(["sim_power", { simulator, action }])) });
  }
  const ids = IDS.map((id) => ({ id, ok: SIM_ID.test(id) }));
  return `${JSON.stringify({ options, ids }, null, 2)}\n`;
}

describe("the shell's copy of a simulator act's binding", () => {
  it("is the option id answerOption gives and the ids SIM_ID takes", async () => {
    const want = await vector();
    if (process.env.UPDATE_SIM_ACTS_VECTOR === "1") writeFileSync(FILE, want);
    expect(readFileSync(FILE, "utf8")).toBe(want);
  });
});
