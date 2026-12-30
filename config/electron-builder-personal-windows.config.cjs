const { resolve } = require('node:path')
const base = require('./electron-builder.config.cjs')

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Personal Windows validation requires a Windows x64 host.')
}
if (!process.env.ORCA_LOCAL_BUILD_VERSION || process.env.ORCA_WINDOWS_SIGNING_PROVIDER) {
  throw new Error('Set a local validation version and leave Windows signing disabled.')
}

const artifactName = 'orca-validation-${version}-${arch}.${ext}'
module.exports = {
  ...base,
  appId: 'io.github.zhaowendao2005.orca.validation',
  protocols: [],
  publish: null,
  forceCodeSigning: false,
  artifactName,
  directories: {
    ...base.directories,
    output: resolve(__dirname, '..', 'dist', 'personal-windows-validation')
  },
  files: [...base.files, '!dist{,/**/*}'],
  win: { ...base.win, signAndEditExecutable: false },
  nsis: { ...base.nsis, artifactName }
}
