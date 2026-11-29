import { relative } from 'node:path'
import type { Reporter, TestCase } from 'vitest/node'
import { flakyAnnotation } from './flaky-annotation'

export default class FlakyVitestReporter implements Reporter {
  onTestCaseResult(test: TestCase): void {
    if (!test.diagnostic()?.flaky) return
    const file = relative(process.cwd(), test.module.moduleId)
    console.log(flakyAnnotation('Vitest', `${file} > ${test.fullName}`))
  }
}
