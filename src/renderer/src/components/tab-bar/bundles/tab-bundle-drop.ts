import { isTabDragData } from '../../tab-group/drag/tab-drag-data'

type DropHandler = (id: string, slot: string, after: boolean) => boolean
const targets = new WeakMap<Element, { groupId: string; worktreeId: string; drop: DropHandler }>()

export function registerBundleStrip(
  strip: Element,
  groupId: string,
  worktreeId: string,
  drop: DropHandler
) {
  targets.set(strip, { groupId, worktreeId, drop })
  return () => {
    targets.delete(strip)
  }
}

export function dropOnBundle(event: PointerEvent, data: unknown): boolean {
  if (!isTabDragData(data) || data.fixedFirst || data.isPinned) {
    return false
  }
  const slot = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>('[data-tab-strip-slot]')
  const strip = slot?.closest('[data-tab-strip-scroller]')
  const target = strip && targets.get(strip)
  if (
    !slot ||
    !target ||
    target.groupId !== data.groupId ||
    target.worktreeId !== data.worktreeId
  ) {
    return false
  }
  const rect = slot.getBoundingClientRect()
  return target.drop(
    data.unifiedTabId,
    slot.dataset.tabStripSlot!,
    event.clientX > rect.left + rect.width / 2
  )
}
