import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

const DIRECT_GIT = /(?:execFileSync|spawnSync|execSync)\(\s*'git'/

const ALLOWED = ['scripts/git-files.ts', 'tests/policy/git-environment.test.ts']

it('lists files through scripts/git-files.ts, which drops the environment git hooks set', () => {
  const direct = listFiles('.', 'scripts', 'tests')
    .filter((file) => /\.(ts|mjs|js)$/.test(file) && !ALLOWED.includes(file))
    .filter((file) => {
      const text = readFileSync(file, 'utf8')
      return text.includes("'ls-files'") && DIRECT_GIT.test(text)
    })
  expect(direct).toEqual([])
})
