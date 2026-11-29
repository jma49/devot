import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Release helper for the verify job of .github/workflows/release.yml: prints the id of the Release
// run that built the candidate app on the tagged commit when its release pull request reached main,
// or nothing, and then the tag's run builds the app itself.

type Artifact = { name: string; expired: boolean }

export function candidateRun(runs: readonly { id: number; artifacts: readonly Artifact[] }[]) {
  return runs.find((run) => run.artifacts.some((a) => a.name === 'app' && !a.expired))?.id
}

async function api<T>(path: string) {
  const response = await fetch(
    `https://api.github.com/repos/${process.env['GITHUB_REPOSITORY']}${path}`,
    {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${process.env['GH_TOKEN'] ?? ''}`,
        'x-github-api-version': '2022-11-28',
      },
    },
  )
  if (!response.ok) throw new Error(`E_RELEASE_CANDIDATE_API status=${response.status}`)
  return (await response.json()) as T
}

async function main(sha: string) {
  const { workflow_runs } = await api<{ workflow_runs: { id: number }[] }>(
    `/actions/workflows/release.yml/runs?event=push&branch=main&status=success&head_sha=${sha}&per_page=5`,
  )
  const runs = []
  for (const { id } of workflow_runs) {
    const { artifacts } = await api<{ artifacts: Artifact[] }>(
      `/actions/runs/${id}/artifacts?per_page=100`,
    )
    runs.push({ id, artifacts })
  }
  const id = candidateRun(runs)
  if (id !== undefined) console.log(id)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv[2] ?? '').catch((error: Error) =>
    console.error(error.message.startsWith('E_') ? error.message : 'E_RELEASE_CANDIDATE_FAILED'),
  )
}
