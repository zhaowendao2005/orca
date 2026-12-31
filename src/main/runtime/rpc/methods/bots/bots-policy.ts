import { botsHearBotsInTeams, listsTeams } from '#shared/connector-cloud-features'
import { botConnectedChatApps } from '#shared/connectors/chat-app-registry'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { BotPolicyRequest } from '#shared/rpc-contract/bots-params'
import { botPolicyOperation, botPolicyView } from '../../../../bots/settings/bot-policy'
import { botOrcaCliCommand } from '../../../../bots/turns/bot-orca-cli-command'
import { botRulesBlock, botRulesSections } from '../../../../bots/turns/bot-preamble'
import { botHomeFolder, localBotHomeFilesystem } from '../../../../bots/workspaces/bot-home'
import { defineMethod, notShared } from '../../core'
import { botById } from './access/caller-bot'
import { ownersRequestOnly } from './access/owner-turn'

export const BOT_POLICY_METHOD = defineMethod({
  name: 'bots.policy',
  ...notShared('workspace'),
  callers: { phone: 'execution-host', teammate: 'refused' },
  params: BotPolicyRequest,
  handler: async ({ botId, botToken, operation }, context) => {
    if (operation.action !== 'get' && operation.action !== 'diff') {
      await ownersRequestOnly(context, 'Only the owner can change a bot’s policy.', { botToken })
    }
    const bot = botById(context, botId)
    const bots = context.runtime.parts.bots
    const features = bots.getConnectorCloud()?.cloudFeatures()
    const owner = {
      ...bot,
      choices: bots.records.workChoices(bot),
      teamsBotsHear: botsHearBotsInTeams(features)
    }
    const apps = botConnectedChatApps(bot, {
      imessageBotId: bots.imessageHost?.connectedBotId(),
      cloudHasTeams: listsTeams(features)
    })
    const policy = await botPolicyOperation(localBotHomeFilesystem, botHomeFolder(bot), operation)
    const cli = botOrcaCliCommand(bot.agent, { executionHostId: LOCAL_EXECUTION_HOST_ID })
    return botPolicyView(
      policy,
      botRulesSections(bot.agent, owner),
      botRulesBlock(bot.agent, owner, apps, cli, policy)
    )
  }
})
