import type { local as en } from "../en/local";
export const local: Record<keyof typeof en, string> = {
  "local.title": "로컬 네트워크로 이 머신에 연결",
  "local.off": "꺼짐. 이 네트워크에 열려 있는 연결 통로가 없습니다.",
  "local.starting": "이 네트워크에 연결 통로를 여는 중입니다.",
  "local.on": "켜짐. 페어링한 데스크톱이 {addresses}에서 이 머신에 연결할 수 있습니다.",
  "local.failed": "열지 못했습니다. 이 머신에 사설 네트워크 주소가 있는지 확인한 후 다시 시도하세요.",
  "local.consent.title": "이 네트워크에 연결 통로를 열까요?",
  "local.consent.network": "이 네트워크에 있는 누구나 이 머신에 연결을 시도할 수 있습니다. 페어링한 기기에만 응답합니다. 고객이 사용하는 Wi-Fi에서는 켜지 마세요.",
  "local.consent.boundary": "이 연결은 Manut AI 데스크톱 앱만 사용하며 웹 페이지는 사용하지 않습니다. 페어링, 기기별 권한, 답변마다 필요한 키는 릴레이를 쓸 때와 같습니다. 이 머신은 네트워크에 알려지지 않으며, 끄면 모든 연결이 닫힙니다. 같은 네트워크의 머신에는 Tailscale을 권장합니다.",
  "local.consent.cancel": "취소",
  "local.consent.accept": "동의하고 켜기",
};
