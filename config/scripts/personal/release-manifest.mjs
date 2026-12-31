import { createPrivateKey, sign } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  artifactEntry,
  releaseIdentity,
  RELEASE_REPOSITORY,
  safeName,
  validateMetadata,
  verifySignedManifest
} from '../../../src/main/updater/personal/release-manifest.mjs'
export {
  releaseIdentity,
  RELEASE_REPOSITORY,
  verifySignedManifest,
  personalVersion,
  verifyReleaseMetadata,
  verifyArtifact
} from '../../../src/main/updater/personal/release-manifest.mjs'

export async function createSignedManifest({
  channel,
  sourceCommit,
  darwinArm64,
  win32X64,
  version,
  expectedManualTag,
  privateKey,
  date
}) {
  const mac = version !== undefined
  if (mac && win32X64 !== undefined) {
    throw new Error('Mac releases only accept a Mac artifact.')
  }
  const manifest = {
    ...(mac ? { schema: 2, version } : { schema: 1 }),
    repository: RELEASE_REPOSITORY,
    ...releaseIdentity(channel, date),
    ...(expectedManualTag === undefined ? {} : { tag: expectedManualTag }),
    sourceCommit,
    artifacts: await Promise.all([
      artifactEntry('darwin-arm64', darwinArm64),
      ...(mac ? [] : [artifactEntry('win32-x64', win32X64)])
    ])
  }
  if (!validateMetadata(manifest, channel, expectedManualTag)) {
    throw new Error('Invalid personal release metadata.')
  }
  const key = createPrivateKey(privateKey)
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('The release key must be Ed25519.')
  }
  const bytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)
  return { bytes, signature: sign(null, bytes, key) }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [mode, channel, directory, keyPath, sourceCommit, darwinName, versionOrWindowsName] =
    process.argv.slice(2)
  if (!directory || !keyPath) {
    throw new Error('Provide the artifact directory and a release key path.')
  }
  if (mode === 'prepare' || mode === 'prepare-mac') {
    const mac = mode === 'prepare-mac'
    if (!safeName.test(darwinName ?? '') || !safeName.test(versionOrWindowsName ?? '')) {
      throw new Error('Pass artifact filenames or a Mac ZIP filename and personal version.')
    }
    const result = await createSignedManifest({
      channel,
      sourceCommit,
      darwinArm64: join(directory, darwinName),
      ...(mac
        ? { version: versionOrWindowsName }
        : { win32X64: join(directory, versionOrWindowsName) }),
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
    throw new Error('Use prepare, prepare-mac or verify.')
  }
}
