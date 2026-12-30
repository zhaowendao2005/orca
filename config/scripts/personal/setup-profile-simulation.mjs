import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

const parent = join(homedir(), '.cache', 'orca-personal-development', 'fixtures')
mkdirSync(parent, { recursive: true, mode: 0o700 })
const root = mkdtempSync(join(parent, 'simulation-'))
for (const profile of ['development', 'simulated-production']) {
  mkdirSync(join(root, profile), { mode: 0o700 })
  writeFileSync(join(root, profile, 'orca-fixture.txt'), profile, { mode: 0o600 })
}
writeFileSync(
  join(root, 'fixture.json'),
  JSON.stringify({ kind: 'orca-personal-profile-simulation-v1', id: randomUUID() }),
  { mode: 0o600 }
)
console.log(root)
