import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { execFileSync, fork } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { qualifyDailyRelease } from './release-candidate.mjs'
import { openPersonalProfileFixture } from '../../../src/main/startup/profile-startup/personal-profile-fixture.ts'
import { createSignedManifest, releaseIdentity, verifySignedManifest } from './release-manifest.mjs'

const root = execFileSync(
  process.execPath,
  ['config/scripts/personal/setup-profile-simulation.mjs'],
  {
    encoding: 'utf8',
    timeout: 5_000
  }
).trim()
try {
  const first = openPersonalProfileFixture(root)
  assert.equal(first.mode, 'development')
  assert.throws(() => openPersonalProfileFixture(root), { code: 'EEXIST' })
  const cancel = first.planSwitch()
  assert.throws(() => first.planSwitch(), /already pending/)
  cancel()
  first.planSwitch()
  first.release()
  const challenge = randomUUID()
  const writer = fork(
    fileURLToPath(new URL('./fixture-writer.mjs', import.meta.url)),
    [root, challenge],
    {
      stdio: ['ignore', 'ignore', 'inherit', 'ipc']
    }
  )
  const writerExit = once(writer, 'exit')
  try {
    const [ready] = await once(writer, 'message', { signal: AbortSignal.timeout(2500) })
    assert.deepEqual(ready, { kind: 'ready', challenge })
    assert.throws(() => openPersonalProfileFixture(root), { code: 'EEXIST' })
    writer.send({ kind: 'request-graceful-exit', challenge })
    const deadline = once(AbortSignal.timeout(2500), 'abort').then(() => {
      throw new Error('Fixture writer did not exit in time.')
    })
    assert.deepEqual(await Promise.race([writerExit, deadline]), [0, null])
  } finally {
    if (writer.exitCode === null && writer.signalCode === null) {
      writer.kill()
      await writerExit
    }
  }
  const writerStopped = openPersonalProfileFixture(root)
  const oldBackups = new Set(readdirSync(root))
  writerStopped.planSwitch()
  writerStopped.release()
  const next = openPersonalProfileFixture(root)
  assert.equal(next.mode, 'simulated-production')
  assert.equal(
    readFileSync(join(next.profile, 'orca-fixture.txt'), 'utf8'),
    'simulated-production\nwriter flushed before exit'
  )
  const backup = readdirSync(root).find(
    (file) => file.startsWith('backup-') && !oldBackups.has(file)
  )
  assert.ok(backup)
  writeFileSync(join(next.profile, 'orca-fixture.txt'), 'updated simulation')
  assert.equal(
    readFileSync(join(root, backup, 'orca-fixture.txt'), 'utf8'),
    'simulated-production\nwriter flushed before exit'
  )
  next.planSwitch()
  next.release()
  const restored = openPersonalProfileFixture(root)
  assert.equal(restored.mode, 'development')
  assert.equal(readFileSync(join(restored.profile, 'orca-fixture.txt'), 'utf8'), 'development')
  restored.release()
  symlinkSync(join(root, 'fixture.json'), join(root, 'simulated-production', 'symlink'))
  assert.throws(() => openPersonalProfileFixture(root), /links or special files/)
  assert.throws(() => openPersonalProfileFixture('/Applications/Orca.app'), /only accepts/)

  const artifacts = join(root, 'artifacts')
  mkdirSync(artifacts)
  const darwinArm64 = join(artifacts, 'synthetic-mac.zip')
  const win32X64 = join(artifacts, 'synthetic-windows.exe')
  writeFileSync(darwinArm64, 'synthetic mac bytes')
  writeFileSync(win32X64, 'synthetic windows bytes')
  const pair = generateKeyPairSync('ed25519')
  const privateKey = pair.privateKey.export({ format: 'pem', type: 'pkcs8' })
  const publicKey = pair.publicKey.export({ format: 'pem', type: 'spki' })
  const badKey = generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' })
  const date = new Date('2026-12-30T15:59:59Z')
  assert.equal(releaseIdentity('development', date).tag, 'personal-development-20261230')
  assert.equal(
    releaseIdentity('stable', new Date('2026-12-30T16:00:00Z')).tag,
    'personal-stable-20261231'
  )
  const input = await createSignedManifest({
    channel: 'development',
    sourceCommit: '1234567890abcdef1234567890abcdef12345678',
    darwinArm64,
    win32X64,
    privateKey,
    date
  })
  writeFileSync(join(artifacts, 'personal-release.json'), input.bytes)
  writeFileSync(join(artifacts, 'personal-release.sig'), input.signature)
  const release = { channel: 'development', directory: artifacts, pinnedPublicKey: publicKey }
  await assert.rejects(
    () => qualifyDailyRelease({ ...release, now: new Date('2026-12-30T12:59:59Z') }),
    /21:00/
  )
  assert.equal(
    (await qualifyDailyRelease({ ...release, now: new Date('2026-12-30T13:00:00Z') })).prerelease,
    true
  )
  const verification = { ...input, publicKey, channel: 'development', directory: artifacts }
  assert.equal((await verifySignedManifest(verification)).tag, 'personal-development-20261230')
  await assert.rejects(
    () => verifySignedManifest({ ...verification, publicKey: badKey }),
    /signature/
  )
  await assert.rejects(
    () => verifySignedManifest({ ...verification, channel: 'stable' }),
    /channel/
  )
  writeFileSync(win32X64, 'synthetic windows tampered bytes')
  await assert.rejects(() => verifySignedManifest(verification), /integrity/)
  console.log(
    'PASS fixture writer exit, lease, cancel, backup, return, 21:00 gate, wrong-key and tamper checks'
  )
} finally {
  rmSync(root, { recursive: true })
}
