import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

// Rules no linter holds, as checks.
const read = (file: string) => readFileSync(file, 'utf8')
const isTest = (file: string) =>
  /(\.test\.tsx?|\.spec\.ts)$/.test(file) || file.startsWith('tests/')
const ts = listFiles('.').filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts'))
const rust = listFiles('.', 'src-tauri/src', 'src-tauri/tests').filter((f) => f.endsWith('.rs'))

function hits(files: readonly string[], pattern: RegExp): string[] {
  return files.filter((file) => pattern.test(read(file)))
}

// A flaky test goes in tests/support/quarantine.ts; a skip decided at run time gives its condition.
const DISABLED_TEST =
  /\b(?:it|test|describe)(?:\.\w+)*\.(?:only|fixme|todo)\(|\b(?:it|test|describe)(?:\.\w+)*\.skip\(\s*['"`]|\b(?:xit|xdescribe|fdescribe)\(/

it('no test is disabled, focused or left as a todo by hand', () => {
  const self = 'tests/policy/enforced-rules.test.ts'
  expect(
    hits(
      ts.filter((f) => isTest(f) && f !== self),
      DISABLED_TEST,
    ),
  ).toEqual([])
  expect(DISABLED_TEST.test("it.skip('later', () => {})")).toBe(true)
  expect(DISABLED_TEST.test('test.only(')).toBe(true)
  expect(DISABLED_TEST.test("test.concurrent.skip('later', () => {})")).toBe(true)
  expect(DISABLED_TEST.test("it.each(cases)('adds %i', () => {})")).toBe(false)
  expect(DISABLED_TEST.test("test.skip(process.platform !== 'darwin', 'why')")).toBe(false)
})

it('every ignored Rust test says why', () => {
  expect(hits(rust, /#\[ignore\]/)).toEqual([])
})

// A message opens with its code, or with a placeholder that the code fills.
function uncodedLogs(source: string): string[] {
  const call = /log::(?:warn|error)!\(\s*("(?:[^"\\]|\\.)*"|[^,)]+)/g
  return [...source.matchAll(call)]
    .map((m) => m[1] ?? '')
    .filter((first) => !/^"(?:[EW]_[A-Z0-9_]+|\{(?!\{))/.test(first))
}

it('every warning and error the Rust shell logs starts with a code', () => {
  expect(
    rust.flatMap((file) => uncodedLogs(read(file)).map((first) => `${file}: ${first}`)),
  ).toEqual([])
  expect(uncodedLogs('log::warn!("{{uncoded}}")')).toEqual(['"{{uncoded}}"'])
  expect(uncodedLogs('log::error!("lost the note")')).toEqual(['"lost the note"'])
  expect(
    uncodedLogs('log::warn!("E_SYNC_PUSH {id}"); log::error!("{code} {id}", code = CODE)'),
  ).toEqual([])
})

it('unsafe Rust is allowed only where the native modules are declared', () => {
  expect(hits(rust, /allow\s*\(\s*unsafe_code\s*\)/)).toEqual(['src-tauri/src/native/mod.rs'])
})

// Markup these files write is Devot's own icon or diagram output, never note text.
const HTML_STRING_WRITERS = [
  'src/renderer/src/diagram-engines/markmap.ts',
  'src/renderer/src/diagram-engines/plantuml.ts',
  'src/renderer/src/icons/Icon.tsx',
]

it('the UI and the core build DOM with DOM APIs, never from an HTML string', () => {
  const code = ts.filter((f) => /^src\/(core|renderer)\//.test(f) && !isTest(f))
  const writes = /\.(?:innerHTML|outerHTML)\s*=[^=]|insertAdjacentHTML\(|dangerouslySetInnerHTML/
  expect(hits(code, writes)).toEqual(HTML_STRING_WRITERS)
})

it('the MCP bridge keeps stdout for MCP messages and never opens a TCP socket', () => {
  const bridge = rust.filter((f) => f.startsWith('src-tauri/src/mcp_bridge/'))
  expect(bridge.length).toBeGreaterThan(0)
  expect(hits(bridge, /\b(?:println|print|dbg)!|\bTcp(?:Stream|Listener)\b/)).toEqual([])
})

it('the local HTTP API listens on the loopback address only', () => {
  const server = read('src-tauri/src/http_api/server.rs')
  const binds = [...server.matchAll(/TcpListener::bind\(([^\n]*)/g)].map((m) => m[1] ?? '')
  expect(binds.length).toBeGreaterThan(0)
  expect(binds.filter((bind) => !bind.includes('Ipv4Addr::LOCALHOST'))).toEqual([])
})

it('undo is the editor history: no Yjs undo manager', () => {
  expect(
    hits(
      ts.filter((f) => f.startsWith('src/') && !isTest(f)),
      /\bUndoManager\b/,
    ),
  ).toEqual([])
})

it('every app page sends no referrer', () => {
  const pages = listFiles('.', 'src/renderer').filter((f) => /^src\/renderer\/[^/]+\.html$/.test(f))
  expect(pages.length).toBeGreaterThan(0)
  expect(
    pages.filter((f) => !read(f).includes('<meta name="referrer" content="no-referrer"')),
  ).toEqual([])
})

it('a frame in the app never gets its embedder origin back', () => {
  const ui = ts.filter((f) => f.startsWith('src/renderer/') && !isTest(f))
  expect(hits(ui, /sandbox[^\n]*allow-same-origin/)).toEqual([])
  expect(read('src/renderer/src/htmlPage/HtmlPage.tsx')).toMatch(/sandbox="allow-scripts"\n/)
})

it('the web clipper asks for the active tab, scripting, local storage and loopback hosts only', () => {
  const manifest = JSON.parse(read('clipper/manifest.json')) as Record<string, unknown>
  expect(manifest['permissions']).toEqual(['activeTab', 'scripting', 'storage'])
  expect(manifest['host_permissions']).toEqual(['http://127.0.0.1/*', 'http://localhost/*'])
  expect(manifest['optional_permissions']).toBeUndefined()
  const code = ts.filter((f) => f.startsWith('clipper/') && !isTest(f))
  expect(hits(code, /storage\.sync\b/)).toEqual([])
})
