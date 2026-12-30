const { execFileSync } = require('node:child_process')
const { resolve } = require('node:path')
const editions = require('../src/shared/app-lifecycle/identity/personal-editions.json')

const edition = process.env.ORCA_PERSONAL_EDITION_BUILD
if (edition !== 'development' && edition !== 'production') {
  throw new Error('ORCA_PERSONAL_EDITION_BUILD must be development or production.')
}
const identity = editions[edition]
if (
  [
    'ORCA_MAC_RELEASE',
    'ORCA_MAC_HOURLY',
    'ORCA_MAC_ADHOC',
    'ORCA_WIN_HOURLY',
    'ORCA_WIN_ADHOC'
  ].some((key) => process.env[key] === '1')
) {
  throw new Error('Official release channels cannot build the personal package.')
}
const platform = process.env.ORCA_PERSONAL_PLATFORM
if (platform !== 'darwin' && platform !== 'win32') {
  throw new Error('ORCA_PERSONAL_PLATFORM must be darwin or win32.')
}
if (platform === 'darwin' && process.platform !== 'darwin') {
  throw new Error('Personal macOS builds must be signed on the local Mac.')
}
if (
  platform === 'darwin' &&
  !/^[0-9a-f]{40}$/i.test(process.env.ORCA_PERSONAL_SIGN_CERT_SHA1 ?? '')
) {
  throw new Error(
    'Missing pinned macOS signing certificate. Use the personal identity setup first.'
  )
}
if (platform === 'darwin') {
  const fingerprint = process.env.ORCA_PERSONAL_SIGN_CERT_SHA1.toUpperCase()
  process.env.CSC_NAME = fingerprint
  process.env.ORCA_COMPUTER_MACOS_SIGN_IDENTITY = fingerprint
}
const base = require('./electron-builder.config.cjs')
const artifactName = '${productName}-${version}-${arch}.${ext}'

async function signPersonalMac(options) {
  const fingerprint = process.env.ORCA_PERSONAL_SIGN_CERT_SHA1.toUpperCase()
  const { sign } = await import('@electron/osx-sign')
  await sign({
    ...options,
    identity: fingerprint,
    identityValidation: false,
    preAutoEntitlements: false
  })
  execFileSync('/usr/bin/codesign', [
    '--verify',
    '--strict',
    '-R=identifier "' + identity.id + '" and certificate leaf = H"' + fingerprint + '"',
    options.app
  ])
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', options.app])
}

module.exports = {
  ...base,
  appId: identity.id,
  productName: identity.name,
  protocols: [],
  publish: null,
  forceCodeSigning: platform === 'darwin',
  artifactName,
  directories: {
    ...base.directories,
    output: resolve(__dirname, '..', 'dist', 'personal', edition, platform)
  },
  extraMetadata: {
    ...base.extraMetadata,
    name: identity.packageName,
    orcaPersonalEdition: edition
  },
  mac: {
    ...base.mac,
    identity: process.env.ORCA_PERSONAL_SIGN_CERT_SHA1,
    sign: signPersonalMac,
    notarize: false,
    timestamp: 'none'
  },
  dmg: { ...base.dmg, artifactName },
  win: { ...base.win, signAndEditExecutable: false },
  nsis: { ...base.nsis, artifactName }
}
