import { stripVTControlCharacters } from 'node:util'

// The flaky tracker files "Flaky" annotations as issues (scripts/ci/flaky-tracker.ts); a quarantined
// test already has its issue, so its title is one the tracker does not file.

const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ').replaceAll('%', '%25')

const REASON_LENGTH = 200

const firstLine = (text: string) =>
  (stripVTControlCharacters(text).trim().split(/\r?\n/)[0] ?? '').trim().slice(0, REASON_LENGTH)

/** The workflow command that annotates one flaky test, its name on one line and `%` escaped. */
export function flakyAnnotation(kind: string, test: string): string {
  return `::warning title=Flaky ${kind} test::${oneLine(test)}`
}

/** The workflow command that reports a quarantined test's failure as skipped, with its issue and why it failed. */
export function quarantineAnnotation(
  kind: string,
  test: string,
  issue: number,
  reason?: string,
): string {
  const why = reason ? `: ${oneLine(firstLine(reason))}` : ''
  return `::warning title=Quarantined ${kind} test failed::${oneLine(test)} (skipped, #${issue})${why}`
}
