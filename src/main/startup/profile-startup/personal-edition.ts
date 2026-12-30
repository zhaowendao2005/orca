import { personalPackage } from '../../../shared/app-lifecycle/identity/personal-package'
import { app } from 'electron'
import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import editions from '../../../shared/app-lifecycle/identity/personal-editions.json'
import { openPersonalProfileFixture, type PersonalProfileFixture } from './personal-profile-fixture'

export type PersonalEdition = keyof typeof editions
type PersonalIdentity = (typeof editions)[PersonalEdition]

let activeEdition: PersonalEdition | null = null
let fixture: PersonalProfileFixture | null = null

export function getPersonalProfileMode(): PersonalProfileFixture['mode'] | undefined {
  return fixture?.mode
}

export function switchPersonalProfile(): void {
  if (!fixture) throw new Error('The real production profile is not eligible for switching.')
  const cancel = fixture.planSwitch()
  const args = process.argv.slice(1)
  const timer = setTimeout(() => {
    cancel()
  }, 30_000)
  timer.unref()
  app.once('quit', () => clearTimeout(timer))
  app.relaunch({ args })
  app.quit()
}

export function getPersonalEdition(): PersonalEdition | null {
  return activeEdition
}

export function getPersonalIdentity(): PersonalIdentity | null {
  return activeEdition ? editions[activeEdition] : null
}

export function personalDesktopUpdatesAreDisabled(): boolean {
  return activeEdition !== null
}

export function isPersonalEdition(value: unknown): value is PersonalEdition {
  return value === 'development' || value === 'production'
}

export function configurePersonalEdition(): void {
  const marker = app.isPackaged ? personalPackage(process.resourcesPath) : undefined
  if (app.isPackaged) {
    if (
      !marker &&
      !Object.values(editions).some((identity) =>
        [identity.name, identity.packageName].includes(app.getName())
      )
    ) {
      return
    }
  } else if (process.env.ORCA_PERSONAL_EDITION === undefined) {
    return
  }
  const manifest = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as {
    orcaPersonalEdition?: unknown
    name?: unknown
  }
  const edition = app.isPackaged ? manifest.orcaPersonalEdition : process.env.ORCA_PERSONAL_EDITION
  if (!isPersonalEdition(edition) || (!app.isPackaged && edition !== 'development')) {
    throw new Error('Invalid personal desktop edition.')
  }

  const identity = editions[edition]
  if (app.isPackaged && (marker !== edition || manifest.name !== identity.packageName)) {
    throw new Error('Personal packaging metadata does not match the desktop edition.')
  }
  if (process.argv.includes('--serve') || process.argv.includes('serve')) {
    throw new Error(
      'Personal desktop builds do not serve profiles until service isolation is qualified.'
    )
  }

  const appData = realpathSync(app.getPath('appData'))
  const rawFixture = process.env.ORCA_PERSONAL_FIXTURE_ROOT
  if (rawFixture !== undefined) {
    if (app.isPackaged || edition !== 'development' || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
      throw new Error('Profile simulation requires a background source development build.')
    }
    fixture = openPersonalProfileFixture(rawFixture)
    app.once('quit', fixture.release)
    app.commandLine.appendSwitch('use-mock-keychain')
  }
  const root = fixture?.profile ?? preparePersonalDirectory(appData, identity.name)
  const sessionData = preparePersonalDirectory(root, 'Chromium')
  app.setPath('userData', root)
  app.setPath('sessionData', sessionData)
  app.setName(identity.name)
  process.env.ORCA_PERSONAL_BUNDLE_ID = identity.id
  process.env.ORCA_DISABLE_BUN_AOT_RUNTIME = '1'
  process.env.ORCA_USER_DATA = root
  process.env.ORCA_USER_DATA_PATH = root
  if (app.isPackaged) {
    process.env.ORCA_CLI_COMMAND = join(
      process.resourcesPath,
      'bin',
      process.platform === 'win32' ? 'orca.exe' : 'orca'
    )
  }
  if (process.platform === 'win32') {
    app.setAppUserModelId(identity.id)
  } else if (process.platform === 'darwin') {
    process.env.ORCA_DEV_MACOS_BUNDLE_ID = identity.id
  }
  process.env.ORCA_CLI_INSTALL_PATH = join(
    root,
    'cli-bin',
    process.platform === 'win32' ? identity.cli + '.cmd' : identity.cli
  )
  activeEdition = edition
}

function preparePersonalDirectory(parent: string, name: string): string {
  const dir = join(parent, name)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = lstatSync(dir)
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    realpathSync(dir) !== dir ||
    basename(dir) !== name
  ) {
    throw new Error('Personal desktop profile must be a separate physical directory.')
  }
  return dir
}
