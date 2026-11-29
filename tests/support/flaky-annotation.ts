// A test that failed and then passed on CI's retry is listed as a "Flaky" warning annotation, which
// the flaky tracker turns into an issue (scripts/ci/flaky-tracker.ts, docs/specs/quality.md).

/** The workflow command that annotates one flaky test; newlines would end the command early. */
export function flakyAnnotation(kind: string, test: string): string {
  return `::warning title=Flaky ${kind} test::${test.replace(/\s*\n\s*/g, ' ')}`
}
