// One live line above the composer box (item 387a Part 2; docs/design/team-first, "The desk" rules 9 & 10):
// - While a member works, shows one compact live bar (member face, high-contrast blue dot ALWAYS paired with the
//   visible "Working" status word, masked current step, and "Open desk" cue) that opens the desk sheet from the bottom.
// - Once stopped or finished, `DeskDoneLine` shows one quiet line that reopens the desk sheet to inspect steps/sources.
// - Strictly navigation-only: never answers an ask or sends anything.
import { MemberFace } from "../frame/Face";
import { faceIdForMember, safeLine } from "../screens/home/teamHomeModel";
import type { DeskSheetWords } from "../strings/deskSheet";
import {
  dedupePhoneDeskSteps,
  phoneDeskDoneSummary,
  phoneDeskLiveLine,
  type PhoneDeskSnapshot,
} from "./deskModel";
import "./desk.css";

export function LiveDeskLine({
  desk,
  words,
  onOpen,
  testId = "phone-live-desk-line",
}: {
  desk: PhoneDeskSnapshot;
  words: DeskSheetWords;
  onOpen: () => void;
  testId?: string;
}) {
  const who = safeLine(desk.name) || "Manut";
  const face = faceIdForMember(desk.member);
  const line = phoneDeskLiveLine(desk, words);
  const aria = `${who}, ${line.statusWord}, ${line.text}. ${words.openDesk}`;
  return (
    <button
      type="button"
      className="dk-live-line"
      aria-label={aria}
      onClick={onOpen}
      data-testid={testId}
      data-stage={desk.stage}
      data-busy={line.busy ? "true" : "false"}
    >
      <MemberFace member={face} state={line.faceState} size={24} />
      <span className="dk-live-body">
        <span className="dk-live-head">
          {line.dot && <span className={`dk-dot ${line.dot}`} aria-hidden="true" />}
          <span className="dk-live-status">{line.statusWord}</span>
          <span className="dk-live-who">{who}</span>
        </span>
        <span className="dk-live-text">{line.text}</span>
      </span>
      <span className="dk-live-open" aria-hidden="true">
        {words.openDesk}
      </span>
    </button>
  );
}

/** One-line summary left after a run ends or is stopped (rule 9); tapping reopens the member desk sheet. */
export function DeskDoneLine({
  desk,
  words,
  onOpen,
  testId = "phone-desk-done-line",
}: {
  desk: PhoneDeskSnapshot;
  words: DeskSheetWords;
  onOpen: () => void;
  testId?: string;
}) {
  const who = safeLine(desk.name) || "Manut";
  const face = faceIdForMember(desk.member);
  const steps = dedupePhoneDeskSteps(desk.steps);
  const count = phoneDeskDoneSummary(steps.length, words);
  const line = phoneDeskLiveLine(desk, words);
  const detail = [line.text, count].filter(Boolean).join(" · ");
  const aria = `${who}, ${line.statusWord}, ${detail}. ${words.openDesk}`;
  return (
    <button
      type="button"
      className="dk-done-btn"
      aria-label={aria}
      onClick={onOpen}
      data-testid={testId}
      data-stage={desk.stage}
      data-busy="false"
    >
      <MemberFace member={face} state="idle" size={22} />
      <span className="dk-done-text">
        <span className="dk-done-status">{line.statusWord}</span>
        {detail && <span className="dk-done-detail">{` · ${detail}`}</span>}
      </span>
      <span className="dk-live-open" aria-hidden="true">
        {words.openDesk}
      </span>
    </button>
  );
}
