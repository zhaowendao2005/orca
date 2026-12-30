import { app } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { cp, lstat, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import {
  acquireOrcadInstanceLock,
  ORCAD_LOCK_FILE_NAME
} from '../../orcad/instance-lock/orcad-instance-lock'
import { ownsOrcadProfileDirectory } from '../../orcad/instance-lock/orcad-instance-lock-hold'
import {
  readOrcadInstanceLockRecord,
  type OrcadLockRecord
} from '../../orcad/instance-lock/orcad-instance-lock-record'
import { ElectronSecretStore } from '../../host/electron-secret-store'
import { PROFILE_STATE_DATABASE_SCHEMA_VERSION } from '../../persistence/profile-state/database/profile-state-database-schema'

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
  build: string
  ownerNonce?: string
  backup?: string
  problem?: string
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function readJson(path: string) {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) {
    throw new Error('切换元数据无效')
  }
  return JSON.parse(readFileSync(path, 'utf8'))
}

function assertDirectory(path: string): void {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || realpathSync(path) !== path) {
    throw new Error('数据目录必须是当前用户拥有的本地实体目录')
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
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
    const saved = readJson(this.stateFile) as Ticket
    if (
      !Number.isSafeInteger(saved.pid) ||
      saved.pid < 1 ||
      saved.root !== this.production ||
      typeof saved.id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(saved.id) ||
      typeof saved.restore !== 'boolean'
    ) {
      throw new Error('切换记录损坏，请核查开发目录中的 personal-handoff.json')
    }
    if (alive(saved.pid)) {
      throw new Error('另一开发实例正在使用或切换数据目录')
    }
    this.ticket = saved
    this.warning = saved.problem
    if (
      saved.phase === 'enter' &&
      saved.expires > Date.now() &&
      process.argv.includes(ticketArg + saved.id)
    ) {
      try {
        this.checkLocation()
        if (
          saved.build !== this.checkBuild() ||
          !saved.backup ||
          saved.backup !== this.backupPath(saved.id)
        ) {
          throw new Error('切换期间应用或备份发生改变')
        }
        assertDirectory(saved.backup)
        if (existsSync(join(this.production, ORCAD_LOCK_FILE_NAME))) {
          throw new Error('生产目录已被重新占用')
        }
        this.mode = 'production'
        this.save({ ...saved, phase: 'active', pid: process.pid })
        return
      } catch (error) {
        this.warning = message(error)
      }
    }
    this.save({ ...saved, phase: 'return', pid: process.pid })
  }

  private checkLocation() {
    if (
      !this.isolated &&
      (app.commandLine.hasSwitch('use-mock-keychain') || process.env.ORCA_BACKGROUND_LAUNCH === '1')
    ) {
      throw new Error('后台或模拟钥匙串实例不能接管真实数据')
    }
    assertDirectory(this.development)
    assertDirectory(this.production)
    if (
      dirname(this.production) !== dirname(this.development) ||
      basename(this.production).toLowerCase() !== 'orca'
    ) {
      throw new Error('生产目录不匹配')
    }
    const profiles = join(this.production, 'profiles')
    if (existsSync(profiles)) {
      assertDirectory(profiles)
    }
    if (
      !existsSync(join(this.production, 'orca-profile-index.json')) &&
      !existsSync(join(this.production, 'orca-data.json'))
    ) {
      throw new Error('找不到已初始化的官方版数据')
    }
  }

  private checkBuild(): string {
    const official = readJson(join(this.ownerApp, 'Contents/Resources/orca-local-build.json'))
    const current = readJson(join(process.resourcesPath, 'orca-local-build.json'))
    if (
      official.appId !== 'com.stablyai.orca' ||
      official.formatVersion !== 1 ||
      official.architecture !== current.architecture ||
      official.platform !== 'darwin' ||
      official.stateSchemaVersion !== current.stateSchemaVersion ||
      official.daemonProtocolVersion !== current.daemonProtocolVersion ||
      !official.readableStateSchemaVersions?.includes(current.stateSchemaVersion) ||
      !current.readableStateSchemaVersions?.includes(official.stateSchemaVersion) ||
      typeof official.buildId !== 'string' ||
      !official.buildId
    ) {
      throw new Error('两版架构、数据格式或终端协议不兼容')
    }
    return official.buildId
  }

  private async owner(operation: 'inspect' | 'quit' | 'restore', record?: OrcadLockRecord) {
    if (
      record &&
      (record.role !== 'desktop' ||
        record.identity !== String(process.getuid?.()) ||
        !record.startedAtMs ||
        record.pid === process.pid)
    ) {
      throw new Error('生产数据锁不属于当前用户的独立桌面应用，或缺少进程启动时间')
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
          timeout: 30000
        }
      )
    } catch (error) {
      throw new Error(
        (error as { stderr?: string }).stderr?.trim() || '无法确认官方版的身份或退出状态'
      )
    }
  }

  private save(ticket: Ticket) {
    const temp = `${this.stateFile}.${randomUUID()}`
    writeFileSync(temp, JSON.stringify(ticket), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temp, this.stateFile)
    this.ticket = ticket
  }

  private backupPath(id: string) {
    return join(this.development, 'production-backups', id)
  }

  private async noDaemon() {
    const { hasLiveOrUnprovenDaemonInDir } =
      await import('../../daemon/endpoint/publication/daemon-live-endpoint-scan')
    const primary = join(this.production, 'daemon')
    for (const path of [primary, join(primary, 'relay')]) {
      if (await hasLiveOrUnprovenDaemonInDir(path)) {
        throw new Error('仍有终端或代理进程在运行。请先保存并结束会话，等待守护进程退出后重试。')
      }
    }
  }

  private async noWriters() {
    await this.noDaemon()
    try {
      await run('/usr/sbin/lsof', ['-nP', '-Fpf', '+D', this.production], { timeout: 15000 })
    } catch (error) {
      const probe = error as { code?: number; stdout?: string; stderr?: string }
      if (probe.code === 1 && !probe.stdout && !probe.stderr) {
        return
      }
    }
    throw new Error('生产目录仍有打开的文件，或无法验证写入者已停止。请退出相关应用后重试。')
  }

  private async backup(id: string) {
    const destination = this.backupPath(id)
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })
    assertDirectory(dirname(destination))
    const stage = `${destination}.partial`
    const deadline = Date.now() + 120000
    await cp(this.production, stage, {
      recursive: true,
      force: false,
      errorOnExist: true,
      preserveTimestamps: true,
      verbatimSymlinks: true,
      filter: async (path) => {
        if (Date.now() > deadline) {
          throw new Error('备份超时，未接管生产目录')
        }
        if (
          dirname(path) === this.production &&
          [ORCAD_LOCK_FILE_NAME, 'SingletonCookie', 'SingletonLock', 'SingletonSocket'].includes(
            basename(path)
          )
        ) {
          return false
        }
        const stat = await lstat(path)
        return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink()
      }
    })
    const profiles = join(stage, 'profiles')
    if (existsSync(profiles)) {
      for (const entry of await readdir(profiles, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) {
          throw new Error('生产档案包含外部链接，已中止')
        }
        if (!entry.isDirectory()) {
          continue
        }
        const db = join(profiles, entry.name, 'profile-state.db')
        if (!existsSync(db)) {
          continue
        }
        if (!lstatSync(db).isFile()) {
          throw new Error('数据库路径异常')
        }
        const { stdout } = await run(
          '/usr/bin/sqlite3',
          ['-readonly', db, 'pragma user_version; pragma quick_check(1);'],
          { timeout: 15000 }
        )
        if (stdout.trim() !== `${String(PROFILE_STATE_DATABASE_SCHEMA_VERSION)}\nok`) {
          throw new Error('生产数据库版本或完整性检查未通过')
        }
      }
    }
    renameSync(stage, destination)
    return destination
  }

  private async enter() {
    this.checkLocation()
    const build = this.checkBuild()
    const file = join(this.production, ORCAD_LOCK_FILE_NAME)
    const owner = readOrcadInstanceLockRecord(file)
    if (existsSync(file) && !owner) {
      throw new Error('生产目录锁无法读取或格式不兼容')
    }
    await this.owner('inspect', owner ?? undefined)
    await this.noDaemon()
    const t: Ticket = {
      id: randomUUID(),
      pid: process.pid,
      restore: !!owner,
      phase: 'preparing',
      expires: 0,
      root: this.production,
      build
    }
    if (existsSync(this.stateFile)) {
      throw new Error('上一次切换尚未恢复')
    }
    writeFileSync(this.stateFile, JSON.stringify(t), { flag: 'wx', mode: 0o600, flush: true })
    this.ticket = t
    if (owner) {
      if (readOrcadInstanceLockRecord(file)?.nonce !== owner.nonce) {
        throw new Error('生产实例已变化')
      }
      await this.owner('quit', owner)
      if (alive(owner.pid)) {
        throw new Error('生产进程尚未退出')
      }
    }
    await this.owner('inspect')
    if (existsSync(file)) {
      throw new Error('生产版未正常释放数据目录锁')
    }
    const lock = acquireOrcadInstanceLock(this.production, {
      role: 'orcad',
      enforcePrivateDataRoot: false
    })
    try {
      await this.noWriters()
      const backup = await this.backup(t.id)
      await this.noWriters()
      if (!ownsOrcadProfileDirectory(this.production, lock) || build !== this.checkBuild()) {
        throw new Error('备份期间失去了目录独占权或生产版已更换')
      }
      return { ...t, backup }
    } finally {
      lock.release()
    }
  }

  async restore() {
    const t = this.ticket
    if (!t || this.mode !== 'development') {
      return
    }
    if (t.restore) {
      this.checkLocation()
      if (this.checkBuild() !== t.build) {
        throw new Error('生产应用已更换，请手动检查后恢复')
      }
      const file = join(this.production, ORCAD_LOCK_FILE_NAME)
      const existing = readOrcadInstanceLockRecord(file)
      if (existing) {
        await this.owner('inspect', existing)
      } else {
        if (existsSync(file)) {
          throw new Error('生产目录锁尚未释放，暂未恢复官方版')
        }
        await this.noWriters()
        await this.owner('restore')
        for (let attempt = 0; attempt < 60 && !existsSync(file); attempt++) {
          await delay(250)
        }
        const restored = readOrcadInstanceLockRecord(file)
        if (restored?.role !== 'desktop') {
          throw new Error('尚未确认官方版恢复，请检查生产实例')
        }
        await this.owner('inspect', restored)
      }
    }
    rmSync(this.stateFile)
    this.ticket = undefined
  }

  assertOwnership() {
    if (this.mode === 'production' && !ownsOrcadProfileDirectory(this.production)) {
      throw new Error('未能独占生产目录')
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
    this.assertOwnership()
    const owner = readOrcadInstanceLockRecord(join(this.production, ORCAD_LOCK_FILE_NAME))
    if (!this.ticket || owner?.pid !== process.pid) {
      throw new Error('无法确认当前进程的生产目录锁')
    }
    this.save({ ...this.ticket, ownerNonce: owner.nonce })
    await this.owner('inspect')
    await this.noDaemon()
    if (!this.isolated && !(await new ElectronSecretStore().asyncProtection?.isProtectedAsync())) {
      throw new Error('无法使用生产钥匙串，已取消切换')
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
      if (this.mode === 'development' && this.ticket) {
        await this.restore()
      }
      if (this.mode === 'production') {
        await this.noDaemon()
      }
      const t = this.mode === 'production' ? this.ticket : await this.enter()
      if (!t) {
        throw new Error('缺少有效的切换记录')
      }
      const next: Ticket = {
        ...t,
        phase: this.mode === 'production' ? 'return' : 'enter',
        expires: Date.now() + 60000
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
          reject(new Error('开发版退出已取消或超时，请保存工作后重试'))
        }, 30000)
        app.once('quit', restart)
        app.quit()
      })
    } catch (error) {
      this.pending = false
      if (this.mode === 'development' && this.ticket) {
        try {
          await this.restore()
        } catch (restoreError) {
          throw new Error(`${message(error)}。${message(restoreError)}`)
        }
      }
      throw error
    }
  }
}
