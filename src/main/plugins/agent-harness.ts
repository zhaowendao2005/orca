import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { join, relative, isAbsolute, sep } from 'node:path'
import { z } from 'zod'
import { isValidCustomAcpAgentId } from '#shared/acp/custom-acp-agent-id'
import { PLUGIN_HOOK_SPECS } from '#shared/plugins/events/plugin-hook-payloads'
import { runPluginHook } from './hooks/plugin-hook-dispatch'
import {
  addPluginAcpEntries,
  customAcpLaunchSpecFor
} from '../acp/launch/custom-acp-launch-registry'
import { buildCustomAcpLaunchSpec } from '../acp/launch/custom-acp-launch-spec'
import type { PluginWorkerSpawnSpec } from './workers/worker-supervision/plugin-worker-startup'
import type { PluginWorkerHandle } from './workers/parent-process/plugin-host-process-types'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'

const metadata = z.strictObject({ port: z.number().int().min(1).max(65535) })
const catalog = z.object({
  revision: z.string().min(1).max(128),
  models: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(512),
        label: z.string().min(1).max(128),
        providerId: z.string().min(1).max(80).optional(),
        isDefault: z.boolean()
      })
    )
    .min(1)
    .max(500)
})
type Harness = {
  id: string
  name: string
  pluginKey: string
  instance: string
  control: (params: unknown) => Promise<unknown>
}
const harnesses = new Map<string, Harness>()

export function pluginHarness(id: string | undefined) {
  if (!id) {
    return
  }
  const h = harnesses.get(id)
  return h && customAcpLaunchSpecFor(id)?.harnessInstance === h.instance ? h : undefined
}

export function installedHarnesses() {
  return [...harnesses.values()]
    .filter((h) => pluginHarness(h.id))
    .map(({ id, name, pluginKey, instance }) => ({
      id,
      name,
      pluginKey,
      revision: instance,
      source: 'plugin' as const,
      executionHostId: 'local' as const,
      capabilities: {
        chat: true,
        worker: true,
        terminal: false,
        effort: false,
        model: true,
        canDispatch: false
      }
    }))
}

export async function registerPluginHarnesses(
  spec: PluginWorkerSpawnSpec,
  handle: PluginWorkerHandle
) {
  if (!spec.allowProposed || !spec.agentHarnesses?.length) {
    return
  }
  if (!handle.agentHarness || !spec.grantedCapabilities.includes('workspace:read')) {
    throw new Error('ACP requires an approved workspace reader')
  }
  const control = handle.agentHarness.bind(handle)
  const root = await realpath(spec.rootDir)
  const pending: Harness[] = []
  const entries = []
  for (const descriptor of spec.agentHarnesses) {
    const { id, name } = descriptor
    if (!descriptor.platforms.some((p) => p === process.platform)) {
      continue
    }
    if (
      !isValidCustomAcpAgentId(id) ||
      customAcpLaunchSpecFor(id) ||
      pending.some((h) => h.id === id)
    ) {
      throw new Error('Invalid or duplicate agent id')
    }
    const path = await realpath(join(root, descriptor.entry))
    const local = relative(root, path)
    if (
      !local ||
      local === '..' ||
      local.startsWith(`..${sep}`) ||
      isAbsolute(local) ||
      !path.endsWith('.mjs') ||
      !(await stat(path)).isFile()
    ) {
      throw new Error('Invalid ACP entry')
    }
    const instance = randomUUID()
    const { port } = metadata.parse(await control({ kind: 'open', instance, agentId: id }))
    const config = {
      id,
      name,
      command: process.execPath,
      args: [path],
      env: { ELECTRON_RUN_AS_NODE: '1', ORCA_ACP_PORT: String(port) }
    }
    const base = buildCustomAcpLaunchSpec(config)
    const harness = { id, name, instance, pluginKey: spec.pluginKey, control }
    const launch = {
      ...base,
      harnessInstance: instance,
      verifyHarness: async () => {
        if (pluginHarness(id) !== harness) {
          throw new Error('Inactive ACP agent')
        }
        await spec.verifyHarness?.()
        if (
          pluginHarness(id) !== harness ||
          (await realpath(join(root, descriptor.entry))) !== path
        ) {
          throw new Error('ACP entry changed')
        }
      },
      resolveSessionMeta: async () => ({ orcaModels: (await harnessCatalog(harness, '')).models }),
      keepsEverySession: undefined,
      instructionsInWorkspace: undefined,
      instructions: { eachStart: true, launch: async () => ({}) },
      processCwd: () => root,
      userLaunchArgs: () => [],
      scrubEnvironment: (env: Record<string, string>) =>
        Object.keys(env).filter(
          (key) =>
            ![
              'HOME',
              'USERPROFILE',
              'PATH',
              'SystemRoot',
              'TMPDIR',
              'TEMP',
              'ELECTRON_RUN_AS_NODE',
              'ORCA_ACP_PORT'
            ].includes(key)
        ),
      permissionModeConfig: { values: { ask: 'ask' } },
      modelDiscovery: {
        kind: 'session' as const,
        listingNamesConfiguredModel: true,
        listsOnDemand: true as const
      }
    }
    entries.push({ config, spec: launch, signature: instance, launchSignature: instance })
    pending.push(harness)
  }
  const remove = addPluginAcpEntries(entries)
  for (const h of pending) {
    harnesses.set(h.id, h)
  }
  return () => {
    for (const h of pending) {
      if (harnesses.get(h.id) === h) {
        harnesses.delete(h.id)
      }
    }
    remove()
  }
}

export async function harnessCatalog(h: Harness, workspaceId: string) {
  const data = catalog.parse(
    await h.control({ kind: 'catalog', agentId: h.id, instance: h.instance, workspaceId })
  )
  if (
    pluginHarness(h.id) !== h ||
    new Set(data.models.map((m) => m.id)).size !== data.models.length ||
    data.models.filter((m) => m.isDefault).length !== 1
  ) {
    throw new OrchestrationError('capability_unsupported', 'Cannot verify the ACP model catalog.')
  }
  return {
    ...data,
    origin: 'probe' as const,
    source: 'plugin',
    pluginKey: h.pluginKey,
    fetchedAt: Date.now(),
    listingNamesConfiguredModel: true,
    models: data.models.map((m) => ({ ...m, efforts: [] }))
  }
}

type DispatchCheck = z.output<(typeof PLUGIN_HOOK_SPECS)['agent.dispatch.before']['payload']>
export async function checkDispatch(event: DispatchCheck) {
  await runPluginHook(
    'agent.dispatch.before',
    PLUGIN_HOOK_SPECS['agent.dispatch.before'].payload,
    event
  )
}

export async function resolveHarnessModel(h: Harness, workspaceId: string, requested?: string) {
  const { models, revision } = await harnessCatalog(h, workspaceId)
  const model = models.find((m) => (requested === undefined ? m.isDefault : m.id === requested))
  if (!model) {
    throw new OrchestrationError(
      'capability_unsupported',
      'The requested ACP model is unavailable.'
    )
  }
  return { model, revision }
}

const grants = new Map<string, { owner: string; verify: () => Promise<void> }>()

export async function verifyHarnessGrant(pluginKey: string, ticket: unknown) {
  const grant = typeof ticket === 'string' ? grants.get(ticket) : undefined
  if (!grant || grant.owner !== pluginKey) {
    throw new Error('ACP grant revoked')
  }
  await grant.verify()
  if (grants.get(String(ticket)) !== grant) {
    throw new Error('ACP grant revoked')
  }
}

export async function issueHarnessGrant(
  h: Harness,
  context: Record<string, unknown>,
  verify: () => Promise<void>
) {
  await verify()
  if (pluginHarness(h.id) !== h) {
    throw new Error('ACP registration changed')
  }
  const ticket = randomUUID()
  grants.set(ticket, { owner: h.pluginKey, verify })
  const release = () => grants.delete(ticket)
  try {
    await h.control({ kind: 'authorize', instance: h.instance, ticket, context })
    return { ticket, release }
  } catch (error) {
    release()
    throw error
  }
}
