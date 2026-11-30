import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import type { ImportScan } from '../../core'
import { errorCode } from '../../core/errors'
import { BACKUP_FAILED, BACKUP_TAKEN, SHOW_BACKUPS, listBackups, restoreBackup } from './backups'
import type { Core } from './core-client'
import type { ImportJob } from './ImportDialog'
import type { ImportChoices } from './importChoices'
import { forgetScanFound, setScanFound } from './importProgress'
import {
  IMPORT_FAILED,
  IMPORT_PROGRESS,
  IMPORT_READY,
  IMPORT_SCANNING,
  finishImport,
  runImport,
} from './importer'
import { saveEdits } from './saveGuards'
import type { Selection } from './Sidebar'
import { track } from './usage'
import { bridgeEvent } from './windowEvents'
import { createStore } from './store'

type BackupsState =
  | { phase: 'closed' }
  | { phase: 'waiting' }
  | { phase: 'open' }
  | { phase: 'restoring' }
type BackupsEvent = 'request' | 'show' | 'close' | 'restore' | 'failed'

export function backupsTransition(state: BackupsState, event: BackupsEvent): BackupsState {
  switch (event) {
    case 'request':
      return state.phase === 'closed' ? { phase: 'waiting' } : state
    case 'show':
      return state.phase === 'waiting' ? { phase: 'open' } : state
    case 'close':
      return state.phase === 'restoring' ? state : { phase: 'closed' }
    case 'restore':
      return { phase: 'restoring' }
    case 'failed':
      return state.phase === 'restoring' ? { phase: 'open' } : state
  }
}

function backupsStore() {
  const state = createStore<BackupsState>({ phase: 'closed' })
  return {
    get: state.get,
    subscribe: state.subscribe,
    transition: (event: BackupsEvent) => state.set(backupsTransition(state.get(), event)),
  }
}

/**
 * The main window's sheets: imports, each waiting its turn, and Backups. One shows at a time: no
 * import while Backups is open (a restore replaces the database under it), and Backups waits for
 * an import.
 */
export function useSheets({
  core,
  coreRef,
  refresh,
  showLibraryRef,
}: {
  core: Core | undefined
  coreRef: RefObject<Core | undefined>
  refresh: (c: Core) => Promise<unknown>
  /** Changes view through the latest rules: an import ends by showing its notebook. */
  showLibraryRef: RefObject<
    ((next: Selection, options?: { clearFilter?: boolean }) => void) | undefined
  >
}) {
  const [backups] = useState(backupsStore)
  const backupsState = useSyncExternalStore(backups.subscribe, backups.get)
  const transitionBackups = backups.transition
  const [backupNotice, setBackupNotice] = useState<string>()
  const importJobs = useRef<ImportJob[]>([])
  const [importJob, setImportJob] = useState<ImportJob>()
  const [importKey, setImportKey] = useState(0)
  const importShown = useRef(false)
  const dropWork = useRef<Promise<void>>(Promise.resolve())
  const dropsAllowed = useCallback(
    () => backups.get().phase === 'closed' || backups.get().phase === 'waiting',
    [backups],
  )
  const runDrop = useCallback(
    (work: () => Promise<void>): Promise<boolean> => {
      if (!dropsAllowed()) return Promise.resolve(false)
      const pending = dropWork.current.then(work)
      dropWork.current = pending.catch(() => {})
      return pending.then(() => true)
    },
    [dropsAllowed],
  )
  // Sessions taken (their scan arrived) or closed: later events for them are ignored.
  const seenImports = useRef(new Set<number>())
  const shownImport = useRef<number | null>(null)
  const droppedInputs = useRef(new Map<number, NonNullable<Parameters<typeof runImport>[5]>>())
  const cleanupImport = useCallback(async (id: number) => {
    const input = droppedInputs.current.get(id)
    droppedInputs.current.delete(id)
    if (input) await input.cleanup()
    else if (id > 0) await finishImport(id)
  }, [])

  /** Shows the next sheet unless one is up: an import job first (its result stays until closed; an import ends by showing its notebook), then Backups if asked meanwhile. */
  const nextSheet = useCallback(() => {
    if (importShown.current || !dropsAllowed()) return
    const c = coreRef.current
    const job = c ? importJobs.current.shift() : undefined
    if (!c || !job) {
      transitionBackups('show')
      return
    }
    importShown.current = true
    shownImport.current = job.id
    setImportKey((k) => k + 1)
    setImportJob(job)
  }, [coreRef, dropsAllowed, transitionBackups])

  const enqueueImport = useCallback(
    (scan: ImportScan, input?: Parameters<typeof runImport>[5]) => {
      if (seenImports.current.has(scan.id)) return
      seenImports.current.add(scan.id)
      if (input) droppedInputs.current.set(scan.id, input)
      if (shownImport.current === scan.id) {
        setImportJob((job) => (job && job.id === scan.id ? { ...job, scan } : job))
        return
      }
      const queued = importJobs.current.find((job) => job.id === scan.id)
      if (queued) queued.scan = scan
      else
        importJobs.current.push({
          id: scan.id,
          name: scan.name,
          kind: scan.kind,
          scan,
          failed: null,
        })
      nextSheet()
    },
    [nextSheet],
  )

  useEffect(
    () => () => {
      for (const input of droppedInputs.current.values()) void input.cleanup()
      droppedInputs.current.clear()
    },
    [],
  )

  const startImport = useCallback(
    async (
      scan: ImportScan,
      destination: string | null,
      progress: (done: number, total: number) => void,
      options: ImportChoices,
      input?: Parameters<typeof runImport>[5],
    ) => {
      const c = coreRef.current
      if (!c) throw new Error('E_CORE_NOT_READY')
      try {
        await saveEdits(c)
        const started = performance.now()
        const report = await runImport(
          c,
          scan,
          destination,
          progress,
          options,
          input ?? droppedInputs.current.get(scan.id),
        ).finally(() => droppedInputs.current.delete(scan.id))
        track('import.finished', {
          notes: report?.notes ?? 0,
          notebooks: report?.books ?? 0,
          images: report?.attachments ?? 0,
          problems: report?.problems.length ?? scan.skipped.length,
          durationMs: Math.round(performance.now() - started),
        })
        await refresh(c)
        if (report?.bookId) {
          showLibraryRef.current?.({ kind: 'book', id: report.bookId }, { clearFilter: true })
        }
        return report
      } catch (e) {
        const dropped = droppedInputs.current.get(scan.id)
        droppedInputs.current.delete(scan.id)
        if (dropped) await dropped.cleanup()
        console.warn('W_IMPORT_FAILED', errorCode(e))
        await refresh(c).catch(() => {})
        throw new Error(errorCode(e), { cause: e })
      }
    },
    [coreRef, refresh, showLibraryRef],
  )

  const closeImport = (cancelled: boolean) => {
    const id = importJob?.id ?? null
    if (id !== null) forgetScanFound(id)
    if (id !== null && (cancelled || droppedInputs.current.has(id))) {
      seenImports.current.add(id)
      void cleanupImport(id)
    }
    setImportJob(undefined)
    importShown.current = false
    shownImport.current = null
    nextSheet()
  }

  const showBackups = useCallback(() => {
    transitionBackups('request')
    nextSheet()
  }, [nextSheet, transitionBackups])

  const closeBackups = () => {
    transitionBackups('close')
    nextSheet()
  }

  useEffect(() => {
    // Rust sends the menu event to this window even while Settings or a
    // native panel has the keyboard; then it must open nothing behind it.
    const show = () => {
      if (document.hasFocus()) showBackups()
    }
    const bridges = [
      bridgeEvent({ event: 'devot://show-backups', pageEvent: SHOW_BACKUPS, here: true }, show),
      bridgeEvent(
        { event: 'devot://backup-failed', pageEvent: BACKUP_FAILED, here: true },
        (code) => setBackupNotice(errorCode(code)),
      ),
      // A later backup that worked makes the failure old news.
      bridgeEvent({ event: 'devot://backup-taken', pageEvent: BACKUP_TAKEN, here: true }, () =>
        setBackupNotice(undefined),
      ),
    ]
    listBackups().then(
      (status) => status.lastError && setBackupNotice(status.lastError),
      () => {},
    )
    return () => {
      for (const bridge of bridges) bridge.stop()
    }
  }, [showBackups])

  // Import: Rust reports a scan started and its progress, then what it found (picked files at once) or why it failed. Each import waits its turn; a scan is taken once even if sent twice.
  useEffect(() => {
    const update = (id: number, change: (job: ImportJob) => ImportJob) => {
      if (shownImport.current === id) {
        setImportJob((job) => (job && job.id === id ? change(job) : job))
        return true
      }
      const at = importJobs.current.findIndex((job) => job.id === id)
      if (at === -1) return false
      importJobs.current[at] = change(importJobs.current[at]!)
      return true
    }
    const add = (job: ImportJob) => {
      importJobs.current.push(job)
      nextSheet()
    }
    const scanning = (detail: unknown) => {
      const { id, name, kind } = detail as Pick<ImportJob, 'name' | 'kind'> & { id: number }
      if (seenImports.current.has(id) || update(id, (job) => job)) return
      add({ id, name, kind, scan: null, failed: null })
    }
    const progress = (detail: unknown) => {
      const { id, files, images } = detail as { id: number; files: number; images: number }
      if (seenImports.current.has(id)) return
      // Kept out of App state: only the sheet showing it renders again.
      const known = shownImport.current === id || importJobs.current.some((job) => job.id === id)
      if (known) setScanFound(id, { files, images })
    }
    const ready = (scan: unknown) => enqueueImport(scan as ImportScan)
    const failed = (sent: unknown) => {
      const detail = sent as { id: number | null; code: unknown } | string
      const id = typeof detail === 'object' && detail !== null ? detail.id : null
      const code = errorCode(typeof detail === 'object' && detail !== null ? detail.code : detail)
      if (id !== null) {
        if (seenImports.current.has(id)) return
        seenImports.current.add(id)
        if (update(id, (job) => ({ ...job, failed: code }))) return
      }
      add({
        id,
        name: '',
        kind: 'folder',
        scan: null,
        failed: code,
      })
    }
    const bridges = (
      [
        ['devot://import-scanning', IMPORT_SCANNING, scanning],
        ['devot://import-progress', IMPORT_PROGRESS, progress],
        ['devot://import-ready', IMPORT_READY, ready],
        ['devot://import-failed', IMPORT_FAILED, failed],
      ] as const
    ).map(([event, pageEvent, take]) => bridgeEvent({ event, pageEvent, here: true }, take))
    return () => {
      for (const bridge of bridges) bridge.stop()
    }
  }, [nextSheet, enqueueImport])

  const restore = async (id: string) => {
    transitionBackups('restore')
    try {
      await dropWork.current
      await core?.stopImport()
      if (core) await saveEdits(core)
      await restoreBackup(
        id,
        core
          ? {
              hold: () => core.holdCompaction(),
              resume: () => core.resumeCompaction(),
            }
          : undefined,
      )
      // Folders picked meanwhile were never imported: close their sessions.
      for (const job of importJobs.current.splice(0)) {
        if (job.id !== null) {
          forgetScanFound(job.id)
          await cleanupImport(job.id)
        }
      }
      window.location.reload()
    } catch (error) {
      transitionBackups('failed')
      throw error
    }
  }

  return {
    importJob,
    importKey,
    backupsOpen: backupsState.phase === 'open' || backupsState.phase === 'restoring',
    backupNotice,
    setBackupNotice,
    nextSheet,
    startImport,
    enqueueImport,
    dropsAllowed,
    runDrop,
    closeImport,
    showBackups,
    closeBackups,
    restore,
  }
}
