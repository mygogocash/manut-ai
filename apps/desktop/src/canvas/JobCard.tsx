// What an answer about one of the team's jobs carries under it (item 325; flows/chat.md "Read and use an answer", step 4, and
// flows/team.md "Watch a job", its first way in): the draft the job wrote as a card that opens it in the canvas beside the
// chat, or, for an answer about work under way, "See the steps", which opens the job's steps there. Opening is all it does:
// the canvas never sends a draft, and what goes out asks first through the approval the member's own work raises.
import "./canvas.css";
import { t } from "../i18n";
import { getStore } from "../state/store";
import { Icon } from "../ui/icons";

export function JobCard({ job, who }: { job: { id: string; draft: boolean }; who: string }) {
  const actions = getStore().actions;
  if (!job.draft)
    return (
      <button type="button" className="lk draft-steps" onClick={() => actions.openJob(job.id)} data-testid="answer-see-steps">
        {t("canvas.seeSteps")}
      </button>
    );
  return (
    <button type="button" className="draft-card" aria-label={t("canvas.card.open", { who })} onClick={() => actions.openDraft(job.id)} data-testid="draft-card">
      <span className="dc-icon" aria-hidden="true">
        <Icon name="file-text" size={18} />
      </span>
      <span className="dc-text">
        <span className="dc-title">{t("canvas.draftOf", { who })}</span>
        <span className="dc-sub">{t("canvas.seeDraft")}</span>
      </span>
    </button>
  );
}
