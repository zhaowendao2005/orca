const { execFileSync, spawnSync } = require('node:child_process')
const { resolve } = require('node:path')
const base = require('./electron-builder.config.cjs')

const targets = { darwin: 'mac-arm64', win32: 'win-x64' }
const target = targets[process.env.ORCA_PERSONAL_VALIDATION_PLATFORM]
if (!target) {
  throw new Error('Set ORCA_PERSONAL_VALIDATION_PLATFORM to darwin or win32 for a local test build.')
}

const name = 'orca-validation-${version}-${arch}.${ext}'

async function signMacAdHoc(options) {
  const { sign } = await import('@electron/osx-sign')
  // The builder can interpret "-" as a substring of a certificate's name.
  await sign({ ...options, identity: '-', identityValidation: false, preAutoEntitlements: false })
  const verification = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=4', options.app], {
    encoding: 'utf8'
  })
  if (verification.status !== 0 || !verification.stderr?.split('\n').includes('Signature=adhoc')) {
    throw new Error('Local validation expects an Ad hoc signature.')
  }
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', options.app])
}

module.exports = {
  ...base,
  appId: 'io.github.zhaowendao2005.orca.validation',
  protocols: [],
  publish: null,
  forceCodeSigning: process.env.ORCA_PERSONAL_VALIDATION_PLATFORM === 'darwin',
  artifactName: name,
  directories: {
    ...base.directories,
    output: resolve(__dirname, '..', 'dist', 'personal-local-validation', target)
  },
  files: [...base.files, '!dist{,/**/*}'],
  mac: {
    ...base.mac,
    identity: '-',
    sign: signMacAdHoc,
    notarize: false,
    timestamp: 'none'
  },
  dmg: { ...base.dmg, artifactName: name },
  win: { ...base.win, signAndEditExecutable: false },
  nsis: { ...base.nsis, artifactName: name }
}
