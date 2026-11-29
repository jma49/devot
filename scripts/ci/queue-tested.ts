import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { github, repoPath, runJobs } from './github.ts'

const API = 'E_QUEUE_TESTED_API'

// CI helper for the `changes` job of .github/workflows/ci.yml: on a push to main, reads the files
// changed since main's last run that passed on stdin and prints the id of the merge queue run that
// already passed this very commit, or nothing, and then main runs as before.
// The queue merges the commit it tested, so main repeating those tests only costs runners.

const GATES = ['policy', 'web', 'rust']

// Only main saves the caches every run restores, so a change that could alter a cache key still
// runs main, which saves the new caches.
const CACHE_INPUTS = [
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
  'src-tauri/.cargo/config.toml',
  'src-tauri/rust-toolchain.toml',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.github/workflows/ci.yml',
  'scripts/ci/xcode.sh',
]

type Job = { name: string; conclusion: string | null }

export function gatesPassed(jobs: readonly Job[]) {
  return GATES.every((gate) =>
    jobs.some((job) => job.name === gate && job.conclusion === 'success'),
  )
}

export function testedRun(runs: readonly { id: number; jobs: readonly Job[] }[]) {
  return runs.find((run) => gatesPassed(run.jobs))?.id
}

export function touchesCacheInputs(files: readonly string[]) {
  return files.some((file) => CACHE_INPUTS.includes(file))
}

async function main() {
  const files = readFileSync(0, 'utf8').split('\n').filter(Boolean)
  if (touchesCacheInputs(files)) return
  const sha = process.env['GITHUB_SHA'] ?? ''
  const { workflow_runs } = await github<{ workflow_runs: { id: number }[] }>(
    repoPath(`/actions/workflows/ci.yml/runs?event=merge_group&head_sha=${sha}&per_page=5`),
    API,
  )
  const runs = []
  for (const { id } of workflow_runs) {
    const jobs = await runJobs<Job>(id, API)
    runs.push({ id, jobs })
  }
  const id = testedRun(runs)
  if (id !== undefined) console.log(id)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error: Error) =>
    console.error(error.message.startsWith('E_') ? error.message : 'E_QUEUE_TESTED_FAILED'),
  )
}
