import type { mpow as en } from "../en/mpow";

export const mpow: Record<keyof typeof en, string> = {
  "mpow.read.route_work": "{name} 可以把工作交给合适的成员。",
  "mpow.read.read_orders": "{name} 可以查看订单。",
  "mpow.read.order_status": "{name} 可以查询订单状态。",
  "mpow.read.draft_posts": "{name} 可以起草帖子。",
  "mpow.read.read_payments": "{name} 可以查看付款。",
  "mpow.read.check_slips": "{name} 可以核对转账凭证。",
  "mpow.read.draft_books": "{name} 可以起草账目。",

  "mpow.ask.reply_customers": "{name} 在回复顾客前会先问你。",
  "mpow.ask.place_orders": "{name} 在下订单前会先问你。",
  "mpow.ask.change_orders": "{name} 在修改订单前会先问你。",
  "mpow.ask.publish_posts": "{name} 在发布帖子前会先问你。",
  "mpow.ask.confirm_payment": "{name} 在确认付款前会先问你。",
  "mpow.ask.send_books": "{name} 在发送账目前会先问你。",
  "mpow.ask.ask_refund": "{name} 在申请退款前会先问你。",
  "mpow.ask.append_books": "{name} 在把一个月的账目添加到你的表格前会先问你。",
  "mpow.ask.run_command": "{name} 在你的电脑上运行命令前会先问你。",

  "mpow.never.reply_customers": "{name} 绝不回复顾客。",
  "mpow.never.place_orders": "{name} 绝不下订单。",
  "mpow.never.change_orders": "{name} 绝不修改订单。",
  "mpow.never.publish_posts": "{name} 绝不发布帖子。",
  "mpow.never.confirm_payment": "{name} 绝不确认付款。",
  "mpow.never.send_books": "{name} 绝不发送账目。",
  "mpow.never.ask_refund": "{name} 绝不申请退款。",
  "mpow.never.append_books": "{name} 绝不把一个月的账目添加到你的表格。",
  "mpow.never.run_command": "{name} 绝不在你的电脑上运行命令。",

  "mpow.groupLabel": "{name} 的 {power}",
  "mpow.writesNote": "把 {name} 发送、发布、付款或删除的事项设为“不做”后，它既不会执行也不会问你。改回“先询问”即可恢复。",
  "mpow.readsNote": "读取操作会自动进行，这里没有开关。",
  "mpow.changedAsk": "{name} 现在会在执行“{power}”前先问你。",
  "mpow.changedNever": "{name} 现在绝不会执行“{power}”。",
};
