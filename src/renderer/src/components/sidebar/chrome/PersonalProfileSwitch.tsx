import { useEffect, useState } from 'react'
import { Database } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton
} from '@/components/app-rail/AppRailButton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import type { AppIdentity } from '../../../../../shared/app-lifecycle/identity/app-identity'

type PersonalProfile = {
  mode: 'development' | 'production'
  paths: NonNullable<AppIdentity['personalPaths']>
}

export function usePersonalProfile(): PersonalProfile | null {
  const [profile, setProfile] = useState<PersonalProfile | null>(null)
  useEffect(() => {
    let cancelled = false
    void window.api?.app
      .getIdentity()
      .then(({ personalEdition, personalProfileMode: mode, personalPaths: paths }) => {
        if (
          !cancelled &&
          (personalEdition === 'development' || personalEdition === 'production') &&
          paths &&
          (mode === 'development' ||
            mode === 'production' ||
            (mode === 'simulated-production' && paths.access === 'fixture'))
        ) {
          setProfile({ mode: mode === 'simulated-production' ? 'production' : mode, paths })
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  return profile
}

export function PersonalProfileSwitch({
  profile: { mode, paths },
  tabStop
}: {
  profile: PersonalProfile
  tabStop: boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const production = mode === 'production'
  const preview = paths.access === 'preview'
  const simulated = paths.access === 'fixture'
  const prefix = simulated ? '模拟' : ''
  const label = `${prefix}${production ? '官方数据' : '个人独立数据'}`
  const target = `${prefix}${production ? '个人独立数据' : '官方数据'}`
  const action = preview ? '查看目标' : '切换到'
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
      await switchProfile(mode)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!pending) {
          setOpen(value)
          setError(null)
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger asChild>
            <AppRailButton
              itemId="personalProfile"
              data-personal-mode={mode}
              tabStop={tabStop}
              tile={false}
              label={`当前${label}，${action}${target}`}
              icon={
                <>
                  <Database
                    size={APP_RAIL_ICON_SIZE}
                    strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
                    aria-hidden
                  />
                  <span
                    aria-hidden
                    className="absolute right-1 bottom-1 size-1 rounded-full bg-current"
                  />
                </>
              }
              className={cn(
                'relative border border-current/25 bg-current/10 hover:bg-current/20 [&>svg]:opacity-100',
                production
                  ? 'text-orange-600 dark:text-orange-400'
                  : 'text-blue-600 dark:text-blue-400'
              )}
            />
          </DialogTrigger>
        </TooltipTrigger>
        <TooltipContent
          side="right"
          sideOffset={6}
          wrap="normal"
          className="max-w-md space-y-1.5 wrap-anywhere"
        >
          <p>
            当前{label}
            <span className="block font-mono">{currentPath}</span>
          </p>
          <p>
            {action}
            {target}
            <span className="block font-mono">{nextPath}</span>
          </p>
        </TooltipContent>
      </Tooltip>
      <DialogContent surface="security">
        <DialogHeader>
          <DialogTitle>{preview ? '个人版数据目录' : `切换到${target}？`}</DialogTitle>
          <DialogDescription>
            {preview
              ? '源码开发实例默认使用独立开发数据目录。打包后的 Orca Personal Release 可在此一键切换数据目录。'
              : simulated
                ? '将重启隔离开发实例，在两个模拟目录之间切换。不会访问真实生产数据或钥匙串。'
                : '将自动关闭占用目标目录的旧实例与后台守护进程，然后直接切换数据目录并重启，无需手动退出。'}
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
            {preview ? '关闭' : '取消'}
          </Button>
          {!preview && (
            <Button disabled={pending} onClick={() => void confirm()}>
              {pending ? '正在检查并切换…' : '确认并重启开发版'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
