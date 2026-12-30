import type { mpow as en } from "../en/mpow";

export const mpow: Record<keyof typeof en, string> = {
  "mpow.read.route_work": "{name}은(는) 작업을 알맞은 멤버에게 맡길 수 있어요.",
  "mpow.read.read_orders": "{name}은(는) 주문을 읽을 수 있어요.",
  "mpow.read.order_status": "{name}은(는) 주문 상태를 확인할 수 있어요.",
  "mpow.read.draft_posts": "{name}은(는) 게시물 초안을 쓸 수 있어요.",
  "mpow.read.read_payments": "{name}은(는) 결제 내역을 읽을 수 있어요.",
  "mpow.read.check_slips": "{name}은(는) 입금 슬립을 확인할 수 있어요.",
  "mpow.read.draft_books": "{name}은(는) 장부 초안을 쓸 수 있어요.",

  "mpow.ask.reply_customers": "{name}은(는) 고객에게 답장하기 전에 먼저 물어봐요.",
  "mpow.ask.place_orders": "{name}은(는) 주문하기 전에 먼저 물어봐요.",
  "mpow.ask.change_orders": "{name}은(는) 주문을 변경하기 전에 먼저 물어봐요.",
  "mpow.ask.publish_posts": "{name}은(는) 게시물을 올리기 전에 먼저 물어봐요.",
  "mpow.ask.confirm_payment": "{name}은(는) 결제를 확인하기 전에 먼저 물어봐요.",
  "mpow.ask.send_books": "{name}은(는) 장부를 보내기 전에 먼저 물어봐요.",
  "mpow.ask.ask_refund": "{name}은(는) 환불을 요청하기 전에 먼저 물어봐요.",
  "mpow.ask.append_books": "{name}은(는) 한 달 치 장부를 시트에 추가하기 전에 먼저 물어봐요.",
  "mpow.ask.run_command": "{name}은(는) 내 컴퓨터에서 명령을 실행하기 전에 먼저 물어봐요.",

  "mpow.never.reply_customers": "{name}은(는) 고객에게 답장하지 않아요.",
  "mpow.never.place_orders": "{name}은(는) 주문하지 않아요.",
  "mpow.never.change_orders": "{name}은(는) 주문을 변경하지 않아요.",
  "mpow.never.publish_posts": "{name}은(는) 게시물을 올리지 않아요.",
  "mpow.never.confirm_payment": "{name}은(는) 결제를 확인하지 않아요.",
  "mpow.never.send_books": "{name}은(는) 장부를 보내지 않아요.",
  "mpow.never.ask_refund": "{name}은(는) 환불을 요청하지 않아요.",
  "mpow.never.append_books": "{name}은(는) 한 달 치 장부를 시트에 추가하지 않아요.",
  "mpow.never.run_command": "{name}은(는) 내 컴퓨터에서 명령을 실행하지 않아요.",

  "mpow.groupLabel": "{name}의 {power}",
  "mpow.writesNote": "{name}이(가) 보내거나 올리거나 결제하거나 삭제하는 일을 \"안 함\"으로 두면 실행하지도 물어보지도 않아요. \"먼저 묻기\"로 돌리면 다시 물어봐요.",
  "mpow.readsNote": "읽기는 스스로 진행되며 여기에는 바꿀 스위치가 없어요.",
  "mpow.changedAsk": "{name}은(는) 이제 {power} 전에 먼저 물어봐요.",
  "mpow.changedNever": "{name}은(는) 이제 {power}을(를) 하지 않아요.",
};
