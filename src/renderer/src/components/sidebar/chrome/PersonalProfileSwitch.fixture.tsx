import { defineFixture } from '../../../component-fixtures/component-fixture'
import { PersonalProfileSwitch } from './PersonalProfileSwitch'
import type { AppIdentity } from '../../../../../shared/app-lifecycle/identity/app-identity'

const development: AppIdentity = {
  name: 'Orca Personal Dev',
  isDev: true,
  personalEdition: 'development',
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
    <div className="flex h-40 w-[280px] flex-col justify-end bg-worktree-sidebar">
      <PersonalProfileSwitch fixtureIdentity={development} fixtureDialogOpen />
    </div>
  )
})

export const simulatedProduction = defineFixture({
  width: 520,
  render: () => (
    <div className="flex h-40 w-[280px] flex-col justify-end bg-worktree-sidebar">
      <PersonalProfileSwitch
        fixtureIdentity={{ ...development, personalProfileMode: 'simulated-production' }}
      />
    </div>
  )
})
