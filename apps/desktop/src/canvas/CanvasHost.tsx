// The canvas the store says is open (`ui.canvas`, item 325), beside the place shown. One job canvas per job: opening another
// job starts it afresh, while switching the same job between its steps and its draft keeps what was typed and opened.
import { useCallback, useState } from "react";
import { t } from "../i18n";
import { useStore } from "../state/store";
import { CanvasPane } from "./CanvasPane";
import { JobCanvas } from "./JobCanvas";

export function CanvasHost({ inert, onOver }: { inert?: boolean; onOver?: (over: boolean) => void }) {
  const s = useStore();
  // Whether the canvas covers the page, so what it opens (Needs you, Team) is not left hidden beneath it.
  const [over, setOver] = useState(false);
  // Stable, because CanvasPane tells the page it is free again whenever this changes.
  const report = useCallback(
    (o: boolean) => {
      setOver(o);
      onOver?.(o);
    },
    [onOver],
  );
  const canvas = s.ui.canvas;
  if (!canvas) return null;
  return (
    <CanvasPane
      label={t("canvas.region", { title: t(canvas.kind === "draft" ? "canvas.tag.draft" : "job.title") })}
      onClose={() => s.closeCanvas()}
      inert={inert}
      shows={`${canvas.kind}:${canvas.job}`}
      onOver={report}
    >
      <JobCanvas key={canvas.job} canvas={canvas} covers={over} />
    </CanvasPane>
  );
}
