import { useEffect, useState } from "react";
import { t } from "../i18n";
import { AgentMark } from "../sessions/AgentMark";
import { agentLabel, chatAgents, offeredAgents, type AgentId } from "../sessions/agents";
import { getSessions, useSessions } from "../sessions/sessions";

/** The same installed, enabled Chat with Kit agents as the + menu, in its recent order. */
export function useTaskAgent() {
  const ss = useSessions();
  const [picked, pick] = useState<AgentId | null>(null);
  useEffect(() => {
    if (ss.agents === null) void getSessions().loadAgents();
  }, [ss.agents]);
  const agents = ss.agents ? chatAgents(offeredAgents(ss.agents), ss.recent) : [];
  const agent = agents.find((a) => a.id === picked)?.id ?? agents[0]?.id ?? null;
  return { agents, agent, pick, info: ss.agents };
}

export function TaskAgentPicker({ value, testId }: { value: ReturnType<typeof useTaskAgent>; testId: string }) {
  return (
    <label className="tk-agent">
      {value.agent && <AgentMark agent={value.agent} size={16} />}
      <select aria-label={t("tasks.lanes.agent")} value={value.agent ?? ""} onChange={(e) => value.pick(e.target.value)} data-testid={testId}>
        {!value.agents.length && <option value="">{t("ss.way.chatNone")}</option>}
        {value.agents.map((a) => <option key={a.id} value={a.id}>{agentLabel(a.id, value.info)}</option>)}
      </select>
    </label>
  );
}
