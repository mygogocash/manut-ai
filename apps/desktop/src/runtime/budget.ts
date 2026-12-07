// What the side menu's budget pill asks of a runtime (item 247b): the AI spend this month of the workspace the switcher shows,
// against its cap (docs/pilot-api.md, "The shop's AI budget": `GET /v1/budget`). Like the consent ops (consent.ts) the shape
// lives here, beside the runtime, and `OpMap` in lib/protocol.ts extends it, so a runtime that does not answer it does not
// compile.
//
// The rules are the API's (apps/api/src/shop-budget.ts): the owner reads it, and a helper only when the owner lets them see
// sales, the AI budget and the plan; anyone else is refused `owner_only`. This build reads it only at a shop the person owns,
// since it is not told a helper's grants (runtime/http/budget.ts). Every figure is whole satang, read strictly, so the
// pill shows the API's numbers or nothing, never a guess. Practice spends nothing and has no budget to show.

/** A workspace's AI spend and cap this Bangkok month, all integer satang. */
export interface ShopBudget {
  /** the workspace it is of, as the switcher names it */
  shop: string;
  /** the Bangkok month it is of, "2026-12" */
  month: string;
  spentSatang: number;
  capSatang: number;
}

export interface BudgetOps {
  /** The budget of the workspace the switcher shows. Refused `no_shop` while the person is in none, `owner_only` at a shop they
   *  help at, and `no_budget` where the runtime keeps none (Practice), each with nothing sent. */
  "budget.read": { params: Record<string, never>; result: ShopBudget };
}
