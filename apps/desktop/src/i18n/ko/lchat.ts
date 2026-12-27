import type { lchat as en } from "../en/lchat";

export const lchat: Record<keyof typeof en, string> = {
  "lchat.group": "이 컴퓨터의 채팅",
  "lchat.deleteAll": "이 컴퓨터의 모든 채팅 삭제",
  "lchat.deleteAllHint": "이 컴퓨터에 저장된 모든 채팅 파일과 암호화 키를 삭제합니다. 되돌릴 수 없습니다.",
  "lchat.deleteBtn": "모든 채팅 삭제",
  "lchat.confirmTitle": "이 컴퓨터의 모든 채팅을 삭제할까요?",
  "lchat.confirmBody": "이 컴퓨터에 저장된 모든 채팅 파일과 암호화 키가 영구적으로 삭제됩니다.",
  "lchat.confirmYes": "모든 채팅 삭제",
  "lchat.confirmCancel": "채팅 유지",
  "lchat.deleting": "삭제 중…",
  "lchat.deleted": "이 컴퓨터의 모든 채팅을 삭제했습니다.",
  "lchat.deleteFailed": "이 컴퓨터의 채팅을 삭제할 수 없었습니다. 다시 시도하세요.",
};
