// The desktop's face on the shared editor (`packages/code-editor`, lifted from here by item 278j so the browser page uses the
// same one): it only supplies this app's word for the editor, so every caller and test keeps its old props.
import CodeEditor, { sourceState } from "@manut/code-editor";
import { t } from "../i18n";

export { sourceState };
export default function CodeMirrorFile(props: { path: string; text: string; busy: boolean; onChange: (text: string) => void; onSave: () => void }) {
  return <CodeEditor {...props} label={t("files.editSource")} />;
}
