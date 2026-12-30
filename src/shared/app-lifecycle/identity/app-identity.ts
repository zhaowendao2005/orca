export type AppIdentity = {
  name: string
  personalEdition?: 'development' | 'production'
  personalProfileMode?: 'development' | 'simulated-production' | 'production'
  personalPaths?: {
    development: string
    production: string
    warning?: string
    access?: 'fixture' | 'preview'
  }
  isDev: boolean
  devLabel: string | null
  devBranch: string | null
  devWorktreeName: string | null
  devRepoRoot: string | null
  dockBadgeLabel: string | null
}
