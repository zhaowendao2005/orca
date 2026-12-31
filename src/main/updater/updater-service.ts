import { app, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import {
  getPersonalEdition,
  getPersonalHandoff,
  getPersonalProfileMode,
  personalDesktopUpdatesAreDisabled
} from '../startup/profile-startup/personal-edition'
import { mainWindow } from '../window/app-window-registry'
import { PersonalUpdateChecks } from './personal/personal-update-checks'
import type {
  InstallReadiness,
  LinuxPackageInstallInstructions,
  QuitAndInstallAdmission,
  UpdateCheckOptions,
  UpdateStatus
} from '../../shared/updater/update-status-types'
import type {
  RemoteServerUpdateInstallOptions,
  RemoteServerUpdateInstallResult,
  RemoteServerUpdaterSnapshot,
  RemoteServerUpdateSupport
} from '../../shared/remote-runtime/host-catalog/remote-server-update'
import type { ReleaseBuild, ReleaseChannel } from '../../shared/updater/release-channel'
import type { ReleaseBuildListOptions } from './releases/updater-release-build-cache'
import { UpdaterSetup, type UpdaterSetupOptions } from './lifecycle/updater-setup'
import type { UpdateInstallMode } from './lifecycle/updater-state'
import { setDesktopReportUpdateStatus } from '../orca-profiles/cloud-auth/desktop-client-report'
import { registerUpdaterService } from './updater-service-slot'

const updater = new UpdaterSetup()
const personal = new PersonalUpdateChecks((status) => {
  const win = mainWindow()
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send('updater:status', status)
  }
})
setDesktopReportUpdateStatus(getUpdateStatus)
registerUpdaterService({
  getUpdateStatus,
  isQuittingForUpdate: () => updater.isQuittingForUpdate(),
  isNativeUpdateInstallUnderWay: () => updater.isNativeUpdateInstallUnderWay(),
  applyTeamPolicyBeforeQuit,
  recordInstallOnQuit: () =>
    personalDesktopUpdatesAreDisabled() ? Promise.resolve() : updater.recordInstallOnQuit(),
  applyAutomaticUpdatesSetting
})

export function resolveUpdateInstallMode(isServeMode: boolean): UpdateInstallMode {
  return updater.resolveUpdateInstallMode(isServeMode)
}

export function getUpdateStatus(): UpdateStatus {
  return personalDesktopUpdatesAreDisabled() ? personal.status : updater.getUpdateStatus()
}

export function getRemoteServerUpdateSupport(): RemoteServerUpdateSupport {
  if (personalDesktopUpdatesAreDisabled()) {
    return {
      installMode: 'interactive',
      automatic: false,
      reason: 'updater-unavailable',
      manualOnly: true
    }
  }
  return updater.getRemoteServerUpdateSupport()
}

export function getRemoteServerUpdaterSnapshot(runtimeId: string): RemoteServerUpdaterSnapshot {
  const snapshot = updater.getRemoteServerUpdaterSnapshot(runtimeId)
  return personalDesktopUpdatesAreDisabled()
    ? { ...snapshot, support: getRemoteServerUpdateSupport() }
    : snapshot
}

export function checkForRemoteServerUpdate(
  runtimeId: string,
  options?: UpdateCheckOptions
): RemoteServerUpdaterSnapshot {
  if (personalDesktopUpdatesAreDisabled()) {
    return getRemoteServerUpdaterSnapshot(runtimeId)
  }
  return updater.checkForRemoteServerUpdate(runtimeId, options)
}

export function downloadRemoteServerUpdate(runtimeId: string): RemoteServerUpdaterSnapshot {
  if (personalDesktopUpdatesAreDisabled()) {
    return getRemoteServerUpdaterSnapshot(runtimeId)
  }
  return updater.downloadRemoteServerUpdate(runtimeId)
}

export function installRemoteServerUpdate(
  runtimeId: string,
  options?: RemoteServerUpdateInstallOptions
): RemoteServerUpdateInstallResult {
  if (personalDesktopUpdatesAreDisabled()) {
    throw new Error('The personal update channel is not qualified.')
  }
  return updater.installRemoteServerUpdate(runtimeId, options)
}

export function checkForUpdates(): void {
  if (personalDesktopUpdatesAreDisabled()) {
    return
  }
  updater.checkForUpdates()
}

export function checkForUpdatesFromMenu(options?: UpdateCheckOptions): void {
  const edition = getPersonalEdition()
  if (edition) {
    if (process.platform === 'darwin' && process.arch === 'arm64') {
      const channel = edition === 'development' ? 'development' : 'stable'
      const mode = getPersonalProfileMode()
      void personal.check(
        {
          channel,
          profile: getPersonalHandoff()?.development ?? app.getPath('userData'),
          productionData: mode === 'production' || mode === 'simulated-production',
          current: app.isPackaged
            ? app.getVersion()
            : (process.env.ORCA_PERSONAL_UPDATE_VERSION ?? ''),
          keyPath: app.isPackaged
            ? join(process.resourcesPath, 'orca-personal-release.pub')
            : (process.env.ORCA_PERSONAL_UPDATE_PUBLIC_KEY ?? ''),
          localDirectory:
            process.env.ORCA_PERSONAL_UPDATE_DIR ??
            join(app.getPath('appData'), 'Orca Personal Updates', channel)
        },
        options
      )
    }
    return
  }
  updater.checkForUpdatesFromMenu(options)
}

export function applyAutomaticUpdatesSetting(): void {
  if (personalDesktopUpdatesAreDisabled()) {
    return
  }
  updater.applyAutomaticUpdatesSetting()
}

export function downloadUpdate(): void {
  if (personalDesktopUpdatesAreDisabled()) {
    return
  }
  updater.downloadUpdate()
}

export function quitAndInstall(options?: { afterDownload?: boolean }): QuitAndInstallAdmission {
  if (personalDesktopUpdatesAreDisabled()) {
    return { accepted: false, reason: 'unsupported-install' }
  }
  return updater.quitAndInstall(options?.afterDownload ? 'after-download' : 'manual')
}

export function getInstallReadiness(expectedVersion?: string): InstallReadiness {
  if (personalDesktopUpdatesAreDisabled()) {
    return { ok: false, reason: 'unsupported-install' }
  }
  return updater.getInstallReadiness(expectedVersion)
}

export function snoozeRequiredUpdate(): Promise<void> {
  if (personalDesktopUpdatesAreDisabled()) {
    return Promise.resolve()
  }
  return updater.snoozeRequiredUpdate()
}

export function isQuittingForUpdate(): boolean {
  return updater.isQuittingForUpdate()
}

export function isNativeUpdateInstallUnderWay(): boolean {
  return updater.isNativeUpdateInstallUnderWay()
}

export function applyTeamPolicyBeforeQuit(): void {
  if (personalDesktopUpdatesAreDisabled()) {
    return
  }
  updater.applyTeamPolicyBeforeQuit()
}

export async function getLinuxPackageInstallInstructions(): Promise<LinuxPackageInstallInstructions> {
  if (personalDesktopUpdatesAreDisabled()) {
    throw new Error('The official installer is disabled in personal editions.')
  }
  return updater.getLinuxPackageInstallInstructions()
}

export async function showLinuxPackage(): Promise<void> {
  if (personalDesktopUpdatesAreDisabled()) {
    throw new Error('The official installer is disabled in personal editions.')
  }
  return updater.showLinuxPackage()
}

export async function listAvailableReleaseBuilds(
  channel: ReleaseChannel,
  options?: ReleaseBuildListOptions
): Promise<ReleaseBuild[]> {
  if (personalDesktopUpdatesAreDisabled()) {
    return []
  }
  return updater.listAvailableReleaseBuilds(channel, options)
}

export function dismissNudge(): void {
  if (personalDesktopUpdatesAreDisabled()) {
    return
  }
  updater.dismissNudge()
}

export function dismissAvailableUpdate(): void {
  if (personalDesktopUpdatesAreDisabled()) {
    personal.dismiss()
    return
  }
  updater.dismissAvailableUpdate()
}

export function setupAutoUpdater(
  mainWindow: BrowserWindow | null,
  opts?: UpdaterSetupOptions
): void {
  if (personalDesktopUpdatesAreDisabled()) {
    return
  }
  updater.setupAutoUpdater(mainWindow, opts)
}
