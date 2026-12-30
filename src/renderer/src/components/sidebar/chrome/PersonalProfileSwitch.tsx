import { useEffect, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Database } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { AppIdentity } from '../../../../../shared/app-lifecycle/identity/app-identity'

export function PersonalProfileSwitch({
  compact = false,
  fixtureIdentity,
  fixtureDialogOpen = false
}: {
  compact?: boolean
  fixtureIdentity?: AppIdentity
  fixtureDialogOpen?: boolean
} = {}): React.JSX.Element | null {
  const [identity, setIdentity] = useState<AppIdentity | null>(fixtureIdentity ?? null)
  const [open, setOpen] = useState(fixtureDialogOpen)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (fixtureIdentity) {
      return
    }
    let cancelled = false
    void window.api?.app
      .getIdentity()
      .then((result) => {
        if (!cancelled) {
          setIdentity(result)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [fixtureIdentity])
  if (identity?.personalEdition !== 'development' || !identity.personalPaths) {
    return null
  }
  const paths = identity.personalPaths
  const production = identity.personalProfileMode === 'production'
  const label = production ? '生产数据' : '开发数据'
  const target = production ? '开发数据' : '生产数据'
  const currentPath = production ? paths.production : paths.development
  const nextPath = production ? paths.development : paths.production
  async function confirm() {
    setPending(true)
    setError(null)
    try {
      const switchProfile = window.api?.app.switchPersonalProfile
      if (!switchProfile) {
        throw new Error('此窗口无法切换本地数据目录。')
      }
      await switchProfile(production ? 'production' : 'development')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className={compact ? 'shrink-0' : 'shrink-0 px-1 pb-1'}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant={production ? 'destructive' : 'ghost'}
            className={
              compact
                ? 'h-auto flex-col gap-0 px-1 py-1 text-2xs'
                : 'h-7 w-full min-w-0 gap-1 px-1 text-xs'
            }
            data-personal-mode={production ? 'production' : 'development'}
            aria-label={`${label}，切换到${target}`}
            onClick={() => {
              setError(null)
              setOpen(true)
            }}
          >
            <Database aria-hidden="true" className="size-3.5 shrink-0" />
            <span className={compact ? 'w-6 whitespace-normal' : ''}>{label}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side={compact ? 'right' : 'top'} className="max-w-sm break-all">
          <p>
            当前{label} · {currentPath}
          </p>
          <p>
            切换到{target} · {nextPath}
          </p>
        </TooltipContent>
      </Tooltip>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!pending) {
            setOpen(value)
          }
        }}
      >
        <DialogContent surface="security">
          <DialogHeader>
            <DialogTitle>切换到{target}？</DialogTitle>
            <DialogDescription>
              {production
                ? '将正常退出开发版，保留对生产数据的修改，并用独立开发目录重启。此前运行的官方版会重新打开。'
                : '将请求官方版正常退出并备份生产目录。开发版重启后会直接读写生产数据，修改也会影响官方版。请先保存工作并结束终端和代理任务。'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1 break-all text-xs">
            <p>
              当前{label} · {currentPath}
            </p>
            <p>
              目标{target} · {nextPath}
            </p>
          </div>
          {paths.warning && (
            <p role="alert" className="text-sm text-destructive">
              {paths.warning}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button disabled={pending} variant="ghost" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button disabled={pending} onClick={() => void confirm()}>
              {pending ? '正在检查并切换…' : '确认并重启开发版'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
