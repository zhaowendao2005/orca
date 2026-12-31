import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('This fixed local release builder targets local macOS arm64 only.')
}

const rawArgs = process.argv.slice(2)
const edition = rawArgs[0] === 'development' ? 'development' : 'production'
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})
  .format(new Date())
  .replaceAll('-', '')
const defaultVersion = `${pkg.version}-personal.${today}.1`
const version = rawArgs[1] ?? process.env.ORCA_LOCAL_BUILD_VERSION ?? defaultVersion
const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

const env = {
  ...process.env,
  ORCA_BACKGROUND_LAUNCH: '1',
  ORCA_PERSONAL_PLATFORM: 'darwin',
  ORCA_PERSONAL_EDITION_BUILD: edition,
  ORCA_LOCAL_BUILD_VERSION: version,
  ORCA_BUILD_COMMIT: source,
  // Reuse cached build outputs by default so incremental rebuilds stay fast.
  ORCA_BUILD_OUTPUT_CACHE: process.env.ORCA_BUILD_OUTPUT_CACHE ?? '1',
  CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '2',
  JOBS: process.env.JOBS ?? '2',
  npm_config_jobs: process.env.npm_config_jobs ?? '2'
}
delete env.GH_TOKEN
delete env.GITHUB_TOKEN

function run(command, ...args) {
  const start = Date.now()
  execFileSync(command, args, { env, stdio: 'inherit' })
  const elapsed = ((Date.now() - start) / 1000).toFixed(1)
  console.log(`[personal-mac] done: ${command} ${args.join(' ')} (${elapsed}s)`)
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

run('bash', 'config/scripts/personal/macos-signing-identity.sh')
run('pnpm', 'run', 'ensure:electron-runtime')
run(process.execPath, 'config/scripts/personal/build-mac-helpers.mjs', edition)
run('pnpm', 'run', 'build:desktop:assets')
run(
  process.execPath,
  'node_modules/electron-builder/cli.js',
  '--config',
  'config/electron-builder-personal.config.cjs',
  '--mac',
  'dmg',
  'zip',
  '--arm64',
  '--publish',
  'never'
)

const editions = JSON.parse(
  readFileSync('src/shared/app-lifecycle/identity/personal-editions.json', 'utf8')
)
const identity = editions[edition]
const outDir = join('dist', 'personal', edition, 'darwin', 'profile-switch')
const dmgPath = join(outDir, `${identity.packageName}-${version}-arm64.dmg`)
const zipPath = join(outDir, `${identity.packageName}-${version}-arm64.zip`)

for (const file of [dmgPath, zipPath]) {
  if (!existsSync(file)) {
    throw new Error(`Expected artifact missing: ${file}`)
  }
  console.log(`[personal-mac] artifact: ${file} sha256=${sha256(file)}`)
}
