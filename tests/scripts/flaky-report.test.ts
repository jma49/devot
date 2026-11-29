import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { sightings } from '../../scripts/ci/flaky-tracker'
import { flakyAnnotation } from '../support/flaky-annotation'

const read = (path: string) => readFileSync(path, 'utf8')

it('CI runs a failed test once more and reports one that passes then as flaky, every suite alike', () => {
  // A flaky test must not hold the merge queue; its sightings still rank it for a fix (docs/specs/quality.md, Flaky tests).
  expect(read('vitest.config.ts')).toContain('retry: ci ? 1 : 0')
  expect(read('vitest.config.ts')).toContain("'./tests/support/flaky-vitest-reporter.ts'")
  expect(read('vitest.config.ts')).toContain(
    "...(ci ? { runner: './tests/support/quarantine-runner.ts' } : {})",
  )
  expect(read('playwright.config.ts')).toContain("retries: process.env['CI'] ? 1 : 0")
  expect(read('playwright.config.ts')).toContain("'./tests/support/flaky-playwright-reporter.ts'")
  expect(read('scripts/ci/devot-screens-tests.sh')).toContain(
    '[ "$status" -eq 0 ] || tail -n 80 "$log"',
  )
  for (const script of ['iphone-ui-tests.sh', 'devot-screens-tests.sh', 'devot-store-tests.sh']) {
    const text = read(`scripts/ci/${script}`)
    expect({ script, retry: text.includes('-retry-tests-on-failure -test-iterations 2') }).toEqual({
      script,
      retry: true,
    })
    expect({ script, reports: text.includes('passed on retry') }).toEqual({ script, reports: true })
  }
})

it('annotates a flaky Vitest or UI test the way the flaky tracker reads it, on one line', () => {
  const line = flakyAnnotation('UI', 'ui/notes.spec.ts › a note\n  opens')
  expect(line).toBe('::warning title=Flaky UI test::ui/notes.spec.ts › a note opens')
  expect(flakyAnnotation('Vitest', 'a > 100%0A done')).toBe(
    '::warning title=Flaky Vitest test::a > 100%250A done',
  )
  const [, title, message] = /^::warning title=([^:]+)::(.*)$/.exec(line)!
  expect(
    sightings('UI (webkit, 1/14)', [
      { annotation_level: 'warning', title: title!, message: message! },
    ]),
  ).toEqual([
    { test: 'ui/notes.spec.ts › a note opens', kind: 'Flaky UI test', job: 'UI (webkit, 1/14)' },
  ])
})

it("scales every wait of the iPhone UI test by CI's factor, so a loaded runner does not fail it", () => {
  // The waits are sized on an idle simulator (Tests/Waits.swift); a bare number would not stretch.
  const dir = 'src-tauri/apple/DevotUITests/Tests'
  const bare = readdirSync(dir)
    .filter((file) => file.endsWith('.swift') && file !== 'Waits.swift')
    .flatMap((file) =>
      read(`${dir}/${file}`)
        .split('\n')
        .map((line, i) => ({ at: `${file}:${i + 1}`, line }))
        .filter(({ line }) => /timeout: \d/.test(line) && !/waitUntil\(/.test(line)),
    )
    .map(({ at }) => at)
  expect(bare).toEqual([])
  expect(read(`${dir}/Waits.swift`)).toContain(
    'ProcessInfo.processInfo.environment["DEVOT_UI_WAIT_SCALE"]',
  )
  expect(read('scripts/ci/iphone-ui-tests.sh')).toContain(
    'export TEST_RUNNER_DEVOT_UI_WAIT_SCALE="${DEVOT_UI_WAIT_SCALE:-1}"',
  )
  const ci = parse(read('.github/workflows/ci.yml')) as {
    jobs: Record<string, { env?: Record<string, string> }>
  }
  expect(ci.jobs['iphone-ui']!.env?.['DEVOT_UI_WAIT_SCALE']).toBe('3')
})
