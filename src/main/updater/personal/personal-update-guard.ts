import { lstatSync } from 'node:fs'
import { join } from 'node:path'

export function pendingUpdate(profile: string): string {
  return `${profile}.personal-update.json`
}

export function hasEntry(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined
}

export function requireSettledUpdate(profile: string): void {
  if (hasEntry(pendingUpdate(profile))) {
    throw new Error('个人版更新尚未完成恢复，请先核查应用和数据快照。')
  }
}

let active: 'check' | 'switch' | 'recovery' | null = null

export async function withPersonalOperation<T>(
  profile: string,
  operation: NonNullable<typeof active>,
  run: () => Promise<T>
): Promise<T> {
  if (active) {
    throw new Error('正在检查个人更新、切换数据或恢复快照，请稍后重试。')
  }
  if (operation !== 'recovery') {
    requireSettledUpdate(profile)
  }
  if (operation !== 'switch' && hasEntry(join(profile, 'personal-handoff.json'))) {
    throw new Error('数据切换尚未结束，个人更新已暂停。')
  }
  active = operation
  try {
    return await run()
  } finally {
    active = null
  }
}
