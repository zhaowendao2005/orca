import { readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkRelease } from '../../../src/main/updater/personal/mac-update-source.mjs'
export { checkRelease, newer } from '../../../src/main/updater/personal/mac-update-source.mjs'

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [channel, current, keyPath, source] = process.argv.slice(2)
  if (!source || !keyPath || process.argv.length !== 6) {
    throw new Error(
      'Expected <development|stable> <installed version> <trusted public key> <absolute directory|github>.'
    )
  }
  const keyFile = realpathSync(keyPath)
  if (source !== 'github' && keyFile.startsWith(join(realpathSync(source), '/'))) {
    throw new Error('Use a trusted public key outside the release directory.')
  }
  const publicKey = readFileSync(keyFile, 'utf8')
  if (!publicKey.startsWith('-----BEGIN PUBLIC KEY-----')) {
    throw new Error('Expected a public key in PEM format.')
  }
  const offer = await checkRelease({ source, channel, publicKey, current })
  console.log(JSON.stringify({ channel, current, source, offer }, null, 2))
}
