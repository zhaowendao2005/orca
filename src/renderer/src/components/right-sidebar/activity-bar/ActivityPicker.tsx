import { useRef, useState, type PointerEvent, type KeyboardEvent } from 'react'
import { ActivityPickerIcon } from './activity-picker-state'
import { createPortal } from 'react-dom'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  activityItemAriaLabel,
  activityItemStatus,
  type ActivityItemStatus
} from './activity-bar-item-names'
import {
  ACTIVITY_BAR_STATUS_DOT_COLOR,
  openKeyboardContextMenu,
  type ActivityBarItem
} from './activity-bar-buttons'
import { setActivityPickerOpen } from './activity-picker-state'

type TabId = ActivityBarItem['id']
export type MoveTool = (id: string, before: string | null, pin: boolean) => void

export function useActivityDrag(move?: MoveTool) {
  const source = useRef<{ id: string; x: number; y: number; active: boolean } | null>(null)
  const strip = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<{
    x: number
    y: number
    line?: number
    item: ActivityBarItem
  } | null>(null)
  function finish(): void {
    source.current = null
    setPreview(null)
  }
  function drag(item: ActivityBarItem) {
    return {
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (!move || event.button !== 0 || !event.isPrimary) {
          return
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        source.current = { id: item.id, x: event.clientX, y: event.clientY, active: false }
      },
      onLostPointerCapture: finish,
      onPointerCancel: finish,
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const start = source.current
        if (!start || start.id !== item.id || !(event.buttons & 1)) {
          return
        }
        const { clientX: x, clientY: y } = event
        if (!start.active && Math.hypot(x - start.x, y - start.y) < 6) {
          return
        }
        start.active = true
        setActivityPickerOpen(true)
        setPreview({ x, y, item, line: slot(x, y, item.id)?.line })
      },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        const start = source.current
        if (!start?.active || !move) {
          return
        }
        const { clientX: x, clientY: y } = event
        const destination = slot(x, y, item.id)
        const rect = menu.current?.getBoundingClientRect()
        if (destination) {
          move(item.id, destination.before, true)
        } else if (rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          move(item.id, null, false)
        }
        const suppress = (click: MouseEvent): void => {
          click.stopPropagation()
          click.preventDefault()
        }
        document.addEventListener('click', suppress, { capture: true, once: true })
        setTimeout(() => document.removeEventListener('click', suppress, true), 0)
        finish()
      }
    }
  }
  function slot(x: number, y: number, id: string) {
    const host = strip.current
    if (!host) {
      return
    }
    const rect = host.getBoundingClientRect()
    if (x < rect.left - 4 || x > rect.right || y < rect.top - 4 || y > rect.bottom + 4) {
      return
    }
    const tabs = [...host.querySelectorAll<HTMLElement>('[data-activity-item-id]')].filter(
      (tab) => tab.dataset.activityItemId !== id
    )
    const before = tabs.find((tab) => {
      const box = tab.getBoundingClientRect()
      return x < box.left + box.width / 2
    })
    return {
      before: before?.dataset.activityItemId ?? null,
      line:
        (before?.getBoundingClientRect().left ??
          tabs.at(-1)?.getBoundingClientRect().right ??
          rect.left) - rect.left
    }
  }
  const ghost =
    preview &&
    createPortal(
      <div
        className="pointer-events-none fixed z-[80] flex size-8 items-center justify-center rounded-md border bg-popover text-foreground shadow-floating"
        style={{ left: preview.x - 16, top: preview.y - 16 }}
      >
        <preview.item.icon size={17} />
      </div>,
      document.body
    )
  return { drag, strip, menu, line: preview?.line, source, finish, ghost }
}

function navigate(event: KeyboardEvent<HTMLDivElement>): void {
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const columns = buttons.filter((button) => button.offsetTop === buttons[0]?.offsetTop).length
  const offsets: Record<string, number> = {
    ArrowUp: -columns,
    ArrowDown: columns,
    ArrowLeft: -1,
    ArrowRight: 1,
    Home: -index,
    End: buttons.length - 1 - index
  }
  const offset = offsets[event.key]
  if (offset === undefined || !buttons.length) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  buttons[(buttons.length + index + offset) % buttons.length]?.focus()
}

export function ActivityPicker({
  items,
  active,
  onSelect,
  drag,
  checksStatus
}: {
  items: ActivityBarItem[]
  active: TabId
  onSelect: (id: TabId, keyboard: boolean) => void
  drag: ReturnType<typeof useActivityDrag>
  checksStatus: ActivityItemStatus | null
}) {
  const t = useTranslate()
  const label = t('activityBar.picker', 'Switch sidebar tool')
  const { menu } = drag
  const trigger = useRef<HTMLButtonElement>(null)
  function dismiss(event: { preventDefault: () => void }): void {
    event.preventDefault()
    drag.finish()
    setActivityPickerOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  const selected = items.find((item) => item.id === active)
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              ref={trigger}
              data-activity-overflow-trigger=""
              aria-label={label}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setActivityPickerOpen(true)
                }
              }}
              className="right-sidebar-header-no-drag flex size-7 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-accent aria-expanded:bg-pill-active-bg focus-visible:ring-1 focus-visible:ring-ring"
            >
              <ActivityPickerIcon className="size-4" />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {selected ? `${label} · ${selected.title}` : label}
        </TooltipContent>
      </Tooltip>
      <span className="mx-1 h-4 w-px shrink-0 bg-border" />
      <PopoverContent
        ref={menu}
        tone="bare"
        align="start"
        sideOffset={0}
        avoidCollisions={false}
        role="menu"
        aria-label={label}
        onKeyDown={navigate}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (!drag.source.current?.active) {
            ;(
              menu.current?.querySelector<HTMLButtonElement>('button[aria-checked=true]') ??
              menu.current?.querySelector('button') ??
              menu.current
            )?.focus({ preventScroll: true })
          }
        }}
        onEscapeKeyDown={dismiss}
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            dismiss(event)
          }
        }}
        className="pointer-events-auto scrollbar-sleek flex min-h-12 max-h-[min(260px,calc(100dvh-84px))] w-(--radix-popover-trigger-width) flex-wrap items-center gap-1.25 overflow-y-auto overscroll-contain border-b border-sidebar-border bg-app-canvas px-2.5 py-2 shadow-floating"
      >
        {items.map((item) => {
          const status = activityItemStatus(item, checksStatus)
          const name = activityItemAriaLabel(item, status, t)
          return (
            <Tooltip key={item.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-label={name}
                  aria-checked={item.id === active}
                  {...drag.drag(item)}
                  data-activity-item-id={item.id}
                  data-activity-plugin-key={item.pluginKey}
                  onKeyDown={openKeyboardContextMenu}
                  onClick={(event) => {
                    setActivityPickerOpen(false)
                    onSelect(item.id, event.detail === 0)
                  }}
                  className="relative flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-checked:bg-pill-active-bg aria-checked:text-foreground"
                >
                  <item.icon size={17} />
                  {status && status !== 'neutral' && (
                    <span
                      className={cn(
                        'absolute top-1 right-1 size-1.5 rounded-full',
                        ACTIVITY_BAR_STATUS_DOT_COLOR[status]
                      )}
                    />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4} onEscapeKeyDown={dismiss}>
                {name}
              </TooltipContent>
            </Tooltip>
          )
        })}
        {!items.length && (
          <span className="text-xs text-muted-foreground">
            {t('activityBar.allPinned', 'All tools are pinned. Drag one here to unpin it.')}
          </span>
        )}
      </PopoverContent>
    </>
  )
}
