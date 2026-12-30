import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { check, root } from './config.mjs'

function fixed(file, args, cwd = root, timeout = 4000) {
  return spawnSync(file, args, {
    cwd,
    encoding: 'utf8',
    timeout,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      SystemRoot: process.env.SystemRoot,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      ORCA_BACKGROUND_LAUNCH: '1'
    }
  })
}
function probe(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' })
    function end(status) {
      sock.destroy()
      resolve(status)
    }
    sock.setTimeout(600, () => end('timeout'))
    sock.once('connect', () => end('listening'))
    sock.once('error', (err) => end(err.code === 'ECONNREFUSED' ? 'closed' : 'unknown'))
  })
}
export async function diagnostic({ target, pid, port, log }) {
  check(fs.statSync(target).isDirectory(), 'DIRECTORY_REQUIRED')
  const require = createRequire(import.meta.url)
  const deps = {}
  for (const name of ['playwright', 'pngjs']) {
    try {
      deps[name] = require(`${name}/package.json`).version
    } catch {
      deps[name] = null
    }
  }
  try {
    deps.chromium = fs.existsSync(
      process.env.FORK_RUN_CHROMIUM || require('playwright').chromium.executablePath()
    )
  } catch {
    deps.chromium = false
  }
  const git = fixed(
    'git',
    [
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      'status',
      '--porcelain=v1',
      '-z',
      '--ignore-submodules=all',
      '--untracked-files=normal'
    ],
    target
  )
  const gitStatus = {
    status: git.status === 0 ? 'git' : git.error ? 'unavailable' : 'folder-or-inaccessible'
  }
  if (git.status === 0) {
    const records = git.stdout.split('\0').filter(Boolean)
    gitStatus.modified = 0
    gitStatus.untracked = 0
    for (let i = 0; i < records.length; i++) {
      if (records[i].startsWith('??')) {
        gitStatus.untracked++
      } else {
        gitStatus.modified++
      }
      if (/^[RC]/.test(records[i])) {
        i++
      }
    }
  }
  let processState
  if (pid) {
    try {
      process.kill(pid, 0)
      processState = 'running'
    } catch (err) {
      processState = err.code === 'ESRCH' ? 'absent' : 'unknown'
    }
  }
  let logCounts
  if (log) {
    const stat = fs.statSync(log)
    check(stat.isFile() && /\.(log|txt)$/i.test(log), 'LOG_FILE_REQUIRED')
    const fd = fs.openSync(log, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(stat.size, 262144))
      fs.readSync(fd, buffer, 0, buffer.length, stat.size - buffer.length)
      const lines = buffer.toString().split('\n')
      logCounts = {
        errors: lines.filter((line) => /\b(error|fatal|panic|exception|uncaught)\b/i.test(line))
          .length,
        warnings: lines.filter((line) => /\bwarn(ing)?\b/i.test(line)).length,
        truncated: buffer.length < stat.size
      }
    } finally {
      fs.closeSync(fd)
    }
  }
  return {
    ok: !logCounts?.errors,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    deps,
    git: gitStatus,
    processState,
    port: port && (await probe(port)),
    logCounts
  }
}
export function workflow() {
  const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts
  const recipe = {
    build: scripts['build:mac'] ? 'pnpm run build:mac' : null,
    signing: 'config/scripts/desktop-distribution/macos/sign-mac-app.mjs',
    executed: false
  }
  const entitlements =
    fixed(process.execPath, [
      'config/scripts/desktop-distribution/macos/verify-macos-entitlements.mjs'
    ]).status === 0
  return { ok: entitlements, recipe, entitlements }
}
