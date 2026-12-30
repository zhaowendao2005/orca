import { defineFixture } from '../../../component-fixtures/component-fixture'
import { PersonalProfileSwitch } from './PersonalProfileSwitch'
import type { AppIdentity } from '../../../../../shared/app-lifecycle/identity/app-identity'

const development: AppIdentity = {
  name: 'Orca Personal Dev',
  isDev: true,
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

export const confirmation = defineFixture({
  width: 520,
  render: () => (
    <div className="flex h-40 w-[121px] flex-col justify-end bg-worktree-sidebar">
      <PersonalProfileSwitch fixtureIdentity={development} fixtureDialogOpen />
    </div>
  )
})

export const production = defineFixture({
  width: 520,
  render: () => (
    <div className="flex h-40 w-[121px] flex-col justify-end bg-worktree-sidebar">
      <PersonalProfileSwitch
        fixtureIdentity={{ ...development, personalProfileMode: 'production' }}
      />
    </div>
  )
})
