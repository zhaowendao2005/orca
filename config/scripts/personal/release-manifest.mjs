import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const RELEASE_REPOSITORY = 'zhaowendao2005/orca'
const platforms = { 'darwin-arm64': '.zip', 'win32-x64': '.exe' }
const safeName = /^[A-Za-z0-9][A-Za-z0-9._-]+$/

export function releaseIdentity(channel, date = new Date()) {
  if (channel !== 'development' && channel !== 'stable')
    throw new Error('Invalid personal channel.')
  const day = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
    .format(date)
    .replaceAll('-', '')
  return { channel, day, tag: 'personal-' + channel + '-' + day }
}

async function artifactEntry(platform, file) {
  const name = basename(file)
  if (!safeName.test(name) || !platforms[platform] || !name.endsWith(platforms[platform])) {
    throw new Error('Unexpected release artifact: ' + name)
  }
  const hash = createHash('sha256')
  let size = 0
  for await (const bytes of createReadStream(file)) {
    size += bytes.length
    hash.update(bytes)
  }
  if (size === 0) throw new Error('Release artifact is empty.')
  return { platform, name, size, sha256: hash.digest('hex') }
}

function validateMetadata(manifest, expectedChannel) {
  const { day, tag, channel, repository, sourceCommit, artifacts } = manifest
  return (
    manifest.schema === 1 &&
    (channel === 'development' || channel === 'stable') &&
    channel === expectedChannel &&
    repository === RELEASE_REPOSITORY &&
    typeof day === 'string' &&
    /^20[0-9]{6}$/.test(day) &&
    tag === 'personal-' + channel + '-' + day &&
    typeof sourceCommit === 'string' &&
    /^[0-9a-f]{40}$/.test(sourceCommit) &&
    Array.isArray(artifacts) &&
    artifacts.length === 2 &&
    new Set(artifacts.map((a) => a.platform)).size === 2 &&
    artifacts.every(
      ({ platform, name, size, sha256 }) =>
        typeof name === 'string' &&
        safeName.test(name) &&
        platforms[platform] &&
        name.endsWith(platforms[platform]) &&
        Number.isSafeInteger(size) &&
        size > 0 &&
        /^[0-9a-f]{64}$/.test(sha256)
    )
  )
}

export async function createSignedManifest({
  channel,
  sourceCommit,
  darwinArm64,
  win32X64,
  privateKey,
  date
}) {
  const manifest = {
    schema: 1,
    repository: RELEASE_REPOSITORY,
    ...releaseIdentity(channel, date),
    sourceCommit,
    artifacts: await Promise.all([
      artifactEntry('darwin-arm64', darwinArm64),
      artifactEntry('win32-x64', win32X64)
    ])
  }
  if (!validateMetadata(manifest, channel)) throw new Error('Invalid personal release metadata.')
  const key = createPrivateKey(privateKey)
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('The release key must be Ed25519.')
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n')
  return { bytes, signature: sign(null, bytes, key) }
}

export async function verifySignedManifest({ bytes, signature, publicKey, channel, directory }) {
  const key = createPublicKey(publicKey)
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, signature)) {
    throw new Error('The personal release manifest signature does not match the pinned key.')
  }
  const manifest = JSON.parse(bytes.toString())
  if (!validateMetadata(manifest, channel))
    throw new Error('The release metadata does not match this channel.')
  await Promise.all(
    manifest.artifacts.map(async (entry) => {
      const actual = await artifactEntry(entry.platform, join(directory, entry.name))
      if (actual.size !== entry.size || actual.sha256 !== entry.sha256) {
        throw new Error('Release artifact integrity check failed: ' + entry.name)
      }
    })
  )
  return manifest
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, channel, directory, keyPath, sourceCommit, darwinName, windowsName] =
    process.argv.slice(2)
  if (!directory || !keyPath)
    throw new Error('Provide the artifact directory and a release key path.')
  if (mode === 'prepare') {
    if (!safeName.test(darwinName ?? '') || !safeName.test(windowsName ?? '')) {
      throw new Error('Pass artifact filenames from the release directory.')
    }
    const result = await createSignedManifest({
      channel,
      sourceCommit,
      darwinArm64: join(directory, darwinName),
      win32X64: join(directory, windowsName),
      privateKey: readFileSync(keyPath)
    })
    writeFileSync(join(directory, 'personal-release.json'), result.bytes, { flag: 'wx' })
    writeFileSync(join(directory, 'personal-release.sig'), result.signature, { flag: 'wx' })
  } else if (mode === 'verify') {
    const result = await verifySignedManifest({
      bytes: readFileSync(join(directory, 'personal-release.json')),
      signature: readFileSync(join(directory, 'personal-release.sig')),
      publicKey: readFileSync(keyPath),
      channel,
      directory
    })
    console.log(result.tag)
  } else {
    throw new Error('Use prepare or verify.')
  }
}
