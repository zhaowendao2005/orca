import { createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  openAsBlob,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { api, pages } from './release-request.mjs'
import { qualifyDailyRelease, qualifyManualRelease } from './release-candidate.mjs'

const pinnedPublicKey = readFileSync(new URL('./release.pub', import.meta.url))
const sums = 'SHA256SUMS.txt'
function files(candidate) {
  const { filename, platform } = candidate
  return platform === 'mac'
    ? [filename, 'personal-release.json', 'personal-release.sig']
    : [filename, `${filename}.blockmap`, 'windows-build.json']
}

async function checksums(directory, candidate) {
  const hashes = new Map()
  for (const name of files(candidate)) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(join(directory, name))) {
      hash.update(chunk)
    }
    hashes.set(name, hash.digest('hex'))
  }
  const text = [...hashes].map(([name, hash]) => `${hash}  ${name}\n`).join('')
  hashes.set(sums, createHash('sha256').update(text).digest('hex'))
  return { text, hashes }
}

export async function writeSums(directory, candidate) {
  const { text } = await checksums(directory, candidate)
  writeFileSync(join(directory, sums), text, { flag: 'wx' })
}

export async function verifyFiles(directory, candidate) {
  const { channel, platform, source, version, filename } = candidate
  if (platform === 'mac') {
    const info = candidate.manual
      ? await qualifyManualRelease({ candidate, directory, pinnedPublicKey })
      : await qualifyDailyRelease({ channel, directory, pinnedPublicKey })
    if (
      info.tag !== candidate.tag ||
      info.sourceCommit !== source ||
      info.version !== version ||
      info.assets.length !== 1 ||
      info.assets[0] !== filename
    ) {
      throw new Error('Signed package does not match this dispatch.')
    }
  } else {
    const info = JSON.parse(readFileSync(join(directory, 'windows-build.json'), 'utf8'))
    if (
      info.source !== source ||
      info.version !== version ||
      info.platform !== 'win32' ||
      info.arch !== 'x64' ||
      info.run !== process.env.GITHUB_RUN_ID ||
      info.channel !== channel ||
      info.tag !== candidate.tag
    ) {
      throw new Error('Windows artifact does not belong to this run.')
    }
  }
  const { text, hashes } = await checksums(directory, candidate)
  if (readFileSync(join(directory, sums), 'utf8') !== text) {
    throw new Error('Invalid SHA256SUMS.')
  }
  return hashes
}

function checkDraft(release, candidate) {
  if (
    !release.draft ||
    release.tag_name !== candidate.stagingTag ||
    release.target_commitish !== candidate.source ||
    release.prerelease !== candidate.prerelease ||
    release.name !== title(candidate)
  ) {
    throw new Error('Unexpected release draft.')
  }
}

function title({ platform, channel, version }) {
  return `Orca Personal ${platform} ${channel} ${version}`
}

export async function checkTarget(candidate, id) {
  const { prefix, tag } = candidate
  if (candidate.manual) {
    const head = await api(`git/ref/heads/${candidate.branch}`)
    if (head.object.sha !== candidate.source) {
      throw new Error('The manual release must match the current development branch.')
    }
  }
  for await (const row of pages('releases')) {
    if (row.tag_name === candidate.stagingTag && row.id !== id) {
      throw new Error('A draft already exists for this version. Review it before retrying.')
    }
    if (
      row.tag_name === tag ||
      (new RegExp(`^${prefix}20[0-9]{6}$`).test(row.tag_name) &&
        row.tag_name > prefix + candidate.day)
    ) {
      throw new Error(`Conflicting or newer release: ${row.tag_name}`)
    }
  }
  const refs = await api(`git/matching-refs/tags/${tag}`)
  if (refs.some((ref) => ref.ref === `refs/tags/${tag}`)) {
    throw new Error(`Tag already exists: ${tag}`)
  }
}

export async function createDraft(directory, candidate) {
  await checkTarget(candidate)
  const draft = await api('releases', {
    method: 'POST',
    json: {
      tag_name: candidate.stagingTag,
      target_commitish: candidate.source,
      draft: true,
      prerelease: candidate.prerelease,
      name: title(candidate),
      make_latest: 'false'
    }
  })
  checkDraft(draft, candidate)
  console.log(`Staging draft ${draft.id} for ${candidate.tag}`)
  for (const name of [...files(candidate), sums]) {
    const file = await openAsBlob(join(directory, name))
    await api(`releases/${draft.id}/assets?name=${name}`, { method: 'POST', file })
  }
  return draft.id
}

export async function inspectDraft(candidate, id, hashes) {
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new Error('Invalid draft ID.')
  }
  const draft = await api(`releases/${id}`)
  checkDraft(draft, candidate)
  const names = [...files(candidate), sums]
  if (draft.assets.length !== names.length) {
    throw new Error('Unexpected draft asset count.')
  }
  for (const name of names) {
    const asset = draft.assets.find((item) => item.name === name)
    const limit = name === candidate.filename ? 1024 ** 3 : 8 * 1024 ** 2
    if (
      !asset ||
      asset.state !== 'uploaded' ||
      !Number.isSafeInteger(asset.size) ||
      asset.size < 1 ||
      asset.size > limit ||
      (hashes && asset.digest !== `sha256:${hashes.get(name)}`)
    ) {
      throw new Error(`Missing or changed asset: ${name}`)
    }
  }
  return draft.assets
}

export async function downloadDraft(directory, candidate, id) {
  for (const asset of await inspectDraft(candidate, id)) {
    const stream = await api(`releases/assets/${asset.id}`, { download: true })
    await pipeline(stream, createWriteStream(join(directory, asset.name), { flags: 'wx' }))
  }
}
