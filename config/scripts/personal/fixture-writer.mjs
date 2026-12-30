import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { openPersonalProfileFixture } from '../../../src/main/startup/profile-startup/personal-profile-fixture.ts'

const [root, challenge] = process.argv.slice(2)
if (!process.send || !/^[0-9a-f-]{36}$/i.test(challenge ?? '')) {
  throw new Error('Fixture writer requires the isolated smoke-test controller.')
}
const fixture = openPersonalProfileFixture(root)
if (fixture.mode !== 'simulated-production')
  throw new Error('Fixture writer received the wrong profile.')
process.send({ kind: 'ready', challenge })
process.on('message', (message) => {
  if (message?.kind !== 'request-graceful-exit' || message.challenge !== challenge) return
  appendFileSync(join(fixture.profile, 'orca-fixture.txt'), '\nwriter flushed before exit')
  fixture.release()
  process.disconnect()
})
