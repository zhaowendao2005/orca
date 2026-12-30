// Exercise the actual CLI and record only synthetic data, in a brand-new evidence directory.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

const [folder, devRoot] = process.argv.slice(2)
if (!folder) {
  throw new Error('Provide a new evidence directory and optionally a trusted Dev build')
}
const out = path.resolve(folder)
fs.mkdirSync(out, { mode: 0o700 })
const local = (name) => path.join(out, name)
const session = randomUUID().slice(0, 10)
const env = { ...process.env, ORCA_BACKGROUND_LAUNCH: '1', FORK_RUN_SESSION: session }
const cache = path.join(os.homedir(), '.cache', 'fork-run')
const records = []
function test(name, pass) {
  records.push({ name, pass: Boolean(pass) })
  if (!pass) {
    process.exitCode = 1
  }
  fs.writeFileSync(local('checks.json'), JSON.stringify(records, null, 2))
}
function start(args, overrides = {}, timeout = 30000) {
  return spawn(process.execPath, [path.join(import.meta.dirname, 'fork-run'), ...args], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...env, ...overrides },
    timeout,
    windowsHide: true
  })
}
async function cli(id, args, overrides) {
  const child = start(args, overrides)
  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  const [exit] = await once(child, 'close')
  const result = JSON.parse(output)
  fs.writeFileSync(local(`${id}.json`), JSON.stringify({ exit, result }, null, 2))
  return { exit, ...result }
}
const fixture = local('fixtures')
fs.mkdirSync(fixture)
const put = (name, text) => fs.writeFileSync(path.join(fixture, name), text)
const config = local('scenes.json')
const writeScenes = (data) => fs.writeFileSync(config, JSON.stringify(data))
const action = {
  kind: 'panel',
  width: 400,
  height: 320,
  steps: [
    { click: '#go' },
    { hover: '#move' },
    { drag: ['#move', 24, 0] },
    { scroll: ['#scroll', 0, 40] },
    { visible: '#done' },
    { shot: 'proof' }
  ]
}
put(
  'index.html',
  `<!doctype html><style>@media(prefers-color-scheme:dark){body{background:black;color:white}}#scroll{overflow:auto;height:45px}</style>
<button id="go">Start</button><button id="move">Drag</button><div id="scroll"><div style="height:300px">Scroll</div></div><b hidden id="done">Ready</b>
<script>
if(localStorage.getItem("used"))console.error("context leaked")
localStorage.setItem("used","true")
const get=id=>document.getElementById(id)
let clicked=false,hovered=false,dragged=false
get('go').onclick=()=>clicked=true
get('move').onmouseenter=()=>hovered=true
get('move').onpointermove=e=>{if(e.buttons)dragged=true}
get('scroll').onscroll=()=>{if(clicked&&hovered&&dragged&&location.hash==='#test')get('done').hidden=false}
</script>`
)
put(
  'error.html',
  '<!doctype html><div>Fixture</div><script>console.error("synthetic-private-value");throw new Error("synthetic-private-value")</script>'
)
put('sentinel.log', 'WARN synthetic-private-value\nERROR synthetic-private-value')
put(
  'blocked.html',
  '<!doctype html><script src="outside.js"></script><img src="https://blocked.invalid/deny.png">'
)
fs.writeFileSync(local('outside.js'), 'console.error("escaped")')
fs.symlinkSync(local('outside.js'), path.join(fixture, 'outside.js'))
writeScenes({ actions: action })
const call = (id, destination = id, extra = [], environment) =>
  cli(
    id,
    [
      'actions',
      '--target',
      fixture,
      '--hash',
      'test',
      '--config',
      config,
      '--out',
      local(destination),
      ...extra
    ],
    environment
  )
const server = start(['serve', '--warm', '--idle-ms', '2200'], {}, 60000)
const closed = once(server, 'close')
try {
  const message = await Promise.race([
    once(server.stdout, 'data').then(([v]) => JSON.parse(v)),
    closed.then(() => null)
  ])
  if (!message?.ready) {
    throw new Error('Warm server unavailable')
  }
  const [one, two] = await Promise.all([call('parallel-a'), call('parallel-b')])
  test(
    'parallel-contexts',
    [one, two].every((r) => r.ok && r.browser === 'warm' && r.images?.[0]?.width === 400) &&
      one.out !== two.out &&
      Math.max(one.timing.started, two.timing.started) <
        Math.min(one.timing.executed, two.timing.executed)
  )
  const race = await Promise.all([call('race-a', 'shared'), call('race-b', 'shared')])
  test(
    'exclusive-output',
    race.filter((r) => r.ok).length === 1 &&
      race.filter((r) => r.error === 'OUTPUT_BUSY' && r.exit === 1).length === 1
  )
  const same = await call('same', 'same', ['--baseline', one.out])
  const diff = await call('different', 'different', ['--baseline', one.out, '--theme', 'dark'])
  test(
    'exact-diff',
    same.ok &&
      same.images?.[0]?.diff?.changed === 0 &&
      diff.exit === 1 &&
      diff.issues?.PIXEL_DIFF === 1 &&
      fs.existsSync(local('different/diff-proof.png'))
  )
  writeScenes({ actions: { ...action, width: 420 } })
  const changed = await call('changed', 'changed', [], { TZ: 'Pacific/Marquesas' })
  test(
    'invalidate',
    changed.ok && changed.images?.[0]?.width === 420 && changed.browser === 'invalidated'
  )
  writeScenes({ actions: { kind: 'panel', steps: [{ visible: '#absent' }] } })
  const slow = await call('timeout', 'timeout', ['--timeout-ms', '650'])
  test('timeout', slow.exit === 1 && slow.issues?.TIMEOUT && slow.images.length === 0)
  const simple = (name, file) =>
    cli(name, ['html', '--target', path.join(fixture, file), '--out', local(name)])
  const denied = await simple('denied', 'blocked.html')
  test(
    'asset-boundary',
    denied.exit === 1 && denied.issues?.BLOCKED_OR_MISSING_ASSET && !denied.issues.PAGE_ERROR
  )
  const errors = await simple('errors', 'error.html')
  test(
    'console-redaction',
    errors.exit === 1 &&
      errors.issues?.CONSOLE_ERROR &&
      errors.issues?.PAGE_ERROR &&
      !JSON.stringify(errors).includes('synthetic-private-value')
  )
  writeScenes({ actions: { kind: 'panel', steps: [{ command: 'echo forbidden' }] } })
  test('config-commands-denied', (await call('command')).error === 'INVALID_CONFIG')
  test(
    'remote-target-denied',
    (await cli('remote', ['html', '--target', 'https://blocked.invalid/'])).error ===
      'LOCAL_PATH_REQUIRED'
  )
  test(
    'no-dev-by-default',
    (await cli('guard-dev', ['dev', '--target', fixture])).error === 'DEV_OPT_IN'
  )
  const doctor = await cli('doctor', [
    'doctor',
    '--target',
    fixture,
    '--pid',
    String(process.pid),
    '--port',
    '1',
    '--log',
    path.join(fixture, 'sentinel.log')
  ])
  test(
    'diagnostic-redaction',
    doctor.processState === 'running' &&
      doctor.git?.status === 'folder-or-inaccessible' &&
      doctor.logCounts?.errors === 1 &&
      doctor.logCounts?.warnings === 1 &&
      !JSON.stringify(doctor).includes('synthetic-private-value')
  )
  const git = await cli('worktree', ['doctor', '--target', import.meta.dirname])
  test('git-worktree', git.ok && git.git?.status === 'git' && git.deps?.chromium)
  const flow = await cli('workflow', ['workflow'])
  test('verify-only', flow.ok && flow.entitlements && flow.recipe?.executed === false)
  const idle = await Promise.race([
    closed.then(([exit]) => exit === 0),
    wait(6000, false, { ref: false })
  ])
  test('idle-close', idle && !fs.existsSync(path.join(cache, `${session}.sock`)))
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    server.kill('SIGTERM')
  }
  await closed
}
if (devRoot) {
  const plugin = local('plugin')
  fs.mkdirSync(plugin)
  fs.writeFileSync(
    path.join(plugin, 'orca-plugin.json'),
    JSON.stringify({
      manifestVersion: 1,
      id: 'demo',
      publisher: 'samples',
      name: 'Demo',
      version: '1.0.0',
      engines: { orca: '>=1.0.0' },
      pluginApi: 1,
      capabilities: []
    })
  )
  const dev = cli('dev-reload', [
    'dev',
    '--launch-dev',
    '--target',
    devRoot,
    '--reload-plugin',
    plugin,
    '--out',
    local('development')
  ])
  for (let i = 0; i < 120 && !fs.existsSync(local('development')); i++) {
    await wait(20)
  }
  const conflict = await cli('dev-conflict', [
    'dev',
    '--launch-dev',
    '--target',
    fixture,
    '--out',
    local('blocked')
  ])
  const result = await dev
  test('exclusive-dev', conflict.error === 'BUSY' && !fs.existsSync(local('blocked')))
  test(
    'dev-plugin-reload',
    result.ok &&
      result.plugin === 'reloaded' &&
      result.cleaned &&
      result.isolation?.hidden &&
      fs.readdirSync(plugin).length === 1
  )
}
console.log(
  JSON.stringify({
    out,
    checks: records.length,
    failed: records.filter((r) => !r.pass).map((r) => r.name)
  })
)
