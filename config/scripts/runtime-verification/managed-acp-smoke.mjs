// Run with TSX_TSCONFIG_PATH=config/tsconfig.node.json node --import tsx --conditions=orca-source <this file> <Bridge plugin directory>.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'

const require = createRequire(import.meta.url)
const main = (path) => require(`../../../src/main/${path}.ts`)
const orchestration = (path) => main(`runtime/orchestration/${path}`)
const { OrchestrationDb } = orchestration('db/orchestration-db')
const identity = orchestration('terminal-authority/structured-sessions/structured-worker-identity')
const managed = orchestration('workers/turn-stops/managed-acp-turn')
const { setStructuredAgentSessionHost } = main(
  'native-chat/agent-session-wire/host/structured-agent-session-registry'
)
const registry = main('acp/launch/custom-acp-launch-registry')
const harness = main('plugins/agent-harness')
const { setPluginHookRunner } = main('plugins/hooks/plugin-hook-dispatch')
const { pluginManifestSchema } = require('../../../src/shared/plugins/manifest/plugin-manifest.ts')
const rootDir = resolve(process.argv[2])
const load = (path) => import(pathToFileURL(join(rootDir, path)))
const { managedBridge } = await load('acp/managed.mjs')
const { createQueue } = await load('tasks/queue.mjs')
const { inspectDir } = await load('folders.mjs')
const manifest = pluginManifestSchema.parse(
  JSON.parse(await readFile(join(rootDir, 'orca-plugin.json'), 'utf8'))
)
const root = await mkdtemp(join(homedir(), '.cache/orca-managed-acp-'))
const db = new OrchestrationDb(':memory:')
let queue, bridge, child, remove
try {
  const grant = { workspaceId: 'ws', account: 'fixture', ...(await inspectDir(root)), files: false }
  const orca = {
    storage: { get: async () => [], set: async () => {} },
    panels: { post() {} },
    settings: { get: async () => ({ managedGrants: JSON.stringify([grant]) }) }
  }
  let sent = 0,
    snapshot,
    lastText,
    blocked = false
  const status = async () => ({
    account: grant.account,
    instance: 'fake',
    health: 'online',
    parallel: false
  })
  const helper = {
    async call(action, p, guard) {
      await guard?.()
      if (action === 'preflight') {
        return { model: 'Helium', availableModels: ['Helium', 'Neon'], draft: blocked }
      }
      if (action === 'send') {
        sent++
        lastText = p.text
        if (p.folders.length) {
          assert.equal(p.folders[0].real, root)
          await writeFile(
            join(root, '.gemini-task', p.taskId, 'result.md'),
            '状态: ok\nFILE_OK\nDONE'
          )
        }
        snapshot = {
          cid: `cid-${sent}`,
          generation: `gen-${sent}`,
          model: p.model,
          revision: sent,
          rows: [
            { id: 1, role: 'user', text: p.text },
            { id: 2, role: 'assistant', text: 'BRIDGE_OK' }
          ]
        }
        return { prior: [] }
      }
      if (action === 'confirm' || action === 'read') {
        return snapshot
      }
      throw new Error(`Unhandled desktop operation ${action}`)
    }
  }
  const workspace = async (ws) => {
    assert.equal(ws, 'ws')
    return { ws, root }
  }
  let tail = Promise.resolve()
  const enqueue = (_, fn) => {
    const next = tail.then(fn)
    tail = next.catch(() => {})
    return next
  }
  bridge = managedBridge(orca, { workspace, enqueue, helper, status, tasks: () => queue })
  queue = await createQueue(orca, {
    managed: bridge,
    workspace: () => {
      throw new Error('Focus read')
    },
    enqueue,
    status,
    helper,
    occupied: () => false,
    linked: () => false,
    hint: () => {}
  })
  const pluginKey = 'dev.gemini-bridge'
  const spec = {
    rootDir,
    pluginKey,
    allowProposed: true,
    agentHarnesses: manifest.contributes.agentHarnesses,
    grantedCapabilities: ['workspace:read']
  }
  const handle = {
    agentHarness: (params) =>
      bridge.control(params, (ticket) => harness.verifyHarnessGrant(pluginKey, ticket))
  }
  const custom = { id: 'private-agent', name: 'Private', command: 'private-agent', args: [] }
  registry.syncCustomAcpAgents([custom])
  remove = await harness.registerPluginHarnesses(spec, handle)
  const agentId = 'gemini-bridge'
  const h = harness.pluginHarness(agentId)
  assert.ok(h)
  assert.equal((await harness.resolveHarnessModel(h, 'ws')).model.id, 'Helium')
  assert.equal((await harness.resolveHarnessModel(h, 'ws', 'Neon')).model.id, 'Neon')
  await assert.rejects(harness.resolveHarnessModel(h, 'ws', 'google/Neon'))
  assert.ok(registry.customAcpLaunchSpecFor(custom.id))
  const launch = registry.customAcpLaunchSpecFor(agentId)
  child = spawn(launch.command, launch.args({ fullAccess: false, pluginDirs: [] }), {
    cwd: rootDir,
    env: { ...launch.env, ORCA_BACKGROUND_LAUNCH: '1' },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  let counter = 0
  const pending = new Map(),
    updates = []
  createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line)
    if (m.method === 'session/update') {
      updates.push(m.params.update.content.text)
    } else {
      const [resolve, reject] = pending.get(m.id)
      pending.delete(m.id)
      if (m.error) {
        reject(new Error(m.error.message))
      } else {
        resolve(m.result)
      }
    }
  })
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++counter
      pending.set(id, [resolve, reject])
      child.stdin.write(`${JSON.stringify({ id, method, params, jsonrpc: '2.0' })}\n`)
    })
  await rpc('initialize', { protocolVersion: 1 })
  const meta = await launch.resolveSessionMeta({
    initialized: { protocolVersion: 1 },
    cwd: root,
    env: {}
  })
  const probe = await rpc('session/new', { _meta: meta })
  assert.equal(probe.configOptions[0].currentValue, 'Helium')
  await rpc('session/delete', { sessionId: probe.sessionId })
  const { sessionId: acp } = await rpc('session/new', { _meta: meta })
  await rpc('session/set_config_option', { sessionId: acp, configId: 'mode', value: 'ask' })
  await rpc('session/set_config_option', { sessionId: acp, configId: 'model', value: 'Neon' })
  const prompt = (ticket) =>
    rpc('session/prompt', {
      sessionId: acp,
      prompt: [{ type: 'text', text: 'Only BRIDGE_OK' }],
      _meta: { orcaTicket: ticket }
    })
  await assert.rejects(prompt('forged'))
  assert.equal(sent, 0)
  const run = db.runs.createRun({
    objective: 'smoke',
    coordinatorHandle: 'coord',
    coordinatorPaneKey: null
  })
  function start(creator, agent, files = false) {
    const sessionId = randomUUID()
    const who = identity.structuredWorkerIdentities.register({
      agent,
      sessionId,
      handle: identity.mintStructuredWorkerHandle(),
      paneKey: identity.mintStructuredWorkerPaneKey(sessionId),
      worktreeId: 'ws',
      hostScope: { kind: 'local', hostId: 'local' },
      processIncarnation: identity.structuredWorkerProcessIncarnation(sessionId)
    })
    const { dispatch, task } = db.workerStarts.createStartingWorkerDispatch({
      creator,
      maxDepth: 4,
      taskSpec: 'Only BRIDGE_OK',
      taskRunId: run.id,
      startOptions: {
        agent,
        workspaceFiles: files,
        launch: { effective: { agent, model: 'Neon' } }
      }
    })
    db.workerAuthority.prepareStartingWorkerAuthority({
      ...who,
      hostScope: JSON.stringify(who.hostScope),
      dispatchId: dispatch.id,
      setupState: 'not_applicable',
      effects: [],
      terminalOwnership: 'created'
    })
    db.workerDispatches.markWorkerDispatchReady(dispatch.id)
    return { who, task, dispatch, sessionId }
  }
  const pi = start({ kind: 'system' }, 'pi')
  const creator = {
    kind: 'terminal',
    handle: pi.who.handle,
    paneKey: pi.who.paneKey,
    processIncarnation: pi.who.processIncarnation,
    orcaSessionId: pi.sessionId
  }
  const worker = start(creator, agentId)
  assert.equal(worker.dispatch.creator_dispatch_id, pi.dispatch.id)
  const location = {
    executionHostId: 'local',
    workspaceId: 'ws',
    workspaceKind: 'folder',
    wslDistro: null
  }
  setStructuredAgentSessionHost({
    deps: {
      store: {
        latestClearedFrom: () => null,
        getConversation: () => ({ location, provider: agentId })
      }
    }
  })
  const { sessionId } = worker
  const turnId = 'turn-1'
  const dispatch = (sessionId, turnId, send = prompt) =>
    managed.sendManagedPrompt({
      sessionId,
      agentId,
      instance: h.instance,
      turnId,
      model: 'Neon',
      activeWorker: true,
      current: () => true,
      send
    })
  assert.ok(managed.bindHarnessTask(sessionId, db, worker.dispatch.id))
  setPluginHookRunner({
    wants: () => true,
    run: async (_, event) => {
      assert.equal(event.actor.parentDispatchId, pi.dispatch.id)
      assert.equal(event.target.modelId, 'Neon')
      assert.ok(!JSON.stringify(event).includes('Only BRIDGE_OK'))
      return { kind: 'deny', pluginKey: 'policy', reason: 'blocked' }
    }
  })
  await assert.rejects(dispatch(sessionId, turnId), /blocked/)
  setPluginHookRunner(null)
  assert.equal(sent, 0)
  const reply = await dispatch(sessionId, turnId)
  assert.equal(reply.stopReason, 'end_turn')
  assert.equal(sent, 1)
  assert.ok(lastText.endsWith('Only BRIDGE_OK'))
  assert.deepEqual(updates, ['BRIDGE_OK'])
  const notifications = []
  const notify = (to, type, id) => {
    assert.equal(db.workerDispatches.getWorkerDispatch(worker.dispatch.id).state, 'succeeded')
    const mail = db.inbox.getMessageById(id)
    assert.equal(mail.sender_pane_key, worker.who.paneKey)
    assert.equal(
      orchestration('workers/lifecycle/lifecycle-reconciliation').reconcileLifecycleMessage(
        db,
        mail
      ).action,
      'completed'
    )
    assert.equal(mail.body, 'BRIDGE_OK')
    notifications.push([to, type])
  }
  const event = { sessionId, turnId, scope: location, outcome: 'success' }
  assert.equal(managed.settleHarnessTurn(db, { ...event, turnId: 'stale' }, notify), false)
  assert.equal(managed.settleHarnessTurn(db, event, notify), true)
  managed.settleHarnessTurn(db, event, notify)
  assert.deepEqual(notifications, [[`dispatch:${pi.dispatch.id}`, 'worker_done']])
  assert.equal(db.inbox.getUnreadMessages(`dispatch:${pi.dispatch.id}`, ['worker_done']).length, 1)
  assert.equal(db.inbox.getUnreadMessages(`run:${run.id}`, ['worker_done']).length, 0)
  console.log(
    'PASS catalog, model selection, forged ticket, policy denial, nested dispatch, one submission, one committed worker_done and direct parent notification'
  )
  const file = start({ kind: 'system' }, agentId, true)
  managed.bindHarnessTask(file.sessionId, db, file.dispatch.id)
  await assert.rejects(dispatch(file.sessionId, 'missing'), /permission/)
  assert.equal(sent, 1)
  grant.files = true
  const answer = await dispatch(file.sessionId, 'allowed')
  assert.match(answer._meta.result, /FILE_OK/)
  assert.equal(sent, 2)
  console.log('PASS separate file grant, exclusive handoff and verified result')
  blocked = true
  const cancel = start({ kind: 'system' }, agentId)
  managed.bindHarnessTask(cancel.sessionId, db, cancel.dispatch.id)
  const stopped = await dispatch(cancel.sessionId, 'cancel', (ticket) => {
    const job = prompt(ticket)
    setTimeout(() => void rpc('session/cancel', { sessionId: acp }), 100)
    return job
  })
  assert.equal(stopped.stopReason, 'cancelled')
  assert.equal(sent, 2)
  remove()
  assert.equal(harness.pluginHarness(agentId), undefined)
  assert.ok(registry.customAcpLaunchSpecFor(custom.id))
  console.log('PASS queued cancellation, disable and custom agent preservation')
} finally {
  setPluginHookRunner(null)
  setStructuredAgentSessionHost(null)
  remove?.()
  queue?.dispose()
  bridge?.close()
  if (child && child.exitCode === null) {
    const done = once(child, 'exit')
    child.kill()
    await done
  }
  db.close()
  await rm(root, { recursive: true, force: true })
}
