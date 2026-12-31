import { join } from 'node:path'
import { parse, stringify, TomlError } from 'smol-toml'
import { BotPolicyFile, type BotPolicy, type BotPolicyView } from '#shared/bots/settings/bot-policy'
import { runKeyedSerializedOperation } from '#shared/concurrency/keyed-serialized-operations'
import type { BotPolicyOperation } from '#shared/rpc-contract/bots-params'
import { isPlainRecord } from '#shared/validation/plain-record'
import { InvalidArgumentError } from '../../runtime/rpc/rpc-argument-errors'
import type { BotHomeFilesystem } from '../workspaces/bot-home'

export const BOT_POLICY_WORKTREE_DIR = '.agents/worktrees'
const sections = ['overrides', 'core_rules', 'guides', 'worktree', 'sync'] as const
const writes = new Map<string, Promise<void>>()

// smol-toml retains locations for syntax errors only.
function fieldLine(text: string, field: string): number {
  let section = ''
  let header = 1
  for (const [i, line] of text.split('\n').entries()) {
    const key = line.split(/[=#]/u, 1)[0].replace(/["'\s]/gu, '')
    if (key.startsWith('[')) {
      section = key.replace(/[[\]]/gu, '')
      if (field === section || field.startsWith(`${section}.`)) {
        header = i + 1
      }
    } else if (key && line.includes('=')) {
      const name = section ? `${section}.${key}` : key
      if (field === name || field.startsWith(`${name}.`)) {
        return i + 1
      }
    }
  }
  return header
}

function parseBotPolicy(text: string): BotPolicy {
  let raw
  try {
    raw = parse(text, { integersAsBigInt: true, unsafeKeyBehaviour: 'throw', useLegacyDate: true })
  } catch (error) {
    if (!(error instanceof TomlError)) {
      throw error
    }
    throw new InvalidArgumentError(
      `policy.toml line ${error.line}, column ${error.column}: ${error.message}`
    )
  }
  for (const name of sections) {
    const section: unknown = raw[name]
    if (section === undefined) {
      continue
    }
    if (!isPlainRecord(section) || section instanceof Date) {
      throw new InvalidArgumentError(
        `policy.toml line ${fieldLine(text, name)} (${name}): expected a table`
      )
    }
    for (const [key, field] of Object.entries(BotPolicyFile.shape[name].unwrap().shape)) {
      const type = field.unwrap().type
      const value = section[key]
      if ((type === 'string' || type === 'enum') && typeof value === 'string' && !value.trim()) {
        delete section[key]
      }
    }
  }
  const parsed = BotPolicyFile.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = [
      ...issue.path,
      ...(issue.code === 'unrecognized_keys' ? [issue.keys[0]] : [])
    ].join('.')
    throw new InvalidArgumentError(
      `policy.toml line ${fieldLine(text, field)} (${field}): ${issue.message}`
    )
  }
  return parsed.data
}

export async function readBotPolicy(
  fs: Pick<BotHomeFilesystem, 'readText'>,
  folder: string
): Promise<BotPolicy | undefined> {
  const path = join(folder, 'policy.toml')
  try {
    const text = await fs.readText(path)
    return text === null ? undefined : parseBotPolicy(text)
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error)
    console.warn('[bots] Using host defaults for invalid policy', path, reason)
    return undefined
  }
}

function patchValue(key: string, value: string): unknown {
  if (key.endsWith('.append')) {
    try {
      const lines: unknown = JSON.parse(value)
      if (Array.isArray(lines) && lines.every((line) => typeof line === 'string')) {
        return lines
      }
    } catch {
      /* Report the expected type below. */
    }
    throw new InvalidArgumentError(`${key} expects a JSON array of strings`)
  }
  if (key === 'worktree.fail_if_repo_missing') {
    if (value === 'true' || value === 'false') {
      return value === 'true'
    }
    throw new InvalidArgumentError(`${key} expects true or false`)
  }
  if (key === 'sync.budget_seconds') {
    if (/^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value))) {
      return Number(value)
    }
    throw new InvalidArgumentError(`${key} expects a positive integer`)
  }
  return value
}

function editPolicy(policy: BotPolicy, key: string, value?: string): string {
  const [name, field, ...extra] = key.split('.')
  const section = sections.find((s) => s === name)
  if (
    !section ||
    extra.length ||
    !Object.hasOwn(BotPolicyFile.shape[section].unwrap().shape, field)
  ) {
    throw new InvalidArgumentError(`Unknown policy field: ${key}`)
  }
  const next: Record<string, unknown> = { ...policy[section] }
  if (value === undefined) {
    delete next[field]
  } else {
    next[field] = patchValue(key, value)
  }
  return stringify({ ...policy, [section]: Object.keys(next).length ? next : undefined })
}

export async function botPolicyOperation(
  fs: Pick<BotHomeFilesystem, 'readText' | 'fileMissing' | 'replaceBytes'>,
  folder: string,
  op: BotPolicyOperation
): Promise<BotPolicy | undefined> {
  if (op.action === 'get' || op.action === 'diff') {
    return readBotPolicy(fs, folder)
  }
  const path = join(folder, 'policy.toml')
  return runKeyedSerializedOperation(writes, path, async () => {
    let text: string
    if (op.action === 'set') {
      text = op.toml
    } else if (op.key === undefined) {
      text = 'schema = 1\n'
    } else {
      const prior = await fs.readText(path)
      if (prior === null && !(await fs.fileMissing(path))) {
        throw new InvalidArgumentError('Cannot read policy.toml')
      }
      text = editPolicy(
        prior === null ? { schema: 1 } : parseBotPolicy(prior),
        op.key,
        op.action === 'patch' ? op.value : undefined
      )
    }
    const policy = parseBotPolicy(text)
    await fs.replaceBytes(path, Buffer.from(text))
    return policy
  })
}

export function botPolicyView(
  policy: BotPolicy | undefined,
  { delegation, silence }: { delegation: string; silence: string },
  rendered: string
): BotPolicyView {
  const defaults = {
    overrides: { delegation_mode: 'replace', delegation },
    core_rules: { silence, worktree_hint: 'default', worktree_hint_text: '', append: [] },
    guides: { append: [] },
    worktree: { default_placement: 'default', repo_relative_dir: '', fail_if_repo_missing: false },
    sync: { budget_seconds: null, base_ref_strategy: '' }
  } satisfies Omit<BotPolicyView['effective'], 'schema'>
  const sources: BotPolicyView['sources'] = { schema: policy ? 'toml' : 'default' }
  const diff: BotPolicyView['diff'] = {}
  for (const section of sections) {
    const fields: Record<string, BotPolicyView['diff'][string] | undefined> = {
      ...policy?.[section]
    }
    for (const [field, fallback] of Object.entries(defaults[section])) {
      const key = `${section}.${field}`
      const value = fields[field]
      sources[key] = value === undefined ? 'default' : 'toml'
      if (value !== undefined && value !== fallback && (!Array.isArray(value) || value.length)) {
        diff[key] = value
      }
    }
  }
  const effective = {
    schema: 1,
    overrides: { ...defaults.overrides, ...policy?.overrides },
    core_rules: { ...defaults.core_rules, ...policy?.core_rules },
    guides: { ...defaults.guides, ...policy?.guides },
    worktree: { ...defaults.worktree, ...policy?.worktree },
    sync: { ...defaults.sync, ...policy?.sync }
  }
  if (
    effective.core_rules.worktree_hint === 'project-local' ||
    effective.worktree.default_placement !== 'default'
  ) {
    effective.worktree.repo_relative_dir ||= BOT_POLICY_WORKTREE_DIR
  }
  return { effective, sources, rendered, diff }
}
