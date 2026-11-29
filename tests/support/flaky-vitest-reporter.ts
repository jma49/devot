import { relative } from 'node:path'
import type { Reporter, TestCase } from 'vitest/node'
import { flakyAnnotation, quarantineAnnotation } from './flaky-annotation'
import type { QuarantineMeta } from './quarantine-runner'

export default class FlakyVitestReporter implements Reporter {
  onTestCaseResult(test: TestCase): void {
    const name = `${relative(process.cwd(), test.module.moduleId)} > ${test.fullName}`
    const { quarantined, reason } = test.meta() as QuarantineMeta
    if (quarantined !== undefined)
      console.log(quarantineAnnotation('Vitest', name, quarantined, reason))
    else if (test.diagnostic()?.flaky) console.log(flakyAnnotation('Vitest', name))
  }
}
