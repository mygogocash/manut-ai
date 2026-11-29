// The lifted ranker needs only translated titles, keywords and sections.
export interface Command {
  id: string;
  title: string;
  section: string;
  keywords?: string[];
}
export interface CommandSection {
  id: string;
  label: string;
  commands: Command[];
}
