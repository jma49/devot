import type { RunnerTask } from 'vitest'
import { TestRunner } from 'vitest'
import { quarantineIssue } from './quarantine'

export type QuarantineMeta = { quarantined?: number; reason?: string | undefined }

/** Marks a failed quarantined test as skipped, keeping its issue and first error in its meta for the reporter. */
export function softFail(test: RunnerTask): void {
  if (test.type !== 'test' || test.result?.state !== 'fail') return
  const issue = quarantineIssue(test.file.filepath, test.fullTestName ?? test.name)
  if (issue === undefined) return
  const meta = test.meta as QuarantineMeta
  meta.quarantined = issue
  meta.reason = test.result.errors?.[0]?.message
  test.result.state = 'skip'
  test.result.errors = []
}

// CI only (vitest.config.ts): this runs after the retry, so a quarantined test is skipped only when it failed twice.
export default class QuarantineRunner extends TestRunner {
  override onAfterRunTask(test: RunnerTask): void {
    softFail(test)
    super.onAfterRunTask(test)
  }
}
