import { execFileSync } from 'node:child_process'
import editions from '../../../src/shared/app-lifecycle/identity/personal-editions.json' with { type: 'json' }
import { buildMenuBarApp } from '../native-build/macos/build-menu-bar-macos.mjs'

const edition = process.argv[2]
if (process.platform !== 'darwin' || !Object.hasOwn(editions, edition)) {
  throw new Error('Specify a personal Mac edition.')
}
const { id } = editions[edition]
const fingerprint = execFileSync(
  '/bin/bash',
  ['config/scripts/personal/macos-signing-identity.sh'],
  {
    encoding: 'utf8'
  }
).trim()
function build(script, ...args) {
  execFileSync(process.execPath, ['config/scripts/native-build/' + script + '.mjs', ...args], {
    stdio: 'inherit',
    env: {
      ...process.env,
      ORCA_COMPUTER_MACOS_BUNDLE_ID: id + '.computer-use',
      ORCA_COMPUTER_MACOS_SIGN_IDENTITY: fingerprint
    }
  })
}
build('macos/build-computer-macos')
build('macos/build-notification-status-macos', '--bundle-id', id, '--single-arch')
buildMenuBarApp({ bundleId: id + '.menu-bar', singleArch: true })
for (const target of ['keyboard-layout', 'process-footprint', 'socket-owner']) {
  build('macos/build-' + target + '-macos', '--single-arch')
}
build('build-worktree-cow-clone')
