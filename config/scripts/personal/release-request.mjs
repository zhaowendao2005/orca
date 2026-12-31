import { readFileSync } from 'node:fs'
import { personalVersion, releaseIdentity, RELEASE_REPOSITORY } from './release-manifest.mjs'
import editions from '../../../src/shared/app-lifecycle/identity/personal-editions.json' with { type: 'json' }

export const manualPublication = 'manual-20261231-3'

export function request(
  platform,
  channel,
  version,
  source,
  now = new Date(),
  publication = 'daily'
) {
  const identity = releaseIdentity(channel, now)
  const { day } = personalVersion(version)
  const base = JSON.parse(readFileSync('package.json', 'utf8')).version.split('-')[0]
  if (
    !['mac', 'windows'].includes(platform) ||
    !/^[a-f0-9]{40}$/.test(source) ||
    !version.startsWith(`${base}-personal.`) ||
    day !== identity.day
  ) {
    throw new Error('Expected today’s personal version for this source commit.')
  }
  const edition = channel === 'development' ? 'development' : 'production'
  const branch = channel === 'development' ? 'personal/dev-main' : 'personal/stable'
  const mac = platform === 'mac'
  const manual = publication === manualPublication
  if (
    publication !== 'daily' &&
    !(
      manual &&
      mac &&
      channel === 'development' &&
      day === '20261231' &&
      version === '1.4.214-personal.20261231.3'
    )
  ) {
    throw new Error('This manual publication is restricted to the approved Mac development build.')
  }
  const prefix = mac ? `personal-${channel}-` : `personal-windows-${channel}-`
  const filename = `${editions[edition].packageName}-${version}${mac ? '-arm64.zip' : '-x64.exe'}`
  return {
    platform,
    channel,
    version,
    source,
    day,
    edition,
    branch,
    prefix,
    filename,
    ...(manual ? { manual: true } : {}),
    tag: manual ? `personal-manual-development-${version}` : prefix + day,
    stagingTag: manual
      ? `personal-manual-development-stage-${version}`
      : `${prefix}stage-${version}`,
    prerelease: channel === 'development',
    workflow: `personal-${platform}.yml`
  }
}

export function fromActions() {
  const env = process.env
  const candidate = request(
    env.PERSONAL_RELEASE_PLATFORM,
    env.PERSONAL_RELEASE_CHANNEL,
    env.PERSONAL_RELEASE_VERSION,
    env.GITHUB_SHA,
    new Date(),
    env.PERSONAL_MAC_PUBLICATION
  )
  if (
    env.GITHUB_REPOSITORY !== RELEASE_REPOSITORY ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    env.GITHUB_REF !== `refs/heads/${candidate.branch}` ||
    env.GITHUB_RUN_ATTEMPT !== '1'
  ) {
    throw new Error('Use a fresh dispatch from the personal channel branch.')
  }
  return candidate
}

export async function api(path, { method = 'GET', json, file, download = false } = {}) {
  const token = process.env.GH_TOKEN
  if (!token) {
    throw new Error('Missing GitHub token.')
  }
  const host = file ? 'uploads.github.com' : 'api.github.com'
  const result = await fetch(`https://${host}/repos/${RELEASE_REPOSITORY}/${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: download ? 'application/octet-stream' : 'application/vnd.github+json',
      'Content-Type': file ? 'application/octet-stream' : 'application/json'
    },
    method,
    body: file ?? JSON.stringify(json),
    signal: AbortSignal.timeout(10 * 60 * 1000)
  })
  if (!result.ok) {
    throw new Error(`${method} ${path} failed (HTTP ${result.status}).`)
  }
  if (download) {
    return result.body
  }
  const body = await result.text()
  return body ? JSON.parse(body) : null
}

export async function* pages(path, key) {
  const separator = path.includes('?') ? '&' : '?'
  for (let page = 1; ; page++) {
    const data = await api(`${path + separator}per_page=100&page=${page}`)
    const items = key ? data[key] : data
    yield* items
    if (items.length < 100) {
      return
    }
  }
}
