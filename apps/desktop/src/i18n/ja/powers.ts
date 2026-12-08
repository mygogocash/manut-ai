import type { powers as en } from "../en/powers";

export const powers: Record<keyof typeof en, string> = {
  // メンバーの権限を「しない」に、そして「先に確認」に戻す(項目 237m): 設定のメンバーのページと、メンバーの言葉
  "powers.title": "{name}ができること",
  "powers.never": "しない",
  "powers.why": "{name}が送る・投稿する・支払うことを「しない」にすると、それをせず、確認もしません。「先に確認」で元に戻せます。読み取りは「許可」のままで、お金と投稿は「許可」にできません。",
  "powers.reading": "このメンバーができることを読み込んでいます…",
  "powers.readFailed": "{name}ができることを読み込めませんでした。",
  "powers.readAgain": "もう一度試す",
  "powers.notChanged": "変更できませんでした。元のままです。",
  "powers.unsure": "変更されたか確認できませんでした。もう一度試して、今の状態を確かめてください。",
  "powers.notSaved": "このコンピューターに保存できませんでした。何も変わっていません。",
  "powers.notOffered": "この項目にはその答えを選べません。",
  "powers.notOwner": "メンバーができることを選べるのはオーナーだけです。",
  "powers.saidNever": "「{power}」は私には「しない」に設定されているので、確認せず、何もしませんでした。設定の私のページで「先に確認」に戻せます。",
  "powers.saidNeverAny": "それは私には「しない」に設定されているので、確認せず、何もしませんでした。",
  "powers.withdrawn": "取り下げました: 今は「しない」に設定されています。",
};
