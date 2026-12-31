import { createHash, createPublicKey, verify } from 'node:crypto'
import { constants, createReadStream, lstatSync } from 'node:fs'
import { basename, join } from 'node:path'
import editions from '../../../shared/app-lifecycle/identity/personal-editions.json' with { type: 'json' }

export const RELEASE_REPOSITORY = 'zhaowendao2005/orca'
const platforms = { 'darwin-arm64': '.zip', 'win32-x64': '.exe' }
export const safeName = /^[A-Za-z0-9][A-Za-z0-9._-]+$/

export function personalVersion(version) {
  const match =
    typeof version === 'string' &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-personal\.(20\d{6})\.([1-9]\d*)$/.exec(version)
  if (!match || !match.slice(1).every((n) => Number.isSafeInteger(Number(n)))) {
    throw new Error('Invalid personal Mac version.')
  }
  const day = match[4]
  const date = new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T00:00:00Z`)
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10).replaceAll('-', '') !== day) {
    throw new Error('Invalid personal Mac build date.')
  }
  return { day, parts: match.slice(1).map(Number) }
}

export function releaseIdentity(channel, date = new Date()) {
  if (channel !== 'development' && channel !== 'stable') {
    throw new Error('Invalid personal channel.')
  }
  const day = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
    .format(date)
    .replaceAll('-', '')
  return { channel, day, tag: `personal-${channel}-${day}` }
}

export async function artifactEntry(platform, file, limit = Infinity) {
  const name = basename(file)
  if (
    !safeName.test(name) ||
    !Object.hasOwn(platforms, platform) ||
    !name.endsWith(platforms[platform]) ||
    !lstatSync(file).isFile()
  ) {
    throw new Error(`Unexpected release artifact: ${name}`)
  }
  const hash = createHash('sha256')
  let size = 0
  const flags =
    process.platform === 'darwin' ? constants.O_RDONLY | constants.O_NOFOLLOW : constants.O_RDONLY
  for await (const bytes of createReadStream(file, { flags })) {
    size += bytes.length
    if (size > limit) {
      throw new Error(`Release artifact integrity check failed (oversized): ${name}`)
    }
    hash.update(bytes)
  }
  if (size === 0) {
    throw new Error('Release artifact is empty.')
  }
  return { platform, name, size, sha256: hash.digest('hex') }
}

export function validateMetadata(manifest, expectedChannel, expectedManualTag) {
  const { day, tag, channel, repository, sourceCommit, artifacts } = manifest
  const mac = manifest.schema === 2
  const edition = channel === 'development' ? editions.development : editions.production
  return (
    (mac || manifest.schema === 1) &&
    (channel === 'development' || channel === 'stable') &&
    channel === expectedChannel &&
    repository === RELEASE_REPOSITORY &&
    typeof day === 'string' &&
    /^20[0-9]{6}$/.test(day) &&
    (expectedManualTag === undefined
      ? tag === `personal-${channel}-${day}`
      : mac &&
        channel === 'development' &&
        tag === expectedManualTag &&
        tag === `personal-manual-development-${manifest.version}`) &&
    typeof sourceCommit === 'string' &&
    /^[0-9a-f]{40}$/.test(sourceCommit) &&
    Array.isArray(artifacts) &&
    artifacts.length === (mac ? 1 : 2) &&
    new Set(artifacts.map((a) => a.platform)).size === artifacts.length &&
    (!mac ||
      (personalVersion(manifest.version).day === day &&
        artifacts[0].platform === 'darwin-arm64' &&
        artifacts[0].name === `${edition.packageName}-${manifest.version}-arm64.zip` &&
        artifacts[0].size <= 1024 ** 3)) &&
    artifacts.every(
      ({ platform, name, size, sha256 }) =>
        typeof name === 'string' &&
        safeName.test(name) &&
        typeof platform === 'string' &&
        Object.hasOwn(platforms, platform) &&
        name.endsWith(platforms[platform]) &&
        Number.isSafeInteger(size) &&
        size > 0 &&
        typeof sha256 === 'string' &&
        /^[0-9a-f]{64}$/.test(sha256)
    )
  )
}

export function verifyReleaseMetadata({ bytes, signature, publicKey, channel, expectedManualTag }) {
  const key = createPublicKey(publicKey)
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, signature)) {
    throw new Error('The personal release manifest signature does not match the pinned key.')
  }
  const manifest = JSON.parse(bytes.toString())
  if (!validateMetadata(manifest, channel, expectedManualTag)) {
    throw new Error('The release metadata does not match this channel.')
  }
  return manifest
}

export async function verifyArtifact(directory, entry) {
  if (!safeName.test(entry.name)) {
    throw new Error('Invalid release artifact path.')
  }
  const actual = await artifactEntry(entry.platform, join(directory, entry.name), entry.size)
  if (actual.size !== entry.size || actual.sha256 !== entry.sha256) {
    throw new Error(`Release artifact integrity check failed: ${entry.name}`)
  }
}

export async function verifySignedManifest({ directory, ...input }) {
  const manifest = verifyReleaseMetadata(input)
  await Promise.all(manifest.artifacts.map((entry) => verifyArtifact(directory, entry)))
  return manifest
}
