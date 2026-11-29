import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { fullRunPassed } from '../../scripts/ci/full-run'

type Step = { id?: string; run?: string; env?: Record<string, string> }
type Job = {
  if?: string
  name?: string
  needs?: string[]
  outputs?: Record<string, string>
  steps: Step[]
}
const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
  on: Record<string, unknown>
  jobs: Record<string, Job>
}
const diff = ci.jobs['changes']!.steps.find((step) => step.id === 'diff')?.run ?? ''

it('runs every test nightly, so what a pull request and the queue leave out still fails within a day', () => {
  expect(ci.on['schedule']).toEqual([{ cron: expect.stringMatching(/^\d+ \d+ \* \* \*$/) }])
})

it("plans a merge queue entry like its pull request, and a release pull request's entry in full", () => {
  // The base is main, so every pull request queued ahead in the same group is planned too.
  expect(diff).toContain(
    'elif [ "$EVENT" = merge_group ] && git fetch --no-tags --depth=1 origin "$QUEUE_BASE" && version=$(git diff "$QUEUE_BASE" HEAD -- package.json) && ! grep -qE \'^\\+  "version": \' <<< "$version"; then',
  )
  expect(diff).toContain(
    'git diff --no-renames --name-only "$plan_base" HEAD | sh scripts/ci/changed-code.sh',
  )
  const changes = ci.jobs['changes']!.steps.find((step) => step.id === 'diff')!
  expect(changes.env?.['QUEUE_BASE']).toBe('${{ github.event.merge_group.base_sha }}')
  expect(ci.jobs['changes']!.outputs?.['full']).toBe('${{ steps.diff.outputs.full }}')
  expect(diff.match(/echo full=true >> "\$GITHUB_OUTPUT"/g)).toHaveLength(2)
})

it('runs the macOS 15 Intel tests in full runs only', () => {
  expect(ci.jobs['mac-compat']!.if).toContain("needs.changes.outputs.full == 'true'")
})

it('marks a run that tested everything and passed, which a release requires', () => {
  const job = ci.jobs['full-run']!
  expect(job.name).toBe('Full run')
  expect(job.needs).toEqual(['changes', 'policy', 'web', 'rust'])
  expect(job.if).toBe("${{ always() && needs.changes.outputs.full == 'true' }}")
  expect(job.steps[0]!.run).toContain(
    '[ "$POLICY" = success ] && [ "$WEB" = success ] && [ "$RUST" = success ]',
  )
  for (const workflow of ['release.yml', 'app-store.yml']) {
    const text = readFileSync(`.github/workflows/${workflow}`, 'utf8')
    expect({
      workflow,
      gate: text.includes('green=$(node scripts/ci/full-run.ts "$sha")'),
    }).toEqual({
      workflow,
      gate: true,
    })
  }
})

it("counts a run as full only by its own Full run job's latest attempt", () => {
  const full = { name: 'Full run', conclusion: 'success' }
  expect(
    fullRunPassed([{ jobs: [{ name: 'web', conclusion: 'success' }] }, { jobs: [full] }]),
  ).toBe(true)
  expect(fullRunPassed([{ jobs: [{ ...full, conclusion: 'failure' }] }])).toBe(false)
  expect(fullRunPassed([{ jobs: [{ ...full, conclusion: 'skipped' }] }])).toBe(false)
  expect(fullRunPassed([])).toBe(false)
})
