import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { cache, check, parse, privateCache } from './config.mjs'
import { dependency, render, serve } from './browser.mjs'
import { diagnostic, workflow } from './local.mjs'
import { prepareReply, receipt } from './receipt.mjs'

function diff(run, name, bytes) {
  const { PNG } = dependency('pngjs')
  const before = path.join(run.job.baseline, name)
  check(fs.lstatSync(before).isFile() && fs.statSync(before).size <= 64000000, 'INVALID_BASELINE')
  const reference = fs.readFileSync(before)
  const w = bytes.readUInt32BE(16),
    h = bytes.readUInt32BE(20)
  check(
    w * h <= 18000000 && reference.readUInt32BE(16) === w && reference.readUInt32BE(20) === h,
    'DIFF_SIZE'
  )
  const a = PNG.sync.read(reference),
    b = PNG.sync.read(bytes)
  const out = new PNG({ width: w, height: h })
  let changed = 0
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data.readUInt32LE(i) === b.data.readUInt32LE(i)) {
      continue
    }
    out.data.writeUInt32LE(0xff00ffff, i)
    changed++
  }
  if (changed) {
    run.issue('PIXEL_DIFF')
    fs.writeFileSync(path.join(run.job.out, `diff-${name}`), PNG.sync.write(out), { flag: 'wx' })
  }
  return { changed, total: w * h }
}

function publish(run) {
  const { job, report, details } = run
  const index = path.join(job.out, 'index.html')
  const links = report.images.map(({ name, width, height, diff }) => {
    const link = diff?.changed ? ` <a href="diff-${name}">Δ ${diff.changed} px</a>` : ''
    return `<figure><figcaption><a href="${name}">${name}</a> · ${width} × ${height}${link}</figcaption><a href="${name}"><img loading="lazy" width="480" src="${name}" alt="${name}"></a></figure>`
  })
  fs.writeFileSync(path.join(job.out, 'details.json'), JSON.stringify(details, null, 2), {
    flag: 'wx'
  })
  fs.writeFileSync(
    index,
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'"><title>fork-run · ${job.name}</title><style>body{max-width:90rem;margin:auto;padding:1rem;font-family:Geist,sans-serif}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,26rem),1fr));gap:1rem}figure{margin:0}img{width:100%;height:auto}figcaption{margin-block:1rem}</style><h1>${job.name} · ${links.length}</h1><a href="result.json">JSON</a> · <a href="details.json">Measurements</a><main>${links.join('')}</main>`,
    { flag: 'wx' }
  )
  report.index = pathToFileURL(index).href
  report.timing.indexWritten = Date.now()
  report.ok = !Object.keys(report.issues).length
  if (report.ok && job.requestId) {
    prepareReply(run)
  }
  const { timing } = report
  timing.localDelivery = report.ok ? Date.now() : null
  timing.cliMs = Date.now() - timing.received
  timing.requestToLocalMs =
    timing.requested === null || !report.ok ? null : timing.localDelivery - timing.requested
  timing.chatDelivery = null
  fs.writeFileSync(path.join(job.out, 'result.json'), JSON.stringify(report, null, 2), {
    flag: 'wx'
  })
}

function lock(name) {
  const key = path.join(cache, `${name}.lock`)
  try {
    fs.mkdirSync(key, { mode: 0o700 })
  } catch (error) {
    if (error.code === 'EEXIST') {
      return null
    }
    throw error
  }
  fs.writeFileSync(path.join(key, 'pid'), String(process.pid))
  return () => fs.rmSync(key, { recursive: true })
}

async function execute(job) {
  const timing = job.timing
  const report = { scene: job.name, out: job.out, timing, images: [], issues: {} }
  const controller = new AbortController()
  const cleanup = []
  const run = {
    job,
    report,
    cleanup,
    signal: controller.signal,
    details: {},
    issue(code) {
      report.issues[code] = (report.issues[code] ?? 0) + 1
    },
    remaining() {
      const ms = timing.received + job.timeout - Date.now()
      check(!controller.signal.aborted && ms > 0, 'TIMEOUT')
      return ms
    },
    save(name, bytes, viewport) {
      run.remaining()
      check(bytes.toString('ascii', 1, 4) === 'PNG', 'INVALID_PNG')
      const width = bytes.readUInt32BE(16),
        height = bytes.readUInt32BE(20)
      if (viewport) {
        check(
          width === viewport.width * job.scale && height === viewport.height * job.scale,
          'WRONG_PIXEL_SIZE'
        )
      }
      const file = `${name}.png`
      fs.writeFileSync(path.join(job.out, file), bytes, { flag: 'wx' })
      const shot = { name: file, width, height, written: Date.now() }
      report.images.push(shot)
      timing.imagesWritten = shot.written
      if (job.baseline) {
        shot.diff = diff(run, file, bytes)
      }
    },
    async shot(page, name) {
      const bytes = await page.screenshot({
        type: 'png',
        animations: 'disabled',
        scale: 'device',
        timeout: run.remaining()
      })
      run.save(name, bytes, page.viewportSize())
    }
  }
  const abort = () => controller.abort()
  process.once('SIGTERM', abort)
  process.once('SIGINT', abort)
  const timer = setTimeout(abort, run.remaining())
  const releases = []
  try {
    for (const resource of [job.kind === 'dev' ? 'electron-dev' : null, 'slot']) {
      if (!resource) {
        continue
      }
      const release = resource === 'slot' ? lock('slot-1') || lock('slot-2') : lock(resource)
      check(release, 'BUSY', 'Resource in use. Check the lock owner before retrying.')
      releases.push(release)
    }
    try {
      fs.mkdirSync(job.out, { mode: 0o700 })
    } catch (error) {
      check(error.code !== 'EEXIST', 'OUTPUT_BUSY', 'Use a new output directory for each request')
      throw error
    }
    timing.started = Date.now()
    try {
      const capture = job.kind === 'dev' ? (await import('./dev.mjs')).dev : render
      await capture(run)
      run.remaining()
      check(report.images.length > 0, 'NO_IMAGES')
    } catch (error) {
      const code =
        controller.signal.aborted || error.name === 'TimeoutError'
          ? 'TIMEOUT'
          : error.code || 'EXECUTION_ERROR'
      run.issue(code)
      report.failure = {
        stage: report.stage || 'capture',
        after: report.images.at(-1)?.name,
        reason: error.safe || error.name
      }
    } finally {
      timing.executed = Date.now()
      for (const close of cleanup.toReversed()) {
        try {
          await close()
        } catch {
          run.issue('CLEANUP_FAILED')
        }
      }
    }
    if (Date.now() - timing.received > job.timeout && !report.issues.TIMEOUT) {
      run.issue('TIMEOUT')
    }
    publish(run)
  } finally {
    clearTimeout(timer)
    process.off('SIGINT', abort)
    process.off('SIGTERM', abort)
    for (const release of releases.toReversed()) {
      release()
    }
  }
  return report
}

export async function main(received) {
  const job = parse(received)
  if (job.name === 'help' || job.name === 'list') {
    console.log(JSON.stringify(job))
    return
  }
  privateCache()
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = cache
  if (job.name === 'serve') {
    return serve(job)
  }
  const result =
    job.name === 'receipt'
      ? receipt(job)
      : job.name === 'doctor'
        ? await diagnostic(job)
        : job.name === 'workflow'
          ? workflow()
          : await execute(job)
  console.log(JSON.stringify(result))
  if (!result.ok) {
    process.exitCode = 1
  }
}
