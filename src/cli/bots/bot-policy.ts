import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { readInjectedBotToken } from '#shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { BotPolicyOperation } from '#shared/rpc-contract/bots-params'
import {
  getPresentNonBlankStringFlag,
  getRequiredStringFlag,
  getRequiredStringFlagAllowingEmpty
} from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot-client'
import { readCallerBot } from './caller-bot'

async function runPolicy(
  { flags, client, json }: HandlerContext,
  operation: BotPolicyOperation
): Promise<void> {
  const name = getPresentNonBlankStringFlag(flags, 'bot')
  const bot = name ? await findBot(client, name) : await readCallerBot(client)
  if (!bot) {
    throw new RuntimeClientError('invalid_argument', 'Pass --bot <name> or run this in a bot chat.')
  }
  const botToken = !client.isRemote ? readInjectedBotToken() : undefined
  const response = await callBots(client, 'bots.policy', { botId: bot.id, botToken, operation })
  if (operation.action === 'diff') {
    printResult({ ...response, result: response.result.diff }, json, (diff) =>
      Object.entries(diff)
        .map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
        .join('\n')
    )
    return
  }
  printResult(response, json, ({ effective, sources, rendered }) =>
    operation.action === 'get'
      ? `${JSON.stringify({ effective, sources }, null, 2)}\n\n${rendered}`
      : `Saved policy.toml for ${bot.name}. Open chats follow from their next turn.`
  )
}

export const BOT_POLICY_HANDLERS: Record<string, CommandHandler> = {
  'bot policy get': (ctx) => runPolicy(ctx, { action: 'get' }),
  'bot policy diff': (ctx) => runPolicy(ctx, { action: 'diff' }),
  'bot policy set': async (ctx) => {
    const path = resolve(ctx.cwd, getRequiredStringFlag(ctx.flags, 'file'))
    const toml = await readFile(path, 'utf8')
    await runPolicy(ctx, { action: 'set', toml })
  },
  'bot policy patch': (ctx) =>
    runPolicy(ctx, {
      action: 'patch',
      key: getRequiredStringFlag(ctx.flags, 'key'),
      value: getRequiredStringFlagAllowingEmpty(ctx.flags, 'value')
    }),
  'bot policy reset': (ctx) =>
    runPolicy(ctx, {
      action: 'reset',
      key: getPresentNonBlankStringFlag(ctx.flags, 'key')
    })
}
