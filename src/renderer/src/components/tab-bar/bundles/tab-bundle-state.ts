import { createStore } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { currentWindowKey } from '@/lib/workspace/ownership/window-ownership-identity'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'

export type TabBundle = {
  id: string
  title: string
  color: number
  collapsed: boolean
  members: string[]
}

export function withoutMembers(bundles: TabBundle[], ids: Set<string>): TabBundle[] {
  return bundles
    .map((bundle) => ({ ...bundle, members: bundle.members.filter((id) => !ids.has(id)) }))
    .filter((bundle) => bundle.members.length)
}

function load(key: string): TabBundle[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(saved)) {
      return []
    }
    const seen = new Set<string>()
    const names = new Set<string>()
    const ids = new Set<string>()
    const result: TabBundle[] = []
    for (const row of saved) {
      if (
        typeof row?.id !== 'string' ||
        !row.id ||
        ids.has(row.id) ||
        typeof row.title !== 'string' ||
        !row.title.trim() ||
        names.has(row.title) ||
        !Array.isArray(row.members)
      ) {
        continue
      }
      const members: string[] = []
      for (const id of row.members) {
        if (typeof id === 'string' && id && !seen.has(id)) {
          members.push(id)
          seen.add(id)
        }
      }
      if (members.length) {
        names.add(row.title)
        ids.add(row.id)
        result.push({
          id: row.id,
          title: row.title,
          color: Number.isInteger(row.color) ? row.color : 1,
          collapsed: row.collapsed === true,
          members
        })
      }
    }
    return result
  } catch {
    return []
  }
}

export function createBundleState(
  profile: string | null,
  host: string | null,
  worktreeId: string,
  groupId: string
) {
  const key = `orca.tabBundles.v1.${JSON.stringify([profile, host, currentWindowKey(), worktreeId, groupId])}`
  const store = createStore<TabBundle[]>(() => load(key))
  const order = () =>
    useAppStore.getState().groupsByWorktree[worktreeId]?.find((group) => group.id === groupId)
      ?.tabOrder
  let cancel: (() => void) | undefined
  let mounted = false
  function save(next: TabBundle[]): void {
    cancel?.()
    store.setState(next, true)
    try {
      if (next.length) {
        localStorage.setItem(key, JSON.stringify(next))
      } else {
        localStorage.removeItem(key)
      }
    } catch {
      toast.error(translate('tabBundles.storageError', 'Could not save tab groups.'))
    }
  }
  // The layout owner can refuse or supersede a move. Publish membership only after its order arrives.
  function reorder(next: string[], commit: () => void): void {
    if (!mounted) {
      return
    }
    cancel?.()
    const initial = order()
    const members = new Set(next)
    if (!initial || initial.length !== members.size || !initial.every((id) => members.has(id))) {
      return
    }
    function matches(current: readonly string[]): boolean {
      return current.length === next.length && current.every((id, index) => id === next[index])
    }
    if (matches(initial)) {
      commit()
      return
    }
    const stop = subscribeAppStoreKeys(['groupsByWorktree'], () => {
      const current = order()
      if (current && matches(current)) {
        cancel?.()
        commit()
      }
    })
    const timer = setTimeout(() => {
      cancel?.()
      toast.error(translate('tabBundles.moveError', 'Could not confirm the new tab order.'))
    }, 5000)
    cancel = () => {
      clearTimeout(timer)
      stop()
      cancel = undefined
    }
    appStoreActions.reorderUnifiedTabs(groupId, next)
  }
  return {
    store,
    save,
    order,
    reorder,
    mounted: () => mounted,
    mount: () => {
      mounted = true
      return () => {
        mounted = false
        cancel?.()
      }
    }
  }
}
