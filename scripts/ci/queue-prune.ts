import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// CI helper for the `queue-prune` job of .github/workflows/ci.yml: cancels the merge queue's CI
// runs whose queue branch is gone. When an entry leaves the queue, the queue rebuilds every entry
// behind it on new branches, but the old runs keep going and hold the runners the new ones need.

const QUEUE_PREFIX = 'gh-readonly-queue/'

type Run = { id: number; head_branch: string | null }

export function staleRuns(runs: readonly Run[], liveBranches: ReadonlySet<string>, self: number) {
  return runs
    .filter(
      (run) =>
        run.id !== self &&
        run.head_branch?.startsWith(QUEUE_PREFIX) === true &&
        !liveBranches.has(run.head_branch),
    )
    .map((run) => run.id)
}

async function api<T>(path: string, method = 'GET') {
  const response = await fetch(
    `https://api.github.com/repos/${process.env['GITHUB_REPOSITORY']}${path}`,
    {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${process.env['GITHUB_TOKEN'] ?? ''}`,
        'x-github-api-version': '2022-11-28',
      },
    },
  )
  if (!response.ok) throw new Error(`E_QUEUE_PRUNE_API status=${response.status}`)
  return (method === 'GET' ? await response.json() : undefined) as T
}

async function main() {
  const runs: Run[] = []
  for (const status of ['queued', 'in_progress']) {
    const { workflow_runs } = await api<{ workflow_runs: Run[] }>(
      `/actions/workflows/ci.yml/runs?event=merge_group&status=${status}&per_page=100`,
    )
    runs.push(...workflow_runs)
  }
  // Branches read after the runs: a run queued in between has its branch already, so it stays.
  const refs = await api<{ ref: string }[]>(`/git/matching-refs/heads/${QUEUE_PREFIX}`)
  const live = new Set(refs.map(({ ref }) => ref.replace('refs/heads/', '')))
  for (const id of staleRuns(runs, live, Number(process.env['GITHUB_RUN_ID']))) {
    await api(`/actions/runs/${id}/cancel`, 'POST').catch(() =>
      console.error(`E_QUEUE_PRUNE_CANCEL run=${id}`),
    )
    console.log(`cancelled run=${id}`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error: Error) =>
    console.error(error.message.startsWith('E_') ? error.message : 'E_QUEUE_PRUNE_FAILED'),
  )
}
