import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { check } from './config.mjs'
import { reconcile } from './receipt.mjs'

const [destination, scene, ...args] = process.argv.slice(2)
check(
  destination && scene && !args.some((arg) => /^--(out|requested-at|dispatched-at)(=|$)/.test(arg)),
  'SERIES_ARGS'
)
const folder = path.resolve(destination)
fs.mkdirSync(folder, { mode: 0o700 })
const env = {
  ...process.env,
  ORCA_BACKGROUND_LAUNCH: '1',
  FORK_RUN_SESSION: randomUUID().slice(0, 10)
}
const cli = path.join(import.meta.dirname, 'fork-run')
async function verifyReply(result, out) {
  const { chat, images } = result
  const markdown = fs.readFileSync(path.join(out, 'reply.md'), 'utf8')
  const items = [...markdown.matchAll(/!\[([^\]]+)\]\(<([^>]+)>\)/g)].map(([, tag, href]) => ({
    tag,
    href
  }))
  check(
    items.length === 11 &&
      items.every(
        ({ tag, href }, i) =>
          tag === chat.tags[i] && href === pathToFileURL(path.join(out, images[i].name)).href
      ),
    'INVALID_MARKDOWN'
  )
  process.env.FORK_RUN_SESSION = env.FORK_RUN_SESSION
  process.env.ORCA_BACKGROUND_LAUNCH = '1'
  const { browserFor } = await import('./browser.mjs')
  const cleanup = []
  try {
    const browser = await browserFor({
      cleanup,
      signal: AbortSignal.timeout(8000),
      remaining: () => 8000,
      report: {}
    })
    const page = await browser.newPage()
    await page.goto(result.index, { timeout: 8000 })
    const observations = await page.evaluate(
      async (links) =>
        Promise.all(
          links.map(async ({ tag, href }) => {
            const image = new Image()
            image.src = href
            await image.decode()
            return {
              tag,
              width: image.naturalWidth,
              height: image.naturalHeight,
              decodedAt: Date.now()
            }
          })
        ),
      items
    )
    check(
      observations.every(
        (img, i) => img.width === images[i].width && img.height === images[i].height
      ),
      'WRONG_IMAGE_SIZE'
    )
    const ack = {
      requestId: chat.requestId,
      deliveryId: chat.deliveryId,
      source: 'local-browser',
      images: observations
    }
    const confirmation = reconcile(result, ack)
    check(confirmation.chatDelivery === null && confirmation.totalMs === null, 'NOT_A_CHAT')
    fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(ack, null, 2), { flag: 'wx' })
    return confirmation
  } finally {
    for (const close of cleanup.toReversed()) {
      await close()
    }
  }
}
function start(args, timeout) {
  return spawn(process.execPath, [cli, ...args], {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout,
    windowsHide: true
  })
}
const fresh = scene === 'dev'
let server
const samples = []
try {
  for (let i = 0; i < 3; i++) {
    const request = Date.now()
    const out = path.join(folder, String(i + 1))
    if (!fresh && !server) {
      server = start(['serve', '--idle-ms', '2500'], 90000)
      const ready = await Promise.race([
        once(server.stdout, 'data').then(([buf]) => JSON.parse(buf)),
        once(server, 'exit').then(() => null)
      ])
      check(ready?.ready, 'NO_SERVER')
    }
    const dispatch = Date.now()
    const child = start(
      [
        scene,
        ...args,
        '--out',
        out,
        '--requested-at',
        String(request),
        '--dispatched-at',
        String(dispatch)
      ],
      35000
    )
    let stdout = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    const [exit] = await once(child, 'close')
    const result = JSON.parse(stdout)
    fs.writeFileSync(path.join(folder, `${i + 1}.json`), stdout, { mode: 0o600 })
    let delivered = null
    let preview
    if (exit === 0 && result.ok) {
      const index = fs.readFileSync(path.join(out, 'index.html'), 'utf8')
      const images = result.images
      check(
        images.length > 0 &&
          images.every(
            ({ name }) =>
              index.includes(`href="${name}"`) && fs.statSync(path.join(out, name)).size > 100
          ),
        'INCOMPLETE_DELIVERY'
      )
      if (result.chat) {
        preview = await verifyReply(result, out)
      }
      delivered = Date.now()
    }
    const sample = {
      request,
      dispatch,
      exit,
      mode: result.browser ?? 'fresh',
      preview,
      ...result.timing,
      verifiedAt: delivered,
      requestToVerifiedMs: delivered ? delivered - request : null,
      within10s: delivered !== null && delivered - request <= 10000,
      images: result.images?.length,
      issues: result.issues ?? result.error,
      index: result.index
    }
    samples.push(sample)
    console.log(JSON.stringify(sample))
    fs.writeFileSync(path.join(folder, 'series.json'), JSON.stringify(samples, null, 2))
    if (!sample.within10s) {
      process.exitCode = 1
    }
    if (!delivered) {
      break
    }
    if (!fresh) {
      check(sample.mode === (i ? 'warm' : 'cold'), 'EXPECTED_REUSE')
    }
  }
} finally {
  if (server && server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close')
    server.kill('SIGTERM')
    await closed
  }
}
