import { relative } from 'node:path'
import type { Reporter, TestCase } from 'vitest/node'
import { flakyAnnotation, quarantineAnnotation } from './flaky-annotation'

export default class FlakyVitestReporter implements Reporter {
  onTestCaseResult(test: TestCase): void {
    const name = `${relative(process.cwd(), test.module.moduleId)} > ${test.fullName}`
    const { quarantined } = test.meta() as { quarantined?: number }
    if (quarantined !== undefined) console.log(quarantineAnnotation('Vitest', name, quarantined))
    else if (test.diagnostic()?.flaky) console.log(flakyAnnotation('Vitest', name))
  }
}
