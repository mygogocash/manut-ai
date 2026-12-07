// Buddy's model for a team on the connected runtime (item 238ib; the API's half is item 238i, `GET` and `POST /v1/chat/model`;
// docs/connected-writes.md, 7). The API answers the team's choice and the models its gateway prices, each price already in whole
// satang for a million tokens, so nothing here does money arithmetic: a price is only written out as baht by `@manut/format`, from
// integer satang (CLAUDE.md: never a float). A price is read only for the team's owner, since the route is the owner's and a
// helper's session is refused; what a model costs is the owner's money to know.
import { formatMoney } from "@manut/format";
import { isObj } from "../../lib/guards";
import type { ModelOptions } from "../../lib/protocol";

/** The team's model: `GET` answers the choice and the menu, `POST` with exactly `{ model }` changes it. */
export const CHAT_MODEL_PATH = "/v1/chat/model";

/** The one maker the menu lists under: the API picks among the models its gateway prices, so the menu groups them as Manut AI's. */
export const MODEL_PROVIDER = { slug: "manut", name: "Manut AI" } as const;

/** One model's price in whole satang for a million tokens read, and for a million tokens written. */
export interface ModelPrice {
  inputSatangPerMillion: number;
  outputSatangPerMillion: number;
}

/** What `GET /v1/chat/model` answered, kept only when every price is a whole, safe, non-negative number of satang. */
export interface ChatModelRead {
  model: string;
  models: { id: string; price: ModelPrice }[];
}

const wholeSatang = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** The API's answer, or null for one that is not whole: a price that cannot be read exactly is never shown or guessed at. */
export function decodeChatModel(json: unknown): ChatModelRead | null {
  if (!isObj(json) || typeof json.model !== "string" || !Array.isArray(json.models)) return null;
  const models: ChatModelRead["models"] = [];
  for (const m of json.models) {
    if (!isObj(m) || typeof m.id !== "string" || !m.id || !wholeSatang(m.inputSatangPerMillion) || !wholeSatang(m.outputSatangPerMillion)) return null;
    models.push({ id: m.id, price: { inputSatangPerMillion: m.inputSatangPerMillion, outputSatangPerMillion: m.outputSatangPerMillion } });
  }
  // The choice is one of the menu, as the API answers it; an answer whose choice is not listed would draw a menu with nothing ticked.
  return models.some((m) => m.id === json.model) ? { model: json.model, models } : null;
}

/** The chat box's menu for the read: one maker, the models in the API's order, each with its price. No reasoning levels, since the
 *  API calls the model with none. */
export function modelOptions(read: ChatModelRead): ModelOptions {
  return {
    providers: [{ slug: MODEL_PROVIDER.slug, name: MODEL_PROVIDER.name, models: read.models.map((m) => m.id) }],
    current: { model: read.model, provider: MODEL_PROVIDER.slug, reasoning: "" },
    reasoning_levels: [],
    prices: Object.fromEntries(read.models.map((m) => [m.id, m.price])),
  };
}

/** A price as the person reads it, in baht from whole satang (`฿0.04`, `฿7.20`). */
export function priceWords(price: ModelPrice): { input: string; output: string } {
  return { input: formatMoney(price.inputSatangPerMillion), output: formatMoney(price.outputSatangPerMillion) };
}
