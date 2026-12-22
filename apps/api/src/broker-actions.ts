import { appendAudit } from "./audit-log";
import { SHEETS_APPEND } from "./books-detail";
import { sendBooks } from "./books-sheet";
import { readConnectionSecret } from "./cred-broker";
import type { GoogleEnv } from "./google";
import { GOOGLE_PROVIDER } from "./google-vault";
import { LINE_PUSH_OPERATION, lineReplyText, openLineCredentials, pushLineMessage } from "./connectors/line";
import { checkGrant, ConnectorError } from "./connectors/types";
import { readReplyBinding } from "./pilot-store";
import type { ActionProposalJSON } from "./task-object";

type ActionEnv = GoogleEnv & {
  TASK: DurableObjectNamespace;
  CRED: DurableObjectNamespace;
  /// Holds the pilot's reply records, which a LINE push is checked against.
  /// Without it no LINE push is ever sent. It also holds the shop's audit log, and an append of Ton's books
  /// (books-sheet.ts) needs it to mark a refused Google connection broken there; without it none is sent.
  TENANT?: DurableObjectNamespace;
};

export type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

/// The provider each operation the broker sends is for. An action goes out only through a connection of that provider,
/// so a connection's secret is only ever sent to the service it was given for: a Google token never reaches Linear,
/// whatever connection id a proposal names. An operation not listed here is sent through no connection.
const OPERATION_PROVIDERS: Readonly<Record<string, string>> = {
  "linear.issue.create": "linear",
  [LINE_PUSH_OPERATION]: "line",
  [SHEETS_APPEND]: GOOGLE_PROVIDER,
};

/// A provider fault the broker classifies: permanent failures settle the
/// action as failed, ambiguous ones as unknown. Unknown never retries
/// blindly: the next dispatch finds it and refuses, so a human decides.
class ProviderFault extends Error {
  readonly permanent: boolean;

  constructor(message: string, permanent: boolean) {
    super(message);
    this.permanent = permanent;
  }
}

type LinearIssueReceipt = {
  id: string;
  identifier: string;
  title: string;
  url: string;
};

/// The first writable operation (the second, `line.message.push`, lives in
/// connectors/line.ts): creating a reviewed issue
/// in an approved test project. Title and description come from the approved
/// proposal alone; the project is the proposal's target, already checked
/// against its declared scope at propose time.
async function createLinearIssue(
  fetchImpl: FetchImpl,
  token: string,
  input: { projectId: string; title: string; description?: string | undefined },
): Promise<LinearIssueReceipt> {
  if (!input.projectId || !input.title || input.title.length > 256) {
    throw new ProviderFault("invalid_payload", true);
  }
  if (input.description !== undefined && input.description.length > 20000) {
    throw new ProviderFault("invalid_payload", true);
  }
  let response: Response;
  try {
    response = await fetchImpl("https://api.linear.app/graphql", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        query: `mutation IssueCreate($input: IssueCreateInput!) {
          issueCreate(input: $input) { success issue { id identifier title url } }
        }`,
        variables: {
          input: {
            title: input.title,
            ...(input.description ? { description: input.description } : {}),
            projectId: input.projectId,
          },
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    if (error instanceof ProviderFault) throw error;
    throw new ProviderFault("provider_unreachable", false);
  }
  if (response.status === 401 || response.status === 403 || response.status === 422) {
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderFault(`provider_${response.status}`, true);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderFault(`provider_${response.status}`, false);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ProviderFault("provider_bad_json", false);
  }
  const result =
    payload !== null && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as { data?: { issueCreate?: unknown } }).data?.issueCreate
      : undefined;
  const issueCreate =
    result !== null && typeof result === "object" && !Array.isArray(result)
      ? (result as { success?: unknown; issue?: unknown })
      : undefined;
  // Only an explicit `success: false` proves Linear refused to create the issue (permanent failure).
  // Any other answer without `success: true` and a non-empty string issue id may mean the issue was
  // created and its receipt was lost or malformed, so it settles `unknown` rather than `failed`.
  if (issueCreate?.success === false) {
    throw new ProviderFault("provider_rejected", true);
  }
  const issue =
    issueCreate?.issue !== null && typeof issueCreate?.issue === "object" && !Array.isArray(issueCreate?.issue)
      ? (issueCreate.issue as Partial<LinearIssueReceipt>)
      : undefined;
  if (issueCreate?.success === true && typeof issue?.id === "string" && issue.id.trim().length > 0) {
    return {
      id: issue.id,
      identifier: typeof issue.identifier === "string" ? issue.identifier : "",
      title: typeof issue.title === "string" ? issue.title : "",
      url: typeof issue.url === "string" ? issue.url : "",
    };
  }
  throw new ProviderFault("provider_unconfirmed", false);
}

export type DispatchOptions = {
  tenant: string;
  grantRevision: number;
  fetchImpl?: FetchImpl;
  /// Worker-asserted company membership for company tasks, letting a
  /// dispatcher that is a member but not the task creator read, begin, and
  /// settle the action. The object still matches it against the proposal's
  /// own company.
  companyMember?: string;
};

export type BeginDispatchResult =
  | { ok: true; proposal: ActionProposalJSON }
  | { ok: false; response: Response };

/// Writes a dispatch's start or settlement to the owning shop's audit log, best effort and after the fact: the
/// action's own record in its task object is the authority, and an entry that cannot be written is counted there
/// rather than holding up the send (audit-log.ts). An environment without the tenant namespace, or an action with no
/// tenant (the operator's own path), has no shop log to write to.
async function auditDispatch(
  env: ActionEnv,
  proposal: Pick<ActionProposalJSON, "tenant">,
  taskId: string,
  actionId: string,
  action: "dispatch.started" | "dispatch.settled",
  outcome: "ok" | "confirmed" | "failed" | "unknown",
): Promise<void> {
  if (!env.TENANT || !proposal.tenant) return;
  await appendAudit({ TENANT: env.TENANT }, proposal.tenant, { actor: { kind: "system" }, action,
    subject: { taskId, actionId }, outcome });
}

/// Synchronous half of a dispatch: re-reads the authoritative proposal,
/// checks approval freshness, grant revision, tenant, connection health, and
/// task state through the object's begin gate, and consumes the one-use
/// approval by moving to dispatching. The Worker answers 202 with the
/// returned proposal and runs the provider call in `ctx.waitUntil`.
export async function beginDispatchAction(
  env: ActionEnv,
  taskId: string,
  actionId: string,
  opts: DispatchOptions,
): Promise<BeginDispatchResult> {
  const taskStub = env.TASK.get(env.TASK.idFromName(taskId));
  const actionHeaders = (): Headers => {
    const headers = new Headers({ "x-tenant": opts.tenant });
    if (opts.companyMember) headers.set("x-company-member", opts.companyMember);
    return headers;
  };
  const read = async (): Promise<Response> =>
    taskStub.fetch(
      new Request(`https://task/actions/${actionId}`, {
        headers: actionHeaders(),
      }),
    );
  // An already-confirmed action replays its receipt without touching the
  // provider again: retries and recovery attempts share one logical outcome.
  const current = await read();
  if (current.ok) {
    const seen = (await current.json()) as ActionProposalJSON;
    if (seen.state === "confirmed") {
      return {
        ok: false,
        response: new Response(JSON.stringify(seen), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      };
    }
  } else {
    await current.body?.cancel().catch(() => undefined);
  }
  const taskStubBegin = await taskStub.fetch(
    new Request(`https://task/actions/${actionId}/begin`, {
      method: "POST",
      headers: (() => {
        const headers = actionHeaders();
        headers.set("content-type", "application/json");
        return headers;
      })(),
      body: JSON.stringify({ grantRevision: opts.grantRevision }),
    }),
  );
  if (!taskStubBegin.ok) {
    // A lost race with another dispatcher that just confirmed still replays.
    const settled = (await read().then((response) => response.json()).catch(() => null)) as
      | ActionProposalJSON
      | null;
    if (settled?.state === "confirmed") {
      await taskStubBegin.body?.cancel().catch(() => undefined);
      return {
        ok: false,
        response: new Response(JSON.stringify(settled), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      };
    }
    return { ok: false, response: taskStubBegin };
  }
  const proposal = (await taskStubBegin.json()) as ActionProposalJSON;
  await auditDispatch(env, proposal, taskId, actionId, "dispatch.started", "ok");
  return { ok: true, proposal };
}

/// Background half of a dispatch: runs in `ctx.waitUntil` after the Worker
/// answered 202. Checks connection health, calls the provider, and settles
/// confirmed, failed, or unknown. A second finish replays the receipt without
/// touching the provider again (the begin gate owns at-most-once).
export async function finishDispatchAction(
  env: ActionEnv,
  taskId: string,
  actionId: string,
  opts: DispatchOptions & { proposal: ActionProposalJSON },
): Promise<Response> {
  const taskStub = env.TASK.get(env.TASK.idFromName(taskId));
  const { proposal } = opts;

  // Every way a dispatch ends goes through here, so each settlement is written to the shop's audit log once, with
  // its outcome, after the task object has recorded it.
  const settle = async (outcome: "confirmed" | "failed" | "unknown", extra: Record<string, unknown> = {}) => {
    const settled = await taskStub.fetch(
      new Request(`https://task/actions/${actionId}/settle`, {
        method: "POST",
        headers: (() => {
          const headers = new Headers({
            "content-type": "application/json",
            "x-tenant": opts.tenant,
          });
          if (opts.companyMember) headers.set("x-company-member", opts.companyMember);
          return headers;
        })(),
        body: JSON.stringify({ outcome, ...extra }),
      }),
    );
    if (settled.ok) await auditDispatch(env, proposal, taskId, actionId, "dispatch.settled", outcome);
    return settled;
  };

  // The connection must be live and ours: per-tenant vault, tenant match
  // plus no revocation. The secret itself travels only from the vault to
  // the provider call.
  const cred = env.CRED.get(env.CRED.idFromName(`t:${proposal.tenant || "operator"}`));
  const listing = (await (
    await cred.fetch(
      new Request(
        `https://cred/connections?tenant=${encodeURIComponent(proposal.tenant)}`,
        { headers: { "x-tenant": proposal.tenant } },
      ),
    )
  ).json()) as {
    connections?: {
      id?: string;
      provider?: string;
      accountId?: string;
      resourceIds?: string[];
      allowsActions?: boolean;
      grantRevision?: number;
      brokenAt?: string;
    }[];
  };
  const connection = (listing.connections ?? []).find((entry) => entry.id === proposal.connectionId);
  if (!connection) {
    return settle("failed");
  }
  if (!Object.hasOwn(OPERATION_PROVIDERS, proposal.operationType) ||
      connection.provider !== OPERATION_PROVIDERS[proposal.operationType]) {
    return settle("failed");
  }
  // A connection its provider refused (google-vault.ts) sends nothing until the owner connects again.
  if (connection.brokenAt !== undefined) {
    return settle("failed");
  }
  // The stored grant is authoritative: the approved account and target must
  // still sit inside the connection's granted scope, actions must be allowed,
  // and the stored revision must match the approved one. Anything else fails
  // closed here, before any provider traffic. Narrowing or revoking the grant
  // after approval therefore stops dispatch even though the approval itself
  // is untouched.
  if (connection.grantRevision !== proposal.grantRevision) {
    return settle("failed");
  }
  if (connection.allowsActions !== true) {
    return settle("failed");
  }
  try {
    checkGrant(
      {
        connectionId: connection.id ?? "",
        accountId: connection.accountId ?? "",
        resourceIds: connection.resourceIds ?? [],
        allowsActions: true,
      },
      { accountId: proposal.providerAccountId, resourceIds: [proposal.targetResourceId] },
    );
  } catch (error) {
    if (error instanceof ConnectorError) return settle("failed");
    throw error;
  }

  if (proposal.operationType === SHEETS_APPEND) {
    // A month of Ton's books into the owner's Google Sheet (books-sheet.ts). The refresh token goes from the vault to
    // Google's token endpoint inside `sendBooks`; the access token it gets lives for this one append. The rows are the
    // approved payload's, sent once. The shop's log gets `google.appended` with how it settled, ids only.
    if (!env.TENANT) return settle("failed");
    const sent = await sendBooks({ ...env, TENANT: env.TENANT }, proposal, opts.fetchImpl ?? fetch);
    const settled = sent.outcome === "confirmed"
      ? await settle("confirmed", { providerOperationId: sent.providerOperationId, receipt: sent.receipt })
      : await settle(sent.outcome);
    if (settled.ok && proposal.tenant) {
      await appendAudit({ TENANT: env.TENANT }, proposal.tenant, { actor: { kind: "system" }, action: "google.appended",
        subject: { taskId, actionId, connectionId: proposal.connectionId }, outcome: sent.outcome,
        ...(sent.outcome === "confirmed" ? {} : { reason: sent.reason }) });
    }
    return settled;
  }

  let secret: string;
  try {
    secret = await readConnectionSecret(
      env,
      proposal.connectionId,
      proposal.tenant,
    );
  } catch {
    return settle("failed");
  }

  if (proposal.operationType === LINE_PUSH_OPERATION) {
    // One approved reply to one customer (docs/pilot-api.md). Beyond the
    // checks above, the reply must still be what its record binds: the
    // record, written from the stored message when the reply was proposed,
    // names this task, this connection, and the message's author as the one
    // recipient. A proposal with no record (made through any other route) or
    // one aimed at anybody else fails here without LINE traffic. The action
    // id is LINE's retry key; see pushLineMessage for how each answer
    // settles.
    const credentials = openLineCredentials(secret);
    const text = lineReplyText(proposal.payload);
    const to = proposal.recipients?.length === 1 ? proposal.recipients[0] : undefined;
    if (!credentials || text === null || !to || !env.TENANT) return settle("failed");
    const binding = await readReplyBinding({ TENANT: env.TENANT }, proposal.tenant, actionId).catch(() => null);
    if (!binding || binding.taskId !== taskId || binding.connectionId !== proposal.connectionId || binding.lineUserId !== to) {
      return settle("failed");
    }
    const pushed = await pushLineMessage(opts.fetchImpl ?? fetch, credentials.channelAccessToken, {
      to,
      text,
      retryKey: actionId,
    });
    if (pushed.outcome === "confirmed") {
      return settle("confirmed", { providerOperationId: pushed.receipt.providerOperationId, receipt: pushed.receipt });
    }
    return settle(pushed.outcome);
  }
  if (proposal.operationType !== "linear.issue.create") {
    return settle("failed");
  }
  const payload = proposal.payload as { title?: unknown; description?: unknown };
  try {
    const receipt = await createLinearIssue(opts.fetchImpl ?? fetch, secret, {
      projectId: proposal.targetResourceId,
      title: typeof payload.title === "string" ? payload.title : "",
      description: typeof payload.description === "string" ? payload.description : undefined,
    });
    return settle("confirmed", { providerOperationId: receipt.id, receipt });
  } catch (error) {
    if (error instanceof ProviderFault && error.permanent) return settle("failed");
    return settle("unknown");
  }
}

/// Dispatches an approved action exactly once. Begin-then-finish inline: the
/// same halves the Worker runs split across the 202 boundary, kept as one
/// call so the broker unit tests cover both without a Worker round trip.
export async function dispatchAction(
  env: ActionEnv,
  taskId: string,
  actionId: string,
  opts: DispatchOptions,
): Promise<Response> {
  const begun = await beginDispatchAction(env, taskId, actionId, opts);
  if (!begun.ok) return begun.response;
  return finishDispatchAction(env, taskId, actionId, { ...opts, proposal: begun.proposal });
}
