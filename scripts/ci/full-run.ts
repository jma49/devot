import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { github, repoPath, runJobs } from './github.ts'

const API = 'E_FULL_RUN_API'

// Release gate helper for release.yml and app-store.yml: prints whether a CI run on the given
// commit tested everything and passed, which its `Full run` job marks (.github/workflows/ci.yml).
// The jobs endpoint returns a run's latest attempt, so a run whose failed jobs passed when run again
// counts.

type Job = { name: string; conclusion: string | null }
type Run = { event: string; head_branch: string | null; path: string; jobs: readonly Job[] }

// A pull request's run uses the workflow file of its own merge commit, so its jobs prove nothing:
// only runs of main's ci.yml count.
export function countsAsMain(run: Omit<Run, 'jobs'>) {
  if (run.path !== '.github/workflows/ci.yml') return false
  if (run.event === 'merge_group')
    return run.head_branch?.startsWith('gh-readonly-queue/main/') ?? false
  return ['push', 'schedule', 'workflow_dispatch'].includes(run.event) && run.head_branch === 'main'
}

export function fullRunPassed(runs: readonly Run[]) {
  return runs.some(
    (run) =>
      countsAsMain(run) &&
      run.jobs.some((job) => job.name === 'Full run' && job.conclusion === 'success'),
  )
}

async function main(sha: string) {
  const { workflow_runs } = await github<{
    workflow_runs: (Omit<Run, 'jobs'> & { id: number })[]
  }>(repoPath(`/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`), API)
  const runs = []
  for (const run of workflow_runs) {
    if (countsAsMain(run)) runs.push({ ...run, jobs: await runJobs<Job>(run.id, API) })
  }
  console.log(String(fullRunPassed(runs)))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv[2] ?? '').catch((error: Error) => {
    console.error(error.message.startsWith('E_') ? error.message : 'E_FULL_RUN_FAILED')
    console.log('false')
  })
}
