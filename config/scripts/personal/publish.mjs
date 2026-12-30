import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { api, fromActions } from './release-request.mjs'
import { checkQueue } from './release-queue.mjs'
import {
  checkTarget,
  createDraft,
  downloadDraft,
  inspectDraft,
  verifyFiles
} from './release-assets.mjs'

const candidate = fromActions()
const mac = candidate.platform === 'mac'
if (!mac && process.env.PUBLISH !== 'true') {
  throw new Error('Windows publication not authorized.')
}
const directory = mac ? mkdtempSync(join(process.env.RUNNER_TEMP, 'personal-')) : 'windows-assets'
try {
  let id = Number(process.env.DRAFT_ID)
  await checkQueue(candidate)
  if (mac) {
    await checkTarget(candidate, id)
    await downloadDraft(directory, candidate, id)
  }
  const hashes = await verifyFiles(directory, candidate)
  if (!mac) {
    id = await createDraft(directory, candidate)
  }
  await checkTarget(candidate, id)
  await inspectDraft(candidate, id, hashes)
  await checkQueue(fromActions())
  const { tag, source } = candidate
  // Creating a ref fails atomically if someone already claimed this tag.
  await api('git/refs', { method: 'POST', json: { ref: `refs/tags/${tag}`, sha: source } })
  const ref = await api(`git/ref/tags/${tag}`)
  if (ref.object.type !== 'commit' || ref.object.sha !== source) {
    throw new Error('Tag mismatch.')
  }
  const published = await api(`releases/${id}`, {
    method: 'PATCH',
    json: { tag_name: tag, draft: false, make_latest: 'false' }
  })
  if (published.draft || published.tag_name !== tag) {
    throw new Error('Check release state manually.')
  }
  console.log(published.html_url)
} finally {
  if (mac) {
    rmSync(directory, { recursive: true, force: true })
  }
}
