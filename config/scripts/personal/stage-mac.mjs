import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { request, api } from './release-request.mjs'
import { createSignedManifest, RELEASE_REPOSITORY } from './release-manifest.mjs'
import {
  checkTarget,
  createDraft,
  inspectDraft,
  verifyFiles,
  writeSums
} from './release-assets.mjs'

if (
  process.platform !== 'darwin' ||
  process.arch !== 'arm64' ||
  process.env.CI ||
  process.env.GITHUB_ACTIONS
) {
  throw new Error('Build and sign only on the enrolled local Apple Silicon Mac.')
}
const [channel, version] = process.argv.slice(2)
function cleanSource() {
  if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) {
    throw new Error('Use a clean release worktree.')
  }
  return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
}
const source = cleanSource()
const candidate = request('mac', channel, version, source)
const { edition, filename, branch } = candidate
process.env.GH_TOKEN = execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
  encoding: 'utf8'
}).trim()
const head = await api(`git/ref/heads/${branch}`)
if (head.object.sha !== source) {
  throw new Error('The remote channel does not match HEAD.')
}
await checkTarget(candidate)
const output = join('dist', 'personal', edition, 'darwin', 'profile-switch')
const directory = join('dist', 'personal', 'stage', channel, version)
mkdirSync(directory, { recursive: true })
const env = {
  ...process.env,
  ORCA_BACKGROUND_LAUNCH: '1',
  ORCA_PERSONAL_PLATFORM: 'darwin',
  ORCA_PERSONAL_EDITION_BUILD: edition,
  ORCA_LOCAL_BUILD_VERSION: version,
  ORCA_BUILD_COMMIT: source,
  ORCA_BUILD_OUTPUT_CACHE: '0',
  CARGO_BUILD_JOBS: '2',
  JOBS: '2',
  npm_config_jobs: '2'
}
delete env.GH_TOKEN
delete env.GITHUB_TOKEN
function build(command, ...args) {
  execFileSync(command, args, { env, stdio: 'inherit' })
}
build('bash', 'config/scripts/personal/macos-signing-identity.sh')
build('pnpm', 'run', 'ensure:electron-runtime')
build(process.execPath, 'config/scripts/personal/build-mac-helpers.mjs', edition)
build('pnpm', 'run', 'build:desktop:assets')
build(
  process.execPath,
  'node_modules/electron-builder/cli.js',
  '--config',
  'config/electron-builder-personal.config.cjs',
  '--mac',
  'zip',
  '--arm64',
  '--publish',
  'never'
)
if (cleanSource() !== source) {
  throw new Error('Source changed during build.')
}
const zip = join(directory, filename)
copyFileSync(join(output, filename), zip, constants.COPYFILE_EXCL)
const key = join(
  homedir(),
  'Library',
  'Application Support',
  'Orca Personal Signing',
  'orca-personal-release.key'
)
const { bytes, signature } = await createSignedManifest({
  channel,
  sourceCommit: source,
  version,
  darwinArm64: zip,
  privateKey: readFileSync(key)
})
writeFileSync(join(directory, 'personal-release.json'), bytes, { flag: 'wx' })
writeFileSync(join(directory, 'personal-release.sig'), signature, { flag: 'wx' })
await writeSums(directory, candidate)
const hashes = await verifyFiles(directory, candidate)
const id = await createDraft(directory, candidate)
await inspectDraft(candidate, id, hashes)
console.log(
  `gh workflow run ${candidate.workflow} -R ${RELEASE_REPOSITORY} --ref ${branch} ` +
    `-f channel=${channel} -f version=${version} -f draft_id=${id}`
)
