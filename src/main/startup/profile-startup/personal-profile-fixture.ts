import {
  cpSync,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

export type PersonalProfileMode = 'development' | 'simulated-production'
const FIXTURE_TYPE = 'orca-personal-profile-simulation-v1'
const LOCK = 'desktop.lease'
const PLAN = 'profile-plan.json'

type Plan = { fixture: string; mode: PersonalProfileMode; expiresAt: number }
export type PersonalProfileFixture = {
  root: string
  profile: string
  mode: PersonalProfileMode
  planSwitch: () => () => void
  release: () => void
}

function physicalDirectory(path: string): void {
  if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) {
    throw new Error('Personal profile fixtures must use physical directories.')
  }
}

function assertPhysicalTree(root: string): void {
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const entryPath = join(entry.parentPath, entry.name)
    if (entry.isDirectory()) continue
    if (!entry.isFile() || lstatSync(entryPath).nlink !== 1) {
      throw new Error('Simulation data may not contain links or special files.')
    }
  }
}

export function openPersonalProfileFixture(rawRoot: string): PersonalProfileFixture {
  const cache = realpathSync(join(homedir(), '.cache'))
  const parent = join(cache, 'orca-personal-development', 'fixtures')
  const root = resolve(rawRoot)
  if (dirname(root) !== parent || !/^simulation-[A-Za-z0-9_-]+$/.test(basename(root))) {
    throw new Error('The profile switch only accepts Orca simulation directories.')
  }
  physicalDirectory(parent)
  physicalDirectory(root)
  const markerPath = join(root, 'fixture.json')
  if (!lstatSync(markerPath).isFile() || realpathSync(markerPath) !== markerPath) {
    throw new Error('Fixture ownership marker must be a local file.')
  }
  const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as { kind?: unknown; id?: unknown }
  if (
    marker.kind !== FIXTURE_TYPE ||
    typeof marker.id !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(marker.id)
  ) {
    throw new Error('Unsupported profile simulation format.')
  }
  const directories = {
    development: join(root, 'development'),
    'simulated-production': join(root, 'simulated-production')
  }
  Object.values(directories).forEach(physicalDirectory)

  const lock = join(root, LOCK)
  const lease = randomUUID()
  writeFileSync(lock, lease, { flag: 'wx', mode: 0o600 })
  const assertLease = (): void => {
    if (
      !lstatSync(lock).isFile() ||
      realpathSync(lock) !== lock ||
      readFileSync(lock, 'utf8') !== lease
    ) {
      throw new Error('Profile simulation lease changed.')
    }
  }
  const release = (): void => {
    assertLease()
    rmSync(lock)
  }
  try {
    Object.values(directories).forEach(assertPhysicalTree)
    const planPath = join(root, PLAN)
    let mode: PersonalProfileMode = 'development'
    if (existsSync(planPath)) {
      if (!lstatSync(planPath).isFile() || realpathSync(planPath) !== planPath) {
        throw new Error('Profile simulation plan must be a local file.')
      }
      const plan = JSON.parse(readFileSync(planPath, 'utf8')) as Partial<Plan>
      if (
        plan.fixture !== marker.id ||
        (plan.mode !== 'development' && plan.mode !== 'simulated-production')
      ) {
        throw new Error('Profile simulation plan does not belong to this fixture.')
      }
      if (typeof plan.expiresAt !== 'number' || !Number.isFinite(plan.expiresAt)) {
        throw new Error('Profile simulation plan has an invalid deadline.')
      }
      if (plan.expiresAt >= Date.now()) {
        mode = plan.mode
      }
      rmSync(planPath)
    }
    return {
      root,
      profile: directories[mode],
      mode,
      release,
      planSwitch() {
        assertLease()
        if (existsSync(planPath)) {
          throw new Error('A profile switch is already pending.')
        }
        const next = mode === 'development' ? 'simulated-production' : 'development'
        if (next === 'simulated-production') {
          // Fixtures are offline copies only. No uncoordinated writer may share the target.
          physicalDirectory(directories[next])
          assertPhysicalTree(directories[next])
          const backup = join(root, 'backup-' + randomUUID())
          cpSync(directories[next], backup, { recursive: true, errorOnExist: true, force: false })
        }
        const plan = JSON.stringify({
          fixture: marker.id,
          mode: next,
          expiresAt: Date.now() + 30_000
        })
        const stage = join(root, 'plan-' + randomUUID())
        writeFileSync(stage, plan, { flag: 'wx', mode: 0o600 })
        try {
          renameSync(stage, planPath)
        } finally {
          if (existsSync(stage)) rmSync(stage)
        }
        return () => {
          if (existsSync(planPath) && readFileSync(planPath, 'utf8') === plan) {
            rmSync(planPath)
          }
        }
      }
    }
  } catch (error) {
    release()
    throw error
  }
}
