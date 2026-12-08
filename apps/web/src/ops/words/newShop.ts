import { ApiError } from "../../api";
import { errorText } from "./errors";
import { isAuthError, listOf, memberName } from "./helpers";

/// The console's new-shop form (NewShopForm.tsx): a shop's name, its owner's name, and the shop template it starts from.
/// A template's own words are the API's; these say what it sets up.
export const newShopWords = {
  button: "New workspace",
  title: "New workspace",
  nameLabel: "Workspace's name",
  ownerLabel: "Owner's name",
  templateLabel: "Start from a template",
  noTemplate: "No template",
  noTemplateHelp: "Every team member on, no routines and no first-week questions.",
  templatesUnavailable: "The API could not list the templates, so the workspace can only start without one. Try again later.",
  summaryLabel: (template: string) => `What ${template} sets up`,
  teamLine: (team: string[]) => `Turns on ${listOf(team.map(memberName))}. Manut is always on.`,
  routinesNote: "Each starts paused until the owner turns it on, so nothing runs by surprise. A run only ever drafts.",
  routineLine: (routine: { when: string; does: string; asksFirst: boolean }) =>
    `${routine.when}: ${routine.does}${routine.asksFirst ? ". Asks first." : ""}`,
  questionsLine: (count: number, owner: string) =>
    `${count} questions for Manut to ask ${owner || "the owner"} in the first week.`,
  create: "Create workspace",
  creating: "Creating",
  cancel: "Cancel",
  anotherKey: "Enter another key",
};

/// Why a shop was not made. Nothing is made when the API refuses.
export function newShopErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "unknown_template":
        return "The API does not know that template. Reload the page and choose again. No workspace was made.";
      case "invalid_request":
      case "invalid_body":
        return "Enter the workspace's name and its owner's name, each up to 200 characters. No workspace was made.";
      case "shop_unavailable":
        return "The API could not make the workspace. No workspace was made; try again.";
    }
  }
  return errorText(error);
}
