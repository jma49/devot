// Tests known to be flaky, each with its `flaky` issue. On CI a listed test that fails even on its
// retry is reported as skipped with a warning instead of failing the job (docs/specs/quality.md,
// Flaky tests). Remove an entry in the change that fixes its cause.

export type QuarantinedTest = {
  /** The test file, from the repository root. */
  readonly file: string
  /** The test's own title, without its suites. */
  readonly test: string
  readonly issue: number
}

export const QUARANTINE: readonly QuarantinedTest[] = [
  {
    file: 'tests/core/search.bench.test.ts',
    test: 'saves an edited note into the indexes in under 10 ms',
    issue: 1184,
  },
  {
    file: 'tests/core/links.bench.test.ts',
    test: 'reads the links of a body in time linear in its length',
    issue: 1129,
  },
  {
    file: 'tests/ui/attachments.spec.ts',
    test: 'an image whose note was left during the upload is linked in that note',
    issue: 1178,
  },
]

/** The issue of the quarantined test at `file` (absolute or from the root) titled `test`, if it is one. */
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
