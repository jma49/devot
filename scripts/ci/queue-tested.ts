import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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

async function api<T>(path: string) {
  const response = await fetch(
    `https://api.github.com/repos/${process.env['GITHUB_REPOSITORY']}${path}`,
    {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${process.env['GITHUB_TOKEN'] ?? ''}`,
        'x-github-api-version': '2022-11-28',
      },
    },
  )
  if (!response.ok) throw new Error(`E_QUEUE_TESTED_API status=${response.status}`)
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

async function main() {
  const files = readFileSync(0, 'utf8').split('\n').filter(Boolean)
  if (touchesCacheInputs(files)) return
  const sha = process.env['GITHUB_SHA'] ?? ''
  const { workflow_runs } = await api<{ workflow_runs: { id: number }[] }>(
    `/actions/workflows/ci.yml/runs?event=merge_group&head_sha=${sha}&per_page=5`,
  )
  const runs = []
  for (const { id } of workflow_runs) {
    const jobs = await jobsOf(id)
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
