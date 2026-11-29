import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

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

const sourcesMatching = (pattern: RegExp, allowed: readonly string[], ...roots: string[]) =>
  nonTestSources(...roots)
    .filter((file) => !allowed.includes(file))
    .filter((file) => pattern.test(readFileSync(file, 'utf8')))

it('escapes regular expression text only through src/core/escapeRegExp.ts', () => {
  expect(
    sourcesMatching(
      /\.replace\(\/\[[^\]\n]*\][^\n]*'\\\\\$&'\)/,
      ['src/core/escapeRegExp.ts'],
      'src',
      'clipper',
    ),
  ).toEqual([])
})

it('hex-encodes bytes in src/ and clipper/ only through src/core/hex.ts', () => {
  expect(
    sourcesMatching(
      /\.toString\(16\)\.padStart\(2, '0'\)/,
      ['src/core/hex.ts', 'src/renderer/src/theme/contrast.ts'],
      'src',
      'clipper',
    ),
  ).toEqual([])
})

it('waits a while only through src/core/sleep.ts', () => {
  expect(
    sourcesMatching(
      /new Promise(?:<void>)?\(\(?\w+\)? => \{?\s*setTimeout\(\w+, [^)]+\)\s*\}?\)/,
      ['src/core/sleep.ts'],
      'src',
      'clipper',
    ),
  ).toEqual([])
})

it('formats a medium date with a short time only through fullDate in format.ts', () => {
  expect(
    sourcesMatching(
      /dateStyle: 'medium',\s*timeStyle: 'short'|timeStyle: 'short',\s*dateStyle: 'medium'/,
      ['src/renderer/src/format.ts'],
      'src',
    ),
  ).toEqual([])
})

it('orders plain strings through compareKeys in src/core/order.ts', () => {
  expect(
    sourcesMatching(
      /\b\w+ < \w+ \? -1 : \w+ > \w+ \? 1 : 0\b/,
      ['src/core/order.ts'],
      'src',
      'clipper',
    ),
  ).toEqual([])
})

const LIST_EQUALITY =
  /\.length\s*===\s*\w+\.length\s*&&\s*\w+\.every\(\s*\(\w+,\s*\w+\)\s*=>\s*\w+\s*===\s*\w+\[\w+\]\s*,?\s*\)/

it('compares lists item by item through sameItems in src/core/arrays.ts', () => {
  expect(sourcesMatching(LIST_EQUALITY, ['src/core/arrays.ts'], 'src', 'clipper')).toEqual([])
})

it('recognises a list comparison on one line or split across lines', () => {
  expect(LIST_EQUALITY.test('a.length === b.length && a.every((x, i) => x === b[i])')).toBe(true)
  expect(
    LIST_EQUALITY.test('a.length === b.length &&\n  a.every((x, i) =>\n    x === b[i],\n  )'),
  ).toBe(true)
  expect(LIST_EQUALITY.test('a.length === b.length && a.every((x) => x > 0)')).toBe(false)
})

// How many nested min/max calls each file may keep, so a new one in a listed file still fails.
const NESTED_CLAMP_ALLOWED = new Map([
  ['src/core/clamp.ts', 1],
  // The low bound wins here: the high bound can fall below it, which `clamp` resolves the other way.
  ['src/core/mentions.ts', 1],
  ['src/core/mirrorLifecycle.ts', 1],
  ['src/core/sync/schedule.ts', 1],
  ['src/renderer/src/AuthorshipNotice.tsx', 2],
  ['src/renderer/src/NoteTable.tsx', 3],
  ['src/renderer/src/TagMenuPanel.tsx', 2],
  ['src/renderer/src/dropdownPlacement.ts', 4],
  ['src/renderer/src/editor/floating.tsx', 1],
  ['src/renderer/src/gallery.ts', 1],
  ['src/renderer/src/icons/symbols.ts', 1],
  ['src/renderer/src/noteInfo/NoteInfoCard.tsx', 3],
  // Not a clamp: a min or max over more arguments or a spread, one bound only, or a max inside a ratio.
  ['src/core/diff.ts', 1],
  ['src/core/svg.ts', 2],
  ['src/renderer/src/SearchField.tsx', 1],
  ['src/renderer/src/editor/authorship.ts', 2],
  ['src/renderer/src/editor/blocks.ts', 1],
  ['src/renderer/src/graph/view.ts', 1],
  ['src/renderer/src/theme/hsv.ts', 1],
])

// A Math.min or Math.max whose own arguments, up to its closing parenthesis, call the other one.
function nestedClamps(text: string): number {
  let found = 0
  for (const call of text.matchAll(/Math\.(min|max)\(/g)) {
    const other = call[1] === 'min' ? 'Math.max(' : 'Math.min('
    let depth = 1
    let end = call.index + call[0].length
    while (end < text.length && depth > 0) {
      if (text[end] === '(') depth += 1
      else if (text[end] === ')') depth -= 1
      end += 1
    }
    if (text.slice(call.index + call[0].length, end).includes(other)) found += 1
  }
  return found
}

it('finds a nested clamp split over lines or with a call before it', () => {
  expect(nestedClamps('Math.min(\n  high,\n  Math.max(low, value),\n)')).toBe(1)
  expect(nestedClamps('Math.min(limit(), Math.max(0, value))')).toBe(1)
  expect(nestedClamps('Math.min(a, b) + Math.max(c, d)')).toBe(0)
})

it('clamps numbers in src/ only through src/core/clamp.ts', () => {
  const offenders = nonTestSources('src').flatMap((file) => {
    const found = nestedClamps(readFileSync(file, 'utf8'))
    return found > (NESTED_CLAMP_ALLOWED.get(file) ?? 0) ? [`${file}: ${found}`] : []
  })
  expect(offenders).toEqual([])
})

const testSources = () =>
  listFiles('.', 'src', 'tests').filter(
    (file) =>
      /\.tsx?$/.test(file) &&
      (/\.test\.tsx?$/.test(file) || file.startsWith('tests/')) &&
      !file.startsWith('tests/ui/') &&
      !file.startsWith('tests/policy/'),
  )

const TIMER_PROMISE = /new Promise(?:<[^>]*>)?\(\s*\(?(\w+)\)?\s*=>\s*\{?\s*setTimeout\(/g

/** The top-level arguments of the call whose opening parenthesis ends at `from`, a trailing comma dropped; brackets in strings do not count. */
function callArguments(text: string, from: number): string[] {
  const args: string[] = []
  let depth = 0
  let current = ''
  let quote = ''
  let escaped = false
  for (const char of text.slice(from)) {
    if (quote) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = ''
    } else if (depth === 0 && (char === ',' || char === ')')) {
      args.push(current.trim())
      current = ''
      if (char === ')') return args.filter((arg, i) => arg !== '' || i < args.length - 1)
      continue
    } else if (`'"\``.includes(char)) quote = char
    else if ('([{'.includes(char)) depth += 1
    else if (')]}'.includes(char)) depth -= 1
    current += char
  }
  return args
}

// A sleep is a promise whose timer gets only its resolve and a delay;
// one that also passes a value, `setTimeout(resolve, 5, 'done')`, resolves to that value instead.
function handRolledSleep(text: string): boolean {
  return [...text.matchAll(TIMER_PROMISE)].some((match) => {
    const args = callArguments(text, match.index + match[0].length)
    return args.length === 2 && args[0] === match[1]
  })
}

it('tests sleep through src/core/sleep.ts, never a hand-rolled setTimeout promise', () => {
  const offenders = testSources().filter((file) => handRolledSleep(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

it('recognises a hand-rolled sleep and leaves timers that resolve to a value alone', () => {
  expect(handRolledSleep('new Promise((r) => setTimeout(r, 10))')).toBe(true)
  expect(handRolledSleep('new Promise<void>((resolve) => setTimeout(resolve, ms * 2))')).toBe(true)
  expect(handRolledSleep('new Promise((r) => setTimeout(r, Math.max(a, b)))')).toBe(true)
  expect(handRolledSleep('new Promise<void>((resolve) =>\n  setTimeout(resolve, 10),\n)')).toBe(
    true,
  )
  expect(
    handRolledSleep(
      'new Promise<void>((resolve) => setTimeout(resolve, Math.max(1, Number(delay))))',
    ),
  ).toBe(true)
  expect(handRolledSleep('new Promise((r) => setTimeout(r, 10,))')).toBe(true)
  expect(handRolledSleep("new Promise((r) => setTimeout(r, 10, 'done',))")).toBe(false)
  expect(handRolledSleep('new Promise((r) => setTimeout(() => r(1), 10))')).toBe(false)
  expect(handRolledSleep("new Promise((r) => setTimeout(r, delays[')']))")).toBe(true)
  expect(handRolledSleep("new Promise((r) => setTimeout(r, ')'.length, 'done'))")).toBe(false)
  expect(handRolledSleep("new Promise<string>((resolve) => setTimeout(resolve, 5, 'done'))")).toBe(
    false,
  )
})

it('tests settle synced devices through tests/support/sync-settle.ts', () => {
  const offenders = testSources()
    .filter((file) => file !== 'tests/support/sync-settle.ts')
    .filter((file) => /function settle\(\.\.\.devices/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})
