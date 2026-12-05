// The levels a workflow's file may name for its lane (item 273), kept in a module of their own so the saved sessions' reader
// (app/resume.ts) checks a level read back from storage against the very list the file's reader uses, without taking in the
// file's other checks.
import type { KitLevel } from "@manut/member-grants";

/** The dial's levels a workflow may name: every one but the top, which pushes and deletes alone. Lowest first. */
export const WORKFLOW_LEVELS = ["asks_every_time", "edits_alone", "edits_and_safe_commands"] as const satisfies readonly KitLevel[];
export type WorkflowLevel = (typeof WORKFLOW_LEVELS)[number];

/** Whether `v` is a level a workflow may name; anything else, the top level included, is not. */
export const isWorkflowLevel = (v: unknown): v is WorkflowLevel => (WORKFLOW_LEVELS as readonly unknown[]).includes(v);
