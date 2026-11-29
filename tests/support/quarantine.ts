// docs/specs/quality.md, Flaky tests. A time budget or growth check never goes here: a skip would hide
// the regression it guards, so a flaky one is fixed in the measurement instead.

export type QuarantinedTest = {
  /** The test file, from the repository root. */
  readonly file: string
  /** The test's suites and title, joined by ` > `, so a same-named test in another suite is not matched. */
  readonly test: string
  readonly issue: number
}

export const QUARANTINE: readonly QuarantinedTest[] = [
  {
    file: 'tests/ui/attachments.spec.ts',
    test: 'an image whose note was left during the upload is linked in that note',
    issue: 1178,
  },
]

/** The issue of the quarantined test at `file` (absolute or from the root) whose suites and title are `test`, if it is one. */
export function quarantineIssue(
  file: string,
  test: string,
  list: readonly QuarantinedTest[] = QUARANTINE,
): number | undefined {
  const path = file.replaceAll('\\', '/')
  return list.find(
    (entry) => entry.test === test && (path === entry.file || path.endsWith(`/${entry.file}`)),
  )?.issue
}
