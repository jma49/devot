// Export and print, from the note and notebook context menus (and the
// palette, File > Export > All Notes, and Shift+Cmd+P for Print). The core plans the files and writes
// the Markdown (core/export.ts) and turns the preview into a page
// (core/htmlExport.ts); this module draws the diagrams, styles the page and
// hands everything to Rust (src-tauri/src/export.rs), which shows the
// panels, writes the files and prints.
import { toHex } from '../../core/hex'
import { invoke } from './ipc'
import * as Comlink from 'comlink'
import type { Element, Root, RootContent } from 'hast'
import type { ExportPlan, ExportReport, ExportSink, ExportTarget, PageImage } from '../../core'
import type { PreviewOptions } from '../../core/preview/registry'
import { exportName, fileStem, relativeHref } from '../../core/export'
import { isHtmlDocument } from '../../core/htmlDocument'
import { htmlDocument, pageBody } from '../../core/htmlExport'
import { errorCode } from '../../core/errors'
import type { Core } from './core-client'
import { currentLocale, t } from './i18n'
import type { ExportAction } from './noteMenu'
import contentCss from './preview/content.css?raw'
import { diagramMarkup } from './preview/mermaid'
import type { DiagramKind } from './preview/mermaid-protocol'
import pageCss from './preview/page.css?raw'
import { previewLabels } from './preview/Preview'
import { parseColor } from './theme/contrast'
import { dark, light, sizes } from './theme/tokens'

export type BookExport = 'exportMarkdown' | 'exportHtml'

const panelKind = (target: ExportTarget): 'note' | 'notebook' =>
  target.kind === 'note' ? 'note' : 'notebook'

interface Begun {
  id: number
  fileName: string | null
}

/** The page's styles: the design tokens (dark on dark screens; printing is always light), the preview's content rules and the page's own. */
function pageStyles(): string {
  const vars = (values: Readonly<Record<string, string>>, indent: string) =>
    Object.entries(values)
      .map(([key, value]) => `${indent}--${key.replaceAll('.', '-')}: ${value};`)
      .join('\n')
  return [
    `:root {\n${vars(sizes, '  ')}\n${vars(light, '  ')}\n  --island-surface: ${light['color.surface.editor']};\n}`,
    `@media screen and (prefers-color-scheme: dark) {\n  :root {\n${vars(dark, '    ')}\n  }\n}`,
    contentCss,
    pageCss,
  ].join('\n\n')
}

/** The printed header's and footer's look (src-tauri/src/page_setup.rs); sizes as points. */
function pageLook() {
  const channels = (token: string) => {
    const { rgb, alpha } = parseColor(token)
    return { r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255, a: alpha }
  }
  return {
    text: channels(light['color.text.tertiary']),
    rule: channels(light['color.line.hairline']),
    fontSize: parseFloat(sizes['font.size.caption2']),
  }
}

function nonce(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(16)))
}

function diagramSources(tree: Root): Map<string, { kind: DiagramKind; source: string }> {
  const sources = new Map<string, { kind: DiagramKind; source: string }>()
  const walk = (node: Root | RootContent) => {
    if (node.type === 'element') {
      const el: Element = node
      const kind = el.properties['dataDevotIsland']
      if (kind === 'mermaid' || kind === 'plantuml' || kind === 'markmap') {
        const source = String(el.properties['dataIslandSource'] ?? '')
        sources.set(JSON.stringify([kind, source]), { kind, source })
      }
    }
    if ('children' in node) node.children.forEach(walk)
  }
  walk(tree)
  return sources
}

interface Page {
  title: string
  html: string
  images: PageImage[]
}

/** The core worker's, or the core library's own (`devot export`). */
export type RenderPreview = (markdown: string, options: PreviewOptions) => Promise<Root>

const renderWith =
  (core: Core): RenderPreview =>
  (markdown, options) =>
    core.renderPreview(markdown, options)

/**
 * A note as a page: the full document (`simple`: the bare markup without
 * classes or styles; `print`: a page to print, which loads nothing from the
 * web), with the images Rust puts in. An HTML document is its own page, as written.
 */
export async function notePage(
  render: RenderPreview,
  note: { title: string; bodyMd: string },
  options: { simple?: boolean; print?: boolean; noteHref?: (id: string) => string | null } = {},
): Promise<Page> {
  const title = note.title || t('note.untitled')
  if (isHtmlDocument(note.bodyMd)) return { title, html: note.bodyMd, images: [] }
  const tree = await render(note.bodyMd, {
    labels: previewLabels(),
    loadedEmbeds: [],
  })
  const drawings = new Map<string, string | null>()
  if (!options.simple) {
    for (const [key, { kind, source }] of diagramSources(tree)) {
      drawings.set(key, await diagramMarkup(kind, source).catch(() => null))
    }
  }
  const print = options.print ?? false
  const body = pageBody(tree, {
    nonce: nonce(),
    simple: options.simple ?? false,
    print,
    island: (kind, source) => drawings.get(JSON.stringify([kind, source])) ?? null,
    ...(options.noteHref ? { noteHref: options.noteHref } : {}),
  })
  const html = options.simple
    ? body.html
    : htmlDocument({ title, body: body.html, css: pageStyles(), lang: currentLocale(), print })
  return { title, html, images: body.images }
}

/** The open note as the page Share on Web seals: the HTML export's, with web images kept. */
export async function sharedNotePage(core: Core, noteId: string): Promise<Page> {
  return notePage(renderWith(core), await core.read(noteId))
}

const finish = (id: number) =>
  invoke('export_finish', { id }).catch(() => console.warn('W_EXPORT_FINISH_FAILED', id))

async function exportMarkdown(core: Core, target: ExportTarget): Promise<ExportReport | null> {
  let session: number | undefined
  const sink: ExportSink = {
    async begin(name) {
      const begun = await invoke<Begun | null>('export_begin', {
        kind: panelKind(target),
        format: 'markdown',
        name,
      })
      if (!begun) return null
      session = begun.id
      return { fileName: begun.fileName }
    },
    attach: (fileId) => invoke<string>('export_attach', { id: session, fileId }),
    write: (path, text) =>
      invoke<null>('export_write', { id: session, path, text, images: [] }).then(() => undefined),
  }
  try {
    return await core.exportMarkdown(target, Comlink.proxy(sink), t('note.untitled'))
  } finally {
    if (session !== undefined) await finish(session)
  }
}

/**
 * Exports a note or a notebook as HTML pages, one per note, each standing
 * alone (images in it); links between exported notes point at their pages.
 * Null when cancelled.
 */
async function exportHtml(core: Core, target: ExportTarget): Promise<ExportReport | null> {
  // A folder whose name is known asks first, before every note is read.
  const known = exportName(target)
  const ask = (name: string) =>
    invoke<Begun | null>('export_begin', { kind: panelKind(target), format: 'html', name })
  const asked = known === null ? undefined : await ask(known)
  if (asked === null) return null
  let plan: ExportPlan
  try {
    plan = await core.planExport(target, t('note.untitled'))
  } catch (error) {
    // The session asked for first ends with the failure.
    if (asked) await finish(asked.id)
    throw error
  }
  const begun = asked ?? (await ask(plan.name))
  if (!begun) return null
  const report: ExportReport = { notes: 0, attachments: 0, problems: [] }
  try {
    const paths = new Map(
      plan.entries.map((entry) => [
        entry.noteId,
        [
          ...entry.folder,
          target.kind === 'note' && begun.fileName ? begun.fileName : `${entry.stem}.html`,
        ],
      ]),
    )
    const attachments = new Set<string>()
    for (const entry of plan.entries) {
      const path = paths.get(entry.noteId)!
      try {
        const page = await notePage(renderWith(core), entry, {
          noteHref: (id) => {
            const to = paths.get(id)
            return to ? relativeHref(entry.folder, to) : null
          },
        })
        await invoke('export_write', {
          id: begun.id,
          path: path.join('/'),
          text: page.html,
          images: page.images,
        })
        report.notes += 1
        page.images.forEach((image) => attachments.add(image.fileId))
      } catch (error) {
        report.problems.push({ noteId: entry.noteId, code: errorCode(error) })
      }
    }
    report.attachments = attachments.size
  } finally {
    await finish(begun.id)
  }
  return report
}

/**
 * Runs a note's export or print action. Resolves once it is done (or the
 * user cancelled a panel) with the report, whose problems say what could not
 * be written; rejects with the first problem's code when nothing was written.
 */
export async function runNoteExport(
  core: Core,
  action: ExportAction,
  noteId: string,
): Promise<ExportReport | null> {
  let report: ExportReport | null = null
  switch (action) {
    case 'exportMarkdown':
      report = await exportMarkdown(core, { kind: 'note', noteId })
      break
    case 'exportHtml':
      report = await exportHtml(core, { kind: 'note', noteId })
      break
    default: {
      const simple = action === 'copySimpleHtml'
      const print = action === 'print' || action === 'exportPdf'
      const page = await notePage(renderWith(core), await core.read(noteId), {
        simple,
        print,
      })
      const { html, images, title } = page
      if (action === 'copyHtml' || action === 'copySimpleHtml') {
        await invoke('clipboard_write_html', { html, images })
      } else if (action === 'print') {
        await invoke<boolean>('note_print', { title, html, images, look: pageLook() })
      } else {
        const name = fileStem(title, t('note.untitled'))
        await invoke<boolean>('export_pdf', { name, title, html, images, look: pageLook() })
      }
    }
  }
  // An export that wrote nothing failed; one that wrote the rest reports
  // what it could not write, and the caller says so.
  const problem = report?.problems[0]
  if (problem && report!.notes === 0) throw new Error(problem.code)
  return report
}

/** Exports a notebook and its sub-notebooks; reports like `runNoteExport`. */
export const runBookExport = (core: Core, action: BookExport, bookId: string) =>
  runTargetExport(core, action, { kind: 'notebook', bookId })

/**
 * Exports every note (File > Export > All Notes): each top-level notebook a
 * folder, notes in no notebook at the top; reports like `runNoteExport`.
 */
export const runAllExport = (core: Core, action: BookExport) =>
  runTargetExport(core, action, { kind: 'all', name: t('export.allName') })

/** Exports chosen notes side by side in one folder; reports like `runNoteExport`. */
export const runSelectionExport = (core: Core, action: BookExport, noteIds: readonly string[]) =>
  runTargetExport(core, action, { kind: 'notes', noteIds, name: t('export.selectionName') })

async function runTargetExport(
  core: Core,
  action: BookExport,
  target: ExportTarget,
): Promise<ExportReport | null> {
  const report =
    action === 'exportMarkdown'
      ? await exportMarkdown(core, target)
      : await exportHtml(core, target)
  const problem = report?.problems[0]
  if (problem && report!.notes === 0) throw new Error(problem.code)
  return report
}
