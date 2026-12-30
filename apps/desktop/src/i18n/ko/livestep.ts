import type { livestep as en } from "../en/livestep";

export const livestep: Record<keyof typeof en, string> = {
  "livestep.kind.check_permissions": "권한을 확인하는 중",
  "livestep.kind.read_message": "고객 메시지를 읽는 중",
  "livestep.kind.read_facts": "확인된 정보를 읽는 중",
  "livestep.kind.read_payments": "기록된 결제를 읽는 중",
  "livestep.kind.read_style": "답변 스타일을 읽는 중",
  "livestep.kind.call_model": "초안을 준비하는 중",
  "livestep.kind.save_draft": "초안을 저장하는 중",
  "livestep.kind.save_made": "결과물에 저장하는 중",
  "livestep.kind.ask_approval": "승인을 요청하는 중",
  "livestep.kind.handoff": "{who}에게 넘기는 중",
  "livestep.kind.ask_member": "{who}에게 묻는 중",
  "livestep.kind.other": "단계를 진행하는 중",
  "livestep.part.waiting": "{who}이(가) {what}을(를) 마치면 시작합니다",
  "livestep.part.blocked": "{what}을(를) 마치지 못해 중단되었습니다",
  "livestep.part.stopped": "작업의 나머지 부분과 함께 중단되었습니다",
};
