// Quiet listener chips shared by the band and menu. Selecting a source only changes the open session.
import { t } from "../i18n";
import { getStore } from "../state/store";
import { pathKey } from "../sessions/folders";
import { parseStaticPortsConfig } from "./staticPorts";
import type { LanePort, PortRow } from "./portTypes";
import "./ports.css";

export function lanePorts(rows: readonly PortRow[], folder: string | null, targetOf: (r: PortRow) => string | null): LanePort[] {
  if (!folder) return [];
  const result: LanePort[] = [];
  for (const row of rows) {
    if (pathKey(row.folder) !== pathKey(folder)) continue;
    const labels = row.config ? parseStaticPortsConfig(row.config).ports ?? [] : [];
    for (const port of row.ports) {
      if (result.some(p => p.port === port)) continue;
      result.push({ port, label: labels.find(l => l.port === port)?.label ?? "", target: targetOf(row) });
    }
  }
  return result.sort((a, b) => a.port - b.port);
}

export const selectPortSource = (port: LanePort): void => { if (port.target) getStore().actions.openSession(port.target); };

export function LanePorts({ ports = [], onSelect = selectPortSource }: { ports?: readonly LanePort[]; onSelect?: (port: LanePort) => void }) {
  if (!ports.length) return null;
  return <span className="lane-ports" data-testid="lane-ports">
    {ports.map(p => <button type="button" className="lane-port mono" key={p.port} disabled={!p.target}
      title={t("lane.portSource", { port: p.port })} aria-label={t("lane.portSource", { port: p.port })}
      onClick={() => onSelect(p)} data-testid="lane-port" data-port={p.port}>
      {p.port}{p.label && <span className="lane-port-label">{p.label}</span>}
    </button>)}
  </span>;
}
