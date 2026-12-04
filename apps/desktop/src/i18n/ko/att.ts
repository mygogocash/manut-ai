import type { att as en } from "../en/att";

export const att: Record<keyof typeof en, string> = {
  "att.attach": "첨부",
  "att.addFiles": "사진 및 파일 추가",
  "att.plugins": "기술과 도구",
  "att.pluginsLoading": "플러그인 불러오는 중…",
  "att.pluginsManage": "플러그인 관리",
  "att.pluginsNone": "플러그인이 없어요 · 추가하기",
  "att.usePlugin": "{plugin} 사용: ",
  "att.removeOf": "{name} 빼기",
  "att.already": "이미 첨부되어 있어요",
  "att.chipOf": "파일, {name}, {note}, 빼기",
  "att.drop": "놓으면 첨부",
  "att.tooMany": "{n}개 초과",
  "att.tooBig": "100 MB 초과",
  "att.failed": "{name} 첨부 실패 · {error}",
  "att.readFailed": "파일을 읽지 못했어요",
};
