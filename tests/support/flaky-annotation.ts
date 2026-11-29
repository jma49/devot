// A test that failed and then passed on CI's retry is listed as a "Flaky" warning annotation, which
// the flaky tracker turns into an issue (scripts/ci/flaky-tracker.ts, docs/specs/quality.md).

// A quarantined test (tests/support/quarantine.ts) that failed even on its retry already has its issue,
// so its title is one the tracker does not file.

const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ').replaceAll('%', '%25')

/** The workflow command that annotates one flaky test, its name on one line and `%` escaped. */
export function flakyAnnotation(kind: string, test: string): string {
  return `::warning title=Flaky ${kind} test::${oneLine(test)}`
}

/** The workflow command that reports a quarantined test's failure as skipped, with its issue. */
export function quarantineAnnotation(kind: string, test: string, issue: number): string {
  return `::warning title=Quarantined ${kind} test failed::${oneLine(test)} (skipped, #${issue})`
}
