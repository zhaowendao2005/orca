import React, { useState } from 'react'
import type {
  ActiveRightSidebarTab,
  ActivityBarPosition
} from '../../../../../shared/ui-chrome/ui-chrome-types'
import type { CheckStatus as CoarseCheckStatus } from '../../../../../shared/github/pull-requests/pull-request-types'
type CheckStatus = CoarseCheckStatus | 'cancelled'
import { cn } from '@/lib/class-names'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { ActivityBarButton, type ActivityBarItem } from './activity-bar-buttons'
import type { TopActivityBarLayout } from './activity-bar-overflow'
import { ActivityPicker, useActivityDrag, type MoveTool } from './ActivityPicker'
import { Popover, PopoverAnchor } from '@/components/ui/popover'
import { useActivityPickerOpen, setActivityPickerOpen } from './activity-picker-state'

import { ActivityBarPositionMenuHost } from './lazy-activity-bar-position-menu'
import { useActivityBarContextPlugin } from './use-activity-bar-context-plugin'
import {
  RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME,
  RIGHT_SIDEBAR_TOP_ACTIVITY_STRIP_CLASS_NAME,
  RIGHT_SIDEBAR_WINDOWS_TOP_ACTIVITY_STRIP_CLASS_NAME
} from '../layout/right-sidebar-titlebar-drag-regions'

export function RightSidebarTopActivityBar({
  hasDesktopWindowChrome,
  topActivityStripRef,
  topActivityLayout,
  effectiveTab,
  onSelectTab,
  checksStatus,
  closeButton,
  activityBarPosition,
  onChangeActivityBarPosition,
  arrangementItems,
  hiddenActiveItem,
  pickerItems,
  moveTool,
  pinnedIds,
  isBotPage = false,
  placement = 'titlebar'
}: {
  /** With desktop window chrome the tabs leave the titlebar for the top of the panel card. */
  placement?: 'titlebar' | 'card'
  arrangementItems: ActivityBarItem[]
  hiddenActiveItem?: ActivityBarItem
  pickerItems?: ActivityBarItem[]
  moveTool?: MoveTool
  pinnedIds?: ReadonlySet<string>
  isBotPage?: boolean
  hasDesktopWindowChrome: boolean
  topActivityStripRef: (node: HTMLDivElement | null) => void
  topActivityLayout: TopActivityBarLayout<ActivityBarItem>
  effectiveTab: ActiveRightSidebarTab
  onSelectTab: (tab: ActiveRightSidebarTab, fromKeyboard: boolean) => void
  checksStatus: CheckStatus | null
  closeButton: React.ReactNode
  activityBarPosition: ActivityBarPosition
  onChangeActivityBarPosition: (pos: ActivityBarPosition) => void
}): React.JSX.Element {
  const contextPlugin = useActivityBarContextPlugin()
  const [contextMenuOpen, setContextMenuOpen] = useState(false)
  const open = useActivityPickerOpen()
  const drag = useActivityDrag(moveTool)
  const stripItemIds = new Set<string>(topActivityLayout.visibleItems.map((item) => item.id))
  const grid = (pickerItems ?? topActivityLayout.overflowItems).filter(
    (item) => !stripItemIds.has(item.id)
  )
  if (hiddenActiveItem) {
    grid.push(hiddenActiveItem)
  }
  const select: typeof onSelectTab = (id, keyboard) => {
    setActivityPickerOpen(false)
    onSelectTab(id, keyboard)
  }
  const tabs = (
    <>
      {drag.ghost}
      <ActivityPicker
        items={grid}
        active={effectiveTab}
        onSelect={select}
        checksStatus={checksStatus}
        drag={drag}
      />
      <div
        className="relative flex min-h-7 min-w-0 flex-1 items-center gap-0.5"
        data-activity-pins=""
        ref={drag.strip}
      >
        {topActivityLayout.visibleItems.map((item) => (
          <ActivityBarButton
            key={item.id}
            item={item}
            active={effectiveTab === item.id}
            layout="top"
            compact
            buttonProps={drag.drag(item)}
            onClick={(keyboard) => select(item.id, keyboard)}
            statusIndicator={item.id === 'checks' ? checksStatus : null}
          />
        ))}
        {drag.line !== undefined && (
          <span
            style={{ left: drag.line }}
            className="pointer-events-none absolute h-5 w-0.5 rounded-full bg-foreground"
          />
        )}
      </div>
    </>
  )
  if (hasDesktopWindowChrome && placement === 'titlebar') {
    return (
      <div className="flex h-(--app-header-height) min-h-(--app-header-height) items-center overflow-hidden border-b border-sidebar-border right-sidebar-header-inset right-sidebar-header-drag">
        <TooltipProvider>
          <div
            className={cn(
              'ml-auto flex shrink-0 items-center pr-1',
              RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME
            )}
          >
            {closeButton}
          </div>
        </TooltipProvider>
      </div>
    )
  }
  return (
    <ContextMenu onOpenChange={setContextMenuOpen}>
      <TooltipProvider delayDuration={250}>
        <Popover open={open} onOpenChange={setActivityPickerOpen}>
          <PopoverAnchor asChild>
            <div
              className={cn(
                'flex items-center',
                !hasDesktopWindowChrome &&
                  'h-(--app-header-height) min-h-(--app-header-height) overflow-hidden border-b border-sidebar-border right-sidebar-header-inset right-sidebar-header-drag'
              )}
            >
              <ContextMenuTrigger
                asChild
                onContextMenu={contextPlugin.onContextMenu}
                onPointerDown={contextPlugin.onPointerDown}
              >
                <div
                  ref={topActivityStripRef}
                  className={cn(
                    hasDesktopWindowChrome
                      ? RIGHT_SIDEBAR_WINDOWS_TOP_ACTIVITY_STRIP_CLASS_NAME
                      : RIGHT_SIDEBAR_TOP_ACTIVITY_STRIP_CLASS_NAME,
                    'w-full min-w-0',
                    RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME
                  )}
                >
                  {tabs}
                </div>
              </ContextMenuTrigger>
              {!hasDesktopWindowChrome && (
                <div
                  className={cn(
                    'flex shrink-0 items-center pr-1',
                    RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME
                  )}
                >
                  {closeButton}
                </div>
              )}
            </div>
          </PopoverAnchor>
        </Popover>
      </TooltipProvider>
      <ActivityBarPositionMenuHost
        open={contextMenuOpen}
        currentPosition={activityBarPosition}
        onChangePosition={onChangeActivityBarPosition}
        pluginKey={contextPlugin.pluginKey}
        itemId={contextPlugin.itemId}
        items={arrangementItems}
        isBotPage={isBotPage}
        stripItemIds={stripItemIds}
        pinnedIds={pinnedIds}
        moveTool={moveTool}
      />
    </ContextMenu>
  )
}
