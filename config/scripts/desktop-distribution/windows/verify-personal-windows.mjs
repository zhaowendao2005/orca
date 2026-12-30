import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { resolve7zaPath } from '../../archives/seven-zip/resolve-7za-path.mjs'

const require = createRequire(import.meta.url)
const { readPeMachine, PE_MACHINE } = require('../../native-build/windows/windows-pe-machine.cjs')
const {
  verifyWindowsInstallerArchive,
  parseSevenZipTechnicalListing
} = require('./verify-windows-installer-archive.cjs')
const directory = resolve('dist/personal-windows-validation')
const installer = readdirSync(directory).find((name) => name.endsWith('-x64.exe'))
if (!installer) {
  throw new Error('Missing x64 NSIS installer')
}
const installerPath = join(directory, installer)
if (readPeMachine(installerPath) === null) {
  throw new Error('Installer is not PE')
}
const sevenZip = await resolve7zaPath()
const archive = await verifyWindowsInstallerArchive(installerPath, { sevenZaPath: sevenZip })
execFileSync(sevenZip, ['t', '-t7z', installerPath], { stdio: 'inherit' })
const listing = parseSevenZipTechnicalListing(
  execFileSync(sevenZip, ['l', '-t7z', '-slt', installerPath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
)
const required = [
  'Orca.exe',
  'resources/bin/orca.exe',
  'resources/bin/orca-administrator-restart.exe',
  'resources/bin/orca-agent-hook.exe',
  'resources/bin/orca-terminal-host.exe',
  'resources/bin/orca-sidecar.exe',
  'resources/bin/journal-file-lock.exe'
]
const addons = listing.filter((entry) => entry.path.endsWith('.node')).map((entry) => entry.path)
for (const addon of [
  'node-pty',
  'windows-notifications',
  'windows-power',
  'windows-registry',
  'windows-security',
  'windows-process-tree',
  'koffi',
  'watcher'
]) {
  if (!addons.some((entry) => entry.includes(addon))) {
    throw new Error(`Missing addon: ${addon}`)
  }
}
const payloads = []
for (const entryPath of new Set([...required, ...addons])) {
  const entry = listing.find((item) => item.path === entryPath)
  if (!entry) {
    throw new Error(`Missing installer payload: ${entryPath}`)
  }
  const unpackedPath = join(directory, 'win-unpacked', entryPath)
  if (readPeMachine(unpackedPath) !== PE_MACHINE.x64) {
    throw new Error(`Expected AMD64 payload: ${entryPath}`)
  }
  const embedded = execFileSync(sevenZip, ['e', '-t7z', '-so', installerPath, entry.rawPath], {
    maxBuffer: 512 * 1024 * 1024
  })
  const sha256 = (data) => createHash('sha256').update(data).digest('hex')
  const digest = sha256(embedded)
  if (digest !== sha256(readFileSync(unpackedPath))) {
    throw new Error(`NSIS payload differs from unpacked file: ${entryPath}`)
  }
  payloads.push({ path: entryPath, machine: 'AMD64', sha256: digest })
}
if (existsSync(join(directory, 'win-unpacked/resources/app-update.yml'))) {
  throw new Error('Validation build contains an update publication configuration')
}
const sums = []
for (const name of readdirSync(directory).filter((name) => /\.(exe|blockmap)$/.test(name))) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(join(directory, name))) {
    hash.update(chunk)
  }
  sums.push(`${hash.digest('hex')}  ${basename(name)}`)
}
writeFileSync(join(directory, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`)
writeFileSync(
  join(directory, 'validation.json'),
  `${JSON.stringify(
    {
      source: process.env.GITHUB_SHA,
      run: process.env.GITHUB_RUN_ID,
      version: process.env.ORCA_LOCAL_BUILD_VERSION,
      platform: process.platform,
      arch: process.arch,
      archive,
      payloads,
      limits:
        'Unsigned packaging and helper probes; no installer execution, GUI, update, or production qualification.'
    },
    null,
    2
  )}\n`
)
console.log(`Verified ${payloads.length} AMD64 payloads against NSIS; wrote SHA256SUMS.txt`)
