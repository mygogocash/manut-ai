import type { copy as en } from "../en/copy";

export const copy: Record<keyof typeof en, string> = {
  // session transcript: copy, diff, todo list, thinking, edit and resend
  "copy.copy": "복사",
  "copy.done": "복사됨",
  // Copy that the system blocked (item 324)
  "copy.failed": "텍스트를 선택해서 복사하세요",
  "copy.code": "코드",
  "copy.wrap": "줄바꿈",
  "copy.unwrap": "줄바꿈 끄기",
};
