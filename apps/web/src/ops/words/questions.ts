import { MAX_TEXT } from "@manut/shop-memory";
import { ApiError } from "../../api";
import { errorText } from "./errors";
import { isAuthError } from "./helpers";
import { memoryWords } from "./memory";

/// A shop's first week (QuestionsTab.tsx): what Buddy asks its owner, and each answer as the team now knows it.
export const questionsWords = {
  tab: "First week",
  intro: (owner: string, template: string | null) =>
    `${template ? `Made from the ${template} template. ` : ""}Ask ${owner} these in the first week, so what the team knows comes from ${owner}. Write each answer as a sentence that stands on its own: it becomes a fact ${owner} said, on the Memory page, where it can be corrected or forgotten.`,
  listLabel: "First-week questions",
  none: "This workspace was not made from a template, so there are no first-week questions.",
  answered: "Answered",
  /// Beside "Answered" when the team keeps the answer's fact but does not use it (item 378). The console does not hold its words
  /// (`withoutNotUsedAnswerWords`); the reason is said under it in the Memory page's words.
  answeredNotUsed: "Kept, not used. Its words are not shown in this console.",
  forgotten: (owner: string) => `Answered, then forgotten at ${owner}'s word. The team no longer knows it.`,
  answerLabel: (owner: string) => `${owner}'s answer`,
  answerHelp: (n: number) =>
    `${n.toLocaleString("en-US")} of ${MAX_TEXT} characters. The team uses it as soon as you save it.`,
  save: "Save answer",
  saving: "Saving",
  loading: "Loading the first-week questions",
  unavailable: "The API could not read this workspace's questions. Try again.",
  tryAgain: "Try again",
};

/// Why an answer was not kept. Nothing is kept when the API refuses.
export function questionErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "already_answered":
        return "Already answered. To change the answer, correct its fact on the Memory page.";
      case "already_known":
        return "The team already knows exactly this. Nothing new was saved.";
      case "invalid_text":
        return `Write 1 to ${MAX_TEXT} characters.`;
      // An answer becomes a fact, and memory never keeps these (item 364).
      case "looks_like_password":
        return memoryWords.looksLikePassword;
      case "looks_like_card_number":
        return memoryWords.looksLikeCardNumber;
      case "looks_like_id_number":
        return memoryWords.looksLikeIdNumber;
      case "full":
        return memoryWords.full;
      case "not_found":
        return "This question is no longer on the workspace. Refresh the page.";
      case "questions_unavailable":
        return "The API could not save the answer. Nothing was saved; try again.";
    }
  }
  return errorText(error);
}
