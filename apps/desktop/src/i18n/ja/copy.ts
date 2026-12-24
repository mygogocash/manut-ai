import type { copy as en } from "../en/copy";

export const copy: Record<keyof typeof en, string> = {
  // session transcript: copy, diff, todo list, thinking, edit and resend
  "copy.copy": "コピー",
  "copy.done": "コピーしました",
  // Copy that the system blocked (item 324)
  "copy.failed": "テキストを選択してコピーしてください",
  "copy.code": "コード",
  "copy.wrap": "折り返し",
  "copy.unwrap": "折り返し解除",
};
