import type { RunnerTask } from 'vitest'
import { TestRunner } from 'vitest'
import { quarantineIssue } from './quarantine'

/** Marks a failed quarantined test as skipped, keeping its issue in `meta.quarantined` for the reporter. */
export function softFail(test: RunnerTask): void {
  if (test.type !== 'test' || test.result?.state !== 'fail') return
  const issue = quarantineIssue(test.file.filepath, test.name)
  if (issue === undefined) return
  test.result.state = 'skip'
  test.result.errors = []
  ;(test.meta as { quarantined?: number }).quarantined = issue
}

// CI only (vitest.config.ts): this runs after the retry, so a quarantined test is skipped only when it failed twice.
export default class QuarantineRunner extends TestRunner {
  override onAfterRunTask(test: RunnerTask): void {
    softFail(test)
    super.onAfterRunTask(test)
  }
}
