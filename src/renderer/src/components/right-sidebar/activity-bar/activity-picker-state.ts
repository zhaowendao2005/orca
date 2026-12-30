import { useState } from 'react'
import { createLucideIcon } from 'lucide-react'
import { create } from 'zustand'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { ActivityBarItem } from './activity-bar-buttons'

export const useActivityPickerOpen = create<boolean>(() => false)
export function setActivityPickerOpen(open: boolean): void {
  useActivityPickerOpen.setState(open)
}

function loadPins(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(ids)) {
      return ids.filter((id) => typeof id === 'string')
    }
  } catch {
    // Local storage can be unavailable in a restricted browser.
  }
  return []
}

export function useActivityPins(
  bot: boolean,
  items: ActivityBarItem[],
  reorder: (ids: string[]) => void
) {
  const t = useTranslate()
  const key = bot ? 'orca.activity.botPins.v1' : 'orca.activity.pins.v1'
  const [pages, setPages] = useState(() => ({
    'orca.activity.botPins.v1': loadPins('orca.activity.botPins.v1'),
    'orca.activity.pins.v1': loadPins('orca.activity.pins.v1')
  }))
  const saved = new Set(pages[key])
  const pinned = items.filter((item) => saved.has(item.id))
  function move(id: string, before: string | null, pin: boolean): void {
    if (!items.some((item) => item.id === id) || id === before) {
      return
    }
    const pins = new Set(saved)
    const ids = pinned.map((item) => String(item.id)).filter((other) => other !== id)
    if (pin) {
      pins.add(id)
      const index = before ? ids.indexOf(before) : -1
      ids.splice(index < 0 ? ids.length : index, 0, id)
      reorder([...ids, ...items.filter((item) => !pins.has(item.id)).map((item) => item.id)])
    } else {
      pins.delete(id)
    }
    const next = [...pins]
    setPages((current) => ({ ...current, [key]: next }))
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      toast.error(t('activityBar.pinError', 'Could not save pinned tools.'))
    }
  }
  return { pinned, move }
}

export const ActivityPickerIcon = createLucideIcon('ActivityPicker', [
  ['path', { d: 'M3 4h7v6H3z M14 4h7v6h-7z M3 14h7v6H3z M14 15l3.5 4 3.5-4', key: 'picker' }]
])
