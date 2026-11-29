// Import (see src/core/import.ts and src-tauri/src/import.rs). File > Import
// lets Rust pick folders or files and scan them; the scan's start, progress
// and result (or why it failed) reach the page as Tauri events, which App
// re-sends as window events (UI tests send them too). Once the user presses
// Import, the core worker runs it and reads files back through the
// session's commands.
import { invoke } from './ipc'
import * as Comlink from 'comlink'
import type { ImportReport, ImportScan, ImportSource } from '../../core'
import { errorCode } from '../../core/errors'
import { checkUpload } from '../../core/files'
import { isSvgName } from '../../core/svg'
import type { Core } from './core-client'
import { svgAsPng } from './svgImage'
import { DEFAULT_CHOICES, type ImportChoices } from './importChoices'

export const IMPORT_SCANNING = 'devot:import-scanning'
export const IMPORT_PROGRESS = 'devot:import-progress'
export const IMPORT_READY = 'devot:import-ready'
/** Why a scan failed: `{ id, code }` (`id` null before it had a session). */
export const IMPORT_FAILED = 'devot:import-failed'

export type ImportPick = 'markdownFiles' | 'markdownFolders' | 'htmlFiles'

/**
 * Opens the panel for `kind`, as File > Import does, with the session's
 * destination set to notebook `bookId`: the sheet then skips choosing one.
 */
export const pickImport = (kind: ImportPick, bookId: string) =>
  invoke('import_pick', { kind, bookId }).then(() => undefined)

export const finishImport = (id: number) =>
  invoke('import_finish', { id }).then(
    () => undefined,
    () => console.warn('W_IMPORT_FINISH_FAILED', id),
  )

/** Imports a scan into `destination`; the session is closed whatever happens. */
export async function runImport(
  core: Core,
  scan: ImportScan,
  destination: string | null,
  onProgress: (done: number, total: number) => void,
  choices: ImportChoices = DEFAULT_CHOICES,
  input?: { source: ImportSource; cleanup: () => Promise<void> },
): Promise<ImportReport | null> {
  const source: ImportSource = input?.source ?? {
    read: (path) => invoke<string>('import_read', { id: scan.id, path }),
    attach: async (path, file) => {
      if (isSvgName(path)) {
        const svg = await invoke<string>('import_read_svg', { id: scan.id, path }).catch(
          (error: unknown) => {
            const code = errorCode(error)
            // Text that is not UTF-8 is an SVG that cannot be read; size and path codes say more as they are.
            throw new Error(code === 'E_IMPORT_NOT_UTF8' ? 'E_IMAGE_SVG_UNREADABLE' : code)
          },
        )
        const png = await svgAsPng(path.slice(path.lastIndexOf('/') + 1), svg)
        const meta = { ...file, name: png.name }
        checkUpload(meta, png.data)
        // Loaded here: core-client reads build-time globals that this module's unit tests lack.
        const { storage } = await import('./core-client')
        await storage.putFile(meta, png.data)
        return
      }
      await invoke<null>('import_attach', {
        id: scan.id,
        path,
        fileId: file.id,
        noteId: file.noteId,
      })
    },
  }
  try {
    if (scan.files.length === 0) return null
    return await core.importMarkdown(
      scan,
      destination,
      Comlink.proxy(source),
      Comlink.proxy(onProgress),
      choices,
    )
  } finally {
    if (input) await input.cleanup()
    else await finishImport(scan.id)
  }
}
