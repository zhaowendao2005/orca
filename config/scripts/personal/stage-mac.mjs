import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { request, api, manualPublication } from './release-request.mjs'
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
const [channel, version, step, acceptedDigest] = process.argv.slice(2)
const prepare = step === 'prepare-manual'
const upload = step === 'upload-manual'
if (
  process.argv.length > 6 ||
  (step !== undefined && !prepare && !upload) ||
  (upload ? !/^[a-f0-9]{64}$/.test(acceptedDigest ?? '') : acceptedDigest !== undefined)
) {
  throw new Error(
    'Expected <channel> <version> [prepare-manual|upload-manual <accepted-zip-sha256>].'
  )
}
function cleanSource() {
  if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) {
    throw new Error('Use a clean release worktree.')
  }
  return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
}
const source = cleanSource()
const candidate = request(
  'mac',
  channel,
  version,
  source,
  new Date(),
  step ? manualPublication : 'daily'
)
const { edition, filename, branch } = candidate
const directory = join('dist', 'personal', 'stage', channel, version)
if (
  candidate.manual &&
  execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim() !== branch
) {
  throw new Error('Use the personal development branch for this manual build.')
}
if (!prepare) {
  process.env.GH_TOKEN = execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
    encoding: 'utf8'
  }).trim()
  if (!candidate.manual && (await api(`git/ref/heads/${branch}`)).object.sha !== source) {
    throw new Error('The remote channel does not match HEAD.')
  }
  await checkTarget(candidate)
}
async function buildCandidate() {
  const output = join('dist', 'personal', edition, 'darwin', 'profile-switch')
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
    expectedManualTag: candidate.manual ? candidate.tag : undefined,
    version,
    darwinArm64: zip,
    privateKey: readFileSync(key)
  })
  writeFileSync(join(directory, 'personal-release.json'), bytes, { flag: 'wx' })
  writeFileSync(join(directory, 'personal-release.sig'), signature, { flag: 'wx' })
  await writeSums(directory, candidate)
}
if (!upload) {
  await buildCandidate()
}
const hashes = await verifyFiles(directory, candidate)
if (upload && hashes.get(filename) !== acceptedDigest) {
  throw new Error('The ZIP no longer matches the accepted build.')
}
if (prepare) {
  console.log(
    JSON.stringify({
      directory,
      source,
      tag: candidate.tag,
      filename,
      sha256: hashes.get(filename)
    })
  )
} else {
  if (cleanSource() !== source) {
    throw new Error('Source changed before staging.')
  }
  const id = await createDraft(directory, candidate)
  await inspectDraft(candidate, id, hashes)
  const publication = upload ? manualPublication : 'daily'
  console.log(
    `gh workflow run ${candidate.workflow} -R ${RELEASE_REPOSITORY} --ref ${branch} ` +
      `-f channel=${channel} -f version=${version} -f draft_id=${id} -f publication=${publication}`
  )
}
