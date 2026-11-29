import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// CI helper for the `cache-prune` job of .github/workflows/ci.yml (docs/specs/quality.md, CI caches).
// GitHub evicts a cache only after 7 days unused or at the 10 GB limit, so each new version of a
// cache kept its superseded one and the total sat at the limit, evicting entries jobs still used.

export type Cache = {
  id: number
  key: string
  ref: string
  size_in_bytes: number
  created_at: string
  last_accessed_at: string
}

export const BUDGET_BYTES = 7 * 1024 ** 3
const OTHER_REF_IDLE_MS = 2 * 24 * 60 * 60 * 1000
const MAIN = 'refs/heads/main'

const FAMILIES = [
  /^(v0-rust-.+-(?:Linux|Darwin|Windows)-[^-]+)-[0-9a-f]+-[0-9a-f]+$/,
  /^(node-cache-[^-]+-[^-]+-pnpm)-/,
  /^(cargo-deps-[^-]+)-/,
  /^(pnpm-metadata-[^-]+)-/,
  /^(playwright-apt)-/,
  /^(playwright-browsers)-/,
  /^(ci-durations)-/,
]

export function familyOf(key: string) {
  for (const pattern of FAMILIES) {
    const match = pattern.exec(key)
    if (match) return match[1]
  }
  return undefined
}

export function prunePlan(caches: readonly Cache[], now: number) {
  const stale = new Set<number>()
  const newest = new Map<string, Cache>()
  for (const cache of caches) {
    const family = familyOf(cache.key)
    if (!family) continue
    if (cache.ref !== MAIN) {
      if (now - Date.parse(cache.last_accessed_at) > OTHER_REF_IDLE_MS) stale.add(cache.id)
      continue
    }
    const best = newest.get(family)
    if (!best || Date.parse(cache.created_at) > Date.parse(best.created_at))
      newest.set(family, cache)
  }
  for (const cache of caches) {
    const family = cache.ref === MAIN ? familyOf(cache.key) : undefined
    const best = family ? newest.get(family) : undefined
    if (
      best &&
      best.id !== cache.id &&
      Date.parse(cache.last_accessed_at) < Date.parse(best.created_at)
    )
      stale.add(cache.id)
  }
  const kept = caches.filter((c) => !stale.has(c.id)).reduce((sum, c) => sum + c.size_in_bytes, 0)
  return {
    delete: caches.filter((c) => stale.has(c.id)),
    kept,
    overBudget: kept > BUDGET_BYTES,
  }
}

async function api(path: string, method = 'GET') {
  return fetch(`https://api.github.com/repos/${process.env['GITHUB_REPOSITORY']}${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${process.env['GITHUB_TOKEN'] ?? ''}`,
      'x-github-api-version': '2022-11-28',
    },
  })
}

async function listCaches() {
  const caches: Cache[] = []
  for (let page = 1; ; page++) {
    const response = await api(`/actions/caches?per_page=100&page=${page}`)
    if (!response.ok) throw new Error(`E_CACHE_LIST status=${response.status}`)
    const { actions_caches } = (await response.json()) as { actions_caches: Cache[] }
    caches.push(...actions_caches)
    if (actions_caches.length < 100) return caches
  }
}

const mib = (bytes: number) => `${Math.round(bytes / 1024 ** 2)}MiB`

async function main() {
  const plan = prunePlan(await listCaches(), Date.now())
  let kept = plan.kept
  for (const cache of plan.delete) {
    const response = await api(`/actions/caches/${cache.id}`, 'DELETE')
    const removed = response.ok || response.status === 404
    if (!removed) kept += cache.size_in_bytes
    const outcome = removed ? 'deleted' : `E_CACHE_DELETE status=${response.status}`
    console.log(`${outcome} id=${cache.id} ${mib(cache.size_in_bytes)} ${cache.ref} ${cache.key}`)
  }
  console.log(`kept=${mib(kept)} budget=${mib(BUDGET_BYTES)}`)
  if (kept > BUDGET_BYTES)
    console.log(`::warning::E_CACHE_BUDGET kept=${mib(kept)} budget=${mib(BUDGET_BYTES)}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error: Error) => {
    console.error(error.message.startsWith('E_') ? error.message : 'E_CACHE_PRUNE_FAILED')
    process.exitCode = 1
  })
}
