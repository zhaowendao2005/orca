import { useContext, useId, useRef, useState, type KeyboardEvent } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  FolderInput,
  FolderOutput,
  Check,
  Pencil,
  Ungroup,
  X,
  Plus
} from 'lucide-react'
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuSeparator,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { TabBarItem } from '../model/tab-bar-item-model'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/lib/confirmation/confirmation-dialog-context'
import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'
import { useAppStore } from '@/store'
import { closeTabsAfterConfirmation } from '../../../../../shared/workspace-layout/tab-groups/bulk-tab-close-confirmation'
import { TAB_COLORS } from '../terminal-tabs/TabColorPickerRow'
import { headerId, TabBundleContext } from './use-tab-bundles'
import type { TabBundle } from './tab-bundle-state'
import { cn } from '@/lib/class-names'

export function bundleColor(bundle: TabBundle): string {
  return TAB_COLORS[bundle.color]?.value ?? TAB_COLORS[1].value
}

export function TabBundleMenuItems({ id }: { id: string }) {
  const model = useContext(TabBundleContext)
  const t = useTranslate()
  if (!model?.allowed.has(id)) {
    return null
  }
  const current = model.byId.get(id)
  const others = model.bundles.filter((b) => b !== current)
  return (
    <>
      <ContextMenuItem onSelect={() => model.setDialog({ state: model.state, tabId: id })}>
        <FolderPlus className="size-3.5" />
        {t('tabBundles.new', 'New tab group…')}
      </ContextMenuItem>
      {others.length > 0 && (
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <FolderInput className="size-3.5" />
            {t('tabBundles.move', 'Move to group')}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent
            animation="none"
            className="max-h-(--radix-context-menu-content-available-height) overflow-y-auto scrollbar-sleek"
          >
            {others.map((b) => (
              <ContextMenuItem key={b.id} onSelect={() => model.move(id, b)}>
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: bundleColor(b) }}
                />
                <span className="max-w-48 truncate">{b.title}</span>
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
      {current && (
        <ContextMenuItem onSelect={() => model.move(id)}>
          <FolderOutput className="size-3.5" />
          {t('tabBundles.remove', 'Remove from group')}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
    </>
  )
}

export function TabBundleDialog() {
  const model = useContext(TabBundleContext)!
  const bundle = model.dialog?.bundle
  const t = useTranslate()
  const [title, setTitle] = useState(bundle?.title ?? '')
  const [color, setColor] = useState(bundle?.color ?? 1)
  const name = title.trim()
  const duplicate = model.bundles.some(
    (b) => b.id !== bundle?.id && b.title.toLowerCase() === name.toLowerCase()
  )
  const id = useId()
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          model.setDialog(null)
        }
      }}
    >
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {bundle
              ? t('tabBundles.edit', 'Rename and change color')
              : t('tabBundles.create', 'New tab group')}
          </DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (name && !duplicate) {
              model.edit(name, color)
            }
          }}
        >
          <div className="grid gap-2">
            <Label variant="dialog-field" htmlFor={id}>
              {t('tabBundles.name', 'Group name')}
            </Label>
            <Input
              id={id}
              autoFocus
              value={title}
              onFocus={(event) => event.target.select()}
              maxLength={48}
              onChange={(event) => setTitle(event.target.value)}
              aria-invalid={duplicate}
            />
            {duplicate && (
              <p role="alert" className="text-xs text-destructive">
                {t('tabBundles.duplicate', 'A group with this name already exists.')}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {TAB_COLORS.map(
              (entry, index) =>
                entry.value && (
                  <Button
                    key={entry.value}
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-pressed={color === index}
                    aria-label={entry.label}
                    title={entry.label}
                    onClick={() => setColor(index)}
                  >
                    <span
                      style={{ backgroundColor: entry.value }}
                      className="flex size-4 items-center justify-center rounded-full"
                    >
                      {color === index && <Check className="size-3 text-background" />}
                    </span>
                  </Button>
                )
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => model.setDialog(null)}>
              {t('tabBundles.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={!name || duplicate}>
              {bundle ? t('tabBundles.save', 'Save') : t('tabBundles.submit', 'Create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function openTabMenu(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const rect = event.currentTarget.getBoundingClientRect()
  event.currentTarget.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left,
      clientY: rect.bottom
    })
  )
}

export function TabBundleHeader({ bundle }: { bundle: TabBundle }) {
  const model = useContext(TabBundleContext)!
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const { state, worktreeId, groupId } = model
  const active = model.activeSlot === headerId(bundle)
  const start = useRef<number | null>(null)
  const [offset, setOffset] = useState(0)
  const Chevron = bundle.collapsed ? ChevronRight : ChevronDown
  const color = bundleColor(bundle)
  const toggle = () => model.update(bundle, { collapsed: !bundle.collapsed })
  function close(): void {
    const live = useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []
    const snapshot = new Map(
      live.filter((tab) => bundle.members.includes(tab.id)).map((tab) => [tab.id, tab.createdAt])
    )
    const select = () => {
      if (!state.mounted()) {
        return []
      }
      const current = state.store.getState().find((b) => b.id === bundle.id)
      const tabs = useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []
      return tabs
        .filter(
          (tab) =>
            tab.groupId === groupId &&
            !tab.isPinned &&
            !tab.isPreview &&
            snapshot.has(tab.id) &&
            snapshot.get(tab.id) === tab.createdAt &&
            current?.members.includes(tab.id)
        )
        .map((tab) => tab.id)
    }
    void closeTabsAfterConfirmation(
      select,
      () =>
        confirm({
          title: t('tabBundles.confirm', 'Close {{count}} tabs in “{{title}}”?', {
            count: select().length,
            title: bundle.title
          }),
          description: t(
            'tabBundles.description',
            'Pinned tabs stay open. You will be asked about unsaved changes.'
          ),
          confirmVariant: 'destructive',
          confirmLabel: t('tabBundles.close', 'Close group'),
          initialFocus: 'cancel'
        }),
      (ids) => {
        for (const tabId of ids) {
          if (select().includes(tabId)) {
            dispatchWorkspaceTabCommand({
              type: 'close',
              target: { kind: 'tab', tabId, worktreeId },
              beforeClose: () => select().includes(tabId)
            })
          }
        }
      }
    )
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          data-tab-strip-slot={headerId(bundle)}
          data-tab-bundle={bundle.id}
          data-active-tab-dock={active ? '' : undefined}
          className={cn(
            'relative flex h-pill w-[88px] shrink-0 cursor-grab items-center gap-1 rounded-md border-t-2 px-1.5 text-xs font-medium text-foreground hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
            offset && 'z-10 cursor-grabbing'
          )}
          style={{
            borderColor: color,
            backgroundColor: `color-mix(in srgb, ${color} 14%, var(--app-canvas))`,
            transform: offset ? `translateX(${offset}px)` : undefined
          }}
          title={bundle.title}
          aria-expanded={!bundle.collapsed}
          aria-label={t('tabBundles.summary', '{{title}}, {{count}} tabs', {
            title: bundle.title,
            count: bundle.members.length
          })}
          onKeyDown={(event) => {
            openTabMenu(event)
            if (event.key === 'Escape') {
              start.current = null
              setOffset(0)
            }
          }}
          onPointerDown={(event) => {
            if (event.button === 0) {
              start.current = event.clientX
              event.currentTarget.setPointerCapture(event.pointerId)
            }
          }}
          onPointerMove={(event) => {
            if (start.current !== null && Math.abs(event.clientX - start.current) > 5) {
              setOffset(event.clientX - start.current)
            }
          }}
          onLostPointerCapture={() => {
            start.current = null
            setOffset(0)
          }}
          onPointerUp={(event) => {
            if (start.current === null) {
              return
            }
            if (Math.abs(event.clientX - start.current) < 6) {
              toggle()
              return
            }
            const strip = event.currentTarget.closest('[data-tab-strip-scroller]')
            const target = [
              ...(strip?.querySelectorAll<HTMLElement>('[data-tab-strip-slot]') ?? [])
            ].find((el) => {
              const r = el.getBoundingClientRect()
              return (
                el !== event.currentTarget &&
                event.clientX >= r.left - 3 &&
                event.clientX <= r.right + 3 &&
                event.clientY >= r.top - 4 &&
                event.clientY <= r.bottom + 4
              )
            })
            if (target) {
              const rect = target.getBoundingClientRect()
              model.moveGroup(
                bundle,
                target.dataset.tabStripSlot!,
                event.clientX > rect.left + rect.width / 2
              )
            }
          }}
          onClick={(event) => {
            if (event.detail === 0) {
              toggle()
            }
          }}
        >
          <Chevron className="size-3 shrink-0" />
          <span className="truncate">{bundle.title}</span>
          {bundle.collapsed && (
            <span className="text-2xs tabular-nums">{bundle.members.length}</span>
          )}
          {active && (
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
          )}
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent animation="none">
        <ContextMenuItem onSelect={() => model.setDialog({ state, bundle })}>
          <Pencil className="size-3.5" />
          {t('tabBundles.edit', 'Rename and change color')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={toggle}>
          <Chevron className="size-3.5" />
          {bundle.collapsed
            ? t('tabBundles.expand', 'Expand group')
            : t('tabBundles.collapse', 'Collapse group')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => model.add(bundle)}>
          <Plus className="size-3.5" />
          {t('tabBundles.add', 'New terminal in group')}
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>{t('tabBundles.tabs', 'Tabs in group')}</ContextMenuSubTrigger>
          <ContextMenuSubContent className="max-h-(--radix-context-menu-content-available-height) overflow-y-auto scrollbar-sleek">
            {[...model.allowed]
              .filter(([id]) => bundle.members.includes(id))
              .map(([id, item]) => (
                <ContextMenuItem
                  key={id}
                  onSelect={() => {
                    model.update(bundle, { collapsed: false })
                    model.activate(id)
                  }}
                >
                  <span className="max-w-52 truncate">{memberLabel(item)}</span>
                </ContextMenuItem>
              ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem
          onSelect={() => state.save(state.store.getState().filter((b) => b.id !== bundle.id))}
        >
          <Ungroup className="size-3.5" />
          {t('tabBundles.ungroup', 'Ungroup')}
        </ContextMenuItem>
        <ContextMenuItem variant="destructive" onSelect={close}>
          <X className="size-3.5" />
          {t('tabBundles.close', 'Close group')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function memberLabel(item: TabBarItem): string {
  switch (item.type) {
    case 'editor':
      return item.data.relativePath
    case 'terminal':
      return item.data.customTitle ?? item.data.title
    case 'browser':
      return item.data.title
    default:
      return item.data.customLabel ?? item.data.label
  }
}

export function TabBundleOverview() {
  const model = useContext(TabBundleContext)!
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const label = t('tabBundles.overview', 'Browse tab groups')
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className="titlebar-no-drag my-auto shrink-0 @min-[480px]/tab-strip:hidden @max-[152px]/tab-strip:hidden"
          aria-label={label}
          title={label}
        >
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      {open && (
        <DropdownMenuContent align="end" className="max-w-60">
          {model.slots
            .map((slot) => slot.header)
            .filter((b): b is TabBundle => !!b)
            .map((bundle) => (
              <div key={bundle.id}>
                <DropdownMenuLabel className="flex items-center gap-1.5">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: bundleColor(bundle) }}
                  />
                  <span className="truncate">{bundle.title}</span>
                </DropdownMenuLabel>
                {[...model.allowed]
                  .filter(([id]) => model.byId.get(id) === bundle)
                  .map(([id, item]) => (
                    <DropdownMenuItem
                      key={id}
                      onSelect={() => {
                        model.update(bundle, { collapsed: false })
                        model.activate(id)
                      }}
                    >
                      <span className="truncate">{memberLabel(item)}</span>
                    </DropdownMenuItem>
                  ))}
              </div>
            ))}
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
}
