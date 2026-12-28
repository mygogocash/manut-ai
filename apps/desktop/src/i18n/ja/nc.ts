import type { nc as en } from "../en/nc";

export const nc: Record<keyof typeof en, string> = {
  // The new-chat screen (item 324)
  "nc.hi.morning": "おはようございます、{name}さん。",
  "nc.hi.afternoon": "こんにちは、{name}さん。",
  "nc.hi.evening": "こんばんは、{name}さん。",
  "nc.hi.morning0": "おはようございます。",
  "nc.hi.afternoon0": "こんにちは。",
  "nc.hi.evening0": "こんばんは。",
  "nc.make": "{kit} と作る",
  "nc.ph": "何をしましょうか？",
  "nc.who": "だれに送るか",
  "nc.to": "{name}へ",
  "nc.who.manut": "なんでも聞いてください",
  "nc.who.mac": "この Mac で、{agent} を使います",
  "nc.offline": "オフラインです。入力した内容は、つながるまでここに残ります。",
  "nc.starters": "はじめの一言",
  "nc.starter": "はじめの一言：{words}",
  "nc.offTitle": "あなたのチャットはオフになっています",
  "nc.offText": "チームとチャットできるよう {owner} に頼んでください。",
  "nc.theOwner": "オーナー",
};
