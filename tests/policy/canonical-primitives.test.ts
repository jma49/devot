import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../support/git-files'

const nonTestSources = (...roots: string[]) =>
  listFiles('.', ...roots).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))

it('reads and checks error codes only through src/core/errors.ts', () => {
  const offenders = nonTestSources('src')
    .filter((file) => file !== 'src/core/errors.ts')
    .filter((file) => /\[EWI\]_\[A-Z0-9_\]/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

it('spells UUID patterns in src/ only in src/core/ids.ts', () => {
  const offenders = nonTestSources('src')
    .filter((file) => file !== 'src/core/ids.ts')
    .filter((file) => /\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}/i.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

it('checks plain JSON objects in src/ through src/core/isRecord.ts', () => {
  const offenders = nonTestSources('src')
    .filter((file) => file !== 'src/core/isRecord.ts')
    .filter((file) =>
      /typeof \w+ === ['"]object['"] && \w+ !== null && !Array\.isArray/.test(
        readFileSync(file, 'utf8'),
      ),
    )
  expect(offenders).toEqual([])
})

it('renderer modules never re-export runtime values from core/', () => {
  const offenders = nonTestSources('src/renderer/src').filter((file) =>
    /^export\s+(?!type\b)\{[^}]*\}\s+from\s+'(?:\.\.\/)+core\//m.test(readFileSync(file, 'utf8')),
  )
  expect(offenders).toEqual([])
})

it('spells a day in milliseconds in src/ only in src/core/time.ts', () => {
  const offenders = listFiles('.', 'src')
    .filter((file) => /\.tsx?$/.test(file) && file !== 'src/core/time.ts')
    .filter((file) => /86_400_000|86400000|24 \* 60 \* 60 \* 1000/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

const BASE64_ALLOWED = new Set([
  'src/core/base64.ts',
  // Relay wire format stays zero-import so Node's native type-stripping runs it directly.
  'src/core/sync/protocol.ts',
  // Mermaid stores ASCII JSON coordinates in `data-points`, not binary bytes.
  'src/renderer/src/preview/mermaid-theme.ts',
])

it('encodes and decodes binary base64 in src/ and clipper/ only through src/core/base64.ts', () => {
  const offenders = nonTestSources('src', 'clipper')
    .filter((file) => !BASE64_ALLOWED.has(file))
    .filter((file) => /\b(?:atob|btoa)\s*\(/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

it('never spreads unbounded byte arrays into String.fromCharCode', () => {
  const offenders = nonTestSources('src', 'clipper').filter((file) =>
    /btoa\s*\(\s*String\.fromCharCode\s*\(\s*\.\.\./.test(readFileSync(file, 'utf8')),
  )
  expect(offenders).toEqual([])
})

it('accesses globalThis.localStorage and sessionStorage only through localStore.ts', () => {
  const offenders = nonTestSources('src/renderer/src')
    .filter((file) => file !== 'src/renderer/src/localStore.ts')
    .filter((file) => /globalThis[^;\n]*(?:local|session)Storage/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

it('notice components render through the <Notice> primitive in Notices.tsx', () => {
  const offenders = nonTestSources('src/renderer/src')
    .filter((file) => /Notice(s)?\.tsx$/.test(file))
    .filter(
      (file) =>
        file !== 'src/renderer/src/Notices.tsx' && file !== 'src/renderer/src/AuthorshipNotice.tsx',
    )
    .filter((file) => /data-devot-part="notice"/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

it('escapes HTML in src/ only through src/core/escapeHtml.ts', () => {
  const offenders = nonTestSources('src')
    .filter((file) => file !== 'src/core/escapeHtml.ts')
    .filter((file) => /\.replace\(\/&\/g, '&amp;'\)/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

it('ticks the time every minute in the UI only through useNow.ts', () => {
  const offenders = nonTestSources('src/renderer/src')
    .filter((file) => file !== 'src/renderer/src/useNow.ts')
    .filter((file) =>
      /setInterval\(\(\) => \w+\(Date\.now\(\)\), MINUTE/.test(readFileSync(file, 'utf8')),
    )
  expect(offenders).toEqual([])
})

const SHOW_MODAL_ALLOWED = new Set([
  'src/renderer/src/modalDialog.ts',
  // The plugin panel stays on the page, holding the plugins' frames, and opens and closes with the panel state.
  'src/renderer/src/plugins/usePlugins.tsx',
])

it('opens modal dialogs in the UI only through useModalDialog in modalDialog.ts', () => {
  const offenders = nonTestSources('src/renderer/src')
    .filter((file) => !SHOW_MODAL_ALLOWED.has(file))
    .filter((file) => /\.showModal\s*\(/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

// Each keeps its own listener set for a reason `createStore` does not cover: it is an event rather
// than a value, has a subscription lifecycle of its own, batches its notices, or shares one set
// across several values.
const LISTENER_SET_ALLOWED = new Set([
  'src/renderer/src/store.ts',
  'src/renderer/src/syncedStore.ts',
  'src/renderer/src/textStore.ts',
  'src/renderer/src/preview/scrollSync.ts',
  'src/renderer/src/fonts.ts',
  'src/renderer/src/icons/Icon.tsx',
  'src/renderer/src/importProgress.ts',
  'src/renderer/src/phone/requireEditing.ts',
  'src/renderer/src/plugins/libraryTurn.ts',
  'src/renderer/src/plugins/rendererRevision.ts',
  'src/renderer/src/TrialNotices.tsx',
])

it('keeps a value with subscribers in createStore, not in a hand-made listener set', () => {
  const offenders = nonTestSources('src/renderer/src')
    .filter((file) => !LISTENER_SET_ALLOWED.has(file))
    .filter((file) => /new Set<\(\) => void>\(\)/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})
