import type { Reporter, TestCase } from '@playwright/test/reporter'
import { flakyAnnotation } from './flaky-annotation'

export default class FlakyPlaywrightReporter implements Reporter {
  onTestEnd(test: TestCase): void {
    if (test.outcome() !== 'flaky') return
    console.log(
      flakyAnnotation(
        'UI',
        `${test.location.file.split('/tests/').pop()} › ${test.titlePath().slice(1).join(' › ')}`,
      ),
    )
  }
}
