import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Release gate helper for release.yml and app-store.yml: prints whether a CI run on the given
// commit tested everything and passed, which its `Full run` job marks (.github/workflows/ci.yml).
// The jobs endpoint returns a run's latest attempt, so a run whose failed jobs passed when run again
// counts.

type Job = { name: string; conclusion: string | null }

export function fullRunPassed(runs: readonly { jobs: readonly Job[] }[]) {
  return runs.some((run) =>
    run.jobs.some((job) => job.name === 'Full run' && job.conclusion === 'success'),
  )
}

async function api<T>(path: string) {
  const response = await fetch(
    `https://api.github.com/repos/${process.env['GITHUB_REPOSITORY']}${path}`,
    {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${process.env['GH_TOKEN'] ?? process.env['GITHUB_TOKEN'] ?? ''}`,
        'x-github-api-version': '2022-11-28',
      },
    },
  )
  if (!response.ok) throw new Error(`E_FULL_RUN_API status=${response.status}`)
  return (await response.json()) as T
}

async function jobsOf(run: number) {
  const jobs: Job[] = []
  for (let page = 1; ; page++) {
    const batch = await api<{ jobs: Job[] }>(`/actions/runs/${run}/jobs?per_page=100&page=${page}`)
    jobs.push(...batch.jobs)
    if (batch.jobs.length < 100) return jobs
  }
}

async function main(sha: string) {
  const { workflow_runs } = await api<{
    workflow_runs: { id: number; conclusion: string | null }[]
  }>(`/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`)
  const runs = []
  for (const { id } of workflow_runs) {
    const jobs = await jobsOf(id)
    runs.push({ jobs })
  }
  console.log(String(fullRunPassed(runs)))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv[2] ?? '').catch((error: Error) => {
    console.error(error.message.startsWith('E_') ? error.message : 'E_FULL_RUN_FAILED')
    console.log('false')
  })
}
