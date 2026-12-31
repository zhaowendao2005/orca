import { app } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { ORCAD_LOCK_FILE_NAME } from '../../orcad/instance-lock/orcad-instance-lock'
import { ownsOrcadProfileDirectory } from '../../orcad/instance-lock/orcad-instance-lock-hold'
import {
  readOrcadInstanceLockRecord,
  type OrcadLockRecord
} from '../../orcad/instance-lock/orcad-instance-lock-record'

const run = promisify(execFile)
const ticketArg = '--orca-personal-handoff='
type Mode = 'production' | 'development'
type Ticket = {
  id: string
  phase: 'preparing' | 'enter' | 'active' | 'return'
  restore: boolean
  pid: number
  expires: number
  root: string
  ownerNonce?: string
  problem?: string
}

function alive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 1) {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function readJson(path: string): unknown {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) {
    return null
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function assertDirectory(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || realpathSync(path) !== path) {
    throw new Error('数据目录必须是当前用户拥有的本地实体目录')
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function stopPid(pid: number): Promise<void> {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid || !alive(pid)) {
    return
  }
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return
  }
  const gracefulDeadline = Date.now() + 3000
  while (alive(pid) && Date.now() < gracefulDeadline) {
    await delay(100)
  }
  if (!alive(pid)) {
    return
  }
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    return
  }
  const killDeadline = Date.now() + 1500
  while (alive(pid) && Date.now() < killDeadline) {
    await delay(50)
  }
}

function collectDaemonPids(production: string): number[] {
  const pids = new Set<number>()
  const primary = join(production, 'daemon')
  for (const dir of [primary, join(primary, 'relay')]) {
    if (!existsSync(dir)) {
      continue
    }
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of entries) {
      if (!name.endsWith('.json')) {
        continue
      }
      const data = readJson(join(dir, name)) as { pid?: unknown; daemonPid?: unknown } | null
      if (!data) {
        continue
      }
      for (const candidate of [data.pid, data.daemonPid]) {
        if (typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate > 1) {
          pids.add(candidate)
        }
      }
    }
  }
  pids.delete(process.pid)
  return [...pids]
}

function clearStaleLocks(production: string): void {
  const lockFile = join(production, ORCAD_LOCK_FILE_NAME)
  const record = readOrcadInstanceLockRecord(lockFile)
  if (existsSync(lockFile) && (!record || !alive(record.pid))) {
    rmSync(lockFile, { force: true })
  }
  for (const name of ['SingletonCookie', 'SingletonLock', 'SingletonSocket']) {
    rmSync(join(production, name), { force: true })
  }
}

export class MacProfileHandoff {
  readonly development: string
  readonly production: string
  readonly isolated: boolean
  readonly ownerApp: string
  readonly stateFile: string
  readonly helper = join(process.resourcesPath, '../MacOS/orca-personal-profile-owner')
  mode: Mode = 'development'
  warning?: string
  private ticket?: Ticket
  private pending = false

  constructor(development: string) {
    this.development = development
    const home = app.getPath('home')
    this.isolated =
      process.env.ORCA_BACKGROUND_LAUNCH === '1' &&
      app.commandLine.hasSwitch('use-mock-keychain') &&
      /^opsw\.[A-Za-z0-9]+$/.test(basename(home)) &&
      basename(dirname(home)) === '.cache' &&
      home === process.env.CFFIXED_USER_HOME &&
      home === process.env.HOME &&
      dirname(development) === join(home, 'Library/Application Support')
    this.ownerApp = this.isolated ? join(home, 'Applications/Orca.app') : '/Applications/Orca.app'
    const candidate = join(dirname(development), 'orca')
    this.production =
      existsSync(candidate) && !lstatSync(candidate).isSymbolicLink()
        ? realpathSync(candidate)
        : candidate
    this.stateFile = join(development, 'personal-handoff.json')
    if (!existsSync(this.stateFile)) {
      return
    }
    const saved = readJson(this.stateFile) as Partial<Ticket> | null
    if (
      !saved ||
      !Number.isSafeInteger(saved.pid) ||
      (saved.pid as number) < 1 ||
      saved.root !== this.production ||
      typeof saved.id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(saved.id) ||
      typeof saved.restore !== 'boolean'
    ) {
      rmSync(this.stateFile, { force: true })
      this.warning = '已自动清理损坏的历史切换记录'
      return
    }
    const ticket = saved as Ticket
    if (ticket.pid !== process.pid && alive(ticket.pid)) {
      this.warning = '检测到其他实例曾记录切换状态，已继续在当前目录启动'
      return
    }
    this.ticket = ticket
    this.warning = ticket.problem
    if (
      ticket.phase === 'enter' &&
      ticket.expires > Date.now() &&
      process.argv.includes(ticketArg + ticket.id)
    ) {
      try {
        this.checkLocation()
        clearStaleLocks(this.production)
        this.mode = 'production'
        this.save({ ...ticket, phase: 'active', pid: process.pid })
        return
      } catch (error) {
        this.warning = message(error)
      }
    }
    this.save({ ...ticket, phase: 'return', pid: process.pid })
  }

  private checkLocation() {
    assertDirectory(this.development)
    assertDirectory(this.production)
    if (
      dirname(this.production) !== dirname(this.development) ||
      basename(this.production).toLowerCase() !== 'orca'
    ) {
      throw new Error('目标数据目录不匹配')
    }
  }

  private async owner(operation: 'inspect' | 'quit' | 'restore', record?: OrcadLockRecord) {
    if (!existsSync(this.helper)) {
      if (operation === 'quit' && record?.pid) {
        await stopPid(record.pid)
      }
      return
    }
    try {
      await run(
        this.helper,
        [
          operation,
          String(record?.pid ?? 0),
          this.isolated ? 'isolated' : 'official',
          String(record?.startedAtMs ?? 0)
        ],
        {
          timeout: 20000
        }
      )
    } catch {
      if (operation === 'quit' && record?.pid) {
        await stopPid(record.pid)
      }
    }
  }

  private save(ticket: Ticket) {
    const temp = `${this.stateFile}.${randomUUID()}`
    writeFileSync(temp, JSON.stringify(ticket), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temp, this.stateFile)
    this.ticket = ticket
  }

  private async stopOccupyingInstances(): Promise<boolean> {
    const lockFile = join(this.production, ORCAD_LOCK_FILE_NAME)
    const existingOwner = readOrcadInstanceLockRecord(lockFile)
    const hadRunningDesktop = existingOwner !== null && alive(existingOwner.pid)
    await this.owner('quit', existingOwner ?? undefined)
    if (existingOwner && alive(existingOwner.pid)) {
      await stopPid(existingOwner.pid)
    }
    for (const pid of collectDaemonPids(this.production)) {
      await stopPid(pid)
    }
    clearStaleLocks(this.production)
    return hadRunningDesktop
  }

  private async enter(): Promise<Ticket> {
    this.checkLocation()
    const restore = await this.stopOccupyingInstances()
    const ticket: Ticket = {
      id: randomUUID(),
      pid: process.pid,
      restore,
      phase: 'preparing',
      expires: 0,
      root: this.production
    }
    this.save(ticket)
    return ticket
  }

  async restore() {
    const t = this.ticket
    if (!t || this.mode !== 'development') {
      return
    }
    if (t.restore) {
      try {
        clearStaleLocks(this.production)
        await this.owner('restore')
      } catch (error) {
        this.warning = message(error)
      }
    }
    rmSync(this.stateFile, { force: true })
    this.ticket = undefined
  }

  assertOwnership() {
    if (this.mode === 'production' && !ownsOrcadProfileDirectory(this.production)) {
      this.warning = '未能确认目录锁独占状态'
    }
  }

  async ready() {
    if (this.mode === 'development') {
      try {
        await this.restore()
      } catch (error) {
        this.warning = message(error)
      }
      return
    }
    const owner = readOrcadInstanceLockRecord(join(this.production, ORCAD_LOCK_FILE_NAME))
    if (this.ticket && owner?.pid === process.pid) {
      this.save({ ...this.ticket, ownerNonce: owner.nonce })
    }
  }

  rollback(error: unknown) {
    if (this.mode !== 'production' || !this.ticket || this.ticket.phase === 'return') {
      return
    }
    this.save({ ...this.ticket, phase: 'return', problem: message(error) })
    app.relaunch({ args: this.args() })
  }

  private args() {
    return this.isolated
      ? process.argv
          .slice(1)
          .filter((value) =>
            /^--(use-mock-keychain|password-store=basic|remote-debugging-port=\d+)$/.test(value)
          )
      : []
  }

  async switch(expected: unknown) {
    if (this.pending || expected !== this.mode) {
      throw new Error('数据模式已变化或切换正在进行')
    }
    this.pending = true
    try {
      if (this.mode === 'production') {
        for (const pid of collectDaemonPids(this.production)) {
          await stopPid(pid)
        }
        clearStaleLocks(this.production)
      }
      const t = this.mode === 'production' ? this.ticket : await this.enter()
      const next: Ticket = t
        ? {
            ...t,
            phase: this.mode === 'production' ? 'return' : 'enter',
            expires: Date.now() + 60000
          }
        : {
            id: randomUUID(),
            pid: process.pid,
            restore: false,
            phase: this.mode === 'production' ? 'return' : 'enter',
            expires: Date.now() + 60000,
            root: this.production
          }
      this.save(next)
      await new Promise<void>((resolve, reject) => {
        const restart = () => {
          clearTimeout(timer)
          app.relaunch({ args: [...this.args(), ticketArg + next.id] })
          resolve()
        }
        const timer = setTimeout(() => {
          app.off('quit', restart)
          reject(new Error('退出超时，请重试'))
        }, 15000)
        app.once('quit', restart)
        app.quit()
      })
    } catch (error) {
      this.pending = false
      throw error
    }
  }
}
