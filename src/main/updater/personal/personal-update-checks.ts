import { createPublicKey } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { UpdateCheckOptions, UpdateStatus } from '../../../shared/updater/update-status-types'
import { checkRelease } from './mac-update-source.mjs'
import { requireSettledUpdate, withPersonalOperation } from './personal-update-guard.ts'

type PersonalCheckContext = {
  channel: 'development' | 'stable'
  profile: string
  productionData: boolean
  current: string
  keyPath: string
  localDirectory: string
}

function publicKeyForCheck(path: string, source: string): string {
  if (
    !isAbsolute(path) ||
    realpathSync(path) !== path ||
    (source !== 'github' && path.startsWith(join(realpathSync(source), '/')))
  ) {
    throw new Error('请在更新源之外配置个人渠道的固定公钥。')
  }
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096 || (stat.mode & 0o022) !== 0) {
    throw new Error('个人渠道公钥文件权限或格式不正确。')
  }
  const pem = readFileSync(path, 'utf8')
  if (
    !pem.startsWith('-----BEGIN PUBLIC KEY-----') ||
    createPublicKey(pem).asymmetricKeyType !== 'ed25519'
  ) {
    throw new Error('个人更新仅接受 Ed25519 公钥。')
  }
  return pem
}

export class PersonalUpdateChecks {
  status: UpdateStatus = { state: 'idle' }
  private running?: Promise<void>

  private publish(status: UpdateStatus) {
    this.status = status
    try {
      this.notify(status)
    } catch {
      // A replacement window reads the latest state via updater:getStatus.
    }
  }

  private readonly notify: (status: UpdateStatus) => void
  constructor(notify: (status: UpdateStatus) => void) {
    this.notify = notify
  }

  dismiss(): void {
    if (!this.running) {
      this.publish({ state: 'idle' })
    }
  }

  check(context: PersonalCheckContext, options?: UpdateCheckOptions): Promise<void> {
    if (this.running) {
      return this.running
    }
    const { channel, profile, productionData, current, keyPath, localDirectory } = context
    const local = options?.localBuild === true
    const personalCheck = { channel, local }
    const run = async (): Promise<void> => {
      this.publish({ state: 'checking', userInitiated: true, personalCheck })
      try {
        const result = await withPersonalOperation(profile, 'check', async () => {
          if (productionData) {
            throw new Error('请先切回个人开发数据，再检查更新。')
          }
          if (
            (options?.localBuild !== undefined && typeof options.localBuild !== 'boolean') ||
            options?.channel !== undefined ||
            options?.targetTag !== undefined ||
            options?.includePerfPrerelease ||
            options?.includePrerelease
          ) {
            throw new Error('个人版仅检查自身渠道，不支持切换上游版本。')
          }
          if (!current || !keyPath) {
            throw new Error('请先配置个人版当前版本和清单公钥。')
          }
          if (local && !isAbsolute(localDirectory)) {
            throw new Error('本地更新源必须为绝对目录。')
          }
          const source = local ? localDirectory : 'github'
          const publicKey = publicKeyForCheck(keyPath, source)
          const offer = await checkRelease({ source, channel, current, publicKey })
          requireSettledUpdate(profile)
          return offer
        })
        this.publish(
          result
            ? {
                state: 'available',
                version: result.manifest.version,
                changelog: null,
                externallyManaged: true,
                personalCheck
              }
            : { state: 'not-available', userInitiated: true, personalCheck }
        )
      } catch (error) {
        this.publish({
          state: 'error',
          userInitiated: true,
          personalCheck,
          message: error instanceof Error ? error.message : String(error)
        })
      }
    }
    this.running = run().finally(() => {
      this.running = undefined
    })
    return this.running
  }
}
