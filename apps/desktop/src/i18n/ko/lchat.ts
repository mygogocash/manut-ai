import type { lchat as en } from "../en/lchat";

export const lchat: Record<keyof typeof en, string> = {
  "lchat.group": "이 컴퓨터의 채팅",
  "lchat.deleteAll": "이 컴퓨터의 모든 채팅 삭제",
  "lchat.deleteAllHint": "이 컴퓨터에 저장된 모든 채팅 파일과 암호화 키를 삭제합니다. 되돌릴 수 없습니다.",
  "lchat.signOutNote": "로그아웃해도 이 컴퓨터에 저장된 채팅은 삭제되거나 숨겨지지 않습니다. 삭제하기 전까지 이 컴퓨터 계정에 남아 있습니다.",
  "lchat.contextNote": "저장된 채팅은 앱을 다시 열어도 유지되며 최근 메시지를 최대 100개(150 KB 이내)까지 문맥으로 함께 보내므로 본인 AI 키 사용량에 포함됩니다. 처음부터 시작하려면 새 채팅을 여세요.",
  "lchat.deleteBtn": "모든 채팅 삭제",
  "lchat.confirmTitle": "이 컴퓨터의 모든 채팅을 삭제할까요?",
  "lchat.confirmBody": "이 컴퓨터에 저장된 모든 채팅 파일과 암호화 키가 영구적으로 삭제됩니다.",
  "lchat.confirmYes": "모든 채팅 삭제",
  "lchat.confirmCancel": "채팅 유지",
  "lchat.deleting": "삭제 중…",
  "lchat.deleted": "이 컴퓨터의 모든 채팅을 삭제했습니다.",
  "lchat.deleteFailed": "이 컴퓨터의 채팅을 삭제할 수 없었습니다. 다시 시도하세요.",
};
