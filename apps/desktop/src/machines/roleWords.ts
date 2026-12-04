// What a machine is kept for, in words (item 278f, docs/multi-machine.md part 14), for New thread's list of machines and the machines page.
import type { RoleView } from "@manut/machine-client";
import { t } from "../i18n";

/** The role in a person's words, or null for Anything, which says nothing: it is how every machine works until someone chooses. A role that names projects
 *  says them by the names the machine lists now, and says so plainly when none is listed, or when this connection may not read which they are. */
export function roleWords(role: RoleView): string | null {
  if (role.kind === "any") return null;
  if (role.kind === "named") return t("machines.role.named");
  return role.names.length > 0 ? t("machines.role.projects", { names: role.names.join(", ") }) : t("machines.role.projectsNone");
}
