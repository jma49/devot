// A test that failed and then passed on CI's retry is listed as a "Flaky" warning annotation, which
// the flaky tracker turns into an issue (scripts/ci/flaky-tracker.ts, docs/specs/quality.md).

/** The workflow command that annotates one flaky test, its name on one line and `%` escaped. */
export function flakyAnnotation(kind: string, test: string): string {
  const name = test.replace(/\s*[\r\n]+\s*/g, ' ').replaceAll('%', '%25')
  return `::warning title=Flaky ${kind} test::${name}`
}
