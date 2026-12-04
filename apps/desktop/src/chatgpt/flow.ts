// The steps of the ChatGPT import (item 311), kept apart from the dialog so they can be tested without one: choose the file, read
// it (the look), see what it holds, import, done. Nothing is kept before the person presses Import on what the look found.
import type { ExportFail, ExportScan, ImportResult } from "./read";

export type ImportStep =
  | { at: "start"; fail?: ExportFail | { other: string } }
  | { at: "reading"; name: string; done: number; total: number }
  | { at: "found"; file: Blob; name: string; scan: ExportScan }
  | { at: "importing"; file: Blob; name: string; scan: ExportScan; done: number; total: number }
  | { at: "done"; result: ImportResult };

export type ImportEvent =
  | { type: "picked"; name: string }
  | { type: "progress"; done: number; total: number }
  | { type: "scanned"; file: Blob; name: string; scan: ExportScan }
  | { type: "import" }
  | { type: "imported"; result: ImportResult }
  | { type: "failed"; fail: ExportFail | { other: string } }
  | { type: "again" };

export const START: ImportStep = { at: "start" };

export function importReduce(s: ImportStep, e: ImportEvent): ImportStep {
  switch (e.type) {
    case "picked":
      return { at: "reading", name: e.name, done: 0, total: 0 };
    case "progress":
      return s.at === "reading" || s.at === "importing" ? { ...s, done: e.done, total: e.total } : s;
    case "scanned":
      return s.at === "reading" ? { at: "found", file: e.file, name: e.name, scan: e.scan } : s;
    case "import":
      return s.at === "found" && s.scan.chats > 0 ? { ...s, at: "importing", done: 0, total: 0 } : s;
    case "imported":
      return s.at === "importing" ? { at: "done", result: e.result } : s;
    case "failed":
      return { at: "start", fail: e.fail };
    case "again":
      return START;
  }
}

/** How far a read is, as a whole percentage, 0 before anything is known. */
export const percent = (done: number, total: number): number => (total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0);
