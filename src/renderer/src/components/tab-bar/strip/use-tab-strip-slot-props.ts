import { useContext, type CSSProperties } from 'react'
import { TabBundleColors } from '../bundles/use-tab-bundles'
import { bundleColor, openTabMenu } from '../bundles/TabBundleControls'
import { cn } from '@/lib/class-names'
import { useTabDragActive } from '../../tab-group/drag/tab-drag-context'
import { TAB_CONTAINER_WIDTH_CLASSES, TAB_RENAME_WIDTH_CLASSES } from './tab-width-rules'

type TabStripSlotProps = {
  className: string
  style?: CSSProperties
  onKeyDown: typeof openTabMenu
  'data-tab-strip-slot': string
  'data-active-tab-dock': '' | undefined
}

/** Dock the active slot at viewport edges except during drag, when overlapping rects would corrupt drop targets. */
export function useTabStripSlotProps(tabId: string, isActive: boolean): TabStripSlotProps {
  const isTabDragActive = useTabDragActive()
  const bundle = useContext(TabBundleColors)?.get(tabId)
  const docks = isActive && !isTabDragActive
  return {
    onKeyDown: openTabMenu,
    style: bundle
      ? {
          borderImage: `linear-gradient(${bundleColor(bundle)},${bundleColor(bundle)}) 1 / 2px 0 0 / 0 0 0 var(--tab-strip-gap)`,
          borderTopWidth: 2
        }
      : undefined,
    // Docking styles live in main.css, scoped to an enabled strip scroller.
    className: cn(
      'flex h-full items-center',
      TAB_CONTAINER_WIDTH_CLASSES,
      TAB_RENAME_WIDTH_CLASSES
    ),
    'data-tab-strip-slot': tabId,
    'data-active-tab-dock': docks ? '' : undefined
  }
}
