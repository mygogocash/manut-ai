# Item 157: try another way from a lane

The lead's design, 29 Nov 2026:

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Offer Try another way from here on a chat lane's row menu and header only when its agent can fork and its conversation id is known | A new lane has a snapshot of this lane's current folder, including uncommitted work, a new branch named as lanes are, and a copy of the conversation. The source folder, branch and conversation stay untouched | the lead | Remove the row and header action |
| 29 Nov 2026 | Start the new lane's agent through the existing start path, always in its own Ask mode, with an empty box and no message sent by the app | A copied conversation must not carry a broader permission mode into a new folder, and the person chooses what to try next | the lead | Change the fork start and its launch tests |
| 29 Nov 2026 | Check the installed agents' own interfaces; offer Codex only if the app's chat transport can fork | Claude Code names `--resume <id> --fork-session`; an interactive-only Codex command would not be enough for the app's chat | the lead | Change the supported agents after checking their transport |

Implementation calls, newest first:

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Keep a pending copy's source id as `forkFrom`, separately from its own `agentSession`, until the agent reports its new id. Save that marker across restarts and hold the Terminal toggle until then | A crash or reload before initialization must never turn a copy into an ordinary resume of the source. Its first start and a retry force Ask again | Codex, for the lead | Remove `forkFrom` from sessions and resume storage |
| 29 Nov 2026 | Show a copy of the chat's visible messages in the new lane; leave the source's draft in its own box and copy no approval cards or helper relationships | The person can see the earlier discussion while the actual conversation copy stays with the agent. No old ask is offered for settlement in another lane | Codex, for the lead | Change `forkLane`'s history seed |
| 29 Nov 2026 | Reuse 102f's complete snapshot-and-worktree path for a fork, with normal lane branch candidates and no helper job or landing relationship. The new branch keeps the snapshot commit | The source index, files, HEAD, stash and record are unchanged; project agent settings still come from the developer's folder. This also keeps chosen lane roots, subfolder sessions and failure cleanup consistent with helper lanes | Codex, for the lead | Split `lane_helper::make_snapshot` or change its fork case |
| 29 Nov 2026 | Support both Claude Code and Codex; use Claude Code 2.1.332's `--resume <id> --fork-session` and Codex 0.169.0 app-server's `thread/fork` | Read `claude --help`, `codex --help`, `codex fork --help`, and the installed binary's generated `ThreadForkParams` and response schemas. Codex's chat transport accepts `threadId`, `cwd`, `approvalPolicy` and `sandbox`, so interactive `codex fork` is not needed. A refused or malformed fork never falls back to resume or a fresh thread | Codex, for the lead | Restrict the offer in `canForkLane` and the shell's fork validation |
