import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { staleRuns } from '../../scripts/ci/queue-prune'

type Job = { if?: string; permissions?: Record<string, string>; steps: { run?: string }[] }
const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Job> }

const live = new Set(['gh-readonly-queue/main/pr-2-bbb'])

it('cancels only merge queue runs whose queue branch is gone', () => {
  const runs = [
    { id: 1, head_branch: 'gh-readonly-queue/main/pr-1-aaa' },
    { id: 2, head_branch: 'gh-readonly-queue/main/pr-2-bbb' },
    { id: 3, head_branch: 'feature' },
    { id: 4, head_branch: null },
  ]
  expect(staleRuns(runs, live, 99)).toEqual([1])
})

it('never cancels the run that is pruning', () => {
  expect(staleRuns([{ id: 7, head_branch: 'gh-readonly-queue/main/pr-1-aaa' }], live, 7)).toEqual(
    [],
  )
})

it('prunes from every merge queue run, with leave to cancel runs', () => {
  const job = ci.jobs['queue-prune']!
  expect(job.if).toContain("github.event_name == 'merge_group'")
  expect(job.permissions).toEqual({ actions: 'write' })
  expect(job.steps.some((step) => step.run === 'node scripts/ci/queue-prune.ts')).toBe(true)
})
