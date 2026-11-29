import type { FullResult, Reporter, TestCase } from '@playwright/test/reporter'
import { flakyAnnotation, quarantineAnnotation } from './flaky-annotation'
import { quarantineIssue } from './quarantine'

const nameOf = (test: TestCase) =>
  `${test.location.file.split('/tests/').pop()} › ${test.titlePath().slice(1).join(' › ')}`

export default class FlakyPlaywrightReporter implements Reporter {
  private failedOutsideQuarantine = false
  private quarantinedFailures = 0

  onTestEnd(test: TestCase): void {
    const outcome = test.outcome()
    if (outcome === 'flaky') console.log(flakyAnnotation('UI', nameOf(test)))
    if (outcome !== 'unexpected') return
    const issue = quarantineIssue(test.location.file, test.title)
    if (issue === undefined) {
      this.failedOutsideQuarantine = true
      return
    }
    this.quarantinedFailures++
    console.log(quarantineAnnotation('UI', nameOf(test), issue))
  }

  onError(): void {
    this.failedOutsideQuarantine = true
  }

  /** A run whose only failures are quarantined tests passes (docs/specs/quality.md, Flaky tests). */
  async onEnd(result: FullResult): Promise<{ status: FullResult['status'] } | undefined> {
    const onlyQuarantined =
      result.status === 'failed' && this.quarantinedFailures > 0 && !this.failedOutsideQuarantine
    return onlyQuarantined ? { status: 'passed' } : undefined
  }
}
