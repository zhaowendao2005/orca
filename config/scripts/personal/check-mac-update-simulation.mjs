import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createSignedManifest, releaseIdentity } from './release-manifest.mjs'
import { PersonalUpdateChecks } from '../../../src/main/updater/personal/personal-update-checks.ts'
import {
  pendingUpdate,
  requireSettledUpdate,
  withPersonalOperation
} from '../../../src/main/updater/personal/personal-update-guard.ts'
import {
  recoverPersonalUpdate,
  withPersonalUpdateCheckpoint
} from '../../../src/main/updater/personal/personal-update-rollback.ts'

if (process.platform !== 'darwin' || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Run only as a background Mac development check.')
}

const root = mkdtempSync(join(homedir(), '.cache', 'orca-update-simulation-'))
const app = join(root, 'Orca Personal Dev.app')
const profile = join(root, 'Orca Personal Dev')
const source = join(root, 'fixture')
const keyPath = join(root, 'test.pub')
const build = join(app, 'build')
const data = join(profile, 'fixture-data')
const wal = join(profile, 'fixture-wal')
const marker = pendingUpdate(profile)
const originalFetch = globalThis.fetch
const read = (path) => readFileSync(path, 'utf8')
const pair = {
  edition: 'development',
  app,
  profile,
  verifyBuild: async (path) => read(join(path, 'build')),
  assertIdle: async () => assert(!existsSync(join(root, 'busy')), 'writer present')
}

try {
  for (const dir of [app, profile, source]) {
    mkdirSync(dir, { mode: 0o700 })
  }
  const date = new Date()
  const { day, tag } = releaseIdentity('development', date)
  const current = `1.4.214-personal.${day}.3`
  const version = `1.4.214-personal.${day}.10`
  const bytes = 'synthetic test bytes, no executable'
  const file = join(source, `orca-personal-dev-${version}-arm64.zip`)
  writeFileSync(file, bytes)
  const keys = generateKeyPairSync('ed25519')
  writeFileSync(keyPath, keys.publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o600 })
  const metadata = await createSignedManifest({
    channel: 'development',
    version,
    date,
    sourceCommit: 'a'.repeat(40),
    darwinArm64: file,
    privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' })
  })
  const sig = join(source, 'personal-release.sig')
  writeFileSync(join(source, 'personal-release.json'), metadata.bytes)
  writeFileSync(sig, metadata.signature)
  const history = []
  const checks = new PersonalUpdateChecks((status) => history.push(status.state))
  const ctx = {
    channel: 'development',
    current,
    profile,
    productionData: false,
    keyPath,
    localDirectory: source
  }
  const local = { localBuild: true }
  const calls = []
  const api = 'https://api.github.com/repos/zhaowendao2005/orca/releases?per_page=100&page=1'
  const assets = `https://github.com/zhaowendao2005/orca/releases/download/${tag}/`
  globalThis.fetch = async (url, opts) => {
    calls.push(url)
    assert.equal(opts.redirect, 'manual')
    if (url === api) {
      return Response.json([
        { tag_name: 'v9.9.9', draft: false, prerelease: false },
        { tag_name: tag.replace('development', 'stable'), draft: false, prerelease: false },
        { tag_name: tag, draft: false, prerelease: true }
      ])
    }
    if (url === `${assets}personal-release.json`) {
      return new Response(metadata.bytes)
    }
    if (url === `${assets}personal-release.sig`) {
      return new Response(metadata.signature)
    }
    throw new Error('Unexpected URL')
  }
  await checks.check(ctx, local)
  assert.deepEqual(history, ['checking', 'available'])
  assert.equal(checks.status.version, version)
  assert.equal(checks.status.externallyManaged, true)
  assert.equal(checks.status.personalCheck.local, true)
  await checks.check({ ...ctx, current: version }, local)
  assert.equal(checks.status.state, 'not-available')
  await checks.check({ ...ctx, current: version.replace(/10$/, '11') }, local)
  assert.equal(checks.status.state, 'not-available')
  await checks.check({ ...ctx, channel: 'stable' }, local)
  assert.match(checks.status.message, /channel/)
  writeFileSync(sig, Buffer.alloc(64))
  await checks.check(ctx, local)
  assert.match(checks.status.message, /signature/)
  writeFileSync(sig, metadata.signature)
  writeFileSync(file, `${bytes}x`)
  await checks.check(ctx, local)
  assert.match(checks.status.message, /integrity/)
  writeFileSync(file, bytes)
  await checks.check(ctx, { channel: 'rc' })
  assert.equal(checks.status.state, 'error')
  await checks.check({ ...ctx, productionData: true })
  assert.equal(checks.status.state, 'error')
  assert.deepEqual(calls, [])
  console.log(
    'PASS desktop check only, local integrity, numeric version, channel, signature, replay, production guard'
  )

  const request = checks.check(ctx)
  assert.equal(request, checks.check(ctx))
  await assert.rejects(() => withPersonalOperation(profile, 'switch', async () => {}), /正在/)
  await request
  assert.equal(checks.status.version, version)
  assert.equal(checks.status.personalCheck.local, false)
  assert.deepEqual(calls, [api, `${assets}personal-release.json`, `${assets}personal-release.sig`])
  await withPersonalOperation(profile, 'switch', async () => {
    await checks.check(ctx)
    assert.match(checks.status.message, /正在/)
  })
  assert.equal(calls.length, 3)
  globalThis.fetch = async (url) => {
    calls.push(url)
    return Response.redirect('https://github.com/stablyai/orca/releases/latest')
  }
  await checks.check(ctx)
  assert.equal(checks.status.state, 'error')
  assert.deepEqual(calls.slice(3), [api])
  console.log(
    'PASS controlled own GitHub responses, no official fallback, check coalescing and bidirectional switch lock'
  )

  writeFileSync(build, current)
  writeFileSync(data, 'before')
  writeFileSync(wal, 'before-wal')
  const change = async () => {
    assert.throws(() => requireSettledUpdate(profile), /恢复/)
    writeFileSync(build, version)
    writeFileSync(data, 'after')
    writeFileSync(wal, 'after-wal')
  }
  const original = () => {
    assert.equal(read(build), current)
    assert.equal(read(data), 'before')
    assert.equal(read(wal), 'before-wal')
    assert(!existsSync(marker))
  }
  const lock = join(profile, 'orcad.lock')
  writeFileSync(lock, 'other desktop')
  await assert.rejects(() => withPersonalUpdateCheckpoint(pair, version, change), /own/)
  rmSync(lock)
  original()
  await assert.rejects(
    () =>
      withPersonalUpdateCheckpoint(pair, version, async () => {
        await change()
        throw new Error('fixture startup failed')
      }),
    /fixture startup failed/
  )
  original()
  await assert.rejects(
    () =>
      withPersonalUpdateCheckpoint(pair, version, async () => {
        await change()
        writeFileSync(build, 'wrong-build')
      }),
    /does not match/
  )
  original()
  console.log(
    'PASS refused live writer, restored previous application and data pair on health and build identity failure'
  )

  await assert.rejects(
    () =>
      withPersonalUpdateCheckpoint(pair, version, async () => {
        await change()
        writeFileSync(join(root, 'busy'), 'writer')
        throw new Error('defer restore')
      }),
    /writer present/
  )
  assert.throws(() => requireSettledUpdate(profile), /恢复/)
  const { id } = JSON.parse(read(marker))
  rmSync(join(root, 'busy'))
  const oldApp = `${app}.previous-${id}`
  const oldData = join(`${profile}.previous-${id}`, 'fixture-data')
  writeFileSync(oldData, 'damaged')
  await assert.rejects(() => recoverPersonalUpdate(pair), /corrupted/)
  assert.equal(read(build), version)
  assert.equal(read(data), 'after')
  writeFileSync(oldData, 'before')
  renameSync(app, `${app}.failed-${id}`)
  renameSync(oldApp, app)
  await recoverPersonalUpdate(pair)
  original()
  console.log(
    'PASS recovery stays blocked while busy or corrupted, resumes after interrupted first rename'
  )

  const accepted = await withPersonalUpdateCheckpoint(pair, version, change)
  assert.equal(read(build), version)
  assert.equal(read(data), 'after')
  assert.equal(read(join(`${app}.previous-${accepted}`, 'build')), current)
  assert.equal(read(join(`${profile}.previous-${accepted}`, 'fixture-data')), 'before')
  assert(!existsSync(marker))
  console.log('PASS healthy simulated pair keeps original snapshots, no live installation')
} finally {
  globalThis.fetch = originalFetch
  rmSync(root, { recursive: true, force: true })
}
