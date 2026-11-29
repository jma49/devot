import { existsSync, readFileSync } from 'node:fs'
import type { FullResult, TestCase } from '@playwright/test/reporter'
import type { RunnerTask } from 'vitest'
import { describe, expect, it, vi } from 'vitest'
import FlakyPlaywrightReporter from '../support/flaky-playwright-reporter'
import { quarantineAnnotation } from '../support/flaky-annotation'
import { QUARANTINE, quarantineIssue } from '../support/quarantine'
import { softFail } from '../support/quarantine-runner'

const entry = { file: 'tests/ui/a.spec.ts', test: 'opens a note', issue: 7 }

describe('the quarantine list', () => {
  it('matches a test by its file, absolute or from the root, and its suites and title', () => {
    expect(quarantineIssue('tests/ui/a.spec.ts', 'opens a note', [entry])).toBe(7)
    expect(quarantineIssue('/repo/tests/ui/a.spec.ts', 'opens a note', [entry])).toBe(7)
    expect(quarantineIssue('/repo/tests/ui/xa.spec.ts', 'opens a note', [entry])).toBeUndefined()
    expect(quarantineIssue('tests/ui/a.spec.ts', 'opens a note twice', [entry])).toBeUndefined()
    expect(
      quarantineIssue('tests/ui/a.spec.ts', 'in the Trash > opens a note', [entry]),
    ).toBeUndefined()
  })

  it('never holds a time budget or growth check, whose skip would hide a slowdown', () => {
    expect(QUARANTINE.filter((e) => /\.bench\.test\.ts$/.test(e.file))).toEqual([])
    const timed = QUARANTINE.filter((e) =>
      /expectWithinBudget|expectLinearGrowth/.test(readFileSync(e.file, 'utf8')),
    )
    expect(timed).toEqual([])
  })

  it('names files that exist, each test once', () => {
    expect(QUARANTINE.filter((e) => !existsSync(e.file))).toEqual([])
    const keys = QUARANTINE.map((e) => `${e.file} ${e.test}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('reports a quarantined failure as skipped with its issue, on one line', () => {
    expect(quarantineAnnotation('UI', 'a.spec.ts › opens\n a note', 7)).toBe(
      '::warning title=Quarantined UI test failed::a.spec.ts › opens a note (skipped, #7)',
    )
  })

  it("keeps the first line of the failure's message, without colours, so each sighting says why", () => {
    const reason = '\u001b[31mexpected 2 to be 3\u001b[39m\r\n    at a.spec.ts:4'
    expect(quarantineAnnotation('Vitest', 'a > b', 7, reason)).toBe(
      '::warning title=Quarantined Vitest test failed::a > b (skipped, #7): expected 2 to be 3',
    )
    expect(quarantineAnnotation('Vitest', 'a > b', 7, 'x'.repeat(500))).toHaveLength(
      '::warning title=Quarantined Vitest test failed::a > b (skipped, #7): '.length + 200,
    )
  })
})

describe('Vitest on CI', () => {
  const task = (file: string, state: 'pass' | 'fail') =>
    ({
      type: 'test',
      name: QUARANTINE[0]!.test.split(' > ').at(-1),
      fullTestName: QUARANTINE[0]!.test,
      file: { filepath: `/repo/${file}` },
      meta: {},
      result: { state, errors: [{ message: 'over budget' }] },
    }) as unknown as RunnerTask

  it('skips a quarantined test that failed and leaves every other result alone', () => {
    const failed = task(QUARANTINE[0]!.file, 'fail')
    softFail(failed)
    expect(failed.result).toMatchObject({ state: 'skip', errors: [] })
    expect(failed.meta).toEqual({ quarantined: QUARANTINE[0]!.issue, reason: 'over budget' })

    const other = task('tests/core/other.test.ts', 'fail')
    softFail(other)
    expect(other.result?.state).toBe('fail')

    const passed = task(QUARANTINE[0]!.file, 'pass')
    softFail(passed)
    expect(passed.result?.state).toBe('pass')
  })
})

describe('Playwright on CI', () => {
  const ui = QUARANTINE.find((e) => e.file.endsWith('.spec.ts'))!
  type Outcome = ReturnType<TestCase['outcome']>
  const test = (file: string, title: string, outcome: Outcome) => {
    const made = {
      title,
      location: { file: `/repo/${file}` },
      titlePath: () => ['', 'webkit', file, ...title.split(' > ')],
      results: [{ error: { message: 'timed out' } }],
      outcome: () => outcome,
      settle: (final: Outcome) => (outcome = final),
    }
    return made as unknown as TestCase & { settle(final: Outcome): void }
  }
  const quarantined = test(ui.file, ui.test, 'unexpected')
  const other = test('tests/ui/b.spec.ts', 'b', 'unexpected')
  const passed = test('tests/ui/b.spec.ts', 'b', 'expected')

  const run = (tests: TestCase[], error = false) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const reporter = new FlakyPlaywrightReporter()
    for (const t of tests) reporter.onTestEnd(t)
    if (error) reporter.onError()
    return reporter.onEnd({ status: 'failed' } as FullResult)
  }

  it('passes a run whose only failures are quarantined tests', async () => {
    expect(await run([quarantined, passed])).toEqual({ status: 'passed' })
  })

  it('keeps a run failed by any other test or by an error outside a test', async () => {
    expect(await run([quarantined, other])).toBeUndefined()
    expect(await run([quarantined], true)).toBeUndefined()
    expect(await run([other])).toBeUndefined()
  })

  it('judges each test by its outcome after the retry, not after its first attempt', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const reporter = new FlakyPlaywrightReporter()
    const retried = test('tests/ui/c.spec.ts', 'c', 'unexpected')
    reporter.onTestEnd(retried)
    reporter.onTestEnd(test(ui.file, ui.test, 'unexpected'))
    retried.settle('flaky')
    reporter.onTestEnd(retried)
    expect(await reporter.onEnd({ status: 'failed' } as FullResult)).toEqual({ status: 'passed' })
  })
})
