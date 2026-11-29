import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

it('calls the GitHub REST API from scripts only through scripts/ci/github.ts', () => {
  const offenders = listFiles('.', 'scripts')
    .filter((file) => file.endsWith('.ts') && file !== 'scripts/ci/github.ts')
    .filter((file) => readFileSync(file, 'utf8').includes('https://api.github.com'))
  expect(offenders).toEqual([])
})
