import { createContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useStore } from 'zustand'
import { workspaceOwnerKeys } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { isPersonWorkspaceKey } from '#shared/workspace/identity/person-workspace-key'
import { useAppStoreEntry, useAppStoreKey, useAppStoreFields } from '@/store/use-app-store-keys'
import { useAppStore } from '@/store'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { openNewTerminalTabInWorkspace } from '@/store/terminals/tabs/creation/terminal-active-workspace-creation'
import type { TabBarItem } from '../model/tab-bar-item-model'
import type { TabBarItemActions } from '../model/use-tab-bar-item-actions'
import type { TabBarRuntimeModel } from '../model/use-tab-bar-runtime-model'
import { createBundleState, withoutMembers, type TabBundle } from './tab-bundle-state'
import { registerBundleStrip } from './tab-bundle-drop'

export type BundleSlot = { id: string; index: number; header?: TabBundle }
export const TabBundleColors = createContext<ReadonlyMap<string, TabBundle> | null>(null)
export const TabBundleContext = createContext<ReturnType<typeof useTabBundles> | null>(null)
export const headerId = (bundle: TabBundle) => `tab-bundle:${bundle.id}`

export function useTabBundles(
  worktreeId: string,
  runtime: TabBarRuntimeModel,
  items: TabBarItem[],
  pinnedHome: string | null,
  active: string | null,
  actions: TabBarItemActions
) {
  const profile = useAppStoreKey('activeOrcaProfileId')
  const groupId = runtime.resolvedGroupId
  const host = useAppStoreFields(workspaceOwnerKeys, (s) =>
    getResolvedExecutionHostIdForWorktree(s, worktreeId)
  )
  const editable = host !== null && !isPersonWorkspaceKey(worktreeId)
  const state = useMemo(
    () => createBundleState(profile, host, worktreeId, groupId),
    [profile, host, worktreeId, groupId]
  )
  useLayoutEffect(() => state.mount(), [state])
  const saved = useStore(state.store)
  const ready = useAppStoreKey('workspaceSessionReady')
  const order = useAppStoreEntry(
    'groupsByWorktree',
    worktreeId,
    (groups) => groups?.find((group) => group.id === groupId)?.tabOrder
  )
  const [dialog, setDialog] = useState<{
    state: typeof state
    tabId?: string
    bundle?: TabBundle
  } | null>(null)
  const projection = useMemo(() => {
    const allowed = new Map<string, TabBarItem>()
    const visible = new Map<string, string>()
    for (const item of editable ? items : []) {
      const tab = runtime.unifiedTabByVisibleId.get(item.unifiedTabId)
      if (
        !tab ||
        item.id === pinnedHome ||
        tab.isPinned ||
        tab.isPreview ||
        item.isPinned ||
        item.type === 'room' ||
        item.type === 'simulator' ||
        (item.type === 'editor' && item.data.readOnly)
      ) {
        continue
      }
      allowed.set(tab.id, item)
      visible.set(item.id, tab.id)
    }
    const byId = new Map<string, TabBundle>()
    const bundles = saved.flatMap((bundle) => {
      const members = bundle.members.filter((id) => allowed.has(id))
      if (!members.length) {
        return []
      }
      const current = { ...bundle, members }
      for (const id of members) {
        byId.set(id, current)
      }
      return [current]
    })
    const seen = new Set<string>()
    const slots: BundleSlot[] = []
    let activeSlot = active
    items.forEach((item, index) => {
      if (item.id === pinnedHome) {
        return
      }
      const bundle = byId.get(item.unifiedTabId)
      if (bundle && !seen.has(bundle.id)) {
        slots.push({ id: headerId(bundle), header: bundle, index })
        seen.add(bundle.id)
      }
      if (!bundle?.collapsed) {
        slots.push({ id: item.id, index })
      } else if (item.id === active) {
        activeSlot = headerId(bundle)
      }
    })
    const colors = new Map<string, TabBundle>()
    for (const [id, bundle] of byId) {
      const item = allowed.get(id)
      if (item) {
        colors.set(item.id, bundle)
      }
    }
    return {
      slots,
      activeSlot,
      allowed,
      visible,
      byId,
      bundles,
      colors: colors.size ? colors : null
    }
  }, [items, pinnedHome, runtime.unifiedTabByVisibleId, saved, active, editable])
  const { allowed, visible, byId, bundles } = projection
  const previous = useRef({ state, active, order })
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { state, active, order }
    if (last.state !== state || !saved.length) {
      return
    }
    const current = active && visible.get(active)
    const reveal = current && active !== last.active ? byId.get(current) : undefined
    let next = saved
    if (reveal?.collapsed) {
      next = saved.map((b) => (b.id === reveal.id ? { ...b, collapsed: false } : b))
    }
    if (ready && editable && order && last.order && order !== last.order) {
      const present = new Set(order)
      const gone = new Set(last.order.filter((id) => !present.has(id)))
      if (gone.size && saved.some((b) => b.members.some((id) => gone.has(id)))) {
        next = withoutMembers(next, gone)
      }
    }
    if (next !== saved) {
      state.save(next)
    }
  }, [state, active, order, saved, ready, byId, visible, editable])

  function activate(id: string): void {
    const item = allowed.get(id)
    if (!item) {
      return
    }
    if (item.type === 'terminal') {
      actions.activateTerminal(item.id)
    } else if (item.type === 'agent-session') {
      actions.activateAgentSession(item.id)
    } else if (item.type === 'editor') {
      actions.activateFile(item.id)
    } else if (item.type === 'browser') {
      actions.activateBrowserTab(item.id)
    }
  }
  function update(bundle: TabBundle, patch: Partial<TabBundle>): void {
    state.save(saved.map((b) => (b.id === bundle.id ? { ...b, ...patch } : b)))
  }
  function edit(title: string, color: number): void {
    if (!dialog || dialog.state !== state) {
      return
    }
    const { bundle, tabId } = dialog
    if (bundle) {
      update(bundle, { title, color })
    } else if (tabId && allowed.has(tabId)) {
      const created = {
        id: createNonSecureContextUuid(),
        title,
        color,
        members: [tabId],
        collapsed: false
      }
      const next = [...withoutMembers(saved, new Set([tabId])), created]
      const from = byId.get(tabId)
      const current = state.order()
      if (from && current) {
        const rest = current.filter((id) => id !== tabId)
        const last = rest.findLastIndex((id) => from.members.includes(id))
        if (last !== -1 && current.includes(tabId)) {
          rest.splice(last + 1, 0, tabId)
          state.reorder(rest, () => state.save(next))
        } else {
          state.save(next)
        }
      } else {
        state.save(next)
      }
    }
    setDialog(null)
  }
  function move(id: string, target?: TabBundle, over?: string, after = true, select = true): void {
    const current = state.order()
    if (!current?.includes(id)) {
      return
    }
    const from = byId.get(id)
    const remaining = current.filter((other) => other !== id)
    const edge = over ?? remaining.findLast((other) => (target ?? from)?.members.includes(other))
    const index = edge ? remaining.indexOf(edge) : -1
    if (index !== -1) {
      remaining.splice(index + Number(after), 0, id)
    }
    const next = saved
      .map((b) => {
        const members = b.members.filter((member) => member !== id)
        return b.id === target?.id
          ? { ...b, members: [...members, id], collapsed: false }
          : { ...b, members }
      })
      .filter((b) => b.members.length)
    state.reorder(index === -1 ? current : remaining, () => {
      state.save(next)
      if (select) {
        // A consumed drag restores the previous selection during sensor teardown.
        queueMicrotask(() => {
          if (state.mounted() && useAppStore.getState().activeWorktreeId === worktreeId) {
            activate(id)
          }
        })
      }
    })
  }
  function moveGroup(bundle: TabBundle, slot: string, after: boolean): void {
    const current = state.order()
    const id = visible.get(slot)
    const target = id ? byId.get(id) : bundles.find((b) => headerId(b) === slot)
    if (!current || target === bundle || (!target && !id)) {
      return
    }
    const members = new Set(bundle.members)
    const next = current.filter((item) => !members.has(item))
    const edge = target
      ? next.filter((item) => target.members.includes(item)).at(after ? -1 : 0)
      : id
    if (!edge || !next.includes(edge)) {
      return
    }
    next.splice(
      next.indexOf(edge) + Number(after),
      0,
      ...current.filter((item) => members.has(item))
    )
    state.reorder(next, () => {})
  }
  function drop(id: string, slot: string, after: boolean): boolean {
    const over = visible.get(slot)
    const target = over ? byId.get(over) : bundles.find((b) => headerId(b) === slot)
    if (!allowed.has(id) || id === over || (!target && !byId.has(id)) || (!target && !over)) {
      return false
    }
    move(id, target, over, over ? after : true, Boolean(target && target !== byId.get(id)))
    return true
  }
  function add(bundle: TabBundle): void {
    void openNewTerminalTabInWorkspace(useAppStore.getState, worktreeId, groupId, {
      onOpened: (terminalId) => {
        if (!terminalId || state.store.getState() !== saved) {
          return
        }
        const tab = useAppStore
          .getState()
          .unifiedTabsByWorktree[worktreeId]?.find(
            (item) =>
              item.groupId === groupId &&
              item.contentType === 'terminal' &&
              item.entityId === terminalId
          )
        if (tab) {
          move(tab.id, bundle, undefined, true, false)
        }
      }
    })
  }
  return {
    ...projection,
    state,
    groupId,
    worktreeId,
    active,
    dialog: dialog?.state === state ? dialog : null,
    setDialog,
    edit,
    update,
    move,
    moveGroup,
    drop,
    activate,
    add
  }
}

export function useBundleDropTarget(
  ref: RefObject<HTMLDivElement | null>,
  model: ReturnType<typeof useTabBundles>
) {
  useLayoutEffect(() => {
    if (!ref.current || !model.bundles.length) {
      return
    }
    return registerBundleStrip(ref.current, model.groupId, model.worktreeId, model.drop)
  }, [ref, model])
}
