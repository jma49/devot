import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

const files = listFiles('.')
const topLevel = new Set(files.map((file) => file.split('/')[0]))
const docs = files.filter((file) => file.endsWith('.md'))

// Docs name Rust files from `src-tauri` or `src-tauri/src`, and a folder's own files from beside it.
function resolves(doc: string, ref: string): boolean {
  return [ref, join(dirname(doc), ref), join('src-tauri', ref), join('src-tauri/src', ref)].some(
    (path) => existsSync(path),
  )
}

function deadPaths(doc: string): string[] {
  const refs = [...readFileSync(doc, 'utf8').matchAll(/`([\w.-]+(?:\/[\w.@-]+)+\/?)`/g)].map(
    (m) => m[1] ?? '',
  )
  return refs.filter(
    (ref) =>
      topLevel.has(ref.split('/')[0] ?? '') && !ref.includes('/target/') && !resolves(doc, ref),
  )
}

it('finds the docs', () => {
  expect(docs).toContain('docs/development.md')
})

it.each(docs)('%s names only paths that exist', (doc) => {
  expect(deadPaths(doc)).toEqual([])
})

// A migration is never edited once shipped, so it keeps the paths of its day.
const sources = files.filter(
  (file) =>
    /\.(?:ts|tsx|js|mjs|css|html|rs|swift|sh|yml|yaml|json|toml|md|txt)$/.test(file) &&
    file !== 'pnpm-lock.yaml',
)

// Paths the tests of path rules make up.
const MADE_UP = new Set([
  'docs/foo.md',
  'docs/gone.md',
  'docs/gone/never.md',
  'docs/notes.md',
  'docs/removed.md',
  'docs/zh-Hans/readme.md',
])

function missingDocs(text: string): string[] {
  const named = text.match(/(?<![\w./-])(?:docs|design)\/[\w./-]*\.md\b/g)
  return [...new Set(named ?? [])].filter((path) => !existsSync(path))
}

it('no file points at a document that does not exist, or at a decision record', () => {
  const dead = sources.flatMap((file) => {
    const text = readFileSync(file, 'utf8')
    const cites = /\bADRs? \d{4}\b/.test(text) ? ['a numbered decision record'] : []
    return [...missingDocs(text).filter((path) => !MADE_UP.has(path)), ...cites].map(
      (ref) => `${file}: ${ref}`,
    )
  })
  expect(dead).toEqual([])
  expect(missingDocs('see docs/gone/never.md and README.md')).toEqual(['docs/gone/never.md'])
})
