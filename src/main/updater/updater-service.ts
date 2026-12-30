import type { BrowserWindow } from 'electron'
import { personalDesktopUpdatesAreDisabled } from '../startup/profile-startup/personal-edition'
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
setDesktopReportUpdateStatus(() => updater.getUpdateStatus())
registerUpdaterService({
  getUpdateStatus: () => updater.getUpdateStatus(),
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
  return updater.getUpdateStatus()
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
  if (personalDesktopUpdatesAreDisabled()) return getRemoteServerUpdaterSnapshot(runtimeId)
  return updater.checkForRemoteServerUpdate(runtimeId, options)
}

export function downloadRemoteServerUpdate(runtimeId: string): RemoteServerUpdaterSnapshot {
  if (personalDesktopUpdatesAreDisabled()) return getRemoteServerUpdaterSnapshot(runtimeId)
  return updater.downloadRemoteServerUpdate(runtimeId)
}

export function installRemoteServerUpdate(
  runtimeId: string,
  options?: RemoteServerUpdateInstallOptions
): RemoteServerUpdateInstallResult {
  if (personalDesktopUpdatesAreDisabled())
    throw new Error('The personal update channel is not qualified.')
  return updater.installRemoteServerUpdate(runtimeId, options)
}

export function checkForUpdates(): void {
  if (personalDesktopUpdatesAreDisabled()) return
  updater.checkForUpdates()
}

export function checkForUpdatesFromMenu(options?: UpdateCheckOptions): void {
  if (personalDesktopUpdatesAreDisabled()) return
  updater.checkForUpdatesFromMenu(options)
}

export function applyAutomaticUpdatesSetting(): void {
  if (personalDesktopUpdatesAreDisabled()) return
  updater.applyAutomaticUpdatesSetting()
}

export function downloadUpdate(): void {
  if (personalDesktopUpdatesAreDisabled()) return
  updater.downloadUpdate()
}

export function quitAndInstall(): QuitAndInstallAdmission {
  if (personalDesktopUpdatesAreDisabled()) return { accepted: false, reason: 'unsupported-install' }
  return updater.quitAndInstall('manual')
}

export function getInstallReadiness(expectedVersion?: string): InstallReadiness {
  if (personalDesktopUpdatesAreDisabled()) return { ok: false, reason: 'unsupported-install' }
  return updater.getInstallReadiness(expectedVersion)
}

export function snoozeRequiredUpdate(): Promise<void> {
  if (personalDesktopUpdatesAreDisabled()) return Promise.resolve()
  return updater.snoozeRequiredUpdate()
}

export function isQuittingForUpdate(): boolean {
  return updater.isQuittingForUpdate()
}

export function isNativeUpdateInstallUnderWay(): boolean {
  return updater.isNativeUpdateInstallUnderWay()
}

export function applyTeamPolicyBeforeQuit(): void {
  if (personalDesktopUpdatesAreDisabled()) return
  updater.applyTeamPolicyBeforeQuit()
}

export async function getLinuxPackageInstallInstructions(): Promise<LinuxPackageInstallInstructions> {
  if (personalDesktopUpdatesAreDisabled())
    throw new Error('The official installer is disabled in personal editions.')
  return updater.getLinuxPackageInstallInstructions()
}

export async function showLinuxPackage(): Promise<void> {
  if (personalDesktopUpdatesAreDisabled())
    throw new Error('The official installer is disabled in personal editions.')
  return updater.showLinuxPackage()
}

export async function listAvailableReleaseBuilds(
  channel: ReleaseChannel,
  options?: ReleaseBuildListOptions
): Promise<ReleaseBuild[]> {
  if (personalDesktopUpdatesAreDisabled()) return []
  return updater.listAvailableReleaseBuilds(channel, options)
}

export function dismissNudge(): void {
  if (personalDesktopUpdatesAreDisabled()) return
  updater.dismissNudge()
}

export function dismissAvailableUpdate(): void {
  if (personalDesktopUpdatesAreDisabled()) return
  updater.dismissAvailableUpdate()
}

export function setupAutoUpdater(
  mainWindow: BrowserWindow | null,
  opts?: UpdaterSetupOptions
): void {
  if (personalDesktopUpdatesAreDisabled()) return
  updater.setupAutoUpdater(mainWindow, opts)
}
