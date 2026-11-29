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
    'elif [ "$EVENT" = merge_group ] && git fetch --no-tags --depth=1 origin "$QUEUE_BASE" && release=$(git diff --name-only "$QUEUE_BASE" HEAD -- release-version) && [ -z "$release" ]; then',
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

it("counts a run as full only by its own Full run job's latest attempt, in a run of main's ci.yml", () => {
  const full = { name: 'Full run', conclusion: 'success' }
  const main = { event: 'push', head_branch: 'main', path: '.github/workflows/ci.yml' }
  expect(
    fullRunPassed([
      { ...main, jobs: [{ name: 'web', conclusion: 'success' }] },
      { ...main, jobs: [full] },
    ]),
  ).toBe(true)
  expect(fullRunPassed([{ ...main, jobs: [{ ...full, conclusion: 'failure' }] }])).toBe(false)
  expect(fullRunPassed([{ ...main, jobs: [{ ...full, conclusion: 'skipped' }] }])).toBe(false)
  expect(fullRunPassed([])).toBe(false)
  // A pull request's run, or one from another branch, runs a workflow file that branch chose.
  for (const run of [
    { event: 'pull_request', head_branch: 'main' },
    { event: 'workflow_dispatch', head_branch: 'topic' },
    { event: 'merge_group', head_branch: 'gh-readonly-queue/other/pr-1-abc' },
    { event: 'push', head_branch: 'main', path: '.github/workflows/other.yml' },
  ])
    expect(fullRunPassed([{ ...main, ...run, jobs: [full] }])).toBe(false)
  for (const run of [
    { event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-1-abc' },
    { event: 'schedule', head_branch: 'main' },
    { event: 'workflow_dispatch', head_branch: 'main' },
  ])
    expect(fullRunPassed([{ ...main, ...run, jobs: [full] }])).toBe(true)
})
