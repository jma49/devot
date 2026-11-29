import type { ImportScan, ImportSource } from '../../core'
import { checkUpload, MAX_FILE_BYTES, type FileMeta } from '../../core/files'
import { isSvgName } from '../../core/svg'
import { svgAsPng, svgReadError } from './svgImage'

let nextId = -1
export const importableName = (name: string) => /\.(md|markdown|html?|htm)$/i.test(name)
export const imageName = (name: string) => /\.(png|jpe?g|gif|webp|avif|hei[cf]|svg)$/i.test(name)

export async function readDroppedText(file: File): Promise<string> {
  let bytes: ArrayBuffer
  try {
    bytes = await file.arrayBuffer()
  } catch {
    throw new Error('E_IMPORT_UNREADABLE')
  }
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('E_IMPORT_FILE_TOO_LARGE')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error('E_IMPORT_NOT_UTF8')
  }
}

export function droppedImport(
  files: readonly File[],
  putFile: (meta: FileMeta, data: Uint8Array) => Promise<unknown>,
): { scan: ImportScan; source: ImportSource; cleanup: () => Promise<void> } {
  const scan: ImportScan = {
    id: nextId--,
    name: '',
    kind: 'files',
    files: [],
    images: [],
    skipped: [],
  }
  const byPath = new Map<string, File>()
  for (const file of files) {
    const path = file.name
    const code =
      !path ||
      path.startsWith('.') ||
      path.includes('/') ||
      /\p{Cc}/u.test(path) ||
      byPath.has(path)
        ? 'E_IMPORT_PATH_INVALID'
        : !importableName(path) && !imageName(path)
          ? 'E_IMPORT_FILE_TYPE'
          : file.size > MAX_FILE_BYTES
            ? 'E_IMPORT_FILE_TOO_LARGE'
            : null
    if (code) {
      scan.skipped.push({ path, code })
      continue
    }
    if (byPath.size >= 10_000) throw new Error('E_IMPORT_TOO_MANY_FILES')
    byPath.set(path, file)
    const target = importableName(path) ? scan.files : scan.images
    target.push({ path, bytes: file.size })
  }
  return { scan, ...droppedSource(byPath, putFile) }
}

export function droppedSource(
  byPath: Map<string, File>,
  putFile: (meta: FileMeta, data: Uint8Array) => Promise<unknown>,
): { source: ImportSource; cleanup: () => Promise<void> } {
  const get = (path: string) => {
    const file = byPath.get(path)
    if (!file) throw new Error('E_IMPORT_FILE_NOT_FOUND')
    return file
  }
  return {
    source: {
      read: async (path) => readDroppedText(get(path)),
      attach: async (path, ids) => {
        const file = get(path)
        const clean = [...file.name].filter((c) => !/\p{Cc}/u.test(c))
        const name = clean.slice(0, 200).join('') || 'image'
        const svg = isSvgName(file.name)
          ? await svgAsPng(
              clean.join(''),
              await readDroppedText(file).catch((error: unknown) => {
                throw svgReadError(error)
              }),
            )
          : null
        const meta = { ...ids, name: svg?.name ?? name }
        const bytes = svg?.data ?? new Uint8Array(await file.arrayBuffer())
        checkUpload(meta, bytes)
        await putFile(meta, bytes)
      },
    },
    cleanup: async () => {
      byPath.clear()
    },
  }
}
