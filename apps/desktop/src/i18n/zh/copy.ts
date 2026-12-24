import type { copy as en } from "../en/copy";

export const copy: Record<keyof typeof en, string> = {
  // session transcript: copy, diff, todo list, thinking, edit and resend
  "copy.copy": "复制",
  "copy.done": "已复制",
  // Copy that the system blocked (item 324)
  "copy.failed": "请选中文字后复制",
  "copy.code": "代码",
  "copy.wrap": "换行",
  "copy.unwrap": "取消换行",
};
