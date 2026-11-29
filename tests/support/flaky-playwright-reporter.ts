import type { FullResult, Reporter, TestCase } from '@playwright/test/reporter'
import { flakyAnnotation, quarantineAnnotation } from './flaky-annotation'
import { quarantineIssue } from './quarantine'

const nameOf = (test: TestCase) =>
  `${test.location.file.split('/tests/').pop()} › ${test.titlePath().slice(1).join(' › ')}`

export default class FlakyPlaywrightReporter implements Reporter {
  // onTestEnd runs after every attempt, so only the outcomes left at the end decide the run.
  private readonly tests = new Set<TestCase>()
  private failedOutsideTests = false

  onTestEnd(test: TestCase): void {
    this.tests.add(test)
  }

  onError(): void {
    this.failedOutsideTests = true
  }

  /** A run whose only failures are quarantined tests passes (docs/specs/quality.md, Flaky tests). */
  async onEnd(result: FullResult): Promise<{ status: FullResult['status'] } | undefined> {
    let failedOutsideQuarantine = this.failedOutsideTests
    let quarantined = 0
    for (const test of this.tests) {
      const outcome = test.outcome()
      if (outcome === 'flaky') console.log(flakyAnnotation('UI', nameOf(test)))
      if (outcome !== 'unexpected') continue
      const issue = quarantineIssue(test.location.file, test.title)
      if (issue === undefined) failedOutsideQuarantine = true
      else {
        quarantined++
        console.log(quarantineAnnotation('UI', nameOf(test), issue))
      }
    }
    const onlyQuarantined =
      result.status === 'failed' && quarantined > 0 && !failedOutsideQuarantine
    return onlyQuarantined ? { status: 'passed' } : undefined
  }
}
