import type { folderPerm as en } from "../en/folderPerm";

export const folderPerm: Record<keyof typeof en, string> = {
  "folderPerm.body": "macOS가 Manut AI의 {folder} 폴더 접근을 허용하지 않았습니다. 시스템 설정의 '파일 및 폴더'에서 켠 다음 다시 시도하세요.",
  "folderPerm.open": "시스템 설정 열기",
  "folderPerm.failed": "여기서는 시스템 설정을 열 수 없습니다. 직접 열어 '개인정보 보호 및 보안'을 확인하세요.",
};
