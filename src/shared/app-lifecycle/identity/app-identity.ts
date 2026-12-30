export type AppIdentity = {
  name: string
  personalEdition?: 'development' | 'production'
  personalProfileMode?: 'development' | 'simulated-production'
  isDev: boolean
  devLabel: string | null
  devBranch: string | null
  devWorktreeName: string | null
  devRepoRoot: string | null
  dockBadgeLabel: string | null
}
