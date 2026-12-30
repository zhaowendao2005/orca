import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { cache, check } from './config.mjs'
import { observe } from './browser.mjs'
import { isolatedHomeEnvironment } from '../../config/scripts/test-runtime/environment/isolated-home-environment.mjs'
import { copyPrivateTree } from '../../config/scripts/artifact-storage/reflink-copy/space-sharing-copy.mjs'

function validate(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  check(pkg.name === 'orca' && pkg.main === './out/main/index.js', 'ORCA_DEV_REQUIRED')
  for (const file of [pkg.main, 'out/renderer/index.html', 'node_modules/electron/path.txt']) {
    check(fs.statSync(path.join(root, file)).isFile(), 'DEV_NOT_BUILT')
  }
  const chunks = path.join(root, 'out/main/chunks')
  const startup = fs.readdirSync(chunks).find((n) => /^main-startup-[\w-]+\.js$/.test(n))
  check(startup, 'UNKNOWN_BUILD')
  const bundle = fs.readFileSync(path.join(chunks, startup), 'utf8')
  check(
    ['ORCA_E2E_HOME_DIR', 'ORCA_E2E_USER_DATA_DIR', 'ORCA_BACKGROUND_LAUNCH'].every((key) =>
      bundle.includes(key)
    ),
    'UNSAFE_BUILD'
  )
  return pkg.version
}

async function stop(app, profile) {
  if (app) {
    const child = app.process()
    const exited = () => child.exitCode !== null || child.signalCode !== null
    await Promise.race([app.close().catch(() => {}), wait(2200, null, { ref: false })])
    if (!exited()) {
      child.kill('SIGKILL')
    }
    for (let i = 0; !exited() && i < 25; i++) {
      await wait(40)
    }
    check(exited(), 'ELECTRON_NOT_CLOSED')
    for (const stream of child.stdio) {
      stream?.destroy()
    }
  }
  const dir = path.join(profile, 'daemon')
  if (!fs.existsSync(dir)) {
    return
  }
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.pid'))) {
    let pid
    try {
      const entry = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      pid = entry.pid ?? entry
    } catch {
      continue
    }
    if (!Number.isInteger(pid) || pid < 2) {
      continue
    }
    function owned() {
      let args
      try {
        args = execFileSync('/bin/ps', ['-ww', '-p', String(pid), '-o', 'command='], {
          timeout: 1000,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        })
      } catch {
        return false
      }
      check(
        args.includes(profile) && /daemon(-relay)?-entry|orca-terminal-host/.test(args),
        'DAEMON_IDENTITY'
      )
      return true
    }
    if (!owned()) {
      continue
    }
    process.kill(pid, 'SIGTERM')
    for (let i = 0; i < 20 && owned(); i++) {
      await wait(40)
    }
    if (owned()) {
      process.kill(pid, 'SIGKILL')
    }
  }
}

function reloadPlugin(run, dir, env) {
  const src = run.job.plugin
  check(
    fs.statSync(src).isDirectory() && fs.existsSync(path.join(src, 'orca-plugin.json')),
    'PLUGIN_REQUIRED'
  )
  const dest = path.join(dir, 'plugin')
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (file) => {
      const name = path.basename(file)
      if (file !== src && (name.startsWith('.') || name === 'node_modules')) {
        return false
      }
      check(!fs.lstatSync(file).isSymbolicLink(), 'PLUGIN_SYMLINK')
      return true
    }
  })
  const cli = path.join(run.job.target, 'out/cli/index.js')
  const invoke = () => {
    let data
    try {
      data = execFileSync(process.execPath, [cli, 'plugin', 'dev', 'reload', dest, '--json'], {
        env: { ...env, ORCA_DEV_CLI_INVOCATION: '1', ORCA_DEV_REPO_ROOT: run.job.target },
        cwd: dir,
        timeout: run.remaining(),
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      data = error.stdout
    }
    check(data?.length, 'PLUGIN_CLI_FAILED')
    const result = JSON.parse(data)
    if (!result.ok && /^[a-z_]+$/.test(result.error?.code)) {
      run.report.pluginError = result.error.code
    }
    check(
      result.ok &&
        result.result?.pluginKey &&
        !['invalid', 'errored', 'pending-approval'].includes(result.result.plugin?.status),
      'PLUGIN_RELOAD_FAILED'
    )
    return result.result
  }
  const first = invoke()
  const next = invoke()
  check(next.pluginKey === first.pluginKey && next.added === false, 'RELOAD_UNCONFIRMED')
  run.report.plugin = 'reloaded'
}

export async function dev(run) {
  const { job, report } = run
  check(process.platform === 'darwin', 'DEV_REQUIRES_MACOS')
  report.stage = 'validate'
  report.build = validate(job.target)
  const dir = fs.mkdtempSync(path.join(cache, 'dev-'))
  const profile = path.join(dir, 'orca-dev')
  let app
  run.cleanup.push(async () => {
    await stop(app, profile)
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 })
    report.cleaned = true
  })
  const dist = path.join(dir, 'dist')
  report.stage = 'dockless'
  copyPrivateTree(path.join(job.target, 'node_modules/electron/dist'), dist)
  execFileSync(
    '/usr/bin/plutil',
    [
      '-replace',
      'LSUIElement',
      '-bool',
      'YES',
      path.join(dist, 'Electron.app/Contents/Info.plist')
    ],
    { timeout: run.remaining(), stdio: 'pipe' }
  )
  const require = createRequire(path.join(job.target, 'package.json'))
  process.env.ELECTRON_OVERRIDE_DIST_PATH = dist
  const expected = path.join(dist, 'Electron.app/Contents/MacOS/Electron')
  check(require('electron/index.js') === expected && fs.existsSync(expected), 'DOCKLESS_REQUIRED')
  const { _electron } = require('playwright')
  const env = isolatedHomeEnvironment(
    {
      PATH: `${dir}:/usr/bin:/bin:/usr/sbin:/sbin`,
      TMPDIR: dir,
      LANG: 'en_US.UTF-8',
      SHELL: '/bin/sh'
    },
    profile
  )
  fs.symlinkSync(process.execPath, path.join(dir, 'node'))
  Object.assign(env, {
    ORCA_BACKGROUND_LAUNCH: '1',
    NODE_ENV: 'development',
    ORCA_E2E_HEADLESS: '1',
    ORCA_E2E_USER_DATA_DIR: profile,
    ORCA_E2E_HOME_DIR: env.HOME,
    ORCA_USER_DATA_PATH: profile,
    ORCA_USER_DATA: profile,
    ORCA_E2E_RUNTIME_WS_PORT: '0',
    ELECTRON_OVERRIDE_DIST_PATH: dist
  })
  fs.writeFileSync(
    path.join(profile, 'orca-data.json'),
    JSON.stringify({
      settings: {
        theme: job.theme,
        agentCliUpdateMode: 'off',
        checkAgentCliUpdates: false,
        sidebarSectionsIntro: 'dismissed',
        unifiedSidebarIntro: 'dismissed',
        telemetry: {
          optedIn: false,
          installId: '00000000-0000-4000-8000-000000000000',
          existedBeforeTelemetryRelease: false
        }
      },
      onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 },
      ui: {
        contextualToursAutoEligible: false,
        worktreeCardsIntroNoticeSeen: true,
        browserImportHintHidden: true
      }
    })
  )
  report.stage = 'launch'
  app = await _electron.launch({
    cwd: dir,
    env,
    timeout: run.remaining(),
    args: [
      '--password-store=basic',
      '--use-mock-keychain',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
      job.target,
      '-ApplePersistenceIgnoreState',
      'YES'
    ]
  })
  report.pid = app.process().pid
  run.signal.addEventListener('abort', () => app.process().kill('SIGTERM'), { once: true })
  report.stage = 'isolation'
  const inspect = () =>
    app.evaluate(
      ({ app, BrowserWindow }, [home, profile, root]) => ({
        home: app.getPath('home') === home,
        profile: app.getPath('userData') === profile,
        dev: !app.isPackaged && app.getAppPath() === root,
        hidden: BrowserWindow.getAllWindows().every((w) => !w.isVisible()),
        electron: process.versions.electron
      }),
      [env.HOME, profile, job.target]
    )
  const verify = async () => {
    report.isolation = await inspect()
    check(Object.values(report.isolation).every(Boolean), 'ISOLATION_FAILED')
  }
  await verify()
  report.stage = 'renderer'
  const page = await app.firstWindow({ timeout: run.remaining() })
  observe(page, run)
  await page.waitForURL(
    (url) =>
      url.protocol === 'file:' &&
      fileURLToPath(url) === path.join(job.target, 'out/renderer/index.html'),
    { timeout: run.remaining() }
  )
  const cdp = await page.context().newCDPSession(page)
  const viewport = { width: job.width, height: job.height }
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    ...viewport,
    deviceScaleFactor: job.scale,
    mobile: false
  })
  await page.emulateMedia({ colorScheme: job.theme, reducedMotion: 'reduce' })
  const ready = () =>
    page.waitForFunction(
      () =>
        document.querySelector('#root')?.innerText.trim().length > 12 &&
        document.querySelector('#root button'),
      null,
      { timeout: run.remaining() }
    )
  await ready()
  if (job.refresh) {
    report.stage = 'refresh'
    await page.reload({ waitUntil: 'load', timeout: run.remaining() })
    await ready()
    report.refreshed = true
  }
  if (job.plugin) {
    report.stage = 'plugin'
    reloadPlugin(run, dir, env)
  }
  report.stage = 'capture'
  await verify()
  await page.evaluate(() => document.fonts.ready.then(() => true))
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false
  })
  run.save('dev', Buffer.from(data, 'base64'), viewport)
}
