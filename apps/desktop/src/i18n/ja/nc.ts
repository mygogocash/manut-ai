import type { nc as en } from "../en/nc";

export const nc: Record<keyof typeof en, string> = {
  // The new-chat screen (item 324)
  "nc.hi.morning": "おはようございます、{name}さん。",
  "nc.hi.afternoon": "こんにちは、{name}さん。",
  "nc.hi.evening": "こんばんは、{name}さん。",
  "nc.hi.morning0": "おはようございます。",
  "nc.hi.afternoon0": "こんにちは。",
  "nc.hi.evening0": "こんばんは。",
  "nc.strip": "このチャットの用途",
  "nc.chat": "チャット",
  "nc.make": "{kit} と作る",
  "nc.needsNet": "接続が必要です",
  "nc.troubleWait": "Manut AI の回復を待っています",
  "nc.offline": "オフラインです。入力した内容は、つながるまでここに残ります。",
  "nc.ph.chat": "{name} に何でも聞いてください",
  "nc.ph.make": "{kit} に何を作ってもらいますか？",
  "nc.starters": "はじめの一言",
  "nc.starter": "はじめの一言：{words}",
  "nc.offTitle": "あなたのチャットはオフになっています",
  "nc.offText": "チームとチャットできるよう {owner} に頼んでください。",
  "nc.theOwner": "オーナー",
};
