import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { check, slug } from './config.mjs'

export function prepareReply({ job, report }) {
  check(report.images.length === 11, 'INCOMPLETE_CHAT_SET')
  const deliveryId = randomUUID()
  const tags = report.images.map(({ name }) => `${deliveryId}-${name}`)
  const markdown = report.images
    .map(({ name }, index) => {
      const href = pathToFileURL(path.join(job.out, name)).href
      return `![${tags[index]}](<${href}>)`
    })
    .join('\n\n')
  const reply = path.join(job.out, 'reply.md')
  fs.writeFileSync(reply, `Monitor · ${job.requestId}\n\n${markdown}\n`, { flag: 'wx' })
  report.chat = { requestId: job.requestId, deliveryId, reply, tags }
}

function readJson(file) {
  const stat = fs.lstatSync(file)
  check(stat.isFile() && stat.size < 131072 && file.endsWith('.json'), 'INVALID_RECEIPT_FILE')
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

// The caller supplies the observation. A local file preview can never acknowledge chat delivery.
export function reconcile(result, ack) {
  const { chat, timing } = result
  check(
    result.ok &&
      result.scene === 'topology' &&
      slug(chat?.requestId) &&
      slug(chat?.deliveryId) &&
      ack?.requestId === chat.requestId &&
      ack.deliveryId === chat.deliveryId,
    'WRONG_DELIVERY'
  )
  check(
    ['host', 'isolated-dev', 'local-browser'].includes(ack.source) &&
      Array.isArray(ack.images) &&
      ack.images.length === 11 &&
      result.images.length === 11 &&
      new Set(result.images.map((i) => i.name)).size === 11,
    'INCOMPLETE_RECEIPT'
  )
  const now = Date.now()
  check(
    Number.isSafeInteger(timing.localDelivery) &&
      timing.localDelivery >= timing.imagesWritten &&
      timing.localDelivery <= now,
    'INVALID_TIMING'
  )
  const observations = result.images.map(({ name }, i) => {
    const tag = `${chat.deliveryId}-${name}`
    const image = ack.images.find((entry) => entry.tag === tag)
    check(
      tag === chat.tags[i] &&
        image &&
        Number.isSafeInteger(image.width) &&
        image.width > 0 &&
        Number.isSafeInteger(image.height) &&
        image.height > 0 &&
        Number.isSafeInteger(image.decodedAt) &&
        image.decodedAt >= timing.localDelivery &&
        image.decodedAt <= now,
      'INVALID_IMAGE_RECEIPT'
    )
    return image.decodedAt
  })
  const receiverAt = Math.max(...observations)
  const chatDelivery = ack.source === 'local-browser' ? null : receiverAt
  const requested = timing.requested
  check(
    requested === null ||
      (Number.isSafeInteger(requested) && requested > 0 && requested <= timing.received),
    'INVALID_REQUEST_TIME'
  )
  const totalMs = requested === null || chatDelivery === null ? null : chatDelivery - requested
  return {
    requestId: chat.requestId,
    deliveryId: chat.deliveryId,
    source: ack.source,
    decoded: observations.length,
    receiverAt,
    requestToReceiverMs: requested === null ? null : receiverAt - requested,
    chatDelivery,
    totalMs,
    within10s: totalMs === null ? null : totalMs <= 10000
  }
}
export function receipt(job) {
  const result = readJson(path.join(job.target, 'result.json'))
  const ack = readJson(job.receipt)
  return { ok: true, trust: 'caller-supplied', ...reconcile(result, ack) }
}
