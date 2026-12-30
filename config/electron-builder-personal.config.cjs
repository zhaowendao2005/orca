const { execFileSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')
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
if (platform === 'darwin') {
  const fingerprint = execFileSync(
    '/bin/bash',
    [resolve(__dirname, 'scripts/personal/macos-signing-identity.sh')],
    { encoding: 'utf8' }
  ).trim()
  if (
    fingerprint !== '61746F74008AE323C7F46318C714F103A9683CB0' ||
    (process.env.ORCA_PERSONAL_SIGN_CERT_SHA1 &&
      process.env.ORCA_PERSONAL_SIGN_CERT_SHA1.toUpperCase() !== fingerprint)
  ) {
    throw new Error('Refusing to change the personal signing certificate.')
  }
  process.env.ORCA_PERSONAL_SIGN_CERT_SHA1 = fingerprint
  process.env.CSC_NAME = fingerprint
  process.env.ORCA_COMPUTER_MACOS_SIGN_IDENTITY = fingerprint
}
const base = require('./electron-builder.config.cjs')
const artifactName = `${identity.packageName}-\${version}-\${arch}.\${ext}`

async function signPersonalMac(options) {
  const fingerprint = process.env.ORCA_PERSONAL_SIGN_CERT_SHA1.toUpperCase()
  const { sign } = await import('@electron/osx-sign')
  await sign({
    ...options,
    identity: fingerprint,
    identityValidation: false,
    batchCodesignCalls: true,
    preAutoEntitlements: false
  })
  execFileSync('/usr/bin/codesign', [
    '--verify',
    '--strict',
    `-R=identifier "${identity.id}" and certificate leaf = H"${fingerprint}"`,
    options.app
  ])
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', options.app])
  for (const [target, suffix] of [
    ['Helpers/Orca Agents.app', ''],
    ['Resources/Orca Computer Use.app', '.computer-use'],
    ['Resources/Orca Menu Bar.app', '.menu-bar'],
    ['MacOS/orca-notification-status', '']
  ]) {
    execFileSync('/usr/bin/codesign', [
      '--verify',
      '--strict',
      `-R=identifier "${identity.id}${suffix}" and certificate leaf = H"${fingerprint}"`,
      resolve(options.app, 'Contents', target)
    ])
  }
}

module.exports = {
  ...base,
  files: [...base.files, '!dist{,/**/*}'],
  afterPack: async (context) => {
    if (context.electronPlatformName !== platform) {
      throw new Error('Incorrect personal build target.')
    }
    const root =
      platform === 'darwin'
        ? resolve(context.appOutDir, `${identity.name}.app`, 'Contents', 'Resources')
        : resolve(context.appOutDir, 'resources')
    writeFileSync(resolve(root, 'orca-personal-edition'), edition)
    await base.afterPack(context)
    if (platform === 'darwin' && edition === 'development') {
      const helper = resolve(root, '../MacOS/orca-personal-profile-owner')
      execFileSync('/usr/bin/swiftc', [
        '-O',
        '-target',
        'arm64-apple-macosx13.4',
        resolve(__dirname, 'scripts/personal/profile-owner.swift'),
        '-o',
        helper
      ])
      execFileSync('/usr/bin/codesign', [
        '--force',
        '--timestamp=none',
        '--sign',
        process.env.ORCA_PERSONAL_SIGN_CERT_SHA1,
        helper
      ])
    }
  },
  appId: identity.id,
  productName: identity.name,
  protocols: [],
  publish: null,
  forceCodeSigning: platform === 'darwin',
  artifactName,
  directories: {
    ...base.directories,
    output: resolve(__dirname, '..', 'dist', 'personal', edition, platform, 'profile-switch')
  },
  extraMetadata: {
    ...base.extraMetadata,
    name: identity.packageName,
    orcaPersonalEdition: edition
  },
  mac: {
    ...base.mac,
    fileAssociations: [],
    identity: process.env.ORCA_PERSONAL_SIGN_CERT_SHA1,
    sign: signPersonalMac,
    notarize: false,
    timestamp: 'none'
  },
  dmg: { ...base.dmg, artifactName },
  win: { ...base.win, signAndEditExecutable: false },
  nsis: { ...base.nsis, artifactName }
}
