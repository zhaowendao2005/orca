import { resolve } from 'node:path'
import { api, fromActions, pages } from './release-request.mjs'
import { inspectDraft, checkTarget } from './release-assets.mjs'
import { personalVersion, RELEASE_REPOSITORY } from './release-manifest.mjs'

function sameQueue(run, candidate) {
  return (
    run.repository?.full_name === RELEASE_REPOSITORY &&
    run.head_repository?.full_name === RELEASE_REPOSITORY &&
    run.path === `.github/workflows/${candidate.workflow}` &&
    run.event === 'workflow_dispatch' &&
    run.head_branch === candidate.branch &&
    run.run_attempt === 1 &&
    run.display_title?.startsWith(`personal ${candidate.platform} ${candidate.channel} `)
  )
}

function compareRun(run, candidate) {
  if (!sameQueue(run, candidate)) {
    return null
  }
  const version = run.display_title.split(' ')
  if (version.length !== 4) {
    return null
  }
  let other
  try {
    other = personalVersion(version[3])
  } catch {
    return null
  }
  if (other.day > candidate.day) {
    return null
  }
  const current = personalVersion(candidate.version)
  if (other.day !== current.day) {
    return -1
  }
  for (const [i, part] of other.parts.entries()) {
    const diff = part - current.parts[i]
    if (diff) {
      return Math.sign(diff)
    }
  }
  return 0
}

const queued = new Set(['pending', 'queued', 'requested'])

async function cancelWaiting(id, candidate) {
  const path = `actions/runs/${id}`
  const { jobs } = await api(`${path}/jobs?filter=latest&per_page=100`)
  if (jobs.some((job) => job.status === 'in_progress' || job.started_at)) {
    return
  }
  const fresh = await api(path)
  if (compareRun(fresh, candidate) !== -1 || !queued.has(fresh.status)) {
    return
  }
  await api(`${path}/cancel`, { method: 'POST' })
  console.log(`Requested cancellation of older waiting run ${id}`)
}

export async function checkQueue(candidate, prune = false) {
  const path = `actions/workflows/${candidate.workflow}/runs`
  const older = []
  for await (const run of pages(path, 'workflow_runs')) {
    if (String(run.id) === process.env.GITHUB_RUN_ID) {
      continue
    }
    if (run.status === 'completed' && run.conclusion !== 'success') {
      continue
    }
    const order = compareRun(run, candidate)
    if (order === 1) {
      throw new Error(`Superseded by newer run ${run.id}`)
    }
    if (order === -1 && queued.has(run.status)) {
      older.push(run.id)
    }
  }
  if (prune) {
    for (const id of older) {
      await cancelWaiting(id, candidate)
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const candidate = fromActions()
  const admit = process.argv[2] === 'admit'
  if (admit && candidate.platform === 'mac') {
    const id = Number(process.env.DRAFT_ID)
    await inspectDraft(candidate, id)
    await checkTarget(candidate, id)
  }
  await checkQueue(candidate, admit)
}
