import type { given as en } from "../en/given";

export const given: Record<keyof typeof en, string> = {
  "given.to": "{lead}이(가) 이 일을 {who}에게 맡겼어요",
  "given.working": "{who}이(가) 작업 중이에요",
  "given.asks": "{who}이(가) 답을 기다리고 있어요",
  "given.drafted": "{who}의 초안이 준비됐어요",
  "given.done": "{who}의 작업이 끝났어요",
  "given.failed": "{who}이(가) 이 일을 끝내지 못했어요",
  "given.unconfirmed": "보내졌는지 확인하지 못했어요",
  "given.stopped": "멈췄어요. 보낸 것은 없어요",
  "given.lost": "지금은 {who}이(가) 무엇을 하고 있는지 볼 수 없어요",
  "given.pruned": "30일이 지난 작업 기록은 더 이상 보관되지 않아요",
  "given.why": "이유 보기",
};
