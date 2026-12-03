import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { github, repoPath } from '../ci/github.ts'

// Release helper for the verify jobs of .github/workflows/release.yml and app-store.yml: prints the
// id of the run of that workflow (`--workflow`, release.yml by default) that built the candidate on
// the tagged commit when its release pull request reached main, or nothing, and then the tag's run
// builds it itself.

type Artifact = { name: string; expired: boolean }

export function candidateRun(
  runs: readonly { id: number; artifacts: readonly Artifact[] }[],
  needed: readonly string[],
) {
  return runs.find((run) =>
    needed.every((name) => run.artifacts.some((a) => a.name === name && !a.expired)),
  )?.id
}

const api = <T>(path: string) => github<T>(repoPath(path), 'E_RELEASE_CANDIDATE_API')

export function candidateArgs(args: readonly string[]) {
  const [flag, workflow, ...rest] = args
  if (flag === '--workflow') {
    if (!workflow || !/^[\w-]+\.yml$/.test(workflow)) throw new Error('E_RELEASE_CANDIDATE_USAGE')
    return { workflow, sha: rest[0] ?? '', needed: rest.slice(1) }
  }
  return { workflow: 'release.yml', sha: args[0] ?? '', needed: args.slice(1) }
}

async function main(workflow: string, sha: string, needed: readonly string[]) {
  const { workflow_runs } = await api<{ workflow_runs: { id: number }[] }>(
    `/actions/workflows/${workflow}/runs?event=push&branch=main&status=success&head_sha=${sha}&per_page=5`,
  )
  const runs = []
  for (const { id } of workflow_runs) {
    const { artifacts } = await api<{ artifacts: Artifact[] }>(
      `/actions/runs/${id}/artifacts?per_page=100`,
    )
    runs.push({ id, artifacts })
  }
  const id = candidateRun(runs, needed)
  if (id !== undefined) console.log(id)
  else
    console.error(
      `::notice::E_RELEASE_NO_CANDIDATE: no candidate with ${needed.join(', ')}, so this run builds the app`,
    )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await Promise.resolve()
    .then(() => {
      const { workflow, sha, needed } = candidateArgs(process.argv.slice(2))
      return main(workflow, sha, needed)
    })
    .catch((error: Error) =>
      console.error(error.message.startsWith('E_') ? error.message : 'E_RELEASE_CANDIDATE_FAILED'),
    )
}
