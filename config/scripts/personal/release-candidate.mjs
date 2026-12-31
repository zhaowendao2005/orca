import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { releaseIdentity, verifySignedManifest } from './release-manifest.mjs'
import { manualPublication, request } from './release-request.mjs'

export function qualifyManualRelease({ candidate, directory, pinnedPublicKey }) {
  const { platform, channel, version, source, tag } = candidate
  const approved = request(platform, channel, version, source, new Date(), manualPublication)
  if (tag !== approved.tag) {
    throw new Error('Unexpected manual release tag.')
  }
  return verifyMacManifest({ channel, directory, pinnedPublicKey, tag, manual: true })
}

export async function qualifyDailyRelease({
  channel,
  directory,
  pinnedPublicKey,
  now = new Date()
}) {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(now)
  if (time < '21:00') {
    throw new Error('The personal daily release window starts at 21:00 in Shanghai.')
  }
  const identity = releaseIdentity(channel, now)
  return verifyMacManifest({ channel, directory, pinnedPublicKey, tag: identity.tag })
}

async function verifyMacManifest({ channel, directory, pinnedPublicKey, tag, manual = false }) {
  const manifest = await verifySignedManifest({
    bytes: readFileSync(join(directory, 'personal-release.json')),
    signature: readFileSync(join(directory, 'personal-release.sig')),
    publicKey: pinnedPublicKey,
    expectedManualTag: manual ? tag : undefined,
    channel,
    directory
  })
  if (manifest.tag !== tag) {
    throw new Error('This candidate does not belong to today’s release.')
  }
  return {
    tag: manifest.tag,
    version: manifest.version,
    prerelease: channel === 'development',
    sourceCommit: manifest.sourceCommit,
    assets: manifest.artifacts.map((artifact) => artifact.name)
  }
}
