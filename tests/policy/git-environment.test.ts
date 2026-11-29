import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

// A git spawn whose subcommand is ls-files: as an argument list, `execFileSync('git', ['-c', 'x=y', 'ls-files'])`,
// or as a command string, `execSync('git -C repo ls-files')`. Options before it may take one value.
const Q = `['"\`]`
const ARGS = `${Q}\\s*,\\s*\\[\\s*(?:${Q}-[^'"\`]*${Q}\\s*,\\s*(?:${Q}[^-'"\`][^'"\`]*${Q}\\s*,\\s*)?)*${Q}ls-files${Q}`
const COMMAND = `(?:\\s+-\\S+(?:\\s+[^\\s-]\\S*)?)*\\s+ls-files\\b`
const DIRECT_LISTING = new RegExp(
  `\\b(?:execFileSync|execFile|spawnSync|spawn|execSync|exec)\\(\\s*${Q}git(?:${ARGS}|${COMMAND})`,
)

const ALLOWED = ['scripts/git-files.ts', 'tests/policy/git-environment.test.ts']

it('lists files through scripts/git-files.ts, which drops the environment git hooks set', () => {
  const direct = listFiles('.', 'scripts', 'tests')
    .filter((file) => /\.(ts|mjs|js)$/.test(file) && !ALLOWED.includes(file))
    .filter((file) => DIRECT_LISTING.test(readFileSync(file, 'utf8')))
  expect(direct).toEqual([])
})

it('recognises both ways of spawning a git listing', () => {
  expect(DIRECT_LISTING.test("execFileSync('git', ['ls-files', '-z'])")).toBe(true)
  expect(DIRECT_LISTING.test("execSync('git ls-files', { cwd })")).toBe(true)
  expect(DIRECT_LISTING.test("execFile('git', ['ls-files'], done)")).toBe(true)
  expect(DIRECT_LISTING.test("execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files'])")).toBe(
    true,
  )
  expect(DIRECT_LISTING.test("execSync('git -C repo ls-files -z')")).toBe(true)
  expect(DIRECT_LISTING.test("execFileSync('git', ['rev-parse', 'HEAD'])")).toBe(false)
  expect(DIRECT_LISTING.test("execSync('git grep ls-files')")).toBe(false)
  expect(DIRECT_LISTING.test("execFileSync('git', ['grep', 'ls-files'])")).toBe(false)
})
