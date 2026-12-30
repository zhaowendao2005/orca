import { createHash } from 'node:crypto'
import { constants, createReadStream, lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import {
  personalVersion,
  releaseIdentity,
  RELEASE_REPOSITORY,
  verifyArtifact,
  verifyReleaseMetadata
} from './release-manifest.mjs'

const api = `https://api.github.com/repos/${RELEASE_REPOSITORY}/releases`
const downloads = `https://github.com/${RELEASE_REPOSITORY}/releases/download`
const assetHosts = ['release-assets.githubusercontent.com', 'objects.githubusercontent.com']

async function github(url, asset) {
  const signal = AbortSignal.timeout(15000)
  const get = (address) => fetch(address, { signal, redirect: 'manual' })
  let response = await get(url)
  if (asset && [301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel()
    const target = new URL(response.headers.get('location'))
    if (
      target.protocol !== 'https:' ||
      !assetHosts.includes(target.host) ||
      target.username ||
      target.password
    ) {
      throw new Error('Refusing a redirect outside GitHub release storage.')
    }
    response = await get(target)
  }
  if (response.status !== 200 || !response.body) {
    throw new Error(`Personal release request failed (HTTP ${response.status}).`)
  }
  return response.body
}

async function small(response, limit) {
  const chunks = []
  let length = 0
  for await (const bytes of response) {
    length += bytes.length
    if (length > limit) {
      throw new Error('Oversized personal release response.')
    }
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

async function latestTag(channel) {
  const pattern = new RegExp(`^personal-${channel}-20[0-9]{6}$`)
  const tags = []
  for (let page = 1; page <= 5; page++) {
    const bytes = await small(
      await github(`${api}?per_page=100&page=${page}`, false),
      8 * 1024 ** 2
    )
    const releases = JSON.parse(bytes.toString())
    if (!Array.isArray(releases)) {
      throw new Error('Invalid personal release list.')
    }
    for (const release of releases) {
      if (
        release.draft !== false ||
        typeof release.tag_name !== 'string' ||
        !pattern.test(release.tag_name)
      ) {
        continue
      }
      if (release.prerelease !== (channel === 'development')) {
        throw new Error('Unexpected personal release channel.')
      }
      tags.push(release.tag_name)
    }
    if (releases.length < 100) {
      return tags.sort().at(-1)
    }
  }
  throw new Error('The release search exceeded the page limit.')
}

function local(directory, name) {
  if (!isAbsolute(directory) || realpathSync(directory) !== directory) {
    throw new Error('Use a physical, absolute personal release directory.')
  }
  const file = join(directory, name)
  if (!lstatSync(file).isFile()) {
    throw new Error('Invalid local release file.')
  }
  return createReadStream(file, { flags: constants.O_RDONLY | constants.O_NOFOLLOW })
}

export function newer(version, current) {
  const target = personalVersion(version)
  const installed = personalVersion(current)
  const i = target.parts.findIndex((n, index) => n !== installed.parts[index])
  return i !== -1 && target.parts[i] > installed.parts[i] && target.day >= installed.day
}

export async function checkRelease({ source, channel, publicKey, current }) {
  const today = releaseIdentity(channel).day
  personalVersion(current)
  const remote = source === 'github'
  const tag = remote ? await latestTag(channel) : undefined
  if (remote && !tag) {
    return null
  }
  const read = (name) =>
    remote ? github(`${downloads}/${tag}/${name}`, true) : local(source, name)
  const bytes = await small(await read('personal-release.json'), 65536)
  const signature = await small(await read('personal-release.sig'), 64)
  const manifest = verifyReleaseMetadata({ bytes, signature, publicKey, channel })
  if (manifest.schema !== 2 || (remote && tag !== manifest.tag)) {
    throw new Error('Personal Mac release identity mismatch.')
  }
  if (manifest.day > today) {
    throw new Error('Refusing a future release.')
  }
  if (!newer(manifest.version, current)) {
    return null
  }
  if (!remote) {
    await verifyArtifact(source, manifest.artifacts[0])
  }
  return { manifest, digest: createHash('sha256').update(bytes).digest('hex') }
}
