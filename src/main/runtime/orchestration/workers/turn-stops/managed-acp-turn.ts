import { z } from 'zod'
import { readStructuredLineageJournalPage } from '../archives/structured-worker-journal-page'
import { createHash } from 'node:crypto'
import type { AgentSessionTurnCompletion } from '#shared/agent-session/view/agent-session-turn-completion-wire'
import type { PromptResponse } from '../../../../acp/generated/acp-protocol.generated'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { runLifecycleWriteTransaction } from '../../db/lifecycle-write-transaction-runner'
import {
  checkDispatch,
  issueHarnessGrant,
  pluginHarness,
  resolveHarnessModel
} from '../../../../plugins/agent-harness'
import { workerStartOptions, workerLaunchModel } from '../launch/worker-launch-observation'
import { dispatchReportMailbox } from '../reports/dispatch-report-mailbox'
import { reconcileLifecycleMessage } from '../lifecycle/lifecycle-reconciliation'
import type { WorkerTurnStopReportDeps } from './worker-turn-stop-report'
import { readStructuredAgentSessionRecord } from '../../terminal-authority/structured-sessions/structured-worker-authority'
import { chatWorkerDispatches } from './chat-worker-error-escalation'

type BoundTask = { db: OrchestrationDb; dispatchId: string; instance: string; workspaceId: string }
type VerifiedResult = {
  task: BoundTask
  turnId: string
  model: string
  requestId: string
  result: string
}
const tasks = new Map<string, BoundTask>()
const results = new Map<string, VerifiedResult>()

export function bindHarnessTask(sessionId: string, db: OrchestrationDb, dispatchId: string) {
  const record = readStructuredAgentSessionRecord(sessionId)
  const harness = pluginHarness(record?.provider)
  if (!record || !harness) {
    return false
  }
  tasks.set(sessionId, {
    db,
    dispatchId,
    instance: harness.instance,
    workspaceId: record.location.workspaceId
  })
  return true
}

export function releaseHarnessTask(sessionId: string) {
  tasks.delete(sessionId)
  results.delete(sessionId)
}

export async function sendManagedPrompt(input: {
  agentId: string
  instance: string
  sessionId: string
  turnId: string
  model?: string
  activeWorker: boolean
  send: (ticket: string) => Promise<PromptResponse>
  current: () => boolean
}) {
  const { agentId, instance, sessionId, turnId, model } = input
  const harness = pluginHarness(agentId)
  const record = readStructuredAgentSessionRecord(sessionId)
  const task = tasks.get(sessionId)
  if (
    !harness ||
    harness.instance !== instance ||
    !record ||
    record.provider !== agentId ||
    record.location.executionHostId !== 'local' ||
    record.location.wslDistro ||
    !model ||
    (!task && input.activeWorker)
  ) {
    throw new Error('Unverified ACP session')
  }
  const workspaceId = record.location.workspaceId
  const dispatch = task?.db.dispatches.getDispatchContextById(task.dispatchId)
  const worker = task?.db.workerDispatches.getWorkerDispatch(task.dispatchId)
  const options = workerStartOptions(worker?.start_options ?? '{}')
  const requested = workerLaunchModel(options.launch)
  if (
    task &&
    (!dispatch ||
      !worker ||
      task.instance !== instance ||
      task.workspaceId !== workspaceId ||
      (requested && requested !== model))
  ) {
    throw new Error('ACP launch no longer matches this dispatch')
  }
  const requestId = createHash('sha256')
    .update(JSON.stringify([instance, dispatch?.id, sessionId, turnId]))
    .digest('hex')
  const files = options.workspaceFiles === true
  if (files && dispatch?.creator_dispatch_id) {
    throw new Error('Nested file delegation is not granted')
  }
  const current = () => {
    if (!input.current() || pluginHarness(agentId) !== harness || tasks.get(sessionId) !== task) {
      return false
    }
    if (!task) {
      return true
    }
    const d = task.db.dispatches.getDispatchContextById(task.dispatchId)
    return (
      d &&
      !d.capability_revoked_at &&
      (d.status === 'pending' || d.status === 'dispatched') &&
      !task.db.workerStops.isWorkerStopRequested(d.id) &&
      chatWorkerDispatches(sessionId, task.db).some((row) => row.dispatch.id === d.id)
    )
  }
  const { model: selected, revision } = await resolveHarnessModel(harness, workspaceId, model)
  const verify = async () => {
    if (!current()) {
      throw new Error('ACP dispatch revoked')
    }
    await checkDispatch({
      kind: dispatch?.retry_of_dispatch_id
        ? 'retry'
        : dispatch?.follow_up_of_dispatch_id
          ? 'followup'
          : dispatch
            ? 'worker'
            : 'launch',
      origin: dispatch ? 'agent' : 'user',
      actor: { parentDispatchId: dispatch?.creator_dispatch_id ?? undefined },
      scope: { hostId: 'local', workspaceId },
      target: { agentId, modelId: model, providerId: selected.providerId }
    })
    if (!current()) {
      throw new Error('ACP session changed')
    }
  }
  const grant = await issueHarnessGrant(
    harness,
    {
      workspaceId,
      hostId: 'local',
      sessionId,
      turnId,
      requestId,
      model,
      revision,
      files,
      runId: dispatch?.run_id,
      taskId: dispatch?.task_id,
      dispatchId: dispatch?.id,
      parentDispatchId: dispatch?.creator_dispatch_id,
      followUpOf: dispatch?.follow_up_of_dispatch_id
    },
    verify
  )
  try {
    if (!current()) {
      throw new Error('ACP session changed')
    }
    if (task) {
      // A crash after this write leaves the attempt uncertain. Only a new dispatch can resubmit it.
      runLifecycleWriteTransaction(task.db.db, 'managed_acp_submit', () => {
        task.db.workerDispatches.mergeWorkerStartOptions(task.dispatchId, (raw) => {
          const start = workerStartOptions(raw)
          if (start.acpTurn) {
            throw new Error('Check the existing ACP submission before retrying.')
          }
          return JSON.stringify({
            ...start,
            acpTurn: {
              requestId,
              sessionId,
              turnId,
              instance,
              model,
              revision,
              agentId,
              workspaceId
            }
          })
        })
      })
    }
    const response = await input.send(grant.ticket)
    if (response.stopReason === 'end_turn') {
      const meta = response._meta
      if (
        !current() ||
        !meta ||
        meta.requestId !== requestId ||
        meta.observedModel !== model ||
        typeof meta.result !== 'string' ||
        !meta.result.trim() ||
        Buffer.byteLength(meta.result) > 524288
      ) {
        throw new Error('Unverified ACP result. Review the previous submission before retrying.')
      }
      if (task) {
        const digest = resultDigest(meta.result)
        task.db.workerDispatches.mergeWorkerStartOptions(task.dispatchId, (raw) => {
          const start = workerStartOptions(raw)
          const sent = recordedTurn.parse(start.acpTurn)
          if (sent.requestId !== requestId) {
            throw new Error('ACP dispatch changed while receiving its result.')
          }
          return JSON.stringify({ ...start, acpTurn: { ...sent, digest } })
        })
        results.set(sessionId, { task, turnId, model, requestId, result: meta.result })
      }
    }
    return response
  } finally {
    grant.release()
  }
}

export function settleHarnessTurn(
  db: OrchestrationDb,
  event: AgentSessionTurnCompletion,
  notify: WorkerTurnStopReportDeps['notify'],
  after?: WorkerTurnStopReportDeps['afterHarnessReport']
) {
  const { sessionId, turnId } = event
  const result = results.get(sessionId)
  if (!result || result.turnId !== turnId || result.task.db !== db) {
    return false
  }
  const { task } = result
  if (
    event.outcome !== 'success' ||
    event.awaitingUser ||
    event.withoutAssistantMessage ||
    task.workspaceId !== event.scope.workspaceId ||
    event.scope.executionHostId !== 'local' ||
    tasks.get(sessionId) !== task
  ) {
    return false
  }
  const active = chatWorkerDispatches(sessionId, db).find(
    (row) => row.dispatch.id === task.dispatchId
  )
  if (!active) {
    return false
  }
  const committed = commitHarnessReport(db, active.dispatch.id, active.from, result, notify)
  if (committed) {
    results.delete(sessionId)
    after?.(db, task.dispatchId)
  }
  return committed
}

export function commitHarnessReport(
  db: OrchestrationDb,
  dispatchId: string,
  from: string,
  result: Pick<VerifiedResult, 'turnId' | 'requestId' | 'result' | 'model'>,
  notify: WorkerTurnStopReportDeps['notify']
) {
  const id = `msg_${result.requestId}`
  if (db.inbox.getMessageById(id)) {
    return true
  }
  const dispatch = db.dispatches.getDispatchContextById(dispatchId)
  if (
    !dispatch ||
    dispatch.assignee_handle !== from ||
    dispatch.capability_revoked_at ||
    db.workerStops.isWorkerStopRequested(dispatchId) ||
    db.dispatchLookup.hasOpenHelperDispatch(dispatchId) ||
    (dispatch.status !== 'pending' && dispatch.status !== 'dispatched')
  ) {
    return false
  }
  const to = dispatchReportMailbox(db, dispatch)
  const taskId = dispatch.task_id
  const body = result.result
  const subject = 'ACP worker completed'
  runLifecycleWriteTransaction(db.db, 'managed_acp_report', () => {
    const msg = db.messages.insertMessage({
      id,
      type: 'worker_done',
      from,
      to,
      subject,
      body,
      runId: dispatch.run_id,
      senderDispatchId: dispatchId,
      senderPaneKey: dispatch.assignee_pane_key ?? undefined,
      payload: JSON.stringify({
        outcome: 'succeeded',
        taskId,
        dispatchId,
        turnId: result.turnId,
        observedModel: result.model
      })
    })
    const settled = reconcileLifecycleMessage(db, msg)
    if (settled.action !== 'completed') {
      throw new Error('Refused stale ACP report')
    }
  })
  notify(to, 'worker_done', id)
  return true
}

const resultDigest = (body: string) => createHash('sha256').update(body).digest('hex')
const recordedTurn = z.object({
  requestId: z.string().regex(/^[a-f0-9]{64}$/),
  sessionId: z.string(),
  turnId: z.string(),
  agentId: z.string(),
  workspaceId: z.string(),
  instance: z.string(),
  revision: z.string(),
  model: z.string(),
  digest: z.string().optional()
})

/** The digest proves the live adapter checked its reply. Only a committed journal turn can finish it. */
export async function recoverHarnessReports(
  db: OrchestrationDb,
  notify: WorkerTurnStopReportDeps['notify'],
  signal: AbortSignal,
  after?: WorkerTurnStopReportDeps['afterHarnessReport']
) {
  const rows = db.db
    .prepare(
      "SELECT dispatch_id FROM worker_dispatches WHERE state IN ('starting','ready','start_unknown') AND start_options LIKE '%\"acpTurn\":%'"
    )
    .all()
  for (const row of rows) {
    if (signal.aborted) {
      return
    }
    const id = z.object({ dispatch_id: z.string() }).parse(row).dispatch_id
    const worker = db.workerDispatches.getWorkerDispatch(id)
    const turn = recordedTurn.safeParse(workerStartOptions(worker?.start_options ?? '{}').acpTurn)
    if (!turn.success) {
      continue
    }
    const { sessionId, workspaceId, agentId, turnId, requestId, model, digest } = turn.data
    const d = db.dispatches.getDispatchContextById(id)
    if (
      !d?.assignee_handle ||
      d.capability_revoked_at ||
      d.assignee_orca_session_id !== sessionId ||
      tasks.get(sessionId)?.dispatchId === id
    ) {
      continue
    }
    const record = readStructuredAgentSessionRecord(sessionId)
    if (
      !record ||
      record.provider !== agentId ||
      record.location.workspaceId !== workspaceId ||
      record.location.executionHostId !== 'local' ||
      record.location.wslDistro
    ) {
      continue
    }
    const page = digest ? await readStructuredLineageJournalPage([sessionId]) : null
    if (signal.aborted) {
      return
    }
    const items = page?.items ?? []
    const end = items.findLast((item) => item.body.kind === 'turn')
    if (
      end?.body.kind === 'turn' &&
      end.body.turnId === turnId &&
      end.body.state === 'completed' &&
      end.body.outcome === 'success' &&
      !end.body.endInferred &&
      !end.body.steered
    ) {
      const opener = end.body.userItemId
      const user = items.find((item) => item.itemId === opener)?.body
      const content = items.filter(
        (item) =>
          item.turnScope?.kind === 'turn' &&
          item.turnScope.turnItemId === end.itemId &&
          item.body.kind === 'message' &&
          item.body.role === 'assistant'
      )
      const result = content
        .flatMap(({ body }) =>
          body.kind === 'message'
            ? body.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : []))
            : []
        )
        .join('')
      if (
        user?.kind === 'message' &&
        user.role === 'user' &&
        user.from?.kind === 'agent' &&
        user.from.orchestration?.message === 'task' &&
        user.from.orchestration.dispatchId === id &&
        result &&
        resultDigest(result) === digest
      ) {
        if (
          commitHarnessReport(
            db,
            id,
            d.assignee_handle,
            { requestId, turnId, model, result },
            notify
          )
        ) {
          after?.(db, id)
        }
        continue
      }
    }
    const current = db.dispatches.getDispatchContextById(id)
    if (
      current?.status === 'dispatched' &&
      !current.capability_revoked_at &&
      !current.progress_note
    ) {
      db.workerProgress.recordWorkerProgress({
        dispatchId: id,
        note: 'ACP submission unverified after restart. Review the original turn before retrying.'
      })
    }
  }
}
