import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { github, repoPath } from './github.ts'

// CI helper for the `changes` job of .github/workflows/ci.yml: prints the commit of main's newest
// CI run that passed, which a push to main is compared with (scripts/ci/main-plan.sh), or nothing,
// and then the run is a full one.
// The base is the last run that passed, not the push's parent: a newer push cancels main's run, so
// the parent's changes may never have been tested.

export function lastGreen(runs: readonly { head_sha: string }[], current: string) {
  return runs.find((run) => run.head_sha !== current)?.head_sha
}

async function main() {
  const { workflow_runs } = await github<{ workflow_runs: { head_sha: string }[] }>(
    repoPath('/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=5'),
    'E_LAST_GREEN_API',
  )
  console.log(lastGreen(workflow_runs, process.env['GITHUB_SHA'] ?? '') ?? '')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error: Error) =>
    console.error(/^E_LAST_GREEN_API status=\d+/.exec(error.message)?.[0] ?? 'E_LAST_GREEN_FAILED'),
  )
}
