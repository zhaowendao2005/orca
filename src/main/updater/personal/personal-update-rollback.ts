import { createHash, randomUUID } from 'node:crypto'
import {
  constants,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { cp, lstat, open, readdir, readlink } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import editions from '../../../shared/app-lifecycle/identity/personal-editions.json' with { type: 'json' }
import { hasEntry, pendingUpdate, withPersonalOperation } from './personal-update-guard.ts'

type Pair = {
  app: string
  profile: string
  edition: keyof typeof editions
  assertIdle: () => Promise<void>
  verifyBuild: (app: string) => Promise<string>
}

type Journal = {
  id: string
  pid: number
  app: string
  profile: string
  build: string
  hashes?: [string, string]
}

function assertDirectory(path: string) {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || realpathSync(path) !== path) {
    throw new Error('Expected a physical personal directory owned by this user.')
  }
}

function validatePaths({ app, profile, edition }: Pair) {
  const identity = editions[edition]
  if (
    process.platform !== 'darwin' ||
    !Object.hasOwn(editions, edition) ||
    basename(profile) !== identity.name ||
    basename(app) !== `${identity.name}.app` ||
    app.startsWith(profile + sep) ||
    profile.startsWith(app + sep)
  ) {
    throw new Error('Unexpected personal recovery target.')
  }
  assertDirectory(dirname(profile))
  assertDirectory(dirname(app))
}

async function requireOffline(pair: Pair) {
  for (const path of [pair.profile, pair.app]) {
    if (hasEntry(path)) {
      assertDirectory(path)
    }
  }
  for (const name of ['personal-handoff.json', 'orcad.lock', 'SingletonLock']) {
    if (hasEntry(join(pair.profile, name))) {
      throw new Error('A desktop, profile handoff or server may still own the personal data.')
    }
  }
  await pair.assertIdle()
}

function pathsFor(pair: Pair, id: string) {
  return [pair.app, pair.profile].map((live) => ({
    live,
    snapshot: `${live}.previous-${id}`,
    failed: `${live}.failed-${id}`
  }))
}

async function fingerprint(root: string): Promise<string> {
  assertDirectory(root)
  const hash = createHash('sha256')
  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory)
    for (const name of entries.sort()) {
      const file = join(directory, name)
      const stat = await lstat(file)
      const header = [file.slice(root.length), stat.mode]
      if (stat.isDirectory()) {
        hash.update(JSON.stringify(header))
        await walk(file)
      } else if (stat.isSymbolicLink()) {
        hash.update(JSON.stringify([...header, await readlink(file)]))
      } else if (stat.isFile()) {
        hash.update(JSON.stringify([...header, stat.size]))
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
        try {
          for await (const chunk of handle.createReadStream({ autoClose: false })) {
            hash.update(chunk)
          }
        } finally {
          await handle.close()
        }
      } else {
        throw new Error('Unexpected special file in the offline snapshot.')
      }
    }
  }
  await walk(root)
  return hash.digest('hex')
}

function readJournal(pair: Pair): Journal {
  const path = pendingUpdate(pair.profile)
  const stat = lstatSync(path)
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.size > 16384 ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0
  ) {
    throw new Error('Unsafe personal recovery journal.')
  }
  const record = JSON.parse(readFileSync(path, 'utf8')) as Journal
  if (
    record.app !== pair.app ||
    record.profile !== pair.profile ||
    !Number.isSafeInteger(record.pid) ||
    record.pid <= 0 ||
    typeof record.build !== 'string' ||
    !record.build ||
    typeof record.id !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(record.id) ||
    (record.hashes !== undefined &&
      (!Array.isArray(record.hashes) ||
        record.hashes.length !== 2 ||
        !record.hashes.every((hash) => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash))))
  ) {
    throw new Error('Personal recovery journal identity mismatch.')
  }
  return record
}

function assertOwner(pair: Pair, record: Journal) {
  if (JSON.stringify(readJournal(pair)) !== JSON.stringify(record)) {
    throw new Error('Personal recovery journal changed.')
  }
}

async function restore(pair: Pair, record: Journal) {
  await requireOffline(pair)
  const paths = pathsFor(pair, record.id)
  if (record.hashes) {
    // A retry may find one side restored and the other still in its snapshot.
    for (const [index, { live, snapshot }] of paths.entries()) {
      const path = hasEntry(snapshot) ? snapshot : live
      if ((await fingerprint(path)) !== record.hashes[index]) {
        throw new Error('Personal recovery snapshot missing or corrupted.')
      }
      if (index === 0 && (await pair.verifyBuild(path)) !== record.build) {
        throw new Error('Refusing an unverified previous application.')
      }
    }
    await requireOffline(pair)
    for (const { live, snapshot, failed } of paths) {
      assertOwner(pair, record)
      if (!hasEntry(snapshot)) {
        continue
      }
      if (hasEntry(live)) {
        if (hasEntry(failed)) {
          throw new Error('Refusing to overwrite a previous failure.')
        }
        renameSync(live, failed)
      }
      renameSync(snapshot, live)
    }
    for (const [index, { live }] of paths.entries()) {
      if ((await fingerprint(live)) !== record.hashes[index]) {
        throw new Error('Personal recovery verification failed after restore.')
      }
    }
  }
  assertDirectory(pair.profile)
  if ((await pair.verifyBuild(pair.app)) !== record.build) {
    throw new Error('Previous application identity is not confirmed.')
  }
  assertOwner(pair, record)
  unlinkSync(pendingUpdate(pair.profile))
}

export function recoverPersonalUpdate(pair: Pair): Promise<void> {
  validatePaths(pair)
  return withPersonalOperation(pair.profile, 'recovery', async () => {
    const journal = pendingUpdate(pair.profile)
    const claim = `${journal}.recovering`
    writeFileSync(claim, String(process.pid), { flag: 'wx', mode: 0o600 })
    try {
      const record = readJournal(pair)
      if (record.pid !== process.pid) {
        try {
          process.kill(record.pid, 0)
          throw new Error('The original personal update process is still running.')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
            throw error
          }
        }
      }
      await restore(pair, record)
    } finally {
      unlinkSync(claim)
    }
  })
}

export function withPersonalUpdateCheckpoint(
  pair: Pair,
  expectedBuild: string,
  validateCandidate: () => Promise<void>
): Promise<string> {
  validatePaths(pair)
  return withPersonalOperation(pair.profile, 'recovery', async () => {
    await requireOffline(pair)
    const { app, profile } = pair
    const journal = pendingUpdate(profile)
    let record: Journal = {
      app,
      profile,
      id: randomUUID(),
      pid: process.pid,
      build: await pair.verifyBuild(app)
    }
    if (
      !record.build ||
      !expectedBuild ||
      record.build === expectedBuild ||
      hasEntry(`${journal}.recovering`)
    ) {
      throw new Error('Cannot start a personal update checkpoint.')
    }
    const options = { flag: 'wx', mode: 0o600, flush: true }
    writeFileSync(journal, JSON.stringify(record), options)
    try {
      await requireOffline(pair)
      const hashes: string[] = []
      for (const { live, snapshot } of pathsFor(pair, record.id)) {
        assertDirectory(live)
        if (hasEntry(snapshot)) {
          throw new Error('Personal snapshot already exists.')
        }
        await cp(live, snapshot, {
          recursive: true,
          force: false,
          errorOnExist: true,
          verbatimSymlinks: true,
          preserveTimestamps: true,
          mode: constants.COPYFILE_FICLONE
        })
        const digest = await fingerprint(snapshot)
        if (digest !== (await fingerprint(live))) {
          throw new Error('Personal snapshot changed during backup.')
        }
        hashes.push(digest)
      }
      await requireOffline(pair)
      assertOwner(pair, record)
      const ready: Journal = { ...record, hashes: [hashes[0], hashes[1]] }
      const stage = `${journal}.${record.id}`
      writeFileSync(stage, JSON.stringify(ready), options)
      renameSync(stage, journal)
      record = ready
      await validateCandidate()
      await requireOffline(pair)
      assertDirectory(profile)
      if ((await pair.verifyBuild(app)) !== expectedBuild) {
        throw new Error('The candidate build does not match the verified release.')
      }
      assertOwner(pair, record)
      unlinkSync(journal)
      return record.id
    } catch (error) {
      assertOwner(pair, record)
      await restore(pair, record)
      throw error
    }
  })
}
