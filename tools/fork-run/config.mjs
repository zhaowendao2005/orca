import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { randomUUID } from 'node:crypto'

export const cache = path.join(os.homedir(), '.cache', 'fork-run')
export const root = path.resolve(import.meta.dirname, '../..')
export function check(ok, code, safe) {
  if (!ok) {
    throw Object.assign(new Error(code), { code, safe })
  }
}
export function privateCache() {
  fs.mkdirSync(cache, { mode: 0o700, recursive: true })
  const stat = fs.lstatSync(cache)
  check(
    stat.isDirectory() &&
      (!process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o077))),
    'UNSAFE_CACHE',
    'Use a private ~/.cache/fork-run directory (0700)'
  )
}
export const slug = (value) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value)
function integer(value, min = 1, max = 60000) {
  const n = Number(value)
  check(Number.isSafeInteger(n) && n >= min && n <= max, 'INVALID_NUMBER')
  return n
}
function shape(value, allowed) {
  check(
    value &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).every((k) => allowed.includes(k)),
    'INVALID_CONFIG',
    'Unsupported configuration key'
  )
}
function registry(file) {
  const source = file ? fs.realpathSync(file) : path.join(import.meta.dirname, 'scenes.json')
  const stat = fs.statSync(source)
  check(source.endsWith('.json') && stat.isFile() && stat.size < 65536, 'INVALID_CONFIG')
  const entries = JSON.parse(fs.readFileSync(source, 'utf8'))
  check(entries && Object.getPrototypeOf(entries) === Object.prototype, 'INVALID_CONFIG')
  for (const [name, scene] of Object.entries(entries)) {
    check(
      slug(name) && !['help', 'list', 'serve', 'workflow', 'doctor', 'receipt'].includes(name),
      'INVALID_NAME'
    )
    shape(scene, ['kind', 'steps', 'width', 'height', 'theme', 'scale', 'hash', 'query'])
    check(['html', 'panel', 'topology', 'dev'].includes(scene.kind), 'INVALID_KIND')
    check(!file || ['html', 'panel'].includes(scene.kind), 'PRIVILEGED_SCENE')
    check(scene.hash === undefined || typeof scene.hash === 'string', 'INVALID_HASH')
    if (scene.query !== undefined) {
      check(
        scene.query &&
          Object.getPrototypeOf(scene.query) === Object.prototype &&
          Object.values(scene.query).every((v) => typeof v === 'string'),
        'INVALID_QUERY'
      )
    }
    const steps = scene.steps ?? []
    check(Array.isArray(steps) && steps.length <= 100, 'INVALID_STEPS')
    const shots = new Set()
    for (const step of steps) {
      shape(step, ['click', 'hover', 'visible', 'shot', 'scroll', 'drag', 'fill'])
      check(Object.keys(step).length === 1, 'INVALID_STEP')
      const [key, value] = Object.entries(step)[0]
      if (['scroll', 'drag', 'fill'].includes(key)) {
        check(
          Array.isArray(value) &&
            typeof value[0] === 'string' &&
            (key === 'fill'
              ? value.length === 2 && typeof value[1] === 'string'
              : value.length === 3 &&
                value.slice(1).every((n) => Number.isInteger(n) && Math.abs(n) < 20000)),
          'INVALID_STEP'
        )
      } else if (key === 'shot') {
        check(slug(value) && !shots.has(value.toLowerCase()), 'INVALID_SHOT')
        shots.add(value.toLowerCase())
      } else {
        check(typeof value === 'string' && value.length > 0, 'INVALID_SELECTOR')
      }
    }
  }
  return entries
}

export function parse(received) {
  const strings =
    'target out config width height theme scale hash timeout-ms idle-ms requested-at dispatched-at baseline pid port log reload-plugin request-id receipt'.split(
      ' '
    )
  const flags = ['warm', 'launch-dev', 'refresh', 'help', 'chat']
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(
      [...strings, ...flags].map((key) => [
        key,
        { type: flags.includes(key) ? 'boolean' : 'string' }
      ])
    )
  })
  for (const key of ['target', 'config', 'out', 'baseline', 'log', 'reload-plugin', 'receipt']) {
    if (v[key] !== undefined) {
      check(v[key].length && !/^(?:[a-z]+:\/\/|[\\/]{2})/i.test(v[key]), 'LOCAL_PATH_REQUIRED')
    }
  }
  check(positionals.length <= 1, 'INVALID_ARGS')
  const name = v.help ? 'help' : positionals[0] || 'help'
  if (name === 'help') {
    return {
      name,
      usage:
        'fork-run list | serve [--warm] [--idle-ms N] | <scene> --target PATH [--out NEW_DIR] [--config FILE.json] [--theme light|dark] [--width W --height H --scale 1|2] [--hash STATE] [--baseline DIR] [--timeout-ms N] [--requested-at MS --dispatched-at MS] [--chat --request-id ID] | receipt --target RUN --receipt FILE | dev --target DEV_ROOT --launch-dev [--refresh] [--reload-plugin DIR] | doctor --target DIR [--port PORT] [--pid PID] [--log FILE] | workflow'
    }
  }
  if (name === 'serve') {
    return { name, warm: v.warm, idle: integer(v['idle-ms'] ?? 30000, 100, 600000) }
  }
  if (name === 'workflow') {
    return { name }
  }
  if (name === 'receipt') {
    check(v.target && v.receipt, 'RECEIPT_REQUIRED')
    return { name, target: fs.realpathSync(v.target), receipt: fs.realpathSync(v.receipt) }
  }
  const pid = v.pid && integer(v.pid, 1, 2 ** 31 - 1)
  if (name === 'doctor') {
    return {
      name,
      pid,
      target: fs.realpathSync(v.target || '.'),
      port: v.port && integer(v.port, 1, 65535),
      log: v.log && fs.realpathSync(v.log)
    }
  }
  const scenes = registry(v.config)
  if (name === 'list') {
    return { name, scenes: Object.keys(scenes) }
  }
  check(Object.hasOwn(scenes, name), 'UNKNOWN_SCENE')
  const scene = scenes[name]
  const kind = scene.kind
  check(!v['request-id'] || (v.chat && slug(v['request-id'])), 'INVALID_REQUEST_ID')
  check(!v.chat || kind === 'topology', 'CHAT_TOPOLOGY_ONLY')
  check(v.target, 'TARGET_REQUIRED')
  check(
    kind !== 'dev' || v['launch-dev'],
    'DEV_OPT_IN',
    'Supply --launch-dev for an isolated build'
  )
  check(kind === 'dev' || !(v['launch-dev'] || v.refresh || v['reload-plugin']), 'DEV_ONLY')
  check(!pid, 'DOCTOR_ONLY')
  check(
    kind !== 'topology' || !(v.width || v.height || v.hash || v.scale),
    'FIXED_TOPOLOGY_GEOMETRY'
  )
  const width = integer(v.width ?? scene.width ?? 1280, 160, 4096)
  const height = integer(v.height ?? scene.height ?? 800, 120, 4096)
  const scale = integer(v.scale ?? scene.scale ?? 1, 1, 2)
  const theme = v.theme ?? scene.theme ?? 'light'
  check(
    ['dark', 'light'].includes(theme) && width * height * scale ** 2 <= 18000000,
    'INVALID_VIEWPORT'
  )
  const requested = v['requested-at'] ? integer(v['requested-at'], 1, received) : null
  const dispatched = v['dispatched-at']
    ? integer(v['dispatched-at'], requested ?? 1, received)
    : null
  const out = v.out ? path.resolve(v.out) : path.join(cache, `${name}-${randomUUID()}`)
  return {
    ...scene,
    name,
    requestId: v.chat ? v['request-id'] || randomUUID() : undefined,
    target: v.target && fs.realpathSync(v.target),
    width,
    height,
    scale,
    theme,
    hash: v.hash ?? scene.hash,
    refresh: v.refresh,
    plugin: v['reload-plugin'] && fs.realpathSync(v['reload-plugin']),
    baseline: v.baseline && fs.realpathSync(v.baseline),
    out,
    timeout: integer(v['timeout-ms'] ?? 20000, 100, 120000),
    timing: { requested, dispatched, received }
  }
}
