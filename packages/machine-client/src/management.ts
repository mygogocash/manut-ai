import type { Preference } from "@manut/remote-channel";
import type { Machines } from "./machines";

export interface UpdatePlanRow {
  id: string;
  name: string;
  current: string | null;
  newest: string | null;
  working: number;
  turns: { id: string; title: string }[];
  skip: "offline" | "manual" | "level" | "unsupported" | "current" | null;
}

/** The confirmation is a receipt of every target and every skipped machine before any authentication begins. */
export function updatePlan(machines: Machines): UpdatePlanRow[] {
  return machines.entries.map(({ id, remote }) => {
    const view = remote.view;
    const machine = view.phase === "paired" ? view.machine : null;
    const status = machine?.status;
    const newest = status?.update?.newest ?? null;
    return { id, name: status?.name ?? "", current: status?.version ?? null, newest,
      working: status?.working ?? 0, turns: status?.lanes?.map((l) => ({ ...l })) ?? [],
      skip: view.phase !== "paired" || view.link !== "live" ? "offline" : machines.preference(id) === "manual" ? "manual"
        : !machine?.grant.manage ? "level" : !remote.may("update") ? "unsupported" : !newest || newest === status?.version ? "current" : null };
  });
}

/** Only nonsensitive routing preferences persist here; status, names, sign-ins and reports never do. */
export function preferenceStore(storage: Pick<Storage, "getItem" | "setItem">) {
  return {
    read(id: string): Preference {
      try { const value = storage.getItem(`manut.machine.preference:${id}`); return ["prefer", "normal", "less", "manual"].includes(value ?? "") ? value as Preference : "normal"; }
      catch { return "normal"; }
    },
    write(id: string, value: Preference): void { try { storage.setItem(`manut.machine.preference:${id}`, value); } catch { /* The in-memory choice still applies for this window. */ } },
  };
}
