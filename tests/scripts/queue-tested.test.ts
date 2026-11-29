import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { gatesPassed, testedRun, touchesCacheInputs } from '../../scripts/ci/queue-tested'

type Step = { id?: string; run?: string; uses?: string; with?: Record<string, string> }
type Job = { if?: string; needs?: string[]; outputs?: Record<string, string>; steps: Step[] }
const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Job> }

const passed = [
  { name: 'policy', conclusion: 'success' },
  { name: 'web', conclusion: 'success' },
  { name: 'rust', conclusion: 'success' },
]

it('counts a merge queue run as testing the commit only when every required gate passed', () => {
  expect(gatesPassed(passed)).toBe(true)
  expect(gatesPassed(passed.slice(0, 2))).toBe(false)
  expect(gatesPassed([...passed.slice(0, 2), { name: 'rust', conclusion: null }])).toBe(false)
  expect(gatesPassed([...passed.slice(0, 2), { name: 'rust', conclusion: 'failure' }])).toBe(false)
})

it('takes the newest merge queue run of this commit whose gates passed', () => {
  const runs = [
    { id: 3, jobs: [{ name: 'policy', conclusion: 'failure' }] },
    { id: 2, jobs: passed },
    { id: 1, jobs: passed },
  ]
  expect(testedRun(runs)).toBe(2)
  expect(testedRun([runs[0]!])).toBeUndefined()
  expect(testedRun([])).toBeUndefined()
})

it('lets main rebuild when a change could alter a cache key, so main saves the new caches', () => {
  // Only main saves the caches every run restores; a merge queue run's caches stay on its own ref.
  expect(touchesCacheInputs(['src/core/notes.ts', 'docs/specs/quality.md'])).toBe(false)
  for (const file of [
    'src-tauri/Cargo.toml',
    'src-tauri/Cargo.lock',
    'src-tauri/.cargo/config.toml',
    'src-tauri/rust-toolchain.toml',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    '.github/workflows/ci.yml',
    'scripts/ci/xcode.sh',
  ])
    expect({ file, touches: touchesCacheInputs([file]) }).toEqual({ file, touches: true })
})

it('skips the tests on a main push the merge queue already passed, and still records durations', () => {
  const diff = ci.jobs['changes']!.steps.find((step) => step.id === 'diff')?.run ?? ''
  expect(ci.jobs['changes']!.outputs?.['queue_run']).toBe('${{ steps.diff.outputs.queue_run }}')
  expect(diff).toContain('| node scripts/ci/queue-tested.ts)')
  expect(diff).toContain('echo "queue_run=$queue_run" >> "$GITHUB_OUTPUT"')
  expect(diff).toContain(
    "printf 'web=false\\nrust=false\\ndocs_only=true\\niphone_ui=false\\nscreens=false\\nstorekit=false\\n'",
  )
  const plan = ci.jobs['unit-plan']!.steps.find((step) => step.id === 'plan')?.run ?? ''
  expect(plan).toContain('[ -n "$QUEUE_RUN" ]')
  expect(plan).toContain('echo unit=false >> "$GITHUB_OUTPUT"')
  const timings = ci.jobs['unit-timings']!
  expect(timings.needs).toContain('changes')
  const downloads = timings.steps.filter((step) =>
    step.uses?.startsWith('actions/download-artifact'),
  )
  expect(downloads).toHaveLength(2)
  for (const step of downloads)
    expect(step.with?.['run-id']).toBe('${{ needs.changes.outputs.queue_run || github.run_id }}')
  expect(ci.jobs['cache-prune']!.if).toContain("needs.changes.outputs.queue_run != ''")
})
