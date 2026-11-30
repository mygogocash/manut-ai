import type { second as en } from "../en/second";

export const second: Record<keyof typeof en, string> = {
  "second.loadingTitle": "화면을 준비하고 있어요",
  "second.loadingNote": "메인 창에서 보내 주는 중이에요. 잠시만 기다려 주세요.",
  "second.disconnectedTitle": "메인 창을 기다리고 있어요",
  "second.disconnectedNote": "지금은 이 창에서 메인 창에 연결할 수 없어요. 계속 시도하고, 연결되는 대로 화면을 다시 보여 드려요.",
  "second.failedTitle": "이 화면은 여기서 열 수 없어요",
  "second.failedNote": "이 창을 닫고 메인 창에서 다시 시도해 주세요.",
};
