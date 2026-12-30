import { useEffect, useState } from 'react'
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
  fixtureIdentity,
  fixtureDialogOpen = false
}: { fixtureIdentity?: AppIdentity; fixtureDialogOpen?: boolean } = {}): React.JSX.Element | null {
  const [identity, setIdentity] = useState<AppIdentity | null>(fixtureIdentity ?? null)
  const [open, setOpen] = useState(fixtureDialogOpen)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (fixtureIdentity) return
    let cancelled = false
    void window.api?.app
      .getIdentity()
      .then((result) => {
        if (!cancelled) setIdentity(result)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [fixtureIdentity])
  if (identity?.personalEdition !== 'development') return null

  const simulated = identity.personalProfileMode === 'simulated-production'
  const available = identity.personalProfileMode !== undefined
  const label = simulated ? '模拟生产数据 · 切回开发' : '切换数据目录'
  async function confirm() {
    setPending(true)
    setError(null)
    try {
      const switchProfile = window.api?.app.switchPersonalProfile
      if (!switchProfile) throw new Error('此窗口无法切换本地数据目录。')
      await switchProfile()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="px-2 pb-1">
      <Button
        size="sm"
        variant="ghost"
        className="w-full justify-start"
        onClick={() => setOpen(true)}
      >
        <Database aria-hidden="true" />
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent surface="security">
          <DialogHeader>
            <DialogTitle>{simulated ? '切回独立开发数据' : '切换到模拟生产数据'}</DialogTitle>
            <DialogDescription>
              {available
                ? simulated
                  ? '重启开发版并恢复独立测试目录。模拟生产数据会保留。'
                  : '开发版将重启并写入这个隔离夹具的模拟生产目录。切换前会备份，真实生产数据不会被打开。'
                : '当前生产实例未提供兼容性和写入停止证明。为避免双写、迁移或钥匙串损坏，真实生产数据切换已阻止。'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              取消
            </Button>
            {available && (
              <Button disabled={pending} onClick={() => void confirm()}>
                重启开发版
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
