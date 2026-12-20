import type { diff as en } from "../en/diff";

export const diff: Record<keyof typeof en, string> = {
  "diff.new": "新規",
  "diff.deleted": "削除",
  "diff.more": "あと{n}行",
  "diff.renamed": "{from} から名前を変更",
  "diff.binary": "バイナリファイルのため、表示する行はありません。",
  "diff.tooLarge": "大きすぎて表示できません。",
  "diff.leftOut": "表示していません。この一覧がすでに長いためです。",
  "diff.lineAdded": "追加",
  "diff.lineRemoved": "削除",
  "diff.changedFiles": "変更されたファイル",
  "diff.mark.add": "追加",
  "diff.mark.update": "変更",
  "diff.mark.delete": "削除",
};
