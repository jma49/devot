// Local backups (see src-tauri/src/backups.rs). The menu and the background
// thread reach the page as Tauri events; App re-sends them as these window
// events, which the UI tests can send too.
import { invoke } from './ipc'
import { bridgeEvent } from './windowEvents'

export interface BackupInfo {
  id: string
  createdAt: number
  size: number
  /** False for a safety copy taken byte for byte from a library that failed its check. */
  verified?: boolean
}

export interface BackupStatus {
  backups: BackupInfo[]
  lastError: string | null
}

export const SHOW_BACKUPS = 'devot:show-backups'
export const BACKUP_FAILED = 'devot:backup-failed'
export const BACKUP_TAKEN = 'devot:backup-taken'
const RESTORE_PREPARE = 'devot:restore-prepare'
const RESTORE_DONE = 'devot:restore-done'

export const listBackups = () => invoke<BackupStatus>('backups_list')
export const backupNow = () => invoke<BackupInfo>('backup_now')

export interface Compaction {
  hold(): Promise<void>
  resume(): unknown
}

/**
 * Replaces the notes with a backup. Compaction is held first, and the
 * restore waits for a running sweep to finish, so no sweep deletes from the
 * restored database the versions it chose from the old one; when the
 * restore fails, sweeps may start again.
 */
export async function restoreBackup(id: string, compaction?: Compaction) {
  await compaction?.hold()
  try {
    await invoke<null>('backup_restore', { id })
  } catch (error) {
    await compaction?.resume()
    throw error
  }
}

/**
 * Another window restores a backup (backups.rs): `prepare` saves this window's edits and stops its
 * core, so nothing it holds from before the restore is written over it, and Rust hears back even
 * when that fails; once the restore is over, ran or not, the window reloads. The UI tests send
 * these as window events.
 */
export function onRestoreElsewhere(prepare: () => Promise<void>): () => void {
  const prepared = () =>
    void prepare()
      .catch(() => console.warn('W_RESTORE_PREPARE_FAILED'))
      .then(() => invoke('backup_restore_ready'))
      .catch(() => console.warn('W_RESTORE_READY_FAILED'))
  const done = () => window.location.reload()
  const bridges = [
    bridgeEvent({ event: 'devot://restore-prepare', pageEvent: RESTORE_PREPARE, here: true }, () =>
      prepared(),
    ),
    bridgeEvent({ event: 'devot://restore-done', pageEvent: RESTORE_DONE, here: true }, done),
  ]
  Promise.all(bridges.map((bridge) => bridge.ready)).catch(() =>
    console.warn('W_RESTORE_LISTEN_FAILED'),
  )
  return () => {
    for (const bridge of bridges) bridge.stop()
  }
}
