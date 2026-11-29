import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

// Covers the argument-list form, `execFileSync('git', ['ls-files'])`, and the command-string form, `execSync('git ls-files')`.
const DIRECT_LISTING =
  /\b(?:execFileSync|spawnSync|spawn|execSync|exec)\(\s*['"`]git(?:['"`][^)]*['"`]ls-files|\s[^'"`]*\bls-files)/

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
  expect(DIRECT_LISTING.test("execFileSync('git', ['rev-parse', 'HEAD'])")).toBe(false)
})
