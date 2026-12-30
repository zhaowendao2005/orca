import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { cache, check, slug } from './config.mjs'

const require = createRequire(import.meta.url)
export function dependency(name) {
  try {
    return require(name)
  } catch {
    check(false, 'MISSING_MODULE', `Provide installed ${name} via NODE_PATH`)
  }
}
const session = process.env.FORK_RUN_SESSION || 'default'
check(slug(session), 'INVALID_SESSION')
const socketPath = path.join(cache, `${session}.sock`)

function environment() {
  const { chromium } = dependency('playwright')
  const exe = process.env.FORK_RUN_CHROMIUM || chromium.executablePath()
  check(
    path.isAbsolute(exe) && fs.existsSync(exe),
    'CHROMIUM_MISSING',
    'Set FORK_RUN_CHROMIUM to an installed Chromium executable'
  )
  const stat = fs.statSync(exe)
  const version = require.resolve('playwright/package.json')
  const key = [
    exe,
    stat.ino,
    stat.size,
    stat.mtimeMs,
    version,
    fs.statSync(version).mtimeMs,
    process.version,
    process.env.LANG,
    process.env.TZ
  ]
  const env = Object.fromEntries(
    [
      'PATH',
      'LANG',
      'TZ',
      'SystemRoot',
      'USERPROFILE',
      'LOCALAPPDATA',
      'ORCA_BACKGROUND_LAUNCH',
      'TMPDIR',
      'TEMP',
      'TMP'
    ]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]])
  )
  env.HOME = cache
  return {
    chromium,
    key: JSON.stringify(key),
    options: {
      headless: true,
      executablePath: exe,
      env,
      args: [
        '--disable-background-networking',
        '--disable-extensions',
        '--disable-sync',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        '--no-proxy-server'
      ]
    }
  }
}

// The private local socket only leases the browser. Each invocation owns its own contexts.
export async function serve({ warm, idle }) {
  check(process.platform !== 'win32', 'SOCKET_UNSUPPORTED')
  const { chromium, options, key } = environment()
  let instance,
    timer,
    stopped = false
  const leases = new Set()
  function get() {
    if (!instance) {
      const current = chromium.launchServer({ ...options, host: '127.0.0.1', timeout: 15000 })
      instance = current
      current.then(
        (browser) =>
          browser.once('close', () => {
            if (instance === current) {
              instance = null
            }
          }),
        () => {
          instance = null
        }
      )
    }
    return instance
  }
  async function stop() {
    if (stopped) {
      return
    }
    stopped = true
    clearTimeout(timer)
    server.close()
    for (const lease of leases) {
      lease.destroy()
    }
    if (instance) {
      await instance.then((browser) => browser.close()).catch(() => {})
    }
  }
  function arm() {
    if (!leases.size && !stopped) {
      timer = setTimeout(stop, idle)
    }
  }
  const server = net.createServer(async (socket) => {
    clearTimeout(timer)
    leases.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      leases.delete(socket)
      arm()
    })
    try {
      const reused = Boolean(instance)
      const browser = await get()
      if (!socket.destroyed) {
        socket.write(`${JSON.stringify({ url: browser.wsEndpoint(), key, reused })}\n`)
      }
    } catch {
      socket.end('{}\n')
    }
  })
  server.listen(socketPath)
  await once(server, 'listening')
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    if (warm) {
      await get()
    }
    console.log(JSON.stringify({ ready: true, session, warm: Boolean(warm), idle }))
    arm()
    await once(server, 'close')
  } finally {
    await stop()
  }
}

export async function browserFor(run) {
  const { chromium, key, options } = environment()
  let socket, browser
  run.cleanup.push(async () => {
    try {
      await browser?.close()
    } finally {
      socket?.destroy()
    }
  })
  if (process.platform !== 'win32' && fs.existsSync(socketPath)) {
    socket = net.createConnection(socketPath)
    socket.on('error', () => {})
    const lease = await new Promise((resolve, reject) => {
      let data = ''
      socket.on('data', (chunk) => {
        data += chunk
        if (data.endsWith('\n')) {
          try {
            resolve(JSON.parse(data))
          } catch {
            reject(new Error('lease'))
          }
        }
      })
      socket.once('close', () => reject(new Error('lease closed')))
      run.signal.addEventListener('abort', () => socket.destroy(), { once: true })
    })
    check(lease.url, 'BROWSER_LAUNCH_FAILED')
    if (key === lease.key) {
      run.report.browser = lease.reused ? 'warm' : 'cold'
      browser = await chromium.connect(lease.url, { timeout: run.remaining() })
    } else {
      socket.destroy()
      run.report.browser = 'invalidated'
    }
  }
  if (!browser) {
    run.report.browser ??= 'cold'
    browser = await chromium.launch({ ...options, timeout: run.remaining() })
  }
  run.report.version = browser.version()
  return browser
}

export function observe(page, run) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      run.issue('CONSOLE_ERROR')
    }
  })
  page.on('pageerror', () => run.issue('PAGE_ERROR'))
  page.on('crash', () => run.issue('RENDERER_CRASH'))
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}))
  page.setDefaultTimeout(Math.min(4000, run.remaining()))
}

const origin = 'https://fork-run.invalid'
const mime = {
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon'
}
const policy =
  "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-src 'none'; worker-src 'none'"

export async function render(run) {
  const { job } = run
  const file = job.kind === 'html' ? job.target : path.join(job.target, 'index.html')
  const root = path.dirname(file)
  check(/\.(?:html|htm)$/i.test(file) && fs.statSync(file).isFile(), 'HTML_REQUIRED')
  let runtime
  if (job.kind === 'topology') {
    const source = asset(root, 'monitor/runtime.js').toString()
    const start = source.indexOf('function demoRecords() {'),
      end = source.indexOf('function startMonitor() {')
    check(start !== -1 && end > start, 'FIXTURE_MARKERS_CHANGED')
    runtime =
      source.slice(0, start) +
      fs.readFileSync(new URL('./fixture.js.txt', import.meta.url), 'utf8') +
      source.slice(end)
  }
  const browser = await browserFor(run)
  const open = async (width = job.width, height = job.height) => {
    run.remaining()
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: job.scale,
      locale: 'zh-CN',
      colorScheme: job.theme,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      acceptDownloads: false
    })
    run.cleanup.push(() => context.close())
    run.signal.addEventListener('abort', () => context.close().catch(() => {}), { once: true })
    await context.routeWebSocket('**/*', (socket) => socket.close())
    await context.route('**/*', async (route) => {
      try {
        const request = route.request(),
          url = new URL(request.url())
        check(url.origin === origin && request.method() === 'GET', 'NETWORK_DENIED')
        const name = decodeURIComponent(url.pathname.slice(1))
        const type = mime[path.extname(name).toLowerCase()]
        check(type, 'NOT_ASSET')
        const body = name === 'monitor/runtime.js' && runtime ? runtime : asset(root, name)
        await route.fulfill({
          body,
          contentType: type,
          headers: { 'content-security-policy': policy, 'x-content-type-options': 'nosniff' }
        })
      } catch {
        if (!run.signal.aborted) {
          run.issue('BLOCKED_OR_MISSING_ASSET')
        }
        await route.abort().catch(() => {})
      }
    })
    const page = await context.newPage()
    observe(page, run)
    const url = new URL(`/${encodeURIComponent(path.basename(file))}`, origin)
    url.hash = job.hash ?? ''
    url.search = new URLSearchParams({ ...job.query, theme: job.theme }).toString()
    await page.goto(url.href, { waitUntil: 'load', timeout: run.remaining() })
    return page
  }
  if (job.kind === 'topology') {
    const { topology } = await import('./topology.mjs')
    await topology(run, open)
  } else {
    const page = await open()
    const steps = job.steps ?? []
    for (const [i, step] of steps.entries()) {
      run.remaining()
      const [key, arg] = Object.entries(step)[0]
      run.report.stage = `step-${i + 1}-${key}`
      if (key === 'shot') {
        await run.shot(page, arg)
        continue
      }
      const [selector, x, y] = Array.isArray(arg) ? arg : [arg]
      const locator = page.locator(selector)
      if (key === 'visible') {
        await locator.waitFor({ state: 'visible' })
      }
      if (key === 'click') {
        await locator.click()
      }
      if (key === 'hover') {
        await locator.hover()
      }
      if (key === 'fill') {
        await locator.fill(x)
      }
      if (key === 'scroll') {
        await locator.evaluate((e, [x, y]) => e.scrollBy(x, y), [x, y])
      }
      if (key === 'drag') {
        await drag(page, locator, x, y)
      }
    }
    if (!steps.some((step) => step.shot)) {
      await run.shot(page, job.name)
    }
    delete run.report.stage
  }
}

function asset(root, name) {
  check(
    !name.includes('\\') &&
      !name.includes(':') &&
      name.split('/').every((part) => part && !part.startsWith('.')),
    'ASSET_DENIED'
  )
  const real = fs.realpathSync(path.resolve(root, name))
  const relative = path.relative(root, real)
  check(
    !path.isAbsolute(relative) &&
      !relative.startsWith('..') &&
      !relative.split(path.sep).some((part) => part.startsWith('.')) &&
      path.extname(real) === path.extname(name),
    'ASSET_DENIED'
  )
  const stat = fs.statSync(real)
  check(stat.isFile() && stat.size < 32000000, 'ASSET_DENIED')
  return fs.readFileSync(real)
}

export async function drag(page, locator, dx, dy) {
  await locator.hover()
  const box = await locator.boundingBox()
  check(box, 'NO_DRAG_HANDLE')
  await page.mouse.down()
  try {
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 4 })
  } finally {
    await page.mouse.up()
  }
}
