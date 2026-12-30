import { defineFixture } from '../../../component-fixtures/component-fixture'
import { AppRail } from '@/components/app-rail/AppRail'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { AppIdentity } from '../../../../../shared/app-lifecycle/identity/app-identity'

const identity: AppIdentity = {
  name: 'Orca Personal Dev',
  isDev: false,
  personalEdition: 'development',
  personalPaths: {
    development: '/Users/demo/Library/Application Support/Orca Personal Dev',
    production: '/Users/demo/Library/Application Support/orca'
  },
  personalProfileMode: 'development',
  devLabel: null,
  devBranch: null,
  devWorktreeName: null,
  devRepoRoot: null,
  dockBadgeLabel: null
}

const rail = {
  width: 108,
  store: {
    activeView: 'terminal',
    settings: {
      ...getDefaultSettings('/Users/demo'),
      experimentalAppRail: true,
      workspaceBoardAvailable: false
    },
    orcaProfileAuthStatus: {
      activeProfileId: 'fixture',
      configured: true,
      state: 'connected',
      persistence: 'encrypted',
      cloud: {
        cloudProfileId: 'fixture',
        userId: 'demo',
        email: 'demo@example.com',
        displayName: '朝',
        linkedAt: 1
      }
    }
  },
  setup: () => {
    window.api.app.getIdentity = async () => identity
  },
  render: () => (
    <div className="flex h-[480px] bg-worktree-sidebar">
      <div className="flex w-10 flex-col">
        <AppRail listVisible />
      </div>
    </div>
  )
} as const

export const development = defineFixture(rail)

export const production = defineFixture({
  ...rail,
  setup: () => {
    window.api.app.getIdentity = async () => ({ ...identity, personalProfileMode: 'production' })
  }
})

export const paths = defineFixture({
  ...rail,
  width: 540,
  interact: async (frame) => {
    const trigger = frame.querySelector<HTMLButtonElement>('[data-personal-mode]')
    trigger?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }))
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
})

export const confirmation = defineFixture({
  ...rail,
  width: 600,
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('[data-personal-mode]')?.click()
  }
})

export const sourceDev = defineFixture({
  ...rail,
  width: 600,
  setup: () => {
    window.api.app.getIdentity = async () => ({
      ...identity,
      isDev: true,
      personalPaths: {
        development: '/Users/demo/.cache/simulation-demo/development',
        production: '/Users/demo/.cache/simulation-demo/simulated-production',
        access: 'fixture'
      }
    })
  },
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('[data-personal-mode]')?.click()
  }
})
